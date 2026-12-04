import { elementShotImage, joinElementShotSelectors } from "./elementShots";
import { useEditorStore, whenAttachmentBlobsReady, type EditorState } from "@/store/editor-store";
import { useSettingsUiStore } from "@/store/settings-ui-store";
import { resolveBodyLocale } from "@/i18n/locales";
import { buildStyleDiff } from "@/sidepanel/components/StyleChangesTable";
import { buildIssueMarkdown, mergeStyleElements, type MarkdownContext } from "./buildIssueMarkdown";
import { buildNetworkLogSummary, buildConsoleLogSummary } from "./buildLogSummary";
import { supportsActionLog } from "./captureLogSupport";
import { environmentForSubmit } from "./apiHostRow";
import { deriveContextEnvRows } from "./buildReportData";
import { selectPageUrl } from "./pageUrl";
import { parseChromeVersion } from "./environmentRows";
import { getOsInfo } from "./osInfo";
import {
  buildCaptureFiles,
  type BuildCaptureFilesInput,
} from "./buildCaptureFiles";
import { triggerDownload } from "./downloadCapture";
import { dataUrlToBlob, getAttachmentBlob } from "@/store/blob-db";
import type { UserAttachmentMeta } from "@/types/attachment";
import { buildZipArchive, captureFilesToZipEntries } from "./zipBundle";

// 이슈 제출(IssueCreateModal)과 패널 로그 다운로드가 동일한 logs.html을 만들도록 ctx·캡처 입력을
// 단일 출처로 둔다. editor/settings store에서 직접 읽는다(제출 다이얼로그가 쓰던 buildCtx 이관).
export function buildEditorMarkdownContext(s: EditorState = useEditorStore.getState()): MarkdownContext | null {
  const settings = useSettingsUiStore.getState();
  const sectionConfig = settings.issueSections;
  const {
    captureMode,
    draft,
    target,
    networkLog,
    consoleLog,
    actionLog,
    logsAttach,
  } = s;
  if (!draft || !target) return null;

  const os = getOsInfo();
  const browser = parseChromeVersion(navigator.userAgent);
  const hasNetworkLog = logsAttach && !!networkLog && networkLog.captured > 0;
  const hasConsoleLog = logsAttach && !!consoleLog && consoleLog.captured > 0;
  // 본문 요약엔 캡처 건수만 노출(엔트리는 logs.html).
  const hasActionLog = supportsActionLog(captureMode) && logsAttach && !!actionLog && actionLog.captured > 0;
  // 로그 요약은 console/network 지원 모드(screenshot/video/freeform)에만 붙는다 — element 분기는 제외(원본 buildCtx와 동일).
  const logSummaries = {
    networkLogSummary: hasNetworkLog ? buildNetworkLogSummary(networkLog!) : undefined,
    consoleLogSummary: hasConsoleLog ? buildConsoleLogSummary(consoleLog!) : undefined,
    actionLogCaptured: hasActionLog ? actionLog!.captured : undefined,
  };
  const common = {
    // "auto"는 여기서 화면 언어로 해석한다 — ctx에 실려 나가면 해석 지점이 생산지마다 갈린다.
    bodyLocale: resolveBodyLocale(settings.bodyLocale, settings.locale),
    os,
    browser,
    title: draft.title,
    sections: draft.sections,
    sectionConfig,
    url: selectPageUrl(s),
    environment: environmentForSubmit({
      captureMode,
      logsAttach,
      rows: draft.environment,
      lastDerived: s.apiHostsDerived,
    }),
  };

  if (captureMode === "freeform") {
    return {
      ...common,
      ...logSummaries,
      captureMode: "freeform",
      selector: "",
      tagName: "",
      classListBefore: [],
      classListAfter: [],
      specifiedStyles: {},
      tokens: [],
      viewport: s.freeformViewport,
      capturedAt: s.freeformCapturedAt ?? Date.now(),
      diffs: [],
    };
  }
  if (captureMode === "video") {
    return {
      ...common,
      ...logSummaries,
      captureMode: "video",
      selector: "",
      tagName: "",
      classListBefore: [],
      classListAfter: [],
      specifiedStyles: {},
      tokens: [],
      viewport: s.videoViewport ?? { width: 0, height: 0 },
      capturedAt: s.videoCapturedAt ?? Date.now(),
      diffs: [],
    };
  }
  if (captureMode === "screenshot") {
    return {
      ...common,
      ...logSummaries,
      captureMode: "screenshot",
      selector: s.elementShots ? joinElementShotSelectors(s.elementShots) : s.shotSelector?.selector ?? "",
      tagName: s.elementShots?.[0]?.tagName ?? s.shotSelector?.tagName ?? "",
      classListBefore: [],
      classListAfter: [],
      specifiedStyles: {},
      tokens: [],
      viewport: s.elementShots?.[0]?.viewport ?? s.screenshotViewport ?? { width: 0, height: 0 },
      capturedAt: s.elementShots?.[0]?.capturedAt ?? s.screenshotCapturedAt ?? Date.now(),
      diffs: [],
    };
  }
  // element
  const { selection, styleEdits, bufferedElements, beforeImage, afterImage, tokens } = s;
  if (!selection) return null;
  const styleElements = mergeStyleElements(bufferedElements, {
    selection,
    styleEdits,
    before: beforeImage,
    after: afterImage,
    beforeAnnotated: s.beforeAnnotated,
    afterAnnotated: s.afterAnnotated,
  });
  return {
    ...common,
    captureMode: "element",
    selector: selection.selector,
    tagName: selection.tagName,
    classListBefore: selection.classList,
    classListAfter: styleEdits.classList,
    specifiedStyles: selection.specifiedStyles,
    tokens: tokens.map((tk) => ({ name: tk.name, value: tk.value })),
    viewport: selection.viewport,
    capturedAt: selection.capturedAt,
    diffs: buildStyleDiff(selection, styleEdits),
    styleElements,
  };
}

// buildCaptureFiles 입력 중 userAttachments를 제외한 부분(logs.html은 userAttachments와 무관) —
// 제출 첨부와 동일한 logs.html을 보장하는 단일 출처. IssueCreateModal은 여기에 userAttachments만 더한다.
export function buildEditorLogsCaptureInput(ctx: MarkdownContext, s: EditorState = useEditorStore.getState()): BuildCaptureFilesInput {
  const sectionConfig = useSettingsUiStore.getState().issueSections;
  const {
    captureMode,
    draft,
    videoBlob,
    screenshotAnnotated,
    screenshotRaw,
    videoStartedAt,
    videoEndedAt,
    videoThumbnail,
    networkLog,
    consoleLog,
    actionLog,
    logsAttach,
  } = s;
  const hasNet = logsAttach && !!networkLog && networkLog.captured > 0;
  const hasCon = logsAttach && !!consoleLog && consoleLog.captured > 0;
  // 현행 비대칭 유지(동작 불변): 이 함수의 action 게이트엔 supportsActionLog 모드 가드가 없다.
  const hasAct = logsAttach && !!actionLog && actionLog.captured > 0;
  const isElement = captureMode === "element";
  const styleElements = ctx.styleElements ?? [];
  return {
    captureMode,
    videoBlob,
    elementShotImages: captureMode === "screenshot" ? s.elementShots?.map(elementShotImage) : undefined,
    screenshotImage: captureMode === "screenshot" ? (screenshotAnnotated ?? screenshotRaw) : null,
    // 접는 지점은 소비처다 — 제출 파일(before-{i}.webp)이 주석본이 되는 곳이 여기.
    beforeImages: isElement
      ? styleElements.map((e) => e.beforeAnnotated ?? e.beforeImage ?? null)
      : undefined,
    afterImages: isElement
      ? styleElements.map((e) => e.afterAnnotated ?? e.afterImage ?? null)
      : undefined,
    networkLog: hasNet ? networkLog : null,
    consoleLog: hasCon ? consoleLog : null,
    actionLog: hasAct ? actionLog : null,
    videoStartedAt: videoStartedAt ?? undefined,
    videoEndedAt: videoEndedAt ?? undefined,
    videoThumbnail,
    // ctx에서 그대로 가져온다 — 재파생하면 handleSubmit의 await 구간에 탭이 이동했을 때
    // 본문 Page와 logs.html 메타가 갈린다. 이 함수가 ctx를 받는 이유가 그것이다.
    pageUrl: ctx.url,
    issueTitle: draft?.title?.trim() || undefined,
    report: draft
      ? {
          title: draft.title,
          sections: draft.sections,
          sectionConfig,
          envRows: deriveContextEnvRows(ctx),
          markdownContext: ctx,
        }
      : null,
  };
}

// 로그 섹션 다운로드 = 이슈 첨부 logs.html과 동일 빌드(영상/이미지 임베드 + report 포함).
// 첨부할 로그가 없으면 false.
export async function downloadEditorLogsHtml(): Promise<boolean> {
  const ctx = buildEditorMarkdownContext();
  if (!ctx) return false;
  const files = await buildCaptureFiles(buildEditorLogsCaptureInput(ctx));
  const logs = files.logs[0];
  if (!logs) return false;
  // logs.dataUrl은 data:text/html;base64,... — blob으로 풀어 다운로드(blob URL이라 download 이벤트 안정).
  triggerDownload(dataUrlToBlob(logs.dataUrl), logs.filename);
  return true;
}

// 이슈 등록 없이 수집 데이터 전체(영상·이미지·로그·첨부·본문)를 ZIP 한 개로 내려받는다.
// 전부 로컬 Blob 조립이고 외부 전송은 없다(Jira 제출 경로와 독립).
export async function downloadEditorBundleZip(): Promise<boolean> {
  const state = useEditorStore.getState();
  const ctx = buildEditorMarkdownContext(state);
  if (!ctx) return false;
  await whenAttachmentBlobsReady();
  const userAttachments = await loadEditorUserAttachments(state);
  const files = await buildCaptureFiles({
    ...buildEditorLogsCaptureInput(ctx, state),
    userAttachments,
  });
  const zip = await buildZipArchive(captureFilesToZipEntries(files, buildIssueMarkdown(ctx)));
  triggerDownload(zip, bundleZipFilename(new Date()));
  return true;
}

// 제출 경로와 같은 조건(토글 ON + issueId 확정)에서만 사용자 첨부를 싣는다. 빠진 Blob은 건너뛴다.
async function loadEditorUserAttachments(
  state: EditorState,
): Promise<{ meta: UserAttachmentMeta; blob: Blob }[] | undefined> {
  const issueId = state.currentIssueId;
  if (!useSettingsUiStore.getState().attachmentsEnabled || !issueId || !state.attachments.length) {
    return undefined;
  }
  const loaded = await Promise.all(
    state.attachments.map(async (meta) => {
      const blob = await getAttachmentBlob(issueId, meta.id);
      return blob ? { meta, blob } : null;
    }),
  );
  return loaded.filter((x): x is { meta: UserAttachmentMeta; blob: Blob } => x !== null);
}

export function bundleZipFilename(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `bugshot-${date}-${time}.zip`;
}
