import type { AttachmentResult, CreatedDestination, RetryPlatform } from "./attachment";
import type {
  JiraAttachmentInput,
  JiraConfigPayload,
  JiraCreateIssuePayload,
  JiraIssueSummary,
  JiraIssueType,
  JiraMyself,
  JiraOAuthAuth,
  JiraPriority,
  JiraProject,
  JiraSite,
  JiraTransition,
  JiraUser,
} from "./jira";
import type {
  GithubCreateIssuePayload,
  GithubCreateIssueResult,
  GithubIssueStatus,
  GithubLabel,
  GithubMyself,
  GithubOAuthAuth,
  GithubRepo,
  GithubUser,
} from "./github";
import type {
  LinearAttachmentInput,
  LinearCreateIssuePayload,
  LinearCreateIssueResult,
  LinearIssueStatus,
  LinearLabel,
  LinearMyself,
  LinearProject,
  LinearTeam,
  LinearUser,
  LinearWorkflowState,
} from "./linear";
import type {
  NotionCreatePagePayload,
  NotionCreatePageResult,
  NotionDatabase,
  NotionDatabaseSchema,
  NotionFileUploadResult,
  NotionMyself,
  NotionPageStatus,
} from "./notion";
import type {
  GitlabCreateIssuePayload,
  GitlabCreateIssueResult,
  GitlabIssueStatus,
  GitlabLabel,
  GitlabMember,
  GitlabMyself,
  GitlabProject,
} from "./gitlab";
import type {
  AsanaCreateTaskPayload,
  AsanaCreateTaskResult,
  AsanaMyself,
  AsanaProject,
  AsanaTaskStatus,
  AsanaUser,
  AsanaWorkspace,
} from "./asana";
import type { ClickupCreateTaskPayload } from "./clickup";
import type { SlackPostMessagePayload } from "./slack";
import type { WebhookAuth, WebhookSubmitPayload } from "./webhook";

export interface JiraCandidateProfile { profile: JiraMyself; auth: JiraOAuthAuth }

export interface OAuthStartResultMsg {
  sites: JiraSite[];
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

// 업로드 응답 계약. 이전엔 판별자 없이 nullable 필드 truthiness(href/url/gid)로 성공을
// 갈랐고 플랫폼마다 필드명이 달라 소비처가 조용히 틀릴 수 있었다. handleMessage가
// Promise<unknown>이라 typecheck가 양단을 대조하지 못하므로, 핸들러 반환 annotation과
// 소비처 sendBg<...>를 **함께** 명시해야 한다(한쪽만 하면 다른 쪽이 남는다).
export type UploadFileResult = { fileId?: string; failure?: AttachmentResult["failure"] } & (
  | { ok: true; filename: string; href: string }
  | { ok: false; filename: string });

export type AsanaUploadFileResult = { fileId?: string; failure?: AttachmentResult["failure"] } & (
  | { ok: true; filename: string; gid: string; viewUrl?: string }
  | { ok: false; filename: string });

export type BgRequest =
  | { type: "ping" }
  | {
      type: "captureVisibleTab";
      tabId: number;
      format?: "jpeg" | "png";
      quality?: number;
    }
  | { type: "oauth.start" }
  | { type: "oauth.available" }
  | { type: "jira.myself"; config: JiraConfigPayload; context?: "candidate" }
  | { type: "jira.resolveCloudId"; baseUrl: string }
  | { type: "jira.listProjects"; query?: string }
  | { type: "jira.listIssueTypes"; projectKey: string }
  | { type: "jira.listPriorities" }
  | { type: "jira.searchUsers"; query?: string }
  | { type: "jira.getUsers"; accountIds: string[] }
  | { type: "jira.getIssueStatus"; issueKey: string }
  | { type: "jira.getTransitions"; issueKey: string }
  | { type: "jira.transitionIssue"; issueKey: string; transitionId: string }
  | {
      type: "jira.searchEpics";
      projectKey: string;
      query?: string;
      hierarchyLevels?: number[];
    }
  | { type: "jira.sprintFieldMeta"; projectKey: string; issueTypeId: string }
  | { type: "jira.getRequiredFields"; projectKey: string; issueTypeId: string }
  | { type: "jira.listSprints"; projectKey: string }
  | { type: "jira.getSprint"; sprintId: number }
  | { type: "jira.createIssue"; payload: JiraCreateIssuePayload }
  | { type: "jira.uploadAttachment"; issueKey: string; attachment: JiraAttachmentInput }
  // Existing-issue reads/updates for attachment retry. None of them may fall back to creation.
  | { type: `${RetryPlatform}.getAccountIdentity`; destination: CreatedDestination }
  | { type: "jira.getIssueAttachments"; issueKey: string }
  | { type: "jira.updateIssueDescription"; issueKey: string; description: import("./jira").JiraAdfDoc; bodyLocale?: import("@/i18n/locales").LocaleMode; uploads: Array<{ filename: string; file: { kind: "media"; mediaId: string; width?: number; height?: number } | { kind: "external"; url: string; width?: number; height?: number } }>; logsUrl?: string; relates?: string[]; slots?: number[] }
  | { type: "github.oauth.available" }
  | { type: "github.startOAuth" }
  | { type: "github.testPat"; pat: string }
  | { type: "github.disconnect" }
  | { type: "github.getMyself" }
  | { type: "github.searchRepos"; query: string }
  | { type: "github.getLabels"; owner: string; repo: string }
  | { type: "github.searchAssignees"; owner: string; repo: string }
  | {
      type: "github.uploadFiles";
      owner: string;
      repo: string;
      files: Array<{ fileId?: string; filename: string; contentType: string; dataUrl: string }>;
    }
  | {
      type: "github.submitIssue";
      payload: GithubCreateIssuePayload;
    }
  | { type: "github.getIssueBody"; owner: string; repo: string; number: number }
  | { type: "github.updateIssueBody"; owner: string; repo: string; number: number; body: string }
  | {
      type: "github.getIssueStatus";
      owner: string;
      repo: string;
      number: number;
    }
  | {
      type: "github.updateIssueState";
      owner: string;
      repo: string;
      number: number;
      state: "open" | "closed";
      stateReason?: "completed" | "not_planned" | null;
    }
  | { type: "linear.oauth.available" }
  | { type: "linear.startOAuth" }
  | { type: "linear.testApiKey"; apiKey: string }
  | { type: "linear.disconnect" }
  | { type: "linear.getMyself" }
  | { type: "linear.getTeams" }
  | { type: "linear.getProjects"; teamId: string }
  | { type: "linear.getLabels"; teamId: string }
  | { type: "linear.getMembers"; teamId: string }
  | { type: "linear.submitIssue"; payload: LinearCreateIssuePayload }
  | { type: "linear.uploadFile"; fileId?: string; filename: string; contentType: string; dataUrl: string }
  | { type: "linear.createAttachment"; issueId: string; title: string; url: string }
  | { type: "linear.getIssueStatus"; issueId: string }
  | { type: "linear.getWorkflowStates"; issueIdentifier: string }
  | { type: "linear.updateIssueState"; issueId: string; stateId: string }
  | { type: "linear.updateIssueDescription"; issueId: string; description: string }
  | { type: "linear.getIssueAttachments"; issueId: string }
  | { type: "notion.oauth.available" }
  | { type: "notion.startOAuth" }
  | { type: "notion.testToken"; token: string }
  | { type: "notion.disconnect" }
  | { type: "notion.getMyself" }
  | { type: "notion.listUsers" }
  | { type: "notion.searchDatabases"; query: string }
  | { type: "notion.getDatabaseSchema"; databaseId: string }
  | { type: "notion.uploadFile"; fileId?: string; filename: string; contentType: string; dataUrl: string }
  | { type: "notion.submitPage"; payload: NotionCreatePagePayload }
  | { type: "notion.getPageStatus"; pageId: string }
  | { type: "notion.updatePageStatus"; pageId: string; propertyName: string; optionName: string }
  | { type: "notion.getBlockChildren"; blockId: string }
  | { type: "notion.appendBlockChildren"; blockId: string; children: Record<string, unknown>[] }
  | { type: "notion.deleteBlock"; blockId: string }
  | { type: "notion.getFileUpload"; fileUploadId: string }
  | { type: "gitlab.oauth.available" }
  | { type: "gitlab.startOAuth" }
  | { type: "gitlab.testPat"; pat: string; baseUrl: string }
  | { type: "gitlab.disconnect" }
  | { type: "gitlab.getMyself" }
  | { type: "gitlab.searchProjects"; query: string }
  | { type: "gitlab.getLabels"; projectId: number }
  | { type: "gitlab.searchAssignees"; projectId: number }
  | {
      type: "gitlab.uploadFiles";
      projectId: number;
      files: Array<{ fileId?: string; filename: string; contentType: string; dataUrl: string }>;
    }
  | { type: "gitlab.submitIssue"; payload: GitlabCreateIssuePayload }
  | { type: "gitlab.getIssueStatus"; projectId: number; iid: number }
  | { type: "gitlab.getIssueDescription"; projectId: number; iid: number }
  | {
      type: "gitlab.updateIssueState";
      projectId: number;
      iid: number;
      state: "opened" | "closed";
    }
  | {
      type: "gitlab.updateIssueDescription";
      projectId: number;
      iid: number;
      description: string;
    }
  | { type: "asana.oauth.available" }
  | { type: "asana.startOAuth" }
  | { type: "asana.testPat"; pat: string }
  | { type: "asana.disconnect" }
  | { type: "asana.getMyself" }
  | { type: "asana.getWorkspaces" }
  | { type: "asana.searchProjects"; workspaceGid: string; query: string }
  | { type: "asana.searchAssignees"; workspaceGid: string; query: string }
  | {
      type: "asana.uploadFiles";
      parent: string;
      files: Array<{ fileId?: string; filename: string; contentType: string; dataUrl: string }>;
    }
  | { type: "asana.submitIssue"; payload: AsanaCreateTaskPayload }
  | { type: "asana.updateTaskNotes"; taskGid: string; htmlNotes: string }
  | { type: "asana.getTaskStatus"; taskGid: string }
  | { type: "asana.getTaskAttachments"; taskGid: string }
  | { type: "asana.setCompleted"; taskGid: string; completed: boolean }
  | { type: "clickup.oauth.available" }
  | { type: "clickup.startOAuth" }
  | { type: "clickup.testPat"; pat: string }
  | { type: "clickup.disconnect" }
  | { type: "clickup.getMyself" }
  | { type: "clickup.getTeams" }
  | { type: "clickup.getSpaces"; teamId: string }
  | { type: "clickup.getLists"; spaceId: string }
  | { type: "clickup.getMembers"; teamId: string }
  | {
      type: "clickup.uploadFile";
      taskId: string;
      files: Array<{ fileId?: string; filename: string; contentType: string; dataUrl: string }>;
    }
  | { type: "clickup.submitIssue"; payload: ClickupCreateTaskPayload }
  | { type: "clickup.updateTaskMarkdown"; taskId: string; markdownContent: string }
  | { type: "clickup.getTaskStatus"; taskId: string }
  | { type: "clickup.getTaskAttachments"; taskId: string }
  | { type: "clickup.setCompleted"; taskId: string; completed: boolean }
  | { type: "slack.oauth.available" }
  | { type: "slack.startOAuth" }
  | { type: "slack.disconnect" }
  | { type: "slack.listChannels" }
  | { type: "slack.listMembers" }
  | { type: "slack.postMessage"; payload: SlackPostMessagePayload }
  // One file per bytes message; the sidepanel checkpoints between stages.
  | { type: "slack.requestFileUpload"; fileId?: string; filename: string; length: number }
  | { type: "slack.sendFileUpload"; fileId?: string; uploadUrl: string; filename: string; dataUrl: string }
  | { type: "slack.completeFileUploads"; channelId: string; threadTs: string; files: Array<{ id: string; title: string }> }
  | { type: "slack.getPermalink"; channelId: string; ts: string }
  // mode로 판별한다 — optional 필드의 존재 여부로 추론하면 multipart인데 payload가
  // 빠진 요청이 json으로 새어 JSON.stringify(undefined)에서 TypeError가 난다.
  // bodyLocale은 싣지 않는다: 본문을 사이드패널에서 완결해 보내므로 background realm에서
  // 다시 감쌀 것이 없다.
  | {
      type: "webhook.submit";
      mode: "multipart";
      auth: WebhookAuth;
      payload: WebhookSubmitPayload;
      files: Array<{ fileId?: string; part: string; filename: string; dataUrl: string }>;
    }
  | { type: "webhook.submit"; mode: "json"; auth: WebhookAuth; body: unknown }
  | { type: "webhook.test"; auth: WebhookAuth; sampleBody?: unknown }
  | { type: "analytics.capture"; event: string; properties: Record<string, string> }
  | { type: "css.fetchSheets"; urls: string[] };

// handleMessage를 거치지 않는 bg→sidepanel 내부 통신 메시지.
export type BgInternalMessage =
  | { type: "logClear"; tabId: number }
  | { type: "activeTabExpiredDeferred"; tabId: number }
  | { type: "frameCommitted"; tabId: number; frameId: number; documentId?: string };

export type BgResponse<T = unknown> =
  | { ok: true; result: T }
  | { ok: false; error: string; status?: number; body?: unknown };

// Re-export common platform types for consumers
export type {
  JiraAttachmentInput,
  JiraConfigPayload,
  JiraCreateIssuePayload,
  JiraIssueSummary,
  JiraIssueType,
  JiraMyself,
  JiraPriority,
  JiraProject,
  JiraSite,
  JiraTransition,
  JiraUser,
  GithubCreateIssuePayload,
  GithubCreateIssueResult,
  GithubIssueStatus,
  GithubLabel,
  GithubMyself,
  GithubOAuthAuth,
  GithubRepo,
  GithubUser,
  LinearAttachmentInput,
  LinearCreateIssuePayload,
  LinearCreateIssueResult,
  LinearIssueStatus,
  LinearLabel,
  LinearMyself,
  LinearProject,
  LinearTeam,
  LinearUser,
  LinearWorkflowState,
  NotionCreatePagePayload,
  NotionCreatePageResult,
  NotionDatabase,
  NotionDatabaseSchema,
  NotionFileUploadResult,
  NotionMyself,
  NotionPageStatus,
  GitlabCreateIssuePayload,
  GitlabCreateIssueResult,
  GitlabIssueStatus,
  GitlabLabel,
  GitlabMember,
  GitlabMyself,
  GitlabProject,
  AsanaCreateTaskPayload,
  AsanaCreateTaskResult,
  AsanaMyself,
  AsanaProject,
  AsanaTaskStatus,
  AsanaUser,
  AsanaWorkspace,
};
