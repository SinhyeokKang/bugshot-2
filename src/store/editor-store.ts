import type { ElementShot, ElementShotPick } from "@/types/element-shot";
import { resolveElementShots, elementShotImage } from "@/sidepanel/lib/elementShots";
import { elementShotBudget } from "@/sidepanel/lib/elementShotBudget";
import { enqueueEditorSessionWrite, saveEditorSession } from "@/sidepanel/lib/editorSessionPersistence";
import { pageKeyOf, sessionKey } from "@/lib/session-keys";
import { onSessionSaveExhausted } from "@/lib/app-events";
import { create } from "zustand";
import { sameElementKey } from "@/lib/element-key";
import type { CaptureContext, Token } from "@/types/picker";
import type { NetworkLog } from "@/types/network";
import type { ConsoleLog } from "@/types/console";
import type { ActionLog } from "@/types/action";
import type { PlatformId } from "@/types/platform";
import type { JiraExtraFieldValue } from "@/types/jira";
import type { EnvironmentRow } from "@/types/environment";
import type { AttachmentResult, UserAttachmentMeta } from "@/types/attachment";
import { onBlobSaveFailed } from "@/lib/app-events";
import { saveElementShotDraft, useIssuesStore, type IssueRecord } from "./issues-store";
import { jiraSiteId, useSettingsStore } from "./settings-store";
import { initialJiraFields } from "@/sidepanel/lib/initialJiraFields";
import { saveVideoBlob, deleteVideoBlob, saveImageBlob, saveNetworkLog, deleteNetworkLog, saveConsoleLog, deleteConsoleLog, saveActionLog, deleteActionLog, dataUrlToBlob, getAttachmentBlob, saveAttachmentBlob, deleteAttachmentBlob, deleteAttachmentBlobs, rekeyAttachmentBlobs } from "./blob-db";
import { takeWithinLimits, type TakeWithinLimitsResult } from "@/sidepanel/lib/attachmentLimits";
import { DEFAULT_COLOR, DEFAULT_THICKNESS, type ThicknessKey } from "@/sidepanel/lib/annotationDefaults";
import type { RecordingPenTool } from "@/sidepanel/components/annotation/recording-pen";
import type { TrimSource } from "@/sidepanel/30s-replay/trim-source";
import { clearNetworkRecorder, clearConsoleRecorder, clearActionRecorder } from "@/sidepanel/recorder-control";
import { clearPicker } from "@/sidepanel/picker-clear";
import { inlineRefMarkdown } from "@/lib/inline-ref";
import { pendingKey } from "@/lib/session-keys";
import { selectPageUrl } from "@/sidepanel/lib/pageUrl";

export type CaptureMode = "element" | "screenshot" | "video" | "freeform";
export type RecordingSource = "tab" | "screen";

export interface SubmitResult {
  attachments?: AttachmentResult[];
  recovery?: { state: "partial" | "unknown"; storageFailed?: boolean; issueId: string; attemptId: string };
  key: string;
  url: string;
  platform: PlatformId;
}

export type EditorPhase =
  | "idle"
  | "picking"
  | "styling"
  | "capturing"
  | "recording"
  | "drafting"
  | "previewing"
  | "done";

// element 모드의 drafting·previewing은 selection 스냅샷으로 그린다 — selection 없이 남으면
// DraftingPanel이 null을 렌더해 패널이 빈다(#264). 요소 소실 해제와 같은 자리(styling +
// selection null = 캡처 진입 화면)로 접는다.
export function settleOrphanElementPhase(s: {
  phase: EditorPhase;
  captureMode: CaptureMode;
  selection: unknown;
}): EditorPhase {
  if (s.captureMode !== "element" || s.selection) return s.phase;
  return s.phase === "drafting" || s.phase === "previewing" ? "styling" : s.phase;
}

export interface EditorTarget {
  tabId: number;
  url: string;
  title: string;
  frameUrl?: string;
}

export interface EditorSelection {
  selector: string;
  tagName: string;
  classList: string[];
  computedStyles: Record<string, string>;
  specifiedStyles: Record<string, string>;
  propSources: Record<string, string>;
  hasParent: boolean;
  hasChild: boolean;
  text: string | null;
  viewport: { width: number; height: number };
  capturedAt: number;
  // 선택 요소가 속한 프레임(0=top). 구버전 영속 스냅샷엔 없다 — 소비 시점 ?? 0 폴백.
  frameId?: number;
  // 프레임 origin(sender.origin 파생) — 다중 편집 리뷰 출처 배지용. 구버전 폴백 ?? "".
  origin?: string;
}

export interface EditorStyleEdits {
  classList: string[];
  inlineStyle: Record<string, string>;
  text: string;
  cssText?: string | null;
}

// 한 element의 스타일 변경 컨텍스트 한 묶음(복수 element 버퍼 항목). 본문 직렬화는
// selectionSnapshot + styleEdits로 buildStyleDiff를 다시 만들고, before/after는 플랫폼 업로드용.
export interface BufferedElement {
  selector: string;
  tagName: string;
  // 요소가 속한 프레임·origin (selection에서 복사). 구버전 스냅샷 폴백 ?? 0 / ?? "".
  frameId?: number;
  origin?: string;
  selectionSnapshot: {
    classList: string[];
    specifiedStyles: Record<string, string>;
    computedStyles: Record<string, string>;
    // 구버전 영속 스냅샷·IssueRecord 복원 경로엔 없다 — 승격 시 ?? {}로 폴백.
    propSources?: Record<string, string>;
    text: string | null;
    viewport: { width: number; height: number };
    capturedAt: number;
  };
  styleEdits: EditorStyleEdits;
  beforeImage: string | null;
  afterImage: string | null;
  // diff table 주석본. 원본은 그대로 두고 표시·제출만 `annotated ?? raw`로 접는다.
  // 구버전 스냅샷엔 없다 — 소비 시점 ?? null 폴백.
  beforeAnnotated?: string | null;
  afterAnnotated?: string | null;
  // 버퍼 적재 시점의 캡처 기준. 구버전 스냅샷엔 없다 — 소비 시점 ?? null 폴백.
  captureContext?: CaptureContext;
}

// 요소 캡처(screenshot 세부 모드)의 경량 selector 보관 — EditorSelection(스타일 메타)은 재사용 안 함.
export interface ShotSelector {
  selector: string;
  tagName: string;
}

// trim 오버레이 1회 세션의 불변 스냅샷. videoBlob은 state.videoBlob과 같은 참조로 출발하지만
// replaceVideo가 그쪽만 trim본으로 갈아치우므로, 확정 중에도 원본 프리뷰가 유지된다.
export interface ReplayTrim {
  videoBlob: Blob;
  // 시간축 출처 — 30s Replay(frames)와 탭/화면 녹화(recording) 공용.
  source: TrimSource;
  // 이 페이로드를 만든 탭. 확정 전 현재 tabId와 대조해 남의 탭 로그를 자르는 걸 막는다.
  // 통상 패널 문서는 탭당 하나라 어긋날 일이 없지만(useBoundTabId가 쿼리에서 1회 읽고 고정),
  // 비활성 탭 패널의 destroy가 보장되지 않아 방어적으로 둔다 — 비용 0.
  ownerTabId: number;
}

export interface EditorDraft {
  title: string;
  sections: Record<string, string>;
  environment?: EnvironmentRow[];
}

export interface EditorIssueFields {
  projectKey?: string;
  issueTypeId?: string;
  issueTypeName?: string;
  assigneeId?: string;
  assigneeName?: string;
  priorityId?: string;
  priorityName?: string;
  parentKey?: string;
  parentLabel?: string;
  sprintId?: number;
  sprintName?: string;
  relates?: { key: string; label: string }[];
  cc?: { accountId: string; displayName: string }[];
  // 이슈타입별 필수 사용자 필드(Customer 등). 이슈타입·프로젝트가 바뀌면 비운다.
  jiraExtraFields?: JiraExtraFieldValue[];
}

export interface EditorState {
  captureMode: CaptureMode;
  recordingSource: RecordingSource;
  phase: EditorPhase;
  targetPlatform: PlatformId;
  target: EditorTarget | null;
  // 바인딩 탭의 현재 URL. target.url은 세션 원점(캡처를 찍은 페이지)이라 갱신하지 않는다
  // — pageKey 비교와 API Hosts 파생이 그 값을 물고 있다. 비영속: 훅이 마운트 즉시
  // 재파생하므로 스냅샷에 실으면 stale 값이 hydrate로 되살아날 뿐이다.
  livePageUrl: string | null;
  selection: EditorSelection | null;
  shotSelector: ShotSelector | null;
  elementShots: ElementShot[] | null;
  elementShotPick: ElementShotPick | null;
  elementShotSaving: boolean;
  normalizeElementShots: () => void;
  startAdditionalElementShot: () => Promise<string | null>;
  cancelElementShotPick: (requestId: string) => void;
  appendElementShot: (requestId: string, shot: ElementShot) => Promise<boolean>;
  removeElementShot: (id: string) => void;
  setElementShotAnnotation: (id: string, image: string | null) => Promise<boolean>;
  styleEdits: EditorStyleEdits;
  tokens: Token[];
  beforeImage: string | null;
  afterImage: string | null;
  // 현재 선택 요소의 diff table 주석본(원본 보관 — [주석 제거]가 최초 원본으로 되돌린다).
  beforeAnnotated: string | null;
  afterAnnotated: string | null;
  // 현재 선택 요소의 캡처 기준. before 캡처가 확정하고 after가 재사용한다.
  captureContext: CaptureContext | null;
  bufferedElements: BufferedElement[];
  draft: EditorDraft | null;
  issueFields: EditorIssueFields;
  currentIssueId: string | null;
  screenshotRaw: string | null;
  screenshotAnnotated: string | null;
  screenshotViewport: { width: number; height: number } | null;
  screenshotCapturedAt: number | null;
  videoBlob: Blob | null;
  videoThumbnail: string | null;
  videoViewport: { width: number; height: number } | null;
  videoCapturedAt: number | null;
  videoStartedAt: number | null;
  videoEndedAt: number | null;
  videoTrimmed: boolean; // trim 적용(실제 재인코딩) 여부 — 제출 분석 플래그.
  // 어느 경로가 잘랐는지. replay_trimmed 지표가 리플레이 전용에서 영상 전체로 넓어졌으므로
  // 차원을 하나 더 남긴다. 자르지 않았으면 null.
  videoTrimSource: TrimSource["kind"] | null;
  // 영상 trim 오버레이 — 게이트이자 페이로드. 이름은 30s Replay 전용이던 시절의 잔재이고,
  // 지금은 탭/화면 녹화도 이 게이트를 탄다(source가 갈래를 가른다).
  // drafting 전이와 **같은 set()**에 실려야 한다 — 게이트가 늦게 닫히면 재현 단계 자동 채움이
  // 영구 미발화(POSTMORTEM 2026-07-17). 별도 setter를 만들지 말 것.
  // null 여부가 DraftingPanel(IssueTab)과 ReplayTrimDialog(App) **양쪽**의 마운트를 가르는 단일
  // 출처다 — 둘이 다른 값을 보면 동시 첫 마운트로 흰 화면이 된다(POSTMORTEM 2026-07-01).
  // 비영속: videoBlob·frames가 chrome.storage 직렬화 불가. 그래서 자르기 중 패널 문서가 사라지면
  // 트림 단계가 스킵되고 원본이 붙은 작성 화면으로 복원된다(수용된 한계).
  replayTrim: ReplayTrim | null;
  freeformViewport: { width: number; height: number } | null;
  freeformCapturedAt: number | null;
  networkLog: NetworkLog | null;
  consoleLog: ConsoleLog | null;
  actionLog: ActionLog | null;
  // 타입별 3플래그를 단일화 — logs.html 첨부를 통째로 on/off.
  logsAttach: boolean;
  // drafting 진입 시 재현 단계 자동 채움을 세션 1회로 제한하는 가드(persist — 삭제 후 재개 시 부활 방지).
  reproPrefillDone: boolean;
  // API Hosts 자동 행을 사용자가 명시 삭제했다는 래치(persist — 미리보기 왕복·패널 재오픈에서
  // DraftingPanel이 언마운트되므로 컴포넌트 로컬이면 삭제한 행이 부활한다).
  apiHostsDismissed: boolean;
  // 그 행에 마지막으로 주입한 파생값(persist). 현재 값과 다르면 사용자가 고친 것이라 덮지 않는다.
  apiHostsDerived: string | null;
  attachments: UserAttachmentMeta[];
  aiStylingLoading: boolean;
  // 캡처를 실제로 발행하는 동안만 true — before/after 기준 경쟁 가드. 비영속.
  beforeCapturePending: boolean;
  aiDraftLoading: boolean;
  // 재현 단계 자동 채움 로딩. AI draft 오버레이(App.tsx)를 공유해 패널 전체를 덮는다. 비영속(전환 상태).
  reproPrefillLoading: boolean;
  // 진행 중 AI 작업(styling/draft/repro)의 소프트 취소 콜백. 오버레이 '중단' 버튼이 호출한다.
  // 단일 슬롯으로 충분 — 오버레이가 하위 클릭을 막아 동시 op 시작이 구조적으로 불가하고,
  // 각 op가 시작 시 덮어쓴다. 버튼은 로딩 플래그가 true일 때만 보이므로 stale 콜백은 도달 불가.
  // 비영속. reset/teardown(...initial)이 청소한다.
  aiCancel: (() => void) | null;
  submitResult: SubmitResult | null;
  inlineCaptureTarget: string | null;
  sessionExpired: boolean;
  // 녹화 중 그리기 툴바 상태. null=off(그리기 비활성). 비영속(세션 한정).
  annotationTool: RecordingPenTool | null;
  annotationColor: string;
  annotationThickness: ThicknessKey;

  startInlineCapture: (sectionId: string) => void;
  cancelInlineCapture: () => void;
  appendInlineImage: (sectionId: string, refId: string) => void;
  setAiStylingLoading: (loading: boolean) => void;
  setAiDraftLoading: (loading: boolean) => void;
  setReproPrefillLoading: (loading: boolean) => void;
  setAiCancel: (fn: (() => void) | null) => void;
  startPicking: (target: EditorTarget, mode?: CaptureMode) => void;
  startCapturing: (target: EditorTarget) => void;
  startElementShot: (target: EditorTarget) => void;
  onElementShot: (
    shot: ShotSelector,
    image: string,
    viewport: { width: number; height: number },
  ) => void;
  startRecording: (target: EditorTarget, source: RecordingSource) => void;
  startFreeform: (target: EditorTarget) => void;
  onRecordingComplete: (blob: Blob, thumbnail: string, viewport: { width: number; height: number }, startedAt: number, endedAt: number, trim?: ReplayTrim | null) => void;
  resolveReplayTrim: () => void;
  replaceVideo: (blob: Blob, thumbnail: string, startedAt: number, endedAt: number, trimSource?: TrimSource["kind"]) => void;
  cancelRecording: () => void;
  onAreaCaptured: (dataUrl: string, viewport: { width: number; height: number }) => void;
  onAnnotated: (dataUrl: string) => void;
  cancelPicking: () => void;
  onElementSelected: (selection: EditorSelection) => void;
  updateSelectionStyles: (patch: {
    selector: string;
    frameId?: number;
    specifiedStyles: Record<string, string>;
    propSources: Record<string, string>;
    computedStyles: Record<string, string>;
  }) => void;
  setStyleEdits: (patch: Partial<EditorStyleEdits>) => void;
  setTokens: (tokens: Token[]) => void;
  setBeforeImage: (img: string | null) => void;
  setAfterImage: (img: string | null) => void;
  setBeforeAnnotated: (dataUrl: string | null) => void;
  setAfterAnnotated: (dataUrl: string | null) => void;
  setCaptureContext: (context: CaptureContext | null) => void;
  setBeforeCapturePending: (pending: boolean) => void;
  bufferCurrentElement: (
    afterImage: string | null,
    context?: CaptureContext,
  ) => void;
  patchBufferedElement: (
    selector: string,
    frameId: number,
    patch: Partial<
      Pick<
        BufferedElement,
        "styleEdits" | "afterImage" | "beforeAnnotated" | "afterAnnotated"
      >
    >,
  ) => void;
  removeBufferedElement: (selector: string, frameId: number) => void;
  confirmStyles: () => void;
  resetAllStyleEdits: () => void;
  backToStyling: () => void;
  setDraft: (draft: EditorDraft) => void;
  // 초안 저장 후 previewing으로 전환. 초안이 실제로 저장됐으면 true, draft/selection
  // 미설정으로 미저장 전환이면 false (호출부 성공 토스트 게이트).
  confirmDraft: () => boolean;
  confirmElementShotDraft: () => Promise<boolean>;
  backToDraft: () => void;
  setIssueFields: (patch: Partial<EditorIssueFields>) => void;
  setNetworkLog: (log: NetworkLog) => void;
  setConsoleLog: (log: ConsoleLog) => void;
  setActionLog: (log: ActionLog) => void;
  setLogsAttach: (on: boolean) => void;
  setReproPrefillDone: (done: boolean) => void;
  setApiHostsDismissed: (dismissed: boolean) => void;
  setApiHostsDerived: (derived: string | null) => void;
  setAnnotationTool: (tool: RecordingPenTool | null) => void;
  setAnnotationColor: (color: string) => void;
  setAnnotationThickness: (thickness: ThicknessKey) => void;
  clearNetworkLog: (tabId: number | null) => void;
  clearConsoleLog: (tabId: number | null) => void;
  clearActionLog: (tabId: number | null) => void;
  addAttachments: (files: File[]) => Promise<TakeWithinLimitsResult>;
  removeAttachment: (id: string) => void;
  setTargetPlatform: (platform: PlatformId) => void;
  setLivePageUrl: (url: string | null) => void;
  onSubmitted: (result: SubmitResult) => void;
  reset: () => void;
  hydrate: (snapshot: EditorSnapshot) => void;
}

// 영속 대상 키의 단일 출처. 타입(EditorSnapshot)이 이 배열에서 파생되므로, 여기 더하면
// 타입도 따라오고 snapshotFromState의 손나열 누락은 키 집합 대조 테스트가 잡는다
// (배열 없이 Pick만 두면 누락이 타입·런타임 에러 없이 조용히 초기값이 된다).
export const EDITOR_SNAPSHOT_KEYS = [
  "captureMode",
  "phase",
  "targetPlatform",
  "target",
  "selection",
  "shotSelector",
  "elementShots",
  "elementShotPick",
  "styleEdits",
  "tokens",
  "beforeImage",
  "afterImage",
  "beforeAnnotated",
  "afterAnnotated",
  "captureContext",
  "bufferedElements",
  "screenshotRaw",
  "screenshotAnnotated",
  "screenshotViewport",
  "screenshotCapturedAt",
  "videoThumbnail",
  "videoViewport",
  "videoCapturedAt",
  "videoStartedAt",
  "videoEndedAt",
  "videoTrimmed",
  "videoTrimSource",
  "freeformViewport",
  "freeformCapturedAt",
  "logsAttach",
  "reproPrefillDone",
  "apiHostsDismissed",
  "apiHostsDerived",
  "attachments",
  "draft",
  "issueFields",
  "currentIssueId",
  "submitResult",
] as const satisfies readonly (keyof EditorState)[];

export type EditorSnapshot = Pick<
  EditorState,
  (typeof EDITOR_SNAPSHOT_KEYS)[number]
>;

// after 주석 폐기 규율의 단일 출처. after가 다른 픽셀로 바뀌면 옛 좌표의 주석은 엉뚱한 곳을
// 가리키고, 그건 주석이 없는 것보다 나쁘다. 지점을 열거하는 대신 값을 비교한다 —
// rebindStylingSession의 복원 왕복(같은 값을 그대로 재커밋)만 보존 쪽으로 갈린다.
// null 커밋은 "after를 버린다"는 뜻이므로 같은 null이어도 보존하지 않는다 — 짝 없는 주석본이
// 남으면 나중에 같은 null이 다시 커밋될 때 옛 주석이 부활한다(`patchBufferedElement`의
// 기준 갈림 재캡처, `bufferCurrentElement(null)`가 그 경로다).
const keepsAnnotation = (next: string | null, prev: string | null) =>
  next !== null && next === prev;

const initial = {
  captureMode: "element" as CaptureMode,
  recordingSource: "tab" as RecordingSource,
  phase: "idle" as EditorPhase,
  targetPlatform: "jira" as PlatformId,
  target: null,
  selection: null,
  shotSelector: null as ShotSelector | null,
  elementShots: null as ElementShot[] | null,
  elementShotPick: null as ElementShotPick | null,
  elementShotSaving: false,
  styleEdits: {
    classList: [] as string[],
    inlineStyle: {} as Record<string, string>,
    text: "",
    cssText: null as string | null,
  },
  tokens: [] as Token[],
  beforeImage: null,
  afterImage: null,
  beforeAnnotated: null as string | null,
  afterAnnotated: null as string | null,
  captureContext: null as CaptureContext | null,
  bufferedElements: [] as BufferedElement[],
  screenshotRaw: null as string | null,
  screenshotAnnotated: null as string | null,
  screenshotViewport: null as { width: number; height: number } | null,
  screenshotCapturedAt: null as number | null,
  videoBlob: null as Blob | null,
  videoThumbnail: null as string | null,
  videoViewport: null as { width: number; height: number } | null,
  videoCapturedAt: null as number | null,
  videoStartedAt: null as number | null,
  videoEndedAt: null as number | null,
  videoTrimmed: false,
  videoTrimSource: null as TrimSource["kind"] | null,
  replayTrim: null as ReplayTrim | null,
  freeformViewport: null as { width: number; height: number } | null,
  freeformCapturedAt: null as number | null,
  networkLog: null as NetworkLog | null,
  consoleLog: null as ConsoleLog | null,
  actionLog: null as ActionLog | null,
  logsAttach: false,
  reproPrefillDone: false,
  apiHostsDismissed: false,
  apiHostsDerived: null as string | null,
  attachments: [] as UserAttachmentMeta[],
  draft: null,
  inlineCaptureTarget: null as string | null,
  issueFields: {} as EditorIssueFields,
  currentIssueId: null as string | null,
  aiStylingLoading: false,
  beforeCapturePending: false,
  aiDraftLoading: false,
  reproPrefillLoading: false,
  aiCancel: null as (() => void) | null,
  submitResult: null as SubmitResult | null,
  sessionExpired: false,
  annotationTool: null as RecordingPenTool | null,
  annotationColor: DEFAULT_COLOR,
  annotationThickness: DEFAULT_THICKNESS,
};

// cross-page 누적 로그·첨부 토글을 모드 진입 시 보존. element/screenshot/freeform이 공유.
function preserveLogs(state: EditorState): Pick<
  EditorState,
  "networkLog" | "consoleLog" | "actionLog" | "logsAttach"
> {
  return {
    networkLog: state.networkLog,
    consoleLog: state.consoleLog,
    actionLog: state.actionLog,
    logsAttach: state.logsAttach,
  };
}

// 복수 element 버퍼를 모드(picking) 재진입 시 보존. preserveLogs와 동형.
function preserveBuffer(state: EditorState): Pick<EditorState, "bufferedElements"> {
  return { bufferedElements: state.bufferedElements };
}

// pending 미러링 단일 경로 — onRecordingComplete·replaceVideo가 공유한다. 한쪽만 알리면
// 트림 확정에서 잃은 녹화가 무음으로 빠진다.
async function mirrorPendingVideo(tabId: number, blob: Blob): Promise<void> {
  if (!(await saveVideoBlob(pendingKey(tabId), blob))) onBlobSaveFailed.fire();
}

// class 변경 후 picker.selectionUpdated의 specified/computed에는 인라인 편집값이 새어든다
// (css-resolve가 el.style을 [inline] source로 접음). 편집 중(styleEdits.inlineStyle) prop의 diff
// baseline은 편집 전 원본이어야 하므로, 재수집 패치에서 그 prop만 기존 selection 값으로 되돌린다.
// 원본에 없던 prop은 제거해 buildStyleDiff의 computed 폴백도 원본을 가리키게 한다.
export function mergeSelectionStyles(
  prev: Pick<
    EditorSelection,
    "specifiedStyles" | "computedStyles" | "propSources"
  >,
  patch: {
    specifiedStyles: Record<string, string>;
    computedStyles: Record<string, string>;
    propSources: Record<string, string>;
  },
  inlineEdits: Record<string, string>,
): {
  specifiedStyles: Record<string, string>;
  computedStyles: Record<string, string>;
  propSources: Record<string, string>;
} {
  const specifiedStyles = { ...patch.specifiedStyles };
  const computedStyles = { ...patch.computedStyles };
  const propSources = { ...patch.propSources };
  const restore = (
    next: Record<string, string>,
    base: Record<string, string>,
    prop: string,
  ) => {
    if (prop in base) next[prop] = base[prop];
    else delete next[prop];
  };
  for (const prop of Object.keys(inlineEdits)) {
    restore(specifiedStyles, prev.specifiedStyles, prop);
    restore(computedStyles, prev.computedStyles, prop);
    restore(propSources, prev.propSources, prop);
  }
  return { specifiedStyles, computedStyles, propSources };
}

function newId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// confirmDraft가 pending→issueId로 옮기는 첨부 rekey는 비동기다. 제출 전 이 promise를
// await해 rekey 완료를 보장(빠른 제출 시 issueId 키에 blob 미존재 레이스 방지).
let attachmentRekeyInFlight: Promise<void> = Promise.resolve();
export function whenAttachmentBlobsReady(): Promise<void> {
  return attachmentRekeyInFlight;
}

// 순수 통짜 게이트 — logsAttach 하나로 세 타입을 함께 켜고 끈다. captured>0인 타입만 반환.
// supportsActionLog 같은 모드 가드는 참조하지 않는다(모드 가드는 buildEditorCapture의 책임).
export function selectAttachedLogs(state: EditorState): {
  networkLog: NetworkLog | null;
  consoleLog: ConsoleLog | null;
  actionLog: ActionLog | null;
} {
  return {
    networkLog:
      state.logsAttach && state.networkLog && state.networkLog.captured > 0
        ? state.networkLog
        : null,
    consoleLog:
      state.logsAttach && state.consoleLog && state.consoleLog.captured > 0
        ? state.consoleLog
        : null,
    actionLog:
      state.logsAttach && state.actionLog && state.actionLog.captured > 0
        ? state.actionLog
        : null,
  };
}

type AttachedLogs = ReturnType<typeof selectAttachedLogs>;

// 로그를 붙이는 3분기(freeform·video·screenshot) 공통. element는 로그를 안 붙이므로 이 키들을
// 공통 레코드가 아니라 여기로 뗐다 — 값이 undefined인 키는 saveDraft 병합이 그대로 덮어써서
// "기존 blobKey를 지운다"가 되므로, element에 키가 생기면 그건 동작 변경이다.
function logBlobKeys(id: string, logs: AttachedLogs) {
  return {
    networkLogBlobKey: logs.networkLog ? id : undefined,
    consoleLogBlobKey: logs.consoleLog ? id : undefined,
    actionLogBlobKey: logs.actionLog ? id : undefined,
  };
}

async function persistAttachedLogs(
  issueId: string,
  targetTabId: number,
  logs: AttachedLogs,
): Promise<boolean> {
  let failed = false;
  if (logs.networkLog) {
    if (!await saveNetworkLog(issueId, logs.networkLog)) {
      useIssuesStore.getState().patchIssue(issueId, { networkLogBlobKey: undefined });
      failed = true;
    } else {
      deleteNetworkLog(pendingKey(targetTabId)).catch(() => {});
    }
  }
  if (logs.consoleLog) {
    if (!await saveConsoleLog(issueId, logs.consoleLog)) {
      useIssuesStore.getState().patchIssue(issueId, { consoleLogBlobKey: undefined });
      failed = true;
    } else {
      deleteConsoleLog(pendingKey(targetTabId)).catch(() => {});
    }
  }
  if (logs.actionLog) {
    if (!await saveActionLog(issueId, logs.actionLog)) {
      useIssuesStore.getState().patchIssue(issueId, { actionLogBlobKey: undefined });
      failed = true;
    } else {
      deleteActionLog(pendingKey(targetTabId)).catch(() => {});
    }
  }
  return failed;
}

function editorSnapshot(state: EditorState): EditorSnapshot {
  return Object.fromEntries(EDITOR_SNAPSHOT_KEYS.map(key => [key, state[key]])) as EditorSnapshot;
}

let elementShotWriteActive = false;
async function commitElementShotCandidate(patch: Partial<EditorSnapshot>): Promise<boolean> {
  const start = useEditorStore.getState();
  if (elementShotWriteActive || !start.target) return false;
  elementShotWriteActive = true;
  useEditorStore.setState({ elementShotSaving: true });
  const base = useEditorStore.getState();
  const key = sessionKey(start.target.tabId);
  const baseline = editorSnapshot(base);
  const candidate = { ...baseline, ...patch };
  const restoreLatest = async () => {
    const latest = useEditorStore.getState();
    const recovery = latest.target && latest.target.tabId !== start.target!.tabId
      ? { ...baseline, phase: "drafting", elementShotPick: null }
      : editorSnapshot(latest);
    await chrome.storage.session.set({ [key]: recovery });
  };
  try {
    return await enqueueEditorSessionWrite(key, async () => {
      if (useEditorStore.getState() !== base) return false;
      // Commit the current body before attempting the larger media candidate.
      await chrome.storage.session.set({ [key]: baseline });
      const [total, own] = await Promise.all([
        chrome.storage.session.getBytesInUse(null), chrome.storage.session.getBytesInUse(key),
      ]);
      if (!elementShotBudget({ snapshot: candidate, key,
        quotaBytes: chrome.storage.session.QUOTA_BYTES, otherBytes: Math.max(0, total - own),
        images: resolveElementShots(candidate).map(elementShotImage).filter((v): v is string => v !== null),
      }).ok) throw new Error("Element capture storage budget exceeded");
      if (useEditorStore.getState() === base) await chrome.storage.session.set({ [key]: candidate });
      if (useEditorStore.getState() !== base) {
        await restoreLatest();
        return false;
      }
      useEditorStore.setState(patch);
      return true;
    });
  } catch {
    if (useEditorStore.getState() !== base) await enqueueEditorSessionWrite(key, restoreLatest).catch(() => {});
    onSessionSaveExhausted.fire();
    return false;
  } finally {
    elementShotWriteActive = false;
    useEditorStore.setState({ elementShotSaving: false });
  }
}

function restoreDraftIssueFields(state: EditorState): void {
    if (state.targetPlatform === "jira") {
      const { lastSubmitFields, accounts } = useSettingsStore.getState();
      const jiraAccount = accounts.jira;
      // 세션 중 사용자가 이미 고른 값이 있으면 직전 제출값 전체를 덮어 복원하지 않는다(기존 게이트).
      const restorable = !state.issueFields.assigneeId && !state.issueFields.priorityId;
      const init = initialJiraFields(
        lastSubmitFields.jira,
        jiraAccount,
        jiraAccount?.auth ? jiraSiteId(jiraAccount.auth) : undefined,
      );
      useEditorStore.setState((s) => {
        // 세션에 projectKey 없이 issueTypeId만 있으면 프로젝트가 필드로 승격되기 전의 스냅샷이다
        // — 그 이슈타입은 계정 기본 프로젝트의 것이라, 직전 제출 프로젝트를 얹으면 짝이 어긋나
        // 제출이 400으로 죽는다. 복원을 통째로 건너뛰고 JiraIssueFields 백필이 계정 기본
        // 프로젝트를 채우게 둔다.
        const preUpgradeSession = !s.issueFields.projectKey && !!s.issueFields.issueTypeId;
        // 게이트 조건은 담당자·우선순위이지 프로젝트가 아니다 — projectKey는 게이트와 무관하게
        // init을 밑에 깔아 sticky를 살린다(세션에서 이미 고른 값이 있으면 그쪽이 이긴다).
        const merged = preUpgradeSession
          ? { ...s.issueFields }
          : {
              ...(restorable ? init : { projectKey: init.projectKey }),
              ...s.issueFields,
            };
        // 이슈타입 id·이름은 쌍이라 세션이 id를 쥐고 있으면 이름도 세션 것만 쓴다.
        if (s.issueFields.issueTypeId) merged.issueTypeName = s.issueFields.issueTypeName;
        // 담당자는 게이트와 무관하게 비어 있을 때만 채우되, 우선순위는 init을 따른다
        // (직전 제출값 우선 · Connect 기본값 fallback). 여기서 account만 보면 기본 담당자가
        // 직전 담당자를 가로채 *다른 사람*이 붙는다 — POSTMORTEM 2026-06-30과 같은 계열.
        // 프로젝트가 갈리면 다른 프로젝트의 담당자를 심는 셈이라 정합 조건도 함께 건다.
        if (!merged.assigneeId && init.assigneeId && merged.projectKey === init.projectKey) {
          merged.assigneeId = init.assigneeId;
          merged.assigneeName = init.assigneeName;
        }
        return { issueFields: merged };
      });
    }
}

export const useEditorStore = create<EditorState>((commit, get) => {
  const set: typeof commit = (patch) => { if (!elementShotWriteActive) commit(patch); };
  return ({
  // `initial`에 넣지 않는다 — 세션 축이 아니라 **탭 축**의 사실이라 reset·start*가 지우면
  // 안 된다. 발행자가 훅 하나뿐이라(App useEffect) store가 되돌리면 다음 네비게이션까지
  // 복구 수단이 없다.
  livePageUrl: null,
  ...initial,

  startInlineCapture: (sectionId) => set({ inlineCaptureTarget: sectionId }),
  cancelInlineCapture: () => set({ inlineCaptureTarget: null }),
  appendInlineImage: (sectionId, refId) =>
    set((s) => {
      if (!s.draft) return {};
      const prev = s.draft.sections[sectionId] ?? "";
      const separator = prev === "" ? "" : "\n\n";
      return {
        draft: {
          ...s.draft,
          sections: {
            ...s.draft.sections,
            [sectionId]: `${prev}${separator}${inlineRefMarkdown(refId)}`,
          },
        },
      };
    }),

  setAiStylingLoading: (loading) => set({ aiStylingLoading: loading }),
  setAiDraftLoading: (loading) => set({ aiDraftLoading: loading }),
  setReproPrefillLoading: (loading) => set({ reproPrefillLoading: loading }),
  setAiCancel: (fn) => set({ aiCancel: fn }),

  // cross-page 누적 로그와 첨부 토글을 모드 진입 시 보존. 다른 자산 필드는 리셋.
  startPicking: (target, mode) =>
    set((state) => ({
      ...initial,
      captureMode: mode ?? "element",
      phase: "picking",
      target,
      ...preserveLogs(state),
      ...preserveBuffer(state),
    })),
  cancelPicking: () => {
    const pick = get().elementShotPick;
    if (pick?.kind === "append") { get().cancelElementShotPick(pick.requestId); return; }
    set((state) => ({ ...initial, ...preserveLogs(state) }));
  },

  startCapturing: (target) =>
    set((prev) => ({
      ...initial,
      captureMode: "screenshot",
      phase: "capturing",
      target,
      ...preserveLogs(prev),
      logsAttach: true,
    })),
  startFreeform: (target) =>
    set((state) => ({
      ...initial,
      captureMode: "freeform",
      phase: "drafting",
      target,
      ...preserveLogs(state),
      logsAttach: true,
    })),
  normalizeElementShots: () => {
    const state = get();
    if (elementShotWriteActive || state.captureMode !== "screenshot" || state.elementShots || !state.shotSelector) return;
    set({ elementShots: resolveElementShots(state), shotSelector: null, screenshotRaw: null,
      screenshotAnnotated: null, screenshotViewport: null, screenshotCapturedAt: null });
  },
  startAdditionalElementShot: async () => {
    const state = get();
    if (elementShotWriteActive || state.phase !== "drafting" || state.captureMode !== "screenshot" || !state.target || !resolveElementShots(state).length) return null;
    try {
      const tab = await chrome.tabs.get(state.target.tabId);
      if (get() !== state || !pageKeyOf(tab.url) || pageKeyOf(tab.url) !== pageKeyOf(state.target.url)) return null;
      const requestId = crypto.randomUUID();
      return await commitElementShotCandidate({ phase: "picking", elementShotPick: { requestId, kind: "append" } }) ? requestId : null;
    } catch { return null; }
  },
  cancelElementShotPick: (requestId) => {
    if (get().elementShotPick?.requestId !== requestId) return;
    commit({ phase: "drafting", elementShotPick: null });
  },
  appendElementShot: async (requestId, shot) => {
    const state = get();
    if (state.phase !== "picking" || state.elementShotPick?.kind !== "append" || state.elementShotPick.requestId !== requestId || !elementShotImage(shot)) return false;
    try {
      const tab = await chrome.tabs.get(state.target!.tabId);
      if (get() !== state || !pageKeyOf(tab.url) || pageKeyOf(tab.url) !== pageKeyOf(state.target!.url)) return false;
    } catch { return false; }
    const shots = resolveElementShots(state);
    if (shots.some(s => s.id === shot.id)) return false;
    return commitElementShotCandidate({ elementShots: [...shots, shot], phase: "drafting", elementShotPick: null,
      shotSelector: null, screenshotRaw: null, screenshotAnnotated: null, screenshotViewport: null, screenshotCapturedAt: null });
  },
  removeElementShot: (id) => {
    const shots = get().elementShots;
    if (elementShotWriteActive || get().phase !== "drafting" || !shots || shots.length <= 1) return;
    set({ elementShots: shots.filter(s => s.id !== id) });
  },
  setElementShotAnnotation: async (id, image) => {
    const state = get();
    if (state.phase !== "drafting" || !state.elementShots?.some(s => s.id === id)) return false;
    return commitElementShotCandidate({ elementShots: state.elementShots.map(s => s.id === id ? { ...s, annotated: image } : s) });
  },
  startElementShot: (target) =>
    set((prev) => ({
      ...initial,
      captureMode: "screenshot",
      phase: "picking",
      target,
      ...preserveLogs(prev),
      logsAttach: true,
      elementShotPick: { requestId: crypto.randomUUID(), kind: "initial" },
    })),
  onElementShot: (shot, image, viewport) =>
    set({
      elementShotPick: null,
      phase: "drafting",
      elementShots: [{ id: crypto.randomUUID(), ...shot, raw: image, annotated: null, viewport, capturedAt: Date.now() }],
      screenshotRaw: null,
      screenshotAnnotated: null,
      screenshotViewport: null,
      screenshotCapturedAt: null,
      shotSelector: null,
    }),
  startRecording: (target, source) => set({ ...initial, captureMode: "video", recordingSource: source, phase: "recording", target }),
  // trim은 drafting 전이와 원자적이어야 한다(replayTrim 선언부 참조). reproPrefillDone·
  // apiHosts* 래치는 리플레이가 startRecording(...initial)을 안 거쳐 drafting에 직행하므로
  // 여기서 리셋한다 — 안 하면 직전 세션의 삭제 래치가 새 리포트의 주입을 막는다.
  onRecordingComplete: (blob, thumbnail, viewport, startedAt, endedAt, trim = null) => {
    set({ captureMode: "video", phase: "drafting", videoBlob: blob, videoThumbnail: thumbnail, videoViewport: viewport, videoCapturedAt: Date.now(), videoStartedAt: startedAt, videoEndedAt: endedAt, videoTrimmed: false, videoTrimSource: null, replayTrim: trim, reproPrefillDone: false, apiHostsDismissed: false, apiHostsDerived: null, logsAttach: true, annotationTool: null });
    // drafting 중 패널을 닫아도 영상이 살아남도록 로그와 동일하게 pending:${tabId}에 미러링(hydrate가 복원).
    // blob-db는 전 함수가 catch-and-return-false라 반환값을 버리면 쿼터 실패가 무음이 된다 —
    // 패널을 다시 열었을 때 녹화만 조용히 사라진다. 확정 저장 경로와 같은 채널로 알린다.
    const tabId = get().target?.tabId;
    if (tabId != null) void mirrorPendingVideo(tabId, blob);
  },
  resolveReplayTrim: () => set({ replayTrim: null }),
  // trim 확정 시 영상 메타만 교체 — phase·attach·target·videoCapturedAt(원본 캡처 시각)은 불변.
  replaceVideo: (blob, thumbnail, startedAt, endedAt, trimSource) => {
    set({ videoBlob: blob, videoThumbnail: thumbnail, videoStartedAt: startedAt, videoEndedAt: endedAt, videoTrimmed: true, videoTrimSource: trimSource ?? null });
    const tabId = get().target?.tabId;
    if (tabId != null) void mirrorPendingVideo(tabId, blob);
  },
  cancelRecording: () => set((state) => ({ ...initial, ...preserveLogs(state) })),
  // screenshot도 freeform/video와 동일하게 진입 시 첨부 토글 자동 on (startCapturing·startElementShot). preserveLogs는 로그 데이터 보존용이고 attach는 덮어쓴다.
  onAreaCaptured: (dataUrl, viewport) => set({ phase: "drafting", screenshotRaw: dataUrl, screenshotViewport: viewport, screenshotCapturedAt: Date.now() }),
  onAnnotated: (dataUrl) => set({ screenshotAnnotated: dataUrl }),

  onElementSelected: (selection) =>
    set((s) => {
      // 이미 버퍼에 담긴 요소를 재선택하면 그 편집을 작업 set으로 복원한다. 안 그러면
      // 재선택 시 inlineStyle이 {}로 비워져, 추가 편집 후 재버퍼 시 이전 편집이 소실된다.
      // iframe 지원: 다른 프레임의 동일 selector는 별개 요소 — selector+frameId 복합키.
      const buffered = s.bufferedElements.find((b) => sameElementKey(b, selection));
      if (buffered) {
        return {
          phase: "styling",
          // 토큰은 선택 요소·프레임 스코프다 — 비동기 재수집이 끝나기 전까지 직전 요소의
          // 토큰이 남아 있으면 콤보박스·CodeMirror에서 새 요소에 적용할 수 있다.
          tokens: [],
          // diff baseline(전값)은 인라인이 새어든 재캡처 specified가 아니라 버퍼 원본 snapshot을 쓴다.
          selection: {
            ...selection,
            classList: [...buffered.selectionSnapshot.classList],
            specifiedStyles: { ...buffered.selectionSnapshot.specifiedStyles },
            computedStyles: { ...buffered.selectionSnapshot.computedStyles },
            propSources: { ...(buffered.selectionSnapshot.propSources ?? {}) },
            text: buffered.selectionSnapshot.text,
          },
          styleEdits: {
            classList: [...buffered.styleEdits.classList],
            inlineStyle: { ...buffered.styleEdits.inlineStyle },
            text: buffered.styleEdits.text,
            ...(buffered.styleEdits.cssText
              ? { cssText: buffered.styleEdits.cssText }
              : {}),
          },
          beforeImage: buffered.beforeImage,
          afterImage: buffered.afterImage,
          beforeAnnotated: buffered.beforeAnnotated ?? null,
          afterAnnotated: buffered.afterAnnotated ?? null,
          captureContext: buffered.captureContext ?? null,
          // 현재 요소로 승격 — 중복 카드 방지.
          bufferedElements: s.bufferedElements.filter(
            (b) => !sameElementKey(b, selection),
          ),
          aiStylingLoading: false,
        };
      }
      return {
        phase: "styling",
        selection,
        tokens: [],
        styleEdits: {
          classList: [...selection.classList],
          inlineStyle: {},
          text: selection.text ?? "",
          cssText: null,
        },
        beforeImage: null,
        afterImage: null,
        beforeAnnotated: null,
        afterAnnotated: null,
        captureContext: null,
        aiStylingLoading: false,
      };
    }),

  updateSelectionStyles: (patch) =>
    set((s) => {
      // 늦게 도착한 stale 보강(다른 요소 선택 후)이 현재 선택 맵을 오염시키지 않게 가드.
      // 다른 프레임의 동일 selector 보강도 오염 — frameId까지 비교.
      if (!s.selection || !sameElementKey(s.selection, patch)) {
        return {};
      }
      return {
        selection: {
          ...s.selection,
          ...mergeSelectionStyles(s.selection, patch, s.styleEdits.inlineStyle),
        },
      };
    }),

  // 무효 값을 여기서 걸러내지 않는다: 폼 필드는 타이핑 중인 값을 그대로 담고 blur 때
  // finalizeValue가 정규화하므로(`abc` → `#aabbcc`), 중간 상태를 지우면 확장할 값 자체가
  // 사라진다. 브라우저는 무효 선언을 알아서 무시하고, CSS 뷰 경로는 evaluateCssDraft가
  // 커밋 전에 이미 filterValidCssDeclarations로 거른다.
  setStyleEdits: (patch) =>
    set((s) => ({
      styleEdits: {
        ...s.styleEdits,
        ...patch,
        ...(patch.inlineStyle && patch.cssText === undefined ? { cssText: null } : {}),
      },
    })),

  setTokens: (tokens) => set({ tokens }),

  setBeforeImage: (beforeImage) => set({ beforeImage }),

  setAfterImage: (afterImage) =>
    set((s) => ({
      afterImage,
      ...(keepsAnnotation(afterImage, s.afterImage)
        ? {}
        : { afterAnnotated: null }),
    })),

  setBeforeAnnotated: (beforeAnnotated) => set({ beforeAnnotated }),

  setAfterAnnotated: (afterAnnotated) => set({ afterAnnotated }),

  setCaptureContext: (captureContext) => set({ captureContext }),

  setBeforeCapturePending: (beforeCapturePending) => set({ beforeCapturePending }),

  bufferCurrentElement: (afterImage, context) =>
    set((s) => {
      const sel = s.selection;
      if (!sel) return {};
      const entry: BufferedElement = {
        selector: sel.selector,
        tagName: sel.tagName,
        frameId: sel.frameId ?? 0,
        origin: sel.origin ?? "",
        selectionSnapshot: {
          classList: [...sel.classList],
          specifiedStyles: { ...sel.specifiedStyles },
          computedStyles: { ...sel.computedStyles },
          propSources: { ...sel.propSources },
          text: sel.text,
          viewport: { ...sel.viewport },
          capturedAt: sel.capturedAt,
        },
        styleEdits: {
          classList: [...s.styleEdits.classList],
          inlineStyle: { ...s.styleEdits.inlineStyle },
          text: s.styleEdits.text,
          ...(s.styleEdits.cssText ? { cssText: s.styleEdits.cssText } : {}),
        },
        beforeImage: s.beforeImage,
        afterImage,
        beforeAnnotated: s.beforeAnnotated,
        afterAnnotated: keepsAnnotation(afterImage, s.afterImage)
          ? s.afterAnnotated
          : null,
        ...(context ? { captureContext: context } : {}),
      };
      const idx = s.bufferedElements.findIndex((b) => sameElementKey(b, sel));
      if (idx >= 0) {
        // 같은 selector 재편집: 최초 before 유지, 나머지는 최신으로 갱신.
        // captureContext는 before와 짝이므로 before와 함께 최초 값을 유지한다.
        const updated = [...s.bufferedElements];
        const prev = s.bufferedElements[idx];
        updated[idx] = {
          ...entry,
          beforeImage: prev.beforeImage,
          // 주석은 이긴 before 쪽을 따라간다. before가 같은 값이면(요소당 1회 캡처라 중복
          // 항목에선 항상 같다) drafting에서 갱신된 현재 주석이 최신이므로 그쪽이 이긴다.
          beforeAnnotated:
            prev.beforeImage === s.beforeImage
              ? s.beforeAnnotated
              : prev.beforeAnnotated ?? null,
          captureContext: prev.captureContext,
        };
        return { bufferedElements: updated };
      }
      return { bufferedElements: [...s.bufferedElements, entry] };
    }),

  patchBufferedElement: (selector, frameId, patch) =>
    set((s) => ({
      bufferedElements: s.bufferedElements.map((b) => {
        if (!sameElementKey(b, { selector, frameId })) return b;
        // "afterImage 키가 있으면"을 느슨하게(undefined 포함) 보면 { afterAnnotated } 단독
        // 패치가 자기를 지운다 — `in`으로 키 존재를 정확히 판정한 뒤 값 비교로 갈린다.
        const discard =
          "afterImage" in patch &&
          !keepsAnnotation(patch.afterImage ?? null, b.afterImage);
        return { ...b, ...patch, ...(discard ? { afterAnnotated: null } : {}) };
      }),
    })),

  removeBufferedElement: (selector, frameId) =>
    set((s) => ({
      bufferedElements: s.bufferedElements.filter(
        (b) => !sameElementKey(b, { selector, frameId }),
      ),
    })),

  confirmStyles: () =>
    set((s) => ({
      phase: settleOrphanElementPhase({ ...s, phase: "drafting" }),
      aiStylingLoading: false,
    })),
  // 현재 element 편집 초기화 + 복수 element 버퍼 비움(페이지 DOM 원복은 picker.resetAllEdits가 담당).
  resetAllStyleEdits: () =>
    set((s) => ({
      styleEdits: s.selection
        ? {
            classList: [...s.selection.classList],
            inlineStyle: {},
            text: s.selection.text ?? "",
            cssText: null,
          }
        : s.styleEdits,
      bufferedElements: [],
    })),

  // after를 버리는 액션이므로 짝인 주석도 여기서 함께 버린다. handleNext가 항상 setAfterImage를
  // 부른다는 데 기대면, 그 사이 구간에 짝 없는 주석본(수 MB)이 세션 스냅샷에 실린다.
  // before는 재캡처 경로가 없어 보존한다.
  backToStyling: () =>
    set({ phase: "styling", afterImage: null, afterAnnotated: null, aiStylingLoading: false }),

  setDraft: (draft) => { if (!elementShotWriteActive) set({ draft }); },

  confirmElementShotDraft: async () => {
    const state = get();
    if (elementShotWriteActive || state.phase !== "drafting" || !state.elementShots?.length || !state.draft || !state.target) return false;
    restoreDraftIssueFields(state);
    elementShotWriteActive = true;
    const id = state.currentIssueId ?? newId("issue");
    // Persist the retry identity before creating any durable issue or image references.
    commit({ elementShotSaving: true, currentIssueId: id });
    const base = get();
    const targetTabId = state.target.tabId;
    let savingSession = true;
    try {
      await saveEditorSession(sessionKey(targetTabId), () => get() === base ? editorSnapshot(base) : null);
      savingSession = false;
      if (get() !== base) return false;
      const logs = selectAttachedLogs(state);
      await saveElementShotDraft({
        id, status: "draft", platform: state.targetPlatform, captureMode: "screenshot",
        title: state.draft.title, draft: { ...state.draft }, createdAt: Date.now(), updatedAt: Date.now(),
        pageUrl: selectPageUrl(state), pageTitle: state.target.title, snapshot: { before: true, after: false },
        apiHostsDerived: state.apiHostsDerived, attachments: state.attachments, ...logBlobKeys(id, logs),
      }, state.elementShots, () => get() === base, async () => {
        const writes = [
          logs.networkLog ? saveNetworkLog(id, logs.networkLog) : true,
          logs.consoleLog ? saveConsoleLog(id, logs.consoleLog) : true,
          logs.actionLog ? saveActionLog(id, logs.actionLog) : true,
        ];
        if ((await Promise.all(writes)).some(ok => !ok) || get() !== base) throw new Error("Element draft save interrupted");
        for (const attachment of state.attachments) {
          const blob = await getAttachmentBlob(pendingKey(targetTabId), attachment.id)
            ?? await getAttachmentBlob(id, attachment.id);
          if (!blob || !await saveAttachmentBlob(id, attachment.id, blob)) throw new Error("Missing attachment");
        }
      });
      if (get() !== base) return false;
      savingSession = true;
      await saveEditorSession(sessionKey(targetTabId), () => get() === base ? { ...editorSnapshot(base), phase: "previewing" } : null);
      savingSession = false;
      if (get() !== base) return false;
      commit({ phase: "previewing" });
      return true;
    } catch {
      if (get() !== base && (!get().target || get().target?.tabId === state.target.tabId)) {
        const rollback = get();
        await saveEditorSession(sessionKey(targetTabId), () => get() === rollback ? editorSnapshot(rollback) : null).catch(() => {});
      }
      if (savingSession) onSessionSaveExhausted.fire();
      else onBlobSaveFailed.fire();
      return false;
    } finally {
      elementShotWriteActive = false;
      commit({ elementShotSaving: false });
    }
  },
  confirmDraft: () => {
    const state = get();
    if (state.elementShots) return false;
    const { draft, target } = state;
    if (!draft || !target) {
      set({ phase: "previewing" });
      return false;
    }
    restoreDraftIssueFields(state);
    const id = state.currentIssueId ?? newId("issue");
    // 4분기 공통 필드. saveDraft가 병합이라 키를 조건부로 빼면 직전 세션 값이 되살아나므로
    // 분기는 고유 필드만 스프레드로 얹는다 — 빼는 게 아니라 덮는 방향으로만 갈린다.
    // 반환 타입을 박아두는 건 스프레드가 saveDraft 호출부의 excess property 검사를 지나치기
    // 때문이다 — 리터럴이던 시절엔 컴파일러가 잡던 optional 필드 오타가 여기선 무음이 된다.
    const baseDraftRecord = (): Pick<
      IssueRecord,
      | "id"
      | "status"
      | "platform"
      | "title"
      | "createdAt"
      | "updatedAt"
      | "pageUrl"
      | "pageTitle"
      | "draft"
      | "apiHostsDerived"
    > => ({
      id,
      status: "draft",
      platform: state.targetPlatform,
      title: draft.title,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pageUrl: selectPageUrl(state),
      pageTitle: target.title,
      draft: { ...draft },
      apiHostsDerived: state.apiHostsDerived,
    });
    if (state.captureMode === "freeform") {
      const logs = selectAttachedLogs(state);
      useIssuesStore.getState().saveDraft({
        ...baseDraftRecord(),
        captureMode: "freeform",
        viewport: state.freeformViewport ?? undefined,
        snapshot: { before: false, after: false },
        ...logBlobKeys(id, logs),
      });
      const targetTabId = target.tabId;
      void (async () => {
        const failed = await persistAttachedLogs(id, targetTabId, logs);
        if (failed) onBlobSaveFailed.fire();
      })();
    } else if (state.captureMode === "video") {
      const logs = selectAttachedLogs(state);
      useIssuesStore.getState().saveDraft({
        ...baseDraftRecord(),
        captureMode: "video",
        viewport: state.videoViewport ?? undefined,
        videoStartedAt: state.videoStartedAt ?? undefined,
        videoEndedAt: state.videoEndedAt ?? undefined,
        snapshot: {
          before: !!state.videoThumbnail,
          after: false,
        },
        ...logBlobKeys(id, logs),
      });
      const targetTabId = target.tabId;
      void (async () => {
        let failed = false;
        if (state.videoBlob) {
          if (!await saveVideoBlob(id, state.videoBlob)) {
            useIssuesStore.getState().patchIssue(id, { captureMode: undefined });
            failed = true;
          } else {
            deleteVideoBlob(pendingKey(targetTabId)).catch(() => {});
          }
        }
        if (state.videoThumbnail) {
          if (!await saveImageBlob(id, "before", dataUrlToBlob(state.videoThumbnail))) {
            useIssuesStore.getState().patchDraftSnapshot(id, { before: false });
            failed = true;
          }
        }
        if (await persistAttachedLogs(id, targetTabId, logs)) failed = true;
        if (failed) onBlobSaveFailed.fire();
      })();
    } else if (state.captureMode === "screenshot") {
      const screenshotImage = state.screenshotAnnotated ?? state.screenshotRaw;
      const logs = selectAttachedLogs(state);
      useIssuesStore.getState().saveDraft({
        ...baseDraftRecord(),
        captureMode: "screenshot",
        // 조건부 스프레드로 키를 빼면 saveDraft 병합이 이전 selector를 살려낸다 — 항상 명시.
        selector: state.shotSelector?.selector,
        tagName: state.shotSelector?.tagName,
        viewport: state.screenshotViewport ?? undefined,
        snapshot: {
          before: !!screenshotImage,
          after: false,
        },
        ...logBlobKeys(id, logs),
      });
      const targetTabId = target.tabId;
      void (async () => {
        let failed = false;
        if (screenshotImage) {
          if (!await saveImageBlob(id, "before", dataUrlToBlob(screenshotImage))) {
            useIssuesStore.getState().patchDraftSnapshot(id, { before: false });
            failed = true;
          }
        }
        if (await persistAttachedLogs(id, targetTabId, logs)) failed = true;
        if (failed) onBlobSaveFailed.fire();
      })();
    } else {
      if (!state.selection) {
        // selection 없으면 draft 미저장 → 첨부도 issueId로 못 옮기므로 pending 정리(고아 방지).
        if (state.attachments.length) {
          deleteAttachmentBlobs(pendingKey(target.tabId)).catch(() => {});
        }
        set({ phase: "previewing" });
        return false;
      }
      // 표시·제출·저장이 한 규칙(annotated ?? raw)으로 수렴한다 — 슬롯 추가 없음.
      const beforeResolved = state.beforeAnnotated ?? state.beforeImage;
      const afterResolved = state.afterAnnotated ?? state.afterImage;
      useIssuesStore.getState().saveDraft({
        ...baseDraftRecord(),
        selector: state.selection.selector,
        tagName: state.selection.tagName,
        frameId: state.selection.frameId ?? 0,
        viewport: { ...state.selection.viewport },
        styleEdits: {
          classList: [...state.styleEdits.classList],
          inlineStyle: { ...state.styleEdits.inlineStyle },
          text: state.styleEdits.text,
        },
        snapshot: {
          before: !!beforeResolved,
          after: !!afterResolved,
        },
        selectionSnapshot: {
          classList: [...state.selection.classList],
          specifiedStyles: { ...state.selection.specifiedStyles },
          computedStyles: { ...state.selection.computedStyles },
          text: state.selection.text,
          viewport: { ...state.selection.viewport },
          capturedAt: state.selection.capturedAt,
        },
        tokensSnapshot: state.tokens.map((t) => ({
          name: t.name,
          value: t.value,
        })),
        // saveDraft가 병합이라 키를 조건부로 빼면 비워진 버퍼가 되살아난다 — 항상 실어 보낸다.
        bufferedElements:
          state.bufferedElements.length > 0
            ? state.bufferedElements.map((b) => ({
                selector: b.selector,
                tagName: b.tagName,
                frameId: b.frameId ?? 0,
                origin: b.origin ?? "",
                styleEdits: {
                  classList: [...b.styleEdits.classList],
                  inlineStyle: { ...b.styleEdits.inlineStyle },
                  text: b.styleEdits.text,
                },
                selectionSnapshot: {
                  classList: [...b.selectionSnapshot.classList],
                  specifiedStyles: { ...b.selectionSnapshot.specifiedStyles },
                  computedStyles: { ...b.selectionSnapshot.computedStyles },
                  text: b.selectionSnapshot.text,
                  viewport: { ...b.selectionSnapshot.viewport },
                  capturedAt: b.selectionSnapshot.capturedAt,
                },
                hasBefore: !!(b.beforeAnnotated ?? b.beforeImage),
                hasAfter: !!(b.afterAnnotated ?? b.afterImage),
              }))
            : undefined,
      });
      const bufferedSnapshot = state.bufferedElements;
      void (async () => {
        let failed = false;
        if (beforeResolved) {
          if (!await saveImageBlob(id, "before", dataUrlToBlob(beforeResolved))) {
            useIssuesStore.getState().patchDraftSnapshot(id, { before: false });
            failed = true;
          }
        }
        if (afterResolved) {
          if (!await saveImageBlob(id, "after", dataUrlToBlob(afterResolved))) {
            useIssuesStore.getState().patchDraftSnapshot(id, { after: false });
            failed = true;
          }
        }
        for (let i = 0; i < bufferedSnapshot.length; i++) {
          const b = bufferedSnapshot[i];
          const bBefore = b.beforeAnnotated ?? b.beforeImage;
          const bAfter = b.afterAnnotated ?? b.afterImage;
          if (bBefore && !await saveImageBlob(id, `b${i}-before`, dataUrlToBlob(bBefore))) {
            useIssuesStore.getState().patchDraftBufferedImageFlags(id, i, { hasBefore: false });
            failed = true;
          }
          if (bAfter && !await saveImageBlob(id, `b${i}-after`, dataUrlToBlob(bAfter))) {
            useIssuesStore.getState().patchDraftBufferedImageFlags(id, i, { hasAfter: false });
            failed = true;
          }
        }
        if (failed) onBlobSaveFailed.fire();
      })();
    }
    // 사용자 첨부: 토글과 무관하게 pending→issueId rekey + 메타 저장(정리는 issueId 키 기준).
    // 4개 captureMode 정상 경로 공통 — early-return(draft/selection 없음)은 첨부 무의미라 미도달.
    useIssuesStore.getState().patchIssue(id, { attachments: state.attachments });
    if (state.attachments.length && state.target) {
      const tabId = state.target.tabId;
      const metas = state.attachments;
      // confirmDraft 동시 호출 시 이전 rekey가 끝난 뒤 실행되도록 체이닝(이전 promise 손실 방지).
      const prev = attachmentRekeyInFlight;
      attachmentRekeyInFlight = prev
        .catch(() => {})
        .then(() => rekeyAttachmentBlobs(pendingKey(tabId), id, metas.map((a) => a.id)))
        .then((ok) => {
          if (!ok) onBlobSaveFailed.fire();
        });
    }
    set({ phase: "previewing", currentIssueId: id });
    return true;
  },

  backToDraft: () => set({ phase: "drafting" }),

  setIssueFields: (patch) =>
    set((s) => ({ issueFields: { ...s.issueFields, ...patch } })),

  setNetworkLog: (log) => set({ networkLog: log }),
  setAnnotationTool: (tool) => set({ annotationTool: tool }),
  setAnnotationColor: (color) => set({ annotationColor: color }),
  setAnnotationThickness: (thickness) => set({ annotationThickness: thickness }),
  setConsoleLog: (log) => set({ consoleLog: log }),
  setActionLog: (log) => set({ actionLog: log }),
  setLogsAttach: (on) => set({ logsAttach: on }),
  setReproPrefillDone: (done) => set({ reproPrefillDone: done }),
  setApiHostsDismissed: (dismissed) => set({ apiHostsDismissed: dismissed }),
  setApiHostsDerived: (derived) => set({ apiHostsDerived: derived }),
  clearNetworkLog: (tabId) => {
    if (elementShotWriteActive) return;
    set({ networkLog: null });
    if (tabId != null) {
      deleteNetworkLog(pendingKey(tabId)).catch(() => {});
      clearNetworkRecorder(tabId).catch(() => {});
    }
  },
  clearConsoleLog: (tabId) => {
    if (elementShotWriteActive) return;
    set({ consoleLog: null });
    if (tabId != null) {
      deleteConsoleLog(pendingKey(tabId)).catch(() => {});
      clearConsoleRecorder(tabId).catch(() => {});
    }
  },
  clearActionLog: (tabId) => {
    if (elementShotWriteActive) return;
    set({ actionLog: null });
    if (tabId != null) {
      deleteActionLog(pendingKey(tabId)).catch(() => {});
      // 이 경로는 logClear(네비게이션 경계)뿐 — 패널 로그를 비웠으니 MAIN도 진입 항목을 다시 싣는다.
      clearActionRecorder(tabId, { resupplyEntryNav: true }).catch(() => {});
    }
  },
  // 파일 선택 즉시 Blob을 pending:${tabId}에 저장하고 메타만 state에 둔다(임의 크기라 session 불가).
  addAttachments: async (files) => {
    if (elementShotWriteActive) return { acceptCount: 0, droppedCount: files.length };
    const tabId = get().target?.tabId;
    if (tabId == null) return { acceptCount: 0, droppedCount: 0 };
    const owner = pendingKey(tabId);
    // 하드캡 적용은 여기 단일 출처. 드롭 사유는 호출처(UI)가 result로 받아 토스트.
    const result = takeWithinLimits(
      get().attachments,
      files.map((f) => ({ size: f.size })),
    );
    const metas: UserAttachmentMeta[] = [];
    let saveFailed = false;
    for (const file of files.slice(0, result.acceptCount)) {
      const id = newId("att");
      if (await saveAttachmentBlob(owner, id, file)) {
        metas.push({
          id,
          filename: file.name,
          contentType: file.type || "application/octet-stream",
          size: file.size,
        });
      } else {
        saveFailed = true;
      }
    }
    if (metas.length) set((s) => ({ attachments: [...s.attachments, ...metas] }));
    if (saveFailed) onBlobSaveFailed.fire();
    return result;
  },
  removeAttachment: (id) => {
    if (elementShotWriteActive) return;
    const tabId = get().target?.tabId;
    const issueId = get().currentIssueId;
    set((s) => ({ attachments: s.attachments.filter((a) => a.id !== id) }));
    // blob은 confirm 전 pending:${tabId}, confirm 후 issueId 키에 있다. 어느 쪽인지
    // 모르므로 양쪽 삭제(없는 키는 no-op) — confirm 후 제거 시 issueId 고아 방지.
    if (tabId != null) deleteAttachmentBlob(pendingKey(tabId), id).catch(() => {});
    if (issueId) deleteAttachmentBlob(issueId, id).catch(() => {});
  },
  setTargetPlatform: (platform) => set({ targetPlatform: platform }),

  // 값이 실제로 바뀔 때만 notify한다 — 한 네비게이션이 onUpdated를 여러 번 발화시키므로
  // 무조건 set하면 같은 URL로 세션 스냅샷 저장이 반복 예약된다.
  setLivePageUrl: (url) => {
    if (get().livePageUrl === url) return;
    set({ livePageUrl: url });
  },

  onSubmitted: (result) => {
    // 제출이 끝나면 페이지에 남은 인라인 편집을 즉시 원복한다. 성공 화면을 닫을 때(reset →
    // phase idle)의 IssueTab 구독에 맡기면, 리포터가 그 화면을 띄운 채로 편집된 DOM 위에서
    // 다음 버그를 보게 된다. 저장 draft 재제출 경로(DraftDetailDialog)는 이미 이렇게 한다.
    const tabId = get().target?.tabId;
    if (tabId != null) void clearPicker(tabId).catch(() => {});
    set({ phase: "done", submitResult: result, elementShots: null, elementShotPick: null, beforeImage: null, afterImage: null, beforeAnnotated: null, afterAnnotated: null, captureContext: null, bufferedElements: [], screenshotRaw: null, screenshotAnnotated: null, videoBlob: null, videoThumbnail: null, networkLog: null, consoleLog: null, actionLog: null, attachments: [] });
  },

  reset: () => commit({ ...initial }),

  hydrate: (snapshot) => commit({ ...snapshot,
    elementShots: snapshot.captureMode === "screenshot" && (snapshot.elementShots || snapshot.shotSelector)
      ? resolveElementShots(snapshot) : null,
    ...(snapshot.captureMode === "screenshot" && (snapshot.elementShots || snapshot.shotSelector)
      ? { shotSelector: null, screenshotRaw: null, screenshotAnnotated: null, screenshotViewport: null, screenshotCapturedAt: null } : {}),
    elementShotPick: null,
    phase: snapshot.phase === "picking" && snapshot.elementShotPick?.kind === "append" && resolveElementShots(snapshot).length ? "drafting" : snapshot.phase,
  }),
});
});
