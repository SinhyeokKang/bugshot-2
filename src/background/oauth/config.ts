import { isInternalBuild, isJiraApiTokenOnly } from "@/lib/jira-build-policy";
import { t } from "@/i18n";
import type { TranslationKey } from "@/i18n/ko";
import type { PlatformId } from "@/types/platform";
import { OAuthError } from "./errors";

// webhook은 OAuth가 원리적으로 없다. clientId:"" 스텁을 넣으면 "설정만 하면 OAuth가 되는
// 플랫폼"이라는 거짓말이 타입에 남고 존재하지 않는 i18n 키를 요구하게 되므로, 축을 나눈다.
// Exclude라 기존 8개에 대한 전수 강제는 그대로다.
export type OAuthPlatformId = Exclude<PlatformId, "webhook">;

export interface OAuthPlatformConfig {
  platform: OAuthPlatformId;
  clientId: string;
  needsProxy: boolean;
  proxyUrl: string;
  cancelCodes: Set<string>;
  notConfiguredClientKey: TranslationKey;
  // needsProxy=false(PKCE 직행)면 생략 — assertConfigured가 client 키로 폴백.
  notConfiguredProxyKey?: TranslationKey;
}

// clientId/proxyUrl은 getter로 lazy 조회 — 테스트가 vi.stubEnv로 런타임 주입하는
// 기존 동작(asana/clickup/slack) 보존. import.meta.env 리터럴이라 빌드 치환도 유지.
function proxyUrl(): string {
  return (import.meta.env.VITE_OAUTH_PROXY_URL ?? "").trim().replace(/\/+$/, "");
}

export const OAUTH_CONFIG = {
  jira: {
    platform: "jira",
    get clientId() {
      return (import.meta.env.VITE_ATLASSIAN_CLIENT_ID ?? "").trim();
    },
    needsProxy: true,
    get proxyUrl() {
      return proxyUrl();
    },
    cancelCodes: new Set([
      "access_denied",
      "user_cancelled_login",
      "user_cancelled_authorize",
    ]),
    // 선례는 `{platform}.oauth.notConfigured*`다(나머지 6개). jira·github만 `oauth.error.*`
    // 하위에 남아 있는데, 전부 정상 resolve되고 리네임은 i18n ko/en 동시 갱신 churn만 낳는다 —
    // 9번째 플랫폼을 추가할 땐 이 두 개가 아니라 다수 선례를 따른다.
    notConfiguredClientKey: "oauth.error.notConfiguredClient",
    notConfiguredProxyKey: "oauth.error.notConfiguredProxy",
  },
  github: {
    platform: "github",
    get clientId() {
      return (import.meta.env.VITE_GITHUB_CLIENT_ID ?? "").trim();
    },
    needsProxy: true,
    get proxyUrl() {
      return proxyUrl();
    },
    cancelCodes: new Set(["access_denied"]),
    notConfiguredClientKey: "oauth.error.github.notConfiguredClient",
    notConfiguredProxyKey: "oauth.error.notConfiguredProxy",
  },
  linear: {
    platform: "linear",
    get clientId() {
      return (import.meta.env.VITE_LINEAR_CLIENT_ID ?? "").trim();
    },
    needsProxy: false,
    proxyUrl: "",
    cancelCodes: new Set(["access_denied"]),
    notConfiguredClientKey: "linear.oauth.notConfigured",
  },
  notion: {
    platform: "notion",
    get clientId() {
      return (import.meta.env.VITE_NOTION_CLIENT_ID ?? "").trim();
    },
    needsProxy: true,
    get proxyUrl() {
      return proxyUrl();
    },
    cancelCodes: new Set(["access_denied", "user_denied"]),
    notConfiguredClientKey: "notion.oauth.notConfigured",
    notConfiguredProxyKey: "notion.oauth.notConfiguredProxy",
  },
  gitlab: {
    platform: "gitlab",
    get clientId() {
      return (import.meta.env.VITE_GITLAB_CLIENT_ID ?? "").trim();
    },
    needsProxy: false,
    proxyUrl: "",
    cancelCodes: new Set(["access_denied"]),
    notConfiguredClientKey: "gitlab.oauth.notConfigured",
  },
  asana: {
    platform: "asana",
    get clientId() {
      return (import.meta.env.VITE_ASANA_CLIENT_ID ?? "").trim();
    },
    needsProxy: true,
    get proxyUrl() {
      return proxyUrl();
    },
    cancelCodes: new Set(["access_denied"]),
    notConfiguredClientKey: "asana.oauth.notConfigured",
    notConfiguredProxyKey: "asana.oauth.notConfiguredProxy",
  },
  clickup: {
    platform: "clickup",
    get clientId() {
      return (import.meta.env.VITE_CLICKUP_CLIENT_ID ?? "").trim();
    },
    needsProxy: true,
    get proxyUrl() {
      return proxyUrl();
    },
    cancelCodes: new Set(["access_denied"]),
    notConfiguredClientKey: "clickup.oauth.notConfigured",
    notConfiguredProxyKey: "clickup.oauth.notConfiguredProxy",
  },
  slack: {
    platform: "slack",
    get clientId() {
      return (import.meta.env.VITE_SLACK_CLIENT_ID ?? "").trim();
    },
    needsProxy: true,
    get proxyUrl() {
      return proxyUrl();
    },
    cancelCodes: new Set(["access_denied"]),
    notConfiguredClientKey: "slack.oauth.notConfigured",
    notConfiguredProxyKey: "slack.oauth.notConfiguredProxy",
  },
} satisfies Record<OAuthPlatformId, OAuthPlatformConfig>;

// Direct transport is an explicit internal-build-only opt-in, never an automatic
// fallback from proxy errors. The bundled secret is extractable: local PoC only.
export function jiraUsesDirectOAuth(): boolean {
  return isInternalBuild() && !isJiraApiTokenOnly() &&
    import.meta.env.VITE_JIRA_OAUTH_TRANSPORT === "direct";
}

export function jiraDirectClientSecret(): string {
  return jiraUsesDirectOAuth()
    ? (import.meta.env.VITE_ATLASSIAN_CLIENT_SECRET ?? "").trim()
    : "";
}

export function isConfigured(cfg: OAuthPlatformConfig): boolean {
  if (cfg.platform === "jira" && jiraUsesDirectOAuth()) {
    return !!cfg.clientId && !!jiraDirectClientSecret();
  }
  return !(cfg.platform === "jira" && isJiraApiTokenOnly()) && !!cfg.clientId && (!cfg.needsProxy || !!cfg.proxyUrl);
}

export function assertConfigured(cfg: OAuthPlatformConfig): void {
  if (!cfg.clientId || (cfg.platform === "jira" && isJiraApiTokenOnly())) {
    throw new OAuthError(t(cfg.notConfiguredClientKey), {
      platform: cfg.platform,
      notConfigured: true,
      reason: "config_missing",
    });
  }
  if (cfg.platform === "jira" && jiraUsesDirectOAuth()) {
    if (!jiraDirectClientSecret()) {
      throw new OAuthError(t(cfg.notConfiguredClientKey), {
        platform: "jira", notConfigured: true, reason: "config_missing",
      });
    }
    return;
  }
  if (cfg.needsProxy && !cfg.proxyUrl) {
    throw new OAuthError(t(cfg.notConfiguredProxyKey ?? cfg.notConfiguredClientKey), {
      platform: cfg.platform,
      notConfigured: true,
      reason: "config_missing",
    });
  }
}

export function isCancellation(
  cfg: OAuthPlatformConfig,
  code: string | null,
): boolean {
  return !!code && cfg.cancelCodes.has(code);
}
