import { enforceJiraSite, isJiraSiteLocked } from "@/lib/jira-build-policy";
import { createGrantRefresh } from "./lib/authContext";
import { t } from "@/i18n";
import type { TranslationKey } from "@/i18n/ko";
import type { JiraOAuthAuth, JiraSite } from "@/types/jira";
import type { PlatformId } from "@/types/platform";
import { writeStoredOAuthTokens } from "@/lib/settings-storage";
import {
  OAUTH_CONFIG,
  assertConfigured as assertOAuthConfigured,
  isCancellation,
  jiraUsesDirectOAuth,
  jiraDirectClientSecret,
} from "./oauth/config";
import { type ConnectReason, OAuthError, authorizeRejection, grantRejection, httpReason } from "./oauth/errors";

export {
  OAuthError,
  authorizeRejection,
  grantRejection,
  httpReason,
  type ConnectReason,
  type OAuthErrorOptions,
} from "./oauth/errors";

const AUTHORIZE_URL = "https://auth.atlassian.com/authorize";
const RESOURCES_URL =
  "https://api.atlassian.com/oauth/token/accessible-resources";
// classic 3종만으로는 agile API(board·sprint)가 401 `scope does not match`를 준다.
// granular 3종을 함께 요청한다 — `read:project:jira`가 빠지면 GET /board가 나머지 둘을 갖고도
// 같은 401로 떨어져 "scope를 추가했는데도 안 된다"로 보인다. 기존 토큰은 동의 시점 scope에
// 고정돼 있어 재연동 전까지 스프린트 목록이 빈 채로 남는다(강제 재동의는 하지 않는다).
const SCOPES = [
  "read:jira-user",
  "read:jira-work",
  "write:jira-work",
  "read:board-scope:jira-software",
  "read:project:jira",
  "read:sprint:jira-software",
  "offline_access",
];

// BgError body로 직렬화하는 단일 출처. messages.ts의 isOAuthCancelled /
// isOAuthRefreshFailed / getOAuthErrorPlatform 판독부와 짝을 이룬다(드리프트 방지).
// oauthNotConfigured·oauthLaunchFailed는 401 레인을 벗어나기 위한 마커라 판독부가 없다 —
// 대칭이 안 맞아 보인다고 판독 함수를 늘리지 말 것(소비처 없는 reader가 된다).
export function serializeOAuthError(error: OAuthError): {
  status: number | undefined;
  body: Record<string, unknown>;
} {
  if (error.cancelled) {
    return { status: undefined, body: { oauthCancelled: true, platform: error.platform } };
  }
  // 설정 누락은 "세션 만료"가 아니다 — 401로 내리면 App이 onOAuthExpired를 발화해
  // 연결한 적 없는 사용자에게 재로그인 안내를 띄운다. 400 + 전용 플래그로 분기시킨다.
  if (error.notConfigured) {
    return { status: 400, body: { oauthNotConfigured: true, platform: error.platform } };
  }
  // 인증 창 자체가 못 뜬 것도 만료가 아니다 — 같은 이유로 401 레인에서 뺀다.
  if (error.launchFailed) {
    return { status: 400, body: { oauthLaunchFailed: true, platform: error.platform } };
  }
  // 401은 "토큰이 있었는데 갱신에 실패했다"만 탄다 — 최초 연결 실패가 섞이면 연동한 적
  // 없는 사용자에게 재로그인 배너가 뜬다. 태깅 주체는 lib/connectLane.ts 참조.
  if (error.refreshFailed) {
    return { status: 401, body: { oauthRefreshFailed: true, platform: error.platform } };
  }
  return { status: 400, body: { platform: error.platform } };
}

export function base64url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Promise 형태의 launchWebAuthFlow는 창을 닫아도 resolve(undefined)가 아니라 reject한다
// (각 start*OAuth의 `if (!redirect)` 취소 분기는 그래서 도달하지 않는다). 문자열 출처는
// Chromium chrome/browser/extensions/api/identity/identity_constants.h.
// kPageLoadTimedOut은 빠져 있다 — web_auth_flow.cc의 MaybeStartTimeout이 SILENT 모드에서만
// 타이머를 걸고 우리는 항상 interactive: true라 도달하지 않는다.
interface LaunchFlowError {
  match: RegExp;
  key: TranslationKey;
  cancelled: boolean;
  reason: ConnectReason;
}

// 상호 배타적이라 순서는 무관하다 — 항목을 추가할 땐 겹치지 않는지 확인할 것.
// reason은 cancelled 축이 못 가르는 사유를 집계에 남긴다: 창 닫기(가장 흔한 이탈)와
// 동의 화면 거부는 둘 다 취소지만 원인이 다르고, 동시 flow는 실패로 세지만 장애가 아니다.
const LAUNCH_FLOW_ERRORS: readonly LaunchFlowError[] = [
  { match: /did not approve access/i, key: "oauth.error.cancelled", cancelled: true, reason: "cancelled_window" },
  { match: /page could not be loaded/i, key: "oauth.error.authorizationPageFailed", cancelled: false, reason: "launch_failed" },
  { match: /create a browser window/i, key: "oauth.error.windowCreateFailed", cancelled: false, reason: "launch_failed" },
  // 프로필이 파괴돼야 나오는데 그러면 사이드패널도 같이 죽어 이 문구는 표시되지 않는다.
  // 집계도 미분류일 때와 같은 failed다 — 관측 가능한 효과는 없고 테이블 완전성으로 남긴다.
  { match: /browser context has been shut down/i, key: "oauth.error.browserContextShutDown", cancelled: false, reason: "launch_failed" },
  // 더블클릭·연속 클릭. failed로 세지만 사용자는 장애로 느끼지 않는 유일한 레인이라
  // 전용 reason으로 떼어내야 진짜 장애 지표가 이걸로 오염되지 않는다.
  { match: /one web auth flow is allowed/i, key: "oauth.error.flowAlreadyInProgress", cancelled: false, reason: "flow_in_progress" },
];

export function classifyLaunchFlowError(message: string): LaunchFlowError | null {
  return LAUNCH_FLOW_ERRORS.find((entry) => entry.match.test(message)) ?? null;
}

export async function launchOAuthWebFlow(
  url: string,
  platform: PlatformId,
): Promise<string | undefined> {
  try {
    return await chrome.identity.launchWebAuthFlow({ url, interactive: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const classified = classifyLaunchFlowError(message);
    if (classified) {
      throw new OAuthError(t(classified.key), {
        platform,
        cancelled: classified.cancelled,
        launchFailed: !classified.cancelled,
        reason: classified.reason,
      });
    }
    throw err;
  }
}

export function isAtlassianCancellationCode(code: string | null): boolean {
  return isCancellation(OAUTH_CONFIG.jira, code);
}

const DIRECT_TOKEN_URL = "https://auth.atlassian.com/oauth/token";

function requestJiraToken(body: Record<string, string>): Promise<Response> {
  const direct = jiraUsesDirectOAuth();
  const payload = { ...body, client_id: OAUTH_CONFIG.jira.clientId,
    ...(direct ? { client_secret: jiraDirectClientSecret() } : {}),
  };
  return fetch(direct ? DIRECT_TOKEN_URL : `${OAUTH_CONFIG.jira.proxyUrl}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(direct ? { credentials: "omit" as const, redirect: "error" as const, cache: "no-store" as const } : {}),
    body: JSON.stringify(payload),
  });
}

// Do not surface upstream response bodies in direct mode: they could echo a secret or token.
async function tokenErrorText(res: Response): Promise<string> {
  return jiraUsesDirectOAuth() ? "" : await res.text().catch(() => "");
}

// A successful HTTP response can still contain an invalid grant or malformed body.
// Keep this distinct from HTTP rejection and sanitize provider text before exposing it.
function directGrantMessage(key: "oauth.error.tokenExchange" | "oauth.error.tokenRefresh"): string {
  return t(key, { status: 200, text: "" });
}

function validateDirectTokenResponse(data: TokenResponse, requireRefresh: boolean): void {
  if (!jiraUsesDirectOAuth()) return;
  if (typeof data?.access_token !== "string" || !data.access_token ||
      typeof data.expires_in !== "number" || !Number.isFinite(data.expires_in) || data.expires_in <= 0 ||
      (requireRefresh && (typeof data.refresh_token !== "string" || !data.refresh_token)) ||
      (data.refresh_token !== undefined && (typeof data.refresh_token !== "string" || !data.refresh_token))) {
    throw new OAuthError(directGrantMessage(requireRefresh ? "oauth.error.tokenExchange" : "oauth.error.tokenRefresh"), { platform: "jira", reason: "token_exchange_rejected" });
  }
}

function assertConfigured(): void {
  assertOAuthConfigured(OAUTH_CONFIG.jira);
}

function redirectUri(): string {
  return chrome.identity.getRedirectURL();
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export interface OAuthStartResult {
  sites: JiraSite[];
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export async function startOAuthFlow(): Promise<OAuthStartResult> {
  assertConfigured();
  const state = crypto.randomUUID();
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("audience", "api.atlassian.com");
  url.searchParams.set("client_id", OAUTH_CONFIG.jira.clientId);
  url.searchParams.set("scope", SCOPES.join(" "));
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("prompt", "consent");

  const redirect = await launchOAuthWebFlow(url.toString(), "jira");
  if (!redirect) {
    throw new OAuthError(t("oauth.error.cancelled"), {
      platform: "jira",
      cancelled: true,
      reason: "cancelled_window",
    });
  }

  const parsed = new URL(redirect);
  const expectedRedirect = new URL(redirectUri());
  if (parsed.origin !== expectedRedirect.origin || parsed.pathname !== expectedRedirect.pathname) {
    throw new OAuthError(t("oauth.error.stateMismatch"), { platform: "jira" });
  }
  const code = parsed.searchParams.get("code");
  const returnedState = parsed.searchParams.get("state");
  const errorParam = parsed.searchParams.get("error");
  if (errorParam) {
    throw new OAuthError(
      parsed.searchParams.get("error_description") || errorParam,
      { platform: "jira", ...authorizeRejection(isAtlassianCancellationCode(errorParam)) },
    );
  }
  if (returnedState !== state) {
    throw new OAuthError(t("oauth.error.stateMismatch"), { platform: "jira" });
  }
  if (!code) throw new OAuthError(t("oauth.error.codeMissing"), { platform: "jira" });

  const tokens = await exchangeCodeForTokens(code);
  const sites = await fetchSites(tokens.access_token);
  return {
    sites,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
}

async function exchangeCodeForTokens(code: string): Promise<TokenResponse> {
  const res = await requestJiraToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
  });
  if (!res.ok) {
    const text = await tokenErrorText(res);
    throw new OAuthError(
      t("oauth.error.tokenExchange", { status: res.status, text }),
      { platform: "jira", reason: httpReason(res.status) },
    );
  }
  const data = (await res.json()) as
    | TokenResponse
    | { error?: string; error_description?: string };
  // res.ok만 보면 200 + 본문 error가 통과해 access_token undefined가 저장으로 흘러간다.
  if ("error" in data && data.error) {
    if (jiraUsesDirectOAuth()) {
      data.error_description = directGrantMessage("oauth.error.tokenExchange");
    }
    throw new OAuthError(data.error_description || data.error, {
      platform: "jira",
      ...grantRejection(isAtlassianCancellationCode(data.error)),
    });
  }
  const tokens = data as TokenResponse;
  validateDirectTokenResponse(tokens, true);
  return tokens;
}

async function fetchSites(accessToken: string): Promise<JiraSite[]> {
  const res = await fetch(RESOURCES_URL, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    // jira는 getMyself가 없어 이 호출이 다른 7개 플랫폼의 프로필 조회 대응 단계다.
    // 태깅을 빼면 jira만 profile_fetch_failed가 구조적으로 항상 0이라 플랫폼 비교가 깨진다.
    throw new OAuthError(t("oauth.error.siteList", { status: res.status }), {
      platform: "jira",
      reason: "profile_fetch_failed",
    });
  }
  const raw = (await res.json()) as Array<{
    id: string;
    url: string;
    name: string;
    scopes: string[];
    avatarUrl?: string;
  }>;
  const sites = raw.map((r) => ({
    id: r.id,
    url: r.url,
    name: r.name,
    scopes: r.scopes,
    avatarUrl: r.avatarUrl,
  }));
  return isJiraSiteLocked() ? sites.filter((site) => {
    try { enforceJiraSite(site.url); return true; } catch { return false; }
  }) : sites;
}

async function requestOAuthRefresh(
  auth: JiraOAuthAuth,
): Promise<JiraOAuthAuth> {
  assertConfigured();
  const res = await requestJiraToken({
    grant_type: "refresh_token",
    refresh_token: auth.refreshToken,
  });
  if (!res.ok) {
    const text = await tokenErrorText(res);
    throw new OAuthError(
      t("oauth.error.tokenRefresh", { status: res.status, text }),
      { platform: "jira", reason: httpReason(res.status) },
    );
  }
  const data = (await res.json()) as
    | TokenResponse
    | { error?: string; error_description?: string };
  // 형제 4종의 refresh와 같은 관용구 — 200 + 본문 error면 access_token undefined가 저장된다.
  if ("error" in data && data.error) {
    if (jiraUsesDirectOAuth()) {
      data.error_description = directGrantMessage("oauth.error.tokenRefresh");
    }
    throw new OAuthError(data.error_description || data.error, { platform: "jira" });
  }
  const tokens = data as TokenResponse;
  validateDirectTokenResponse(tokens, false);
  return {
    ...auth,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? auth.refreshToken,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
}

export async function persistOAuthTokens(expected: JiraOAuthAuth, refreshed: JiraOAuthAuth): Promise<void> {
  await writeStoredOAuthTokens(expected, refreshed);
}
export const refreshOAuthToken = createGrantRefresh<JiraOAuthAuth>("jira", requestOAuthRefresh, persistOAuthTokens);
