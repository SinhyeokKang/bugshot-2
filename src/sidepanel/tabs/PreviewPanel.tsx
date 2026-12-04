import { ElementShotMedia } from "@/sidepanel/components/ElementShotMedia";
import { elementShotImage, joinElementShotSelectors } from "@/sidepanel/lib/elementShots";
import { useEffect, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { formatTimestamp } from "@/sidepanel/lib/formatTimestamp";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n";
import { resolveBodyLocale } from "@/i18n/locales";
import {
  sectionLabelKey,
  useSettingsUiStore,
  type IssueSection,
} from "@/store/settings-ui-store";
import { bodyBlocks } from "@/sidepanel/lib/bodyBlocks";
import { useEditorStore } from "@/store/editor-store";
import { selectPageUrl } from "@/sidepanel/lib/pageUrl";
import { connectedPlatforms, useSettingsStore } from "@/store/settings-store";
import { useTabNav } from "@/sidepanel/tab-nav";
import { IntegrationsCta } from "@/sidepanel/components/IntegrationsCta";
import { IssuePreviewView } from "@/sidepanel/components/IssuePreviewView";
import { AttachmentList } from "@/sidepanel/components/AttachmentList";
import { downloadAttachment } from "@/sidepanel/lib/downloadAttachment";
import { downloadImageDataUrl, downloadVideoBlob } from "@/sidepanel/lib/downloadCapture";
import { downloadEditorBundleZip, downloadEditorLogsHtml } from "@/sidepanel/lib/buildEditorCapture";
import { LogAttachmentCards } from "@/sidepanel/components/LogAttachmentCards";
import { LogPreviewDialog } from "@/sidepanel/components/LogPreviewDialog";
import {
  PageFooter,
  PageScroll,
  PageShell,
  Section,
} from "@/sidepanel/components/Section";
import {
  StyleChangesTable,
  buildStyleDiff,
} from "@/sidepanel/components/StyleChangesTable";
import { buildIssueHtml, buildIssueMarkdown, mergeStyleElements, joinStyleSelectors, type MarkdownContext } from "@/sidepanel/lib/buildIssueMarkdown";
import { buildMarkdownContext } from "@/sidepanel/lib/buildMarkdownContext";
import { elementKey } from "@/lib/element-key";
import { filterEnvironmentRows, parseChromeVersion } from "@/sidepanel/lib/environmentRows";
import { getOsInfo } from "@/sidepanel/lib/osInfo";
import { buildNetworkLogSummary, buildConsoleLogSummary } from "@/sidepanel/lib/buildLogSummary";
import { supportsConsoleNetworkLog, supportsActionLog } from "@/sidepanel/lib/captureLogSupport";
import { resolveSectionImages } from "@/sidepanel/lib/resolveInlineImages";
import { IssueCreateModal } from "./IssueCreateModal";
import { pendingKey } from "@/lib/session-keys";


export function PreviewPanel() {
  const t = useT();
  const captureMode = useEditorStore((s) => s.captureMode);
  const selection = useEditorStore((s) => s.selection);
  const target = useEditorStore((s) => s.target);
  const pageUrl = useEditorStore(selectPageUrl);
  const styleEdits = useEditorStore((s) => s.styleEdits);
  const bufferedElements = useEditorStore((s) => s.bufferedElements);
  const tokens = useEditorStore((s) => s.tokens);
  const beforeImage = useEditorStore((s) => s.beforeImage);
  const afterImage = useEditorStore((s) => s.afterImage);
  const beforeAnnotated = useEditorStore((s) => s.beforeAnnotated);
  const afterAnnotated = useEditorStore((s) => s.afterAnnotated);
  const elementShots = useEditorStore((s) => s.elementShots);
  const screenshotAnnotated = useEditorStore((s) => s.screenshotAnnotated);
  const screenshotRaw = useEditorStore((s) => s.screenshotRaw);
  const screenshotViewport = useEditorStore((s) => s.screenshotViewport);
  const shotSelector = useEditorStore((s) => s.shotSelector);
  const screenshotCapturedAt = useEditorStore((s) => s.screenshotCapturedAt);
  const videoBlob = useEditorStore((s) => s.videoBlob);
  const videoThumbnail = useEditorStore((s) => s.videoThumbnail);
  const videoViewport = useEditorStore((s) => s.videoViewport);
  const videoCapturedAt = useEditorStore((s) => s.videoCapturedAt);
  const freeformViewport = useEditorStore((s) => s.freeformViewport);
  const freeformCapturedAt = useEditorStore((s) => s.freeformCapturedAt);
  const draft = useEditorStore((s) => s.draft);
  const networkLog = useEditorStore((s) => s.networkLog);
  const consoleLog = useEditorStore((s) => s.consoleLog);
  const actionLog = useEditorStore((s) => s.actionLog);
  const logsAttach = useEditorStore((s) => s.logsAttach);
  const backToDraft = useEditorStore((s) => s.backToDraft);
  const reset = useEditorStore((s) => s.reset);
  const attachments = useEditorStore((s) => s.attachments);
  const currentIssueId = useEditorStore((s) => s.currentIssueId);
  const issueSections = useSettingsUiStore((s) => s.issueSections);
  const attachmentsEnabled = useSettingsUiStore((s) => s.attachmentsEnabled);
  // 미리보기 화면은 종전대로 화면 언어로 그린다 — 이 값이 가는 곳은 복사·제출 본문뿐이다.
  const bodyLocale = useSettingsUiStore((s) => resolveBodyLocale(s.bodyLocale, s.locale));
  const accounts = useSettingsStore((s) => s.accounts);
  const navTo = useTabNav();
  const noPlatformConnected = connectedPlatforms(accounts).length === 0;
  const isElementMode = captureMode === "element";
  const isVideoMode = captureMode === "video";
  const isFreeformMode = captureMode === "freeform";
  const screenshotImage = screenshotAnnotated ?? screenshotRaw;

  const diffs = useMemo(
    () => (selection ? buildStyleDiff(selection, styleEdits) : []),
    [selection, styleEdits],
  );

  const styleElements = useMemo(
    () =>
      selection
        ? mergeStyleElements(bufferedElements, {
            selection,
            styleEdits,
            before: beforeImage,
            after: afterImage,
            beforeAnnotated,
            afterAnnotated,
          })
        : [],
    [selection, styleEdits, bufferedElements, beforeImage, afterImage, beforeAnnotated, afterAnnotated],
  );

  const [logDialogOpen, setLogDialogOpen] = useState(false);

  // 본문 inline 이미지를 dataURL로 미리 resolve(IssuePreviewView는 blob-db 미접근).
  const [resolvedSections, setResolvedSections] = useState<Record<string, string>>(
    draft?.sections ?? {},
  );
  useEffect(() => {
    if (!draft) return;
    let cancelled = false;
    (async () => {
      const out = await resolveSectionImages(draft.sections, issueSections);
      if (!cancelled) setResolvedSections(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [draft, issueSections]);

  const os = getOsInfo();
  const browser = parseChromeVersion(navigator.userAgent);

  if (!draft) return null;
  if (isElementMode && !selection) return null;

  const attachedNetwork = logsAttach && networkLog && networkLog.captured > 0 ? networkLog : null;
  const attachedConsole = logsAttach && consoleLog && consoleLog.captured > 0 ? consoleLog : null;
  const attachedAction = supportsActionLog(captureMode) && logsAttach && actionLog && actionLog.captured > 0 ? actionLog : null;
  const showLogCards = supportsConsoleNetworkLog(captureMode) && (attachedNetwork !== null || attachedConsole !== null || attachedAction !== null);

  const envRows: { label: string; value: string }[] = [
    ...(os ? [{ label: "OS", value: os }] : []),
    ...(browser ? [{ label: "Browser", value: browser }] : []),
    { label: "Page", value: pageUrl || "-" },
  ];
  if (isElementMode && selection) {
    envRows.push({ label: "DOM", value: joinStyleSelectors(styleElements, selection.selector) });
    envRows.push({ label: "Viewport", value: `${selection.viewport.width}×${selection.viewport.height}` });
    envRows.push({ label: "Captured", value: formatTimestamp(selection.capturedAt) });
  } else {
    // 요소 캡처(element-shot)는 captureMode="screenshot"이라 위 element 분기로 안 들어온다 —
    // shotSelector가 있으면 DOM 행을 넣어 drafting·제출 본문과 동일하게 표시한다.
    if (elementShots || shotSelector) {
      envRows.push({ label: "DOM", value: elementShots ? joinElementShotSelectors(elementShots) : shotSelector!.selector });
    }
    const vp = isVideoMode ? videoViewport : isFreeformMode ? freeformViewport : elementShots?.[0]?.viewport ?? screenshotViewport;
    const cap = isVideoMode ? videoCapturedAt : isFreeformMode ? freeformCapturedAt : elementShots?.[0]?.capturedAt ?? screenshotCapturedAt;
    if (vp) envRows.push({ label: "Viewport", value: `${vp.width}×${vp.height}` });
    if (cap) envRows.push({ label: "Captured", value: formatTimestamp(cap) });
  }
  envRows.push(...filterEnvironmentRows(draft.environment ?? []));

  // 순서용 id 목록은 media를 포함하고(슬롯 위치), 표시 섹션 목록에서는 제외한다.
  const layoutSectionIds = bodyBlocks(issueSections).map((b) =>
    b.kind === "meta" ? "media" : b.section.id,
  );
  const previewSections = issueSections
    .filter(
      (s): s is IssueSection & { renderAs: "paragraph" | "orderedList" } =>
        s.enabled && s.renderAs !== "meta",
    )
    .map((s) => ({
      id: s.id,
      label: s.labelOverride?.trim() || t(sectionLabelKey(s.id)),
      renderAs: s.renderAs,
      value: resolvedSections[s.id] ?? "",
    }));

  const mediaBlock = isFreeformMode ? null : isVideoMode ? (
    <Section
      testId="preview-media-block"
      title={t("section.media")}
      action={
        videoBlob ? (
          <Button
            size="icon"
            variant="outline"
            className="h-8 w-8 shrink-0"
            title={t("common.download")}
            aria-label={t("common.download")}
            data-testid="download-media"
            onClick={() => downloadVideoBlob(videoBlob)}
          >
            <Download />
          </Button>
        ) : undefined
      }
    >
      <PreviewVideo blob={videoBlob} thumbnail={videoThumbnail} />
    </Section>
  ) : isElementMode ? (
    styleElements.map((el) => (
      <Section
        key={elementKey(el)}
        testId="preview-media-block"
        title={`${t("section.styleChanges")} (${el.selector})`}
      >
        {/* 핸들러는 넘기지 않는다(읽기 전용) — annotated만 넘겨야 미리보기와 제출물이 안 갈린다. */}
        <StyleChangesTable
          beforeImage={el.beforeImage ?? null}
          afterImage={el.afterImage ?? null}
          beforeAnnotated={el.beforeAnnotated}
          afterAnnotated={el.afterAnnotated}
          diffs={el.diffs}
        />
      </Section>
    ))
  ) : (
    <Section
      testId="preview-media-block"
      title={t("section.media")}
      action={
        !elementShots && screenshotImage ? (
          <Button
            size="icon"
            variant="outline"
            className="h-8 w-8 shrink-0"
            title={t("common.download")}
            aria-label={t("common.download")}
            data-testid="download-media"
            onClick={() => downloadImageDataUrl(screenshotImage)}
          >
            <Download />
          </Button>
        ) : undefined
      }
    >
      {elementShots ? <ElementShotMedia items={elementShots.map(shot => ({ id: shot.id, url: elementShotImage(shot) }))} /> : screenshotImage ? (
        <div className="aspect-video w-full overflow-hidden rounded-lg border bg-muted/70">
          <img
            src={screenshotImage}
            alt={t("alt.capturedImage")}
            className="h-full w-full object-contain"
          />
        </div>
      ) : null}
    </Section>
  );

  const logCardsBlock = showLogCards ? (
    <Section
      title={t("section.logs")}
      action={
        <Button
          size="icon"
          variant="outline"
          className="h-8 w-8 shrink-0"
          title={t("common.download")}
          aria-label={t("common.download")}
          data-testid="download-logs"
          onClick={() => void downloadEditorLogsHtml()}
        >
          <Download />
        </Button>
      }
    >
      <LogAttachmentCards
        networkLog={attachedNetwork}
        consoleLog={attachedConsole}
        actionLog={attachedAction}
        logsAttach={logsAttach}
        onClick={() => { (document.activeElement as HTMLElement)?.blur?.(); setLogDialogOpen(true); }}
        readOnly
      />
    </Section>
  ) : null;

  const attachmentsBlock = attachmentsEnabled && attachments.length > 0 ? (
    <Section title={t("section.attachments")}>
      <AttachmentList
        attachments={attachments}
        onDownload={(m) =>
          void downloadAttachment(
            // tabId·currentIssueId 둘 다 없으면 존재할 수 없는 키가 되고, downloadAttachment가
            // 조회 실패로 끝난다(구현 전 `pending:undefined`와 결과 동일).
            currentIssueId ?? pendingKey(target?.tabId ?? ""),
            m,
            target?.tabId != null ? pendingKey(target.tabId) : undefined,
          )
        }
      />
    </Section>
  ) : null;

  const buildForCopy = async (): Promise<{ md: string; html: string }> => {
    // 복사본은 인라인 이미지를 data: URI로 해소하지 않는다 — 그 URI 하나가 Notion·Slack·Jira의
    // 붙여넣기를 통째로 거부시켜 본문까지 유실된다(크기 무관, 실측 확인). 치환은 빌더 진입점이
    // 본문 언어로 처리하므로 여기선 원본 sections를 그대로 넘긴다. IDB 왕복이 사라져 클릭
    // gesture window도 넓어진다.
    const resolved = draft.sections;
    let ctx: MarkdownContext;
    if (isFreeformMode) {
      ctx = buildMarkdownContext({
        bodyLocale,
        captureMode: "freeform",
        title: draft.title,
        resolvedSections: resolved,
        sectionConfig: issueSections,
        os,
        browser,
        url: pageUrl,
        environment: draft.environment ?? [],
        viewport: useEditorStore.getState().freeformViewport,
        capturedAt: useEditorStore.getState().freeformCapturedAt ?? Date.now(),
        networkLogSummary: attachedNetwork ? buildNetworkLogSummary(attachedNetwork) : undefined,
        consoleLogSummary: attachedConsole ? buildConsoleLogSummary(attachedConsole) : undefined,
        actionLogCaptured: attachedAction ? attachedAction.captured : undefined,
      });
    } else if (isVideoMode) {
      ctx = buildMarkdownContext({
        bodyLocale,
        captureMode: "video",
        title: draft.title,
        resolvedSections: resolved,
        sectionConfig: issueSections,
        os,
        browser,
        url: pageUrl,
        environment: draft.environment ?? [],
        viewport: videoViewport ?? { width: 0, height: 0 },
        capturedAt: videoCapturedAt ?? Date.now(),
        networkLogSummary: attachedNetwork ? buildNetworkLogSummary(attachedNetwork) : undefined,
        consoleLogSummary: attachedConsole ? buildConsoleLogSummary(attachedConsole) : undefined,
        actionLogCaptured: attachedAction ? attachedAction.captured : undefined,
      });
    } else if (isElementMode && selection) {
      ctx = buildMarkdownContext({
        bodyLocale,
        captureMode: "element",
        title: draft.title,
        resolvedSections: resolved,
        sectionConfig: issueSections,
        os,
        browser,
        url: pageUrl,
        environment: draft.environment ?? [],
        selection: {
          selector: selection.selector,
          tagName: selection.tagName,
          classList: selection.classList,
          specifiedStyles: selection.specifiedStyles,
          viewport: selection.viewport,
          capturedAt: selection.capturedAt,
        },
        styleEditsClassList: styleEdits.classList,
        tokens,
        diffs,
        bufferedElements,
        mergeCurrent: { selection, styleEdits },
      });
    } else if (captureMode === "screenshot") {
      ctx = buildMarkdownContext({
        bodyLocale,
        captureMode: "screenshot",
        title: draft.title,
        resolvedSections: resolved,
        sectionConfig: issueSections,
        os,
        browser,
        url: pageUrl,
        environment: draft.environment ?? [],
        viewport: elementShots?.[0]?.viewport ?? screenshotViewport ?? { width: 0, height: 0 },
        capturedAt: elementShots?.[0]?.capturedAt ?? screenshotCapturedAt ?? Date.now(),
        selector: elementShots ? joinElementShotSelectors(elementShots) : shotSelector?.selector,
        tagName: elementShots?.[0]?.tagName ?? shotSelector?.tagName,
        networkLogSummary: attachedNetwork ? buildNetworkLogSummary(attachedNetwork) : undefined,
        consoleLogSummary: attachedConsole ? buildConsoleLogSummary(attachedConsole) : undefined,
        actionLogCaptured: attachedAction ? attachedAction.captured : undefined,
      });
    } else {
      // CaptureMode 4값을 위 분기가 소진하고, element+selection 부재는 :132가 언마운트한다 —
      // 도달 불가 방어. 조용히 resolve하면 호출부가 "복사됨"으로 뒤집힌다.
      throw new Error("unsupported capture mode");
    }
    const copyCtx: MarkdownContext = { ...ctx, forClipboard: true };
    return { md: buildIssueMarkdown(copyCtx), html: buildIssueHtml(copyCtx) };
  };

  // write를 클릭 시점에 동기로 걸고 조립은 promise로 넘긴다 — 조립이 await를 하게 되면 그 사이
  // 창 포커스가 빠져 clipboard.write의 hasFocus() 검사가 무음 실패한다. 지금 buildForCopy는
  // await가 없지만(인라인 이미지 치환이 동기라 IDB 왕복이 사라졌다) 이 구조는 유지한다 —
  // 조립에 await가 다시 생기면 그때 실패가 무음으로 돌아온다.
  // 두 flavor는 하나의 공유 promise에서 파생시킨다 — 따로 만들면 조립이 2회다.
  const handleCopyMarkdown = () => {
    const built = buildForCopy();
    const fallback = () => built.then((b) => navigator.clipboard.writeText(b.md));
    // 생성자·write 부재는 동기 throw라 .catch에 안 걸린다 — 기존 try 블록과 같은 폭으로 감싼다.
    try {
      return navigator.clipboard
        .write([
          new ClipboardItem({
            "text/plain": built.then((b) => new Blob([b.md], { type: "text/plain" })),
            "text/html": built.then((b) => new Blob([b.html], { type: "text/html" })),
          }),
        ])
        .catch(fallback);
    } catch {
      return fallback();
    }
  };

  return (
    <PageShell>
      <PageScroll>
        <IssuePreviewView
          title={draft.title}
          envRows={envRows}
          sections={previewSections}
          labels={{
            untitled: t("common.untitled"),
            copyMarkdown: t("preview.copyMarkdown"),
            copied: t("preview.copied"),
            emptyValue: t("common.empty"),
            envTitle: t("section.env"),
            code: {
              expand: (lines) => t("codeBlock.expand", { count: lines }),
              collapse: t("codeBlock.collapse"),
              copy: t("codeBlock.copy"),
              copied: t("codeBlock.copied"),
            },
          }}
          onCopy={handleCopyMarkdown}
          media={mediaBlock}
          logCards={logCardsBlock}
          attachments={attachmentsBlock}
          layoutSectionIds={layoutSectionIds}
        />
      </PageScroll>
      {noPlatformConnected && (
        <IntegrationsCta onNavigate={() => navTo("integrations")} />
      )}
      <PageFooter>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="outline"
            onClick={() => reset()}
          >
            {t("preview.newIssue")}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              data-testid="back-to-draft"
              onClick={() => backToDraft()}
            >
              {t("common.back")}
            </Button>
            <Button
              variant="outline"
              data-testid="download-bundle-zip"
              onClick={() => void downloadEditorBundleZip()}
            >
              <Download />
              {t("preview.downloadZip")}
            </Button>
            <IssueCreateModal />
          </div>
        </div>
      </PageFooter>
      <LogPreviewDialog
        open={logDialogOpen}
        onOpenChange={setLogDialogOpen}
        networkLog={attachedNetwork}
        consoleLog={attachedConsole}
        actionLog={attachedAction}
      />
    </PageShell>
  );
}

function PreviewVideo({ blob, thumbnail }: { blob: Blob | null; thumbnail: string | null }) {
  const t = useT();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!blob) {
      setSrc(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  if (src)
    return (
      <div className="aspect-video w-full overflow-hidden rounded-lg border bg-black">
        <video src={src} controls className="h-full w-full object-contain" />
      </div>
    );
  if (thumbnail)
    return (
      <div className="aspect-video w-full overflow-hidden rounded-lg border bg-black">
        <img src={thumbnail} alt={t("alt.recordingThumbnail")} className="h-full w-full object-contain" />
      </div>
    );
  return null;
}
