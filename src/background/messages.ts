import { jiraDefaultProjectKey } from "@/lib/jira-build-policy";
import { createAuthCandidate } from "./lib/authContext";
import type { JiraCandidateProfile } from "@/types/messages";
import { safeAttachmentFailure } from "@/lib/attachment-failure";
import { inConnectLane } from "./lib/connectLane";
import { getLocale, t, withLocale } from "@/i18n";
import { resolveBodyLocale, type LocaleMode } from "@/i18n/locales";
import type { PlatformId } from "@/types/platform";
import { dataUrlToBlob } from "@/store/blob-db";
import { IMAGE_PLACEHOLDER, VIDEO_PLACEHOLDER, parseInlinePlaceholder, parseShotPlaceholder } from "@/lib/adf-sentinels";
import { adfMediaNode, adfMediaSingle, adfVideoMediaSingle, type MediaSource } from "./lib/adf-media";
import { injectLogsLink } from "./lib/adf-logs-link";
import { injectSnapshotRows } from "./injectSnapshotRows";
import { captureOwnedTab, captureThrottle } from "./capture-throttle";
import { isFetchableSheetUrl } from "@/lib/ssrf-guard";
import type { JiraAdfDoc, JiraAuth } from "@/types/jira";
import type { GithubAuth } from "@/types/github";
import type { AsanaUploadFileResult, BgRequest, UploadFileResult } from "@/types/messages";
import {
  createIssue,
  createIssueLink,
  getIssueStatus,
  getIssueTypes,
  getMyself,
  getPriorities,
  getRequiredFields,
  getSprint,
  getSprintFieldMeta,
  getTransitions as getJiraTransitions,
  getUsersByAccountIds,
  listSprints,
  searchEpics,
  searchProjects,
  searchUsers,
  transitionIssue as jiraTransitionIssue,
  getMediaFileId,
  getIssueAttachments as getJiraIssueAttachments,
  updateIssueDescription,
  uploadAttachment,
  ensureFreshAuth,
  resolveCloudId,
  jiraFetch,
} from "./jira-api";
import {
  createIssue as createGithubIssue,
  getIssueStatus as getGithubIssueStatus,
  getIssueBody as getGithubIssueBody,
  updateIssueBody as updateGithubIssueBody,
  updateIssueState as updateGithubIssueState,
  githubFetch,
  getMyself as githubGetMyself,
  getRepoAssignees,
  getRepoLabels,
  searchRepos,
} from "./github-api";
import { uploadGithubFiles } from "./github-upload";
import {
  createAttachment as createLinearAttachment,
  createIssue as createLinearIssue,
  getIssueStatus as getLinearIssueStatus,
  getIssueAttachments as getLinearIssueAttachments,
  getLabels as getLinearLabels,
  getMembers as getLinearMembers,
  getMyself as linearGetMyself,
  getProjects as getLinearProjects,
  getTeams as getLinearTeams,
  getWorkflowStates as getLinearWorkflowStates,
  updateIssueState as updateLinearIssueState,
  updateIssueDescription as updateLinearIssueDescription,
  uploadFileToLinear,
} from "./linear-api";
import {
  createIssue as createGitlabIssue,
  getIssueStatus as getGitlabIssueStatus,
  getIssueDescription as getGitlabIssueDescription,
  getMyself as gitlabGetMyself,
  getProjectLabels,
  getProjectMembers,
  searchProjects as searchGitlabProjects,
  updateIssueState as updateGitlabIssueState,
  updateIssueDescription as updateGitlabIssueDescription,
  uploadFile as uploadGitlabFile,
} from "./gitlab-api";
import {
  createTask as createAsanaTask,
  getMyself as asanaGetMyself,
  getTaskStatus as getAsanaTaskStatus,
  getTaskAttachments as getAsanaTaskAttachments,
  getWorkspaces as getAsanaWorkspaces,
  searchProjects as searchAsanaProjects,
  searchUsers as searchAsanaUsers,
  setTaskCompleted as setAsanaTaskCompleted,
  updateTaskNotes as updateAsanaTaskNotes,
  uploadAttachment as uploadAsanaAttachment,
} from "./asana-api";
import {
  createTask as createClickupTask,
  getLists as getClickupLists,
  getMembers as getClickupMembers,
  getMyself as clickupGetMyself,
  getSpaces as getClickupSpaces,
  getTaskStatus as getClickupTaskStatus,
  getTaskAttachments as getClickupTaskAttachments,
  getTeams as getClickupTeams,
  setTaskCompleted as setClickupTaskCompleted,
  updateTaskMarkdown as updateClickupTaskMarkdown,
  uploadAttachment as uploadClickupAttachment,
} from "./clickup-api";
import { startOAuthFlow } from "./oauth";
import { OAUTH_CONFIG, isConfigured } from "./oauth/config";
import { startGithubOAuth } from "./github-oauth";
import { startLinearOAuth } from "./linear-oauth";
import { startNotionOAuth } from "./notion-oauth";
import { startGitlabOAuth } from "./gitlab-oauth";
import { startAsanaOAuth } from "./asana-oauth";
import { startClickupOAuth } from "./clickup-oauth";
import {
  getPermalink as slackGetPermalink,
  listChannels as slackListChannels,
  listMembers as slackListMembers,
  postMessage as slackPostMessage,
  requestFileUpload as slackRequestFileUpload,
  sendFileUpload as slackSendFileUpload,
  completeFileUploads as slackCompleteFileUploads,
  slackCompleteOutcome,
} from "./slack-api";
import { resolveAccountIdentity } from "./account-identity";
import { startSlackOAuth } from "./slack-oauth";
import { submitWebhook, testWebhook } from "./webhook-api";
import { captureEvent } from "./analytics";
import { trackConnect } from "./connect-tracking";
import {
  createPage as createNotionPage,
  getDatabaseSchema as getNotionDatabaseSchema,
  getMyself as notionGetMyself,
  getPageStatus as getNotionPageStatus,
  listUsers as listNotionUsers,
  searchDatabases as searchNotionDatabases,
  updatePageStatus as updateNotionPageStatus,
  uploadFile as uploadNotionFile,
  getBlockChildren as getNotionBlockChildren,
  appendBlockChildren as appendNotionBlockChildren,
  deleteBlock as deleteNotionBlock,
  getFileUpload as getNotionFileUpload,
} from "./notion-api";
import {
  readStoredAuth,
  readStoredGithubAuth,
  readStoredLinearAuth,
  readStoredNotionAuth,
  readStoredGitlabAuth,
  readStoredAsanaAuth,
  readStoredClickupAuth,
  readStoredSlackAuth,
} from "@/lib/settings-storage";
import type { LinearAuth } from "@/types/linear";
import type { NotionAuth } from "@/types/notion";
import type { GitlabAuth } from "@/types/gitlab";
import type { AsanaAuth } from "@/types/asana";
import type { ClickupAuth } from "@/types/clickup";
import type { SlackAuth, SlackCompleteResult } from "@/types/slack";
import { inlineUploadFilename } from "@/lib/inline-ref";

async function loadAuth(): Promise<JiraAuth> {
  const auth = await readStoredAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.jira") }));
  return auth;
}

async function loadGithubAuth(): Promise<GithubAuth> {
  const auth = await readStoredGithubAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.github") }));
  return auth;
}

async function loadLinearAuth(): Promise<LinearAuth> {
  const auth = await readStoredLinearAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.linear") }));
  return auth;
}

async function loadNotionAuth(): Promise<NotionAuth> {
  const auth = await readStoredNotionAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.notion") }));
  return auth;
}

async function loadGitlabAuth(): Promise<GitlabAuth> {
  const auth = await readStoredGitlabAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.gitlab") }));
  return auth;
}

async function loadAsanaAuth(): Promise<AsanaAuth> {
  const auth = await readStoredAsanaAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.asana") }));
  return auth;
}

async function loadClickupAuth(): Promise<ClickupAuth> {
  const auth = await readStoredClickupAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.clickup") }));
  return auth;
}

async function loadSlackAuth(): Promise<SlackAuth> {
  const auth = await readStoredSlackAuth();
  if (!auth) throw new Error(t("platform.notConnected.title", { platform: t("platform.tab.slack") }));
  return auth;
}

// jira만 무접두("oauth.available"), 나머지는 "{platform}.oauth.available".
const OAUTH_AVAILABLE_PLATFORM = {
  "oauth.available": "jira",
  "github.oauth.available": "github",
  "linear.oauth.available": "linear",
  "notion.oauth.available": "notion",
  "gitlab.oauth.available": "gitlab",
  "asana.oauth.available": "asana",
  "clickup.oauth.available": "clickup",
  "slack.oauth.available": "slack",
} as const satisfies Record<string, PlatformId>;

export async function handleMessage(
  message: BgRequest,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  switch (message.type) {
    case "ping":
      return { pong: true, at: Date.now() };

    case "captureVisibleTab": {
      // 발신처는 전량 사이드패널이다. content script가 페이로드 tabId로 남의 탭 화면을
      // 받아가는 경로를 막는다 — captureOwnedTab의 활성 탭 확인만으론 자기 탭이 아닌
      // 활성 탭을 걸러내지 못한다.
      //
      // 판별은 origin으로 한다. `sender.tab`은 "탭에서 열린 연결"이면 채워지므로
      // 확장 페이지를 탭으로 띄우는 e2e(fixtures/extension.ts의 openPanel)까지 막힌다.
      // content script의 origin은 페이지 origin이라 이쪽이 위협과 정확히 일치한다.
      if (sender.origin !== `chrome-extension://${chrome.runtime.id}`) {
        throw new Error("captureVisibleTab: sender is not an extension page");
      }
      const format = message.format ?? "png";
      const opts: chrome.tabs.CaptureVisibleTabOptions = { format };
      if (format === "jpeg" && message.quality != null) {
        opts.quality = message.quality;
      }
      const tabId = message.tabId;
      return captureThrottle.run(() => captureOwnedTab(tabId, opts));
    }

    case "oauth.available":
    case "github.oauth.available":
    case "linear.oauth.available":
    case "notion.oauth.available":
    case "gitlab.oauth.available":
    case "asana.oauth.available":
    case "clickup.oauth.available":
    case "slack.oauth.available":
      return {
        available: isConfigured(OAUTH_CONFIG[OAUTH_AVAILABLE_PLATFORM[message.type]]),
      };

    case "oauth.start":
      return trackConnect("jira", () => startOAuthFlow());

    case "jira.myself": {
      if (message.context === "candidate" && message.config.kind === "oauth") {
        const candidate = createAuthCandidate(message.config);
        return inConnectLane(async (): Promise<JiraCandidateProfile> => {
          const profile = await getMyself(message.config);
          return { profile, auth: candidate.current };
        });
      }
      const profile = await getMyself(message.config);
      const key = jiraDefaultProjectKey();
      if (message.config.kind === "apiKey" && key) {
        // A default is a convenience only: never select a project the user cannot access.
        try {
          const project = await jiraFetch<{ key: string }>(message.config, `/rest/api/3/project/${encodeURIComponent(key)}`);
          if (project.key === key) return { ...profile, defaultProjectKey: project.key };
        } catch { /* Keep manual project selection available. */ }
      }
      return profile;
    }

    case "jira.resolveCloudId":
      return { cloudId: await resolveCloudId(message.baseUrl) };

    case "jira.listProjects":
      return searchProjects(await loadAuth(), message.query);

    case "jira.listIssueTypes":
      return getIssueTypes(await loadAuth(), message.projectKey);

    case "jira.listPriorities":
      return getPriorities(await loadAuth());

    case "jira.searchUsers":
      return searchUsers(await loadAuth(), message.query);

    case "jira.getUsers":
      return getUsersByAccountIds(await loadAuth(), message.accountIds);

    case "jira.getIssueStatus":
      return getIssueStatus(await loadAuth(), message.issueKey);

    case "jira.getTransitions":
      return getJiraTransitions(await loadAuth(), message.issueKey);

    case "jira.transitionIssue": {
      const auth = await loadAuth();
      await jiraTransitionIssue(auth, message.issueKey, message.transitionId);
      return getIssueStatus(auth, message.issueKey);
    }

    case "jira.sprintFieldMeta":
      // 사이드패널의 필드 존재 판정 — 401을 만료로 보고 갱신·재시도하지 않는다(그 401이
      // 전역 "인증 만료" 안내를 띄우던 게 이 경로의 버그였다). 제출 경로는 반대다.
      return getSprintFieldMeta(
        await loadAuth(),
        message.projectKey,
        message.issueTypeId,
        false,
      );

    case "jira.getRequiredFields":
      // 401을 만료로 보고 갱신·재시도하지 않는다 — sprintFieldMeta와 같은 이유(드롭다운 열기만으로 나가는 read).
      return getRequiredFields(await loadAuth(), message.projectKey, message.issueTypeId, false);

    case "jira.listSprints":
      return listSprints(await loadAuth(), message.projectKey);

    case "jira.getSprint":
      return getSprint(await loadAuth(), message.sprintId);

    case "jira.searchEpics":
      return searchEpics(
        await loadAuth(),
        message.projectKey,
        message.query,
        message.hierarchyLevels,
      );

    case "jira.createIssue": {
      const auth = await ensureFreshAuth(await loadAuth());
      const description = { ...message.payload.description, content: buildJiraDescriptionContent({ description: message.payload.description, uploadMap: new Map(), bodyLocale: message.payload.bodyLocale }) };
      const issue = await createIssue(auth, { ...message.payload, description });
      return { key: issue.key, url: buildIssueUrl(auth, issue.key), siteId: auth.kind === "oauth" ? auth.cloudId : auth.baseUrl, description };
    }
    case "jira.uploadAttachment": {
      const auth = await ensureFreshAuth(await loadAuth());
      const att = message.attachment;
      const results = await uploadAttachment(auth, message.issueKey, att.filename, dataUrlToBlob(att.dataUrl));
      const r = results[0];
      if (!r?.id) return { fileId: att.fileId, ok: false, filename: att.filename };
      const base = (auth.kind === "apiKey" ? auth.baseUrl : auth.siteUrl).replace(/\/+$/, "");
      const href = `${base}/secure/attachment/${r.id}/${encodeURIComponent(r.filename)}`;
      const mediaId = !att.userAttachment && att.filename !== "logs.html"
        ? r.mediaApiFileId || await getMediaFileId(auth, String(r.id)) : undefined;
      const file: UploadedFile = mediaId ? { kind: "media", mediaId, width: att.width, height: att.height } : { kind: "external", url: href, width: att.width, height: att.height };
      return { fileId: att.fileId, ok: true, filename: att.filename, href, file, attachmentId: String(r.id) };
    }
    case "jira.updateIssueDescription": {
      const auth = await ensureFreshAuth(await loadAuth());
      const content = buildJiraDescriptionContent({ description: message.description, uploadMap: new Map(message.uploads.map((r) => [r.filename, r.file])), logsUrl: message.logsUrl, bodyLocale: message.bodyLocale, ...(message.slots ? { only: new Set(message.slots) } : {}) });
      const description: JiraAdfDoc = { version: 1, type: "doc", content };
      await updateIssueDescription(auth, message.issueKey, description);
      for (const key of message.relates ?? []) {
        try { await createIssueLink(auth, message.issueKey, key); } catch { /* Links do not affect attachment delivery. */ }
      }
      return { ok: true, description };
    }
    case "jira.getIssueAttachments":
      return getJiraIssueAttachments(await ensureFreshAuth(await loadAuth()), message.issueKey);

    case "jira.getAccountIdentity":
    case "github.getAccountIdentity":
    case "gitlab.getAccountIdentity":
    case "linear.getAccountIdentity":
    case "notion.getAccountIdentity":
    case "asana.getAccountIdentity":
    case "clickup.getAccountIdentity":
    case "slack.getAccountIdentity":
      if (`${message.destination.platform}.getAccountIdentity` !== message.type) throw new Error("Identity platform mismatch");
      return { identity: await resolveAccountIdentity(message.destination) };


    case "github.startOAuth":
      return trackConnect("github", () => startGithubOAuth());

    case "github.testPat":
      return githubGetMyself({
        kind: "pat",
        pat: message.pat,
        viewerLogin: "",
      });

    case "github.disconnect":
      // 스토어 측 removeAccount("github")가 실제 정리. bg는 무상태 (서비스 워커는 상태 보관 안 함).
      return { ok: true };

    case "github.getMyself":
      return githubGetMyself(await loadGithubAuth());

    case "github.searchRepos":
      return searchRepos(await loadGithubAuth(), message.query);

    case "github.getLabels":
      return getRepoLabels(await loadGithubAuth(), message.owner, message.repo);

    case "github.searchAssignees":
      return getRepoAssignees(
        await loadGithubAuth(),
        message.owner,
        message.repo,
      );

    case "github.uploadFiles": {
      const auth = await loadGithubAuth();
      const repo = await githubFetch<{ id: number }>(
        auth,
        `/repos/${encodeURIComponent(message.owner)}/${encodeURIComponent(message.repo)}`,
      );
      return uploadGithubFiles(message.owner, message.repo, repo.id, message.files);
    }

    case "github.submitIssue":
      return createGithubIssue(await loadGithubAuth(), message.payload);

    case "github.getIssueBody":
      return { body: await getGithubIssueBody(await loadGithubAuth(), message.owner, message.repo, message.number) };

    case "github.updateIssueBody":
      await updateGithubIssueBody(await loadGithubAuth(), message.owner, message.repo, message.number, message.body);
      return { ok: true };

    case "github.getIssueStatus":
      return getGithubIssueStatus(
        await loadGithubAuth(),
        message.owner,
        message.repo,
        message.number,
      );

    case "github.updateIssueState":
      return updateGithubIssueState(
        await loadGithubAuth(),
        message.owner,
        message.repo,
        message.number,
        message.state,
        message.stateReason,
      );

    case "linear.startOAuth":
      return trackConnect("linear", () => startLinearOAuth());

    case "linear.testApiKey":
      return linearGetMyself({
        kind: "apiKey",
        apiKey: message.apiKey,
        viewerName: "",
      });

    case "linear.disconnect":
      return { ok: true };

    case "linear.getMyself":
      return linearGetMyself(await loadLinearAuth());

    case "linear.getTeams":
      return getLinearTeams(await loadLinearAuth());

    case "linear.getProjects":
      return getLinearProjects(await loadLinearAuth(), message.teamId);

    case "linear.getLabels":
      return getLinearLabels(await loadLinearAuth(), message.teamId);

    case "linear.getMembers":
      return getLinearMembers(await loadLinearAuth(), message.teamId);

    case "linear.submitIssue":
      return createLinearIssue(await loadLinearAuth(), message.payload);

    case "linear.uploadFile": {
      const auth = await loadLinearAuth();
      const blob = dataUrlToBlob(message.dataUrl);
      const assetUrl = await uploadFileToLinear(auth, message.filename, message.contentType, blob);
      return { assetUrl, ...(message.fileId ? { fileId: message.fileId } : {}) };
    }

    case "linear.createAttachment": {
      const auth = await loadLinearAuth();
      await createLinearAttachment(auth, message.issueId, message.title, message.url);
      return { ok: true };
    }

    case "linear.getIssueStatus":
      return getLinearIssueStatus(await loadLinearAuth(), message.issueId);

    case "linear.getWorkflowStates":
      return getLinearWorkflowStates(await loadLinearAuth(), message.issueIdentifier);

    case "linear.updateIssueState":
      return updateLinearIssueState(await loadLinearAuth(), message.issueId, message.stateId);

    case "linear.updateIssueDescription":
      await updateLinearIssueDescription(await loadLinearAuth(), message.issueId, message.description);
      return { ok: true };

    case "linear.getIssueAttachments":
      return getLinearIssueAttachments(await loadLinearAuth(), message.issueId);

    case "notion.startOAuth":
      return trackConnect("notion", () => startNotionOAuth());

    case "notion.testToken":
      return inConnectLane(() => notionGetMyself({
        kind: "apiKey",
        token: message.token,
        botName: "",
      }));

    case "notion.disconnect":
      return { ok: true };

    case "notion.getMyself":
      return notionGetMyself(await loadNotionAuth());

    case "notion.listUsers":
      return listNotionUsers(await loadNotionAuth());

    case "notion.searchDatabases":
      return searchNotionDatabases(await loadNotionAuth(), message.query);

    case "notion.getDatabaseSchema":
      return getNotionDatabaseSchema(await loadNotionAuth(), message.databaseId);

    case "notion.uploadFile": {
      const uploaded = await uploadNotionFile(
        await loadNotionAuth(),
        message.filename,
        message.contentType,
        message.dataUrl,
      );

      return { ...uploaded, ...(message.fileId ? { fileId: message.fileId } : {}) };
    }

    case "notion.submitPage":
      return createNotionPage(await loadNotionAuth(), message.payload);

    case "notion.getPageStatus":
      return getNotionPageStatus(await loadNotionAuth(), message.pageId);

    case "notion.updatePageStatus":
      return updateNotionPageStatus(await loadNotionAuth(), message.pageId, message.propertyName, message.optionName);

    case "notion.getBlockChildren":
      return { blocks: await getNotionBlockChildren(await loadNotionAuth(), message.blockId) };

    case "notion.appendBlockChildren":
      return { blockIds: await appendNotionBlockChildren(await loadNotionAuth(), message.blockId, message.children) };

    case "notion.deleteBlock":
      // Irreversible (a page ID is also a block ID): only extension pages may ask for it.
      if (sender.origin !== `chrome-extension://${chrome.runtime.id}`) throw new Error("notion.deleteBlock: sender is not an extension page");
      await deleteNotionBlock(await loadNotionAuth(), message.blockId);
      return { ok: true };

    case "notion.getFileUpload":
      return getNotionFileUpload(await loadNotionAuth(), message.fileUploadId);

    case "gitlab.startOAuth":
      return trackConnect("gitlab", () => startGitlabOAuth());

    case "gitlab.testPat":
      return gitlabGetMyself({
        kind: "pat",
        pat: message.pat,
        baseUrl: message.baseUrl,
        viewerUsername: "",
      });

    case "gitlab.disconnect":
      return { ok: true };

    case "gitlab.getMyself":
      return gitlabGetMyself(await loadGitlabAuth());

    case "gitlab.searchProjects":
      return searchGitlabProjects(await loadGitlabAuth(), message.query);

    case "gitlab.getLabels":
      return getProjectLabels(await loadGitlabAuth(), message.projectId);

    case "gitlab.searchAssignees":
      return getProjectMembers(await loadGitlabAuth(), message.projectId);

    case "gitlab.uploadFiles": {
      const auth = await loadGitlabAuth();
      const results: UploadFileResult[] = [];
      // 업로드 1건 실패(10MB 초과 등)가 이슈 생성 전체를 막지 않게 파일별로 격리.
      for (const f of message.files) {
        try {
          const blob = dataUrlToBlob(f.dataUrl);
          const { url } = await uploadGitlabFile(
            auth,
            message.projectId,
            f.filename,
            blob,
          );
          // url은 타입만 string이고 값은 미검증 API 응답이다 — 비면 ok:false로 접는다
          // (clickup·asana 핸들러와 같은 가드). 안 접으면 소비처가 href: undefined를 본문에 박는다.
          if (url) results.push({ ok: true, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename, href: url });
          else results.push({ ok: false, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename });
        } catch (error) {
          results.push({ ok: false, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename, failure: safeAttachmentFailure(error) });
        }
      }
      return results;
    }

    case "gitlab.submitIssue":
      return createGitlabIssue(await loadGitlabAuth(), message.payload);

    case "gitlab.getIssueDescription":
      return { description: await getGitlabIssueDescription(await loadGitlabAuth(), message.projectId, message.iid) };

    case "gitlab.getIssueStatus":
      return getGitlabIssueStatus(
        await loadGitlabAuth(),
        message.projectId,
        message.iid,
      );

    case "gitlab.updateIssueState":
      return updateGitlabIssueState(
        await loadGitlabAuth(),
        message.projectId,
        message.iid,
        message.state,
      );

    case "gitlab.updateIssueDescription":
      return updateGitlabIssueDescription(
        await loadGitlabAuth(),
        message.projectId,
        message.iid,
        message.description,
      );

    case "asana.startOAuth":
      return trackConnect("asana", () => startAsanaOAuth());

    case "asana.testPat":
      return asanaGetMyself({
        kind: "pat",
        pat: message.pat,
        viewerGid: "",
        viewerName: "",
      });

    case "asana.disconnect":
      return { ok: true };

    case "asana.getMyself":
      return asanaGetMyself(await loadAsanaAuth());

    case "asana.getWorkspaces":
      return getAsanaWorkspaces(await loadAsanaAuth());

    case "asana.searchProjects":
      return searchAsanaProjects(
        await loadAsanaAuth(),
        message.workspaceGid,
        message.query,
      );

    case "asana.searchAssignees":
      return searchAsanaUsers(
        await loadAsanaAuth(),
        message.workspaceGid,
        message.query,
      );

    case "asana.uploadFiles": {
      const auth = await loadAsanaAuth();
      const results: AsanaUploadFileResult[] = [];
      // 업로드 1건 실패가 task 생성 전체를 막지 않게 파일별로 격리.
      for (const f of message.files) {
        try {
          const blob = dataUrlToBlob(f.dataUrl);
          const { gid, viewUrl } = await uploadAsanaAttachment(
            auth,
            message.parent,
            f.filename,
            blob,
          );
          // clickup과 대칭 — locator 없는 성공은 성공이 아니다. ok:true + gid undefined가
          // 나가면 소비처가 data-asana-gid="undefined"를 본문에 박는다.
          if (gid) results.push({ ok: true, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename, gid, viewUrl });
          else results.push({ ok: false, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename });
        } catch (error) {
          results.push({ ok: false, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename, failure: safeAttachmentFailure(error) });
        }
      }
      return results;
    }

    case "asana.submitIssue":
      return createAsanaTask(await loadAsanaAuth(), message.payload);

    case "asana.updateTaskNotes":
      return updateAsanaTaskNotes(
        await loadAsanaAuth(),
        message.taskGid,
        message.htmlNotes,
      );

    case "asana.getTaskAttachments":
      return getAsanaTaskAttachments(await loadAsanaAuth(), message.taskGid);

    case "asana.getTaskStatus":
      return getAsanaTaskStatus(await loadAsanaAuth(), message.taskGid);

    case "asana.setCompleted":
      return setAsanaTaskCompleted(
        await loadAsanaAuth(),
        message.taskGid,
        message.completed,
      );

    case "clickup.startOAuth":
      return trackConnect("clickup", () => startClickupOAuth());

    case "clickup.testPat":
      return clickupGetMyself({
        kind: "pat",
        pat: message.pat,
        viewerId: "",
        viewerName: "",
      });

    case "clickup.disconnect":
      return { ok: true };

    case "clickup.getMyself":
      return clickupGetMyself(await loadClickupAuth());

    case "clickup.getTeams":
      return getClickupTeams(await loadClickupAuth());

    case "clickup.getSpaces":
      return getClickupSpaces(await loadClickupAuth(), message.teamId);

    case "clickup.getLists":
      return getClickupLists(await loadClickupAuth(), message.spaceId);

    case "clickup.getMembers":
      return getClickupMembers(await loadClickupAuth(), message.teamId);

    case "clickup.uploadFile": {
      const auth = await loadClickupAuth();
      const results: UploadFileResult[] = [];
      // 업로드 1건 실패가 task 생성 전체를 막지 않게 파일별로 격리.
      for (const f of message.files) {
        try {
          const blob = dataUrlToBlob(f.dataUrl);
          const { url } = await uploadClickupAttachment(
            auth,
            message.taskId,
            f.filename,
            blob,
          );
          if (url) results.push({ ok: true, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename, href: url });
          else results.push({ ok: false, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename });
        } catch (error) {
          results.push({ ok: false, ...(f.fileId ? { fileId: f.fileId } : {}), filename: f.filename, failure: safeAttachmentFailure(error) });
        }
      }
      return results;
    }

    case "clickup.submitIssue":
      return createClickupTask(await loadClickupAuth(), message.payload);

    case "clickup.updateTaskMarkdown":
      return updateClickupTaskMarkdown(
        await loadClickupAuth(),
        message.taskId,
        message.markdownContent,
      );

    case "clickup.getTaskAttachments":
      return getClickupTaskAttachments(await loadClickupAuth(), message.taskId);

    case "clickup.getTaskStatus":
      return getClickupTaskStatus(await loadClickupAuth(), message.taskId);

    case "clickup.setCompleted":
      return setClickupTaskCompleted(
        await loadClickupAuth(),
        message.taskId,
        message.completed,
      );

    case "slack.startOAuth":
      return trackConnect("slack", () => startSlackOAuth());

    case "slack.disconnect":
      return { ok: true };

    case "slack.listChannels":
      return slackListChannels(await loadSlackAuth());

    case "slack.listMembers":
      return slackListMembers(await loadSlackAuth());

    case "slack.postMessage":
      return slackPostMessage(await loadSlackAuth(), message.payload);

    case "slack.requestFileUpload":
      return slackRequestFileUpload(await loadSlackAuth(), message.filename, message.length);

    case "slack.sendFileUpload":
      await slackSendFileUpload(message.uploadUrl, message.filename, dataUrlToBlob(message.dataUrl));
      return { ok: true };

    case "slack.completeFileUploads": {
      const auth = await loadSlackAuth();
      // Never retried here: a second complete for the same upload is not an idempotent retry.
      try {
        await slackCompleteFileUploads(auth, message.channelId, message.threadTs, message.files);
        return { ok: true } satisfies SlackCompleteResult;
      } catch (error) {
        return { ok: false, outcome: slackCompleteOutcome(error), failure: safeAttachmentFailure(error, "link") } satisfies SlackCompleteResult;
      }
    }

    case "slack.getPermalink":
      return {
        permalink: await slackGetPermalink(
          await loadSlackAuth(),
          message.channelId,
          message.ts,
        ),
      };

    // 에러는 throw하고 직렬화는 index.ts의 catch 체인에 위임한다(PLATFORM_ERROR_CTORS 경유).
    case "webhook.submit":
      return await submitWebhook(
        message.mode === "multipart"
          ? {
              mode: "multipart",
              auth: message.auth,
              payload: message.payload,
              files: message.files,
            }
          : { mode: "json", auth: message.auth, body: message.body },
      );

    case "webhook.test":
      return await testWebhook(message.auth, message.sampleBody);

    case "analytics.capture":
      return captureEvent(message.event, message.properties);

    case "css.fetchSheets":
      return { sheets: await fetchCssSheets(message.urls) };

    default: {
      const _exhaustive: never = message;
      throw new Error(`unknown message: ${JSON.stringify(_exhaustive)}`);
    }
  }
}

// cross-origin 스타일 보강용. page-controlled href를 SSRF 가드로 거른 뒤 <all_urls> CORS 우회로 fetch.
// redirect:"manual" — 가드 통과 url이 내부망으로 302 우회하는 SSRF 차단(opaqueredirect는 res.ok=false라 drop).
const MAX_SHEET_BYTES = 2_000_000;
const SHEET_FETCH_TIMEOUT_MS = 8_000;
// 비정상적으로 많은 cross-origin <link>를 가진 페이지가 SW 메모리·동시 fetch를 폭증시키는 걸 차단.
const MAX_SHEETS = 50;
async function fetchCssSheets(
  urls: string[],
): Promise<Array<{ url: string; text: string }>> {
  const allowed = urls.filter(isFetchableSheetUrl).slice(0, MAX_SHEETS);
  const settled = await Promise.allSettled(
    allowed.map(async (url) => {
      const res = await fetch(url, {
        credentials: "omit",
        redirect: "manual",
        signal: AbortSignal.timeout(SHEET_FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const type = res.headers.get("content-type") ?? "";
      // 빈 content-type도 reject — CSS임을 확증할 수 없는 응답 차단(하드닝).
      if (!type.toLowerCase().includes("css")) return null;
      const len = Number(res.headers.get("content-length"));
      if (Number.isFinite(len) && len > MAX_SHEET_BYTES) return null;
      const text = await readCappedSheetText(res, MAX_SHEET_BYTES);
      if (text == null) return null;
      return { url, text };
    }),
  );
  const sheets: Array<{ url: string; text: string }> = [];
  for (const r of settled) {
    if (r.status === "fulfilled" && r.value) sheets.push(r.value);
  }
  return sheets;
}

// content-length 누락 시에도 maxBytes 초과분을 버퍼링 전에 끊어 SW OOM을 막는다.
async function readCappedSheetText(
  res: Response,
  maxBytes: number,
): Promise<string | null> {
  if (!res.body) {
    const text = await res.text();
    return text.length > maxBytes ? null : text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

// background는 currentLocale 인스턴스가 사이드패널과 별도라(bg-init이 화면 언어로 세팅) 빌더
// 래핑이 여기 안 닿는다. 제출 payload에 실려 온 본문 언어로 이 동기 구간을 다시 감싼다 —
// 안 감싸면 영어 본문 안에 한국어 한 줄(영상 폴백·스냅샷 행 라벨)이 섞인다.
export function buildJiraDescriptionContent(input: {
  description: JiraAdfDoc;
  uploadMap: Map<string, UploadedFile>;
  logsUrl?: string;
  bodyLocale?: LocaleMode;
  // Attachment retry: the top-level nodes it restored. Everything else is the remote's own content.
  only?: ReadonlySet<number>;
}): unknown[] {
  const { description, uploadMap, logsUrl } = input;
  const inScope = (idx: number) => !input.only || input.only.has(idx);
  // 누락(구버전 메시지)과 오염을 한 호출로 흡수한다 — 메시지 게이트는 type만 보므로 여기가
  // 이 realm의 마지막 관문이고, 통과시키면 사전 조회가 undefined라 t()가 죽는다.
  return withLocale(resolveBodyLocale(input.bodyLocale, getLocale()), () => {
    const content: unknown[] = [...description.content];
    content.forEach((node, index) => {
      const paragraph = node as { type?: string; content?: { text?: string }[] };
      const filename = paragraph.type === "paragraph" ? parseShotPlaceholder(paragraph.content?.[0]?.text ?? "") : null;
      if (!inScope(index) || !filename) return;
      const file = uploadMap.get(filename);
      content[index] = file ? adfMediaSingle(adfMediaNode(mediaSrc(file), file)) : {
        type: "paragraph", content: [{ type: "text", text: t("md.attachmentDropped") }],
      };
    });
    const screenshotFile = uploadMap.get("screenshot.webp");
    const mediaPlaceholderIdx = content.findIndex(
      (n, idx) => {
        const node = n as { type: string; content?: { text?: string }[] };
        return inScope(idx) && node.type === "paragraph" && node.content?.[0]?.text === IMAGE_PLACEHOLDER;
      },
    );
    if (screenshotFile && mediaPlaceholderIdx >= 0) {
      const mediaNode = adfMediaNode(mediaSrc(screenshotFile), screenshotFile);
      content[mediaPlaceholderIdx] = adfMediaSingle(mediaNode);
    } else if (mediaPlaceholderIdx >= 0) {
      // 업로드가 실패해 참조할 media가 없다. "첨부를 보라"고 쓰면 독자가 없는 파일을 찾는다.
      content[mediaPlaceholderIdx] = {
        type: "paragraph",
        content: [{ type: "text", text: t("md.attachmentDropped") }],
      };
    }

    // recording.{webm,mp4} — extension follows whatever the MediaRecorder produced.
    let videoFile: UploadedFile | undefined;
    for (const [name, file] of uploadMap) {
      if (/^recording\.(webm|mp4)$/i.test(name)) { videoFile = file; break; }
    }
    const videoPlaceholderIdx = content.findIndex(
      (n, idx) => {
        const node = n as { type: string; content?: { text?: string }[] };
        return inScope(idx) && node.type === "paragraph" && node.content?.[0]?.text === VIDEO_PLACEHOLDER;
      },
    );
    if (videoFile?.kind === "media" && videoPlaceholderIdx >= 0) {
      content[videoPlaceholderIdx] = adfVideoMediaSingle(mediaSrc(videoFile));
    } else if (videoPlaceholderIdx >= 0) {
      // 첨부는 됐지만 media로 못 박은 경우와 업로드 자체가 실패한 경우를 가른다 —
      // 후자에 "첨부 참조"를 쓰면 없는 파일을 가리킨다.
      content[videoPlaceholderIdx] = {
        type: "paragraph",
        content: [
          { type: "text", text: videoFile ? t("md.videoAttached") : t("md.attachmentDropped") },
        ],
      };
    }

    if (!screenshotFile) {
      // 헤더 라벨은 이 withLocale 구간에서 뽑는다 — 본문(description)을 만든 로케일과 같은
      // 출처여야 table 식별이 맞는다.
      injectSnapshotRows(content, (name) => uploadMap.get(name), snapshotRow, {
        asIs: t("styleTable.asIs"),
        toBe: t("styleTable.toBe"),
      }, inScope);
    }

    for (let i = 0; i < content.length; i++) {
      const node = content[i] as { type: string; content?: { text?: string }[] };
      if (!inScope(i) || node.type !== "paragraph" || !node.content?.[0]?.text) continue;
      const refId = parseInlinePlaceholder(node.content[0].text);
      if (!refId) continue;
      const file = uploadMap.get(inlineUploadFilename(refId));
      if (!file) {
        content[i] = {
          type: "paragraph",
          content: [{ type: "text", text: t("md.attachmentDropped") }],
        };
        continue;
      }
      const mediaNode = adfMediaNode(mediaSrc(file), file);
      content[i] = adfMediaSingle(mediaNode);
    }

    if (logsUrl) injectLogsLink(content.filter((_, i) => inScope(i)), logsUrl);
    else {
      for (let i = 0; i < content.length; i++) {
        const node = content[i] as { type?: string; content?: { text?: string }[] };
        if (inScope(i) && node.type === "paragraph" && node.content?.some((n) => n.text === t("logSummary.logs.lead")) && node.content.some((n) => n.text === "logs.html")) {
          content[i] = { type: "paragraph", content: [{ type: "text", text: `logs.html: ${t("md.attachmentDropped")}` }] };
        }
      }
    }

    return content;
  });
}

function snapshotRow(
  beforeFile?: UploadedFile,
  afterFile?: UploadedFile,
) {
  return {
    type: "tableRow",
    content: [
      {
        type: "tableCell",
        attrs: {},
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: t("styleTable.snapshot"), marks: [{ type: "strong" }] }],
          },
        ],
      },
      snapshotCell(beforeFile),
      snapshotCell(afterFile),
    ],
  };
}

type UploadedFile = (
  | { kind: "media"; mediaId: string }
  | { kind: "external"; url: string }
) & { width?: number; height?: number };

function mediaSrc(file: UploadedFile): MediaSource {
  return file.kind === "media"
    ? { kind: "media", mediaId: file.mediaId }
    : { kind: "external", url: file.url };
}

function snapshotCell(file?: UploadedFile) {
  const emptyCell = {
    type: "tableCell" as const,
    attrs: {},
    content: [{ type: "paragraph", content: [{ type: "text", text: "" }] }],
  };
  if (!file) return emptyCell;
  const mediaNode = adfMediaNode(mediaSrc(file), file);
  return {
    type: "tableCell" as const,
    attrs: {},
    content: [adfMediaSingle(mediaNode)],
  };
}

function buildIssueUrl(auth: JiraAuth, key: string): string {
  const base =
    auth.kind === "apiKey"
      ? auth.baseUrl.replace(/\/+$/, "")
      : auth.siteUrl.replace(/\/+$/, "");
  return `${base}/browse/${encodeURIComponent(key)}`;
}
