import { afterEach, describe, it, expect, vi } from "vitest";

vi.mock("@/i18n", () => ({
  t: (key: string) => key,
  dateBcp47: () => "en-US",
}));

import {
  OAUTH_CONFIG,
  isConfigured,
  assertConfigured,
  isCancellation,
  type OAuthPlatformConfig,
} from "../config";
import { OAuthError } from "../errors";
import type { OAuthPlatformId } from "../config";

// webhook은 OAuth가 원리적으로 없어 OAuthPlatformId(Exclude<PlatformId,"webhook">) 밖이다.
// 타입을 PlatformId로 두면 9번째가 추가될 때 이 로스터가 조용히 통과한다.
const ALL_PLATFORMS: OAuthPlatformId[] = [
  "jira",
  "github",
  "linear",
  "notion",
  "gitlab",
  "asana",
  "clickup",
  "slack",
];

function cfg(overrides: Partial<OAuthPlatformConfig> = {}): OAuthPlatformConfig {
  return {
    platform: "github",
    clientId: "cid",
    needsProxy: true,
    proxyUrl: "https://proxy.example",
    cancelCodes: new Set(["access_denied"]),
    // 실코드는 플랫폼별 기존 i18n 키를 보존한다(jira/github 분리키, 나머지 단일키).
    notConfiguredClientKey: "oauth.error.notConfiguredClient",
    notConfiguredProxyKey: "oauth.error.notConfiguredProxy",
    ...overrides,
  };
}

describe("isConfigured", () => {
  it("clientId + proxy 모두 있으면 true", () => {
    expect(isConfigured(cfg())).toBe(true);
  });

  it("clientId 누락이면 false", () => {
    expect(isConfigured(cfg({ clientId: "" }))).toBe(false);
  });

  it("needsProxy인데 proxyUrl 누락이면 false", () => {
    expect(isConfigured(cfg({ proxyUrl: "" }))).toBe(false);
  });

  it("PKCE(needsProxy=false)는 proxyUrl 없어도 true", () => {
    expect(isConfigured(cfg({ platform: "linear", needsProxy: false, proxyUrl: "" }))).toBe(
      true,
    );
  });
});

describe("assertConfigured", () => {
  it("clientId 누락이면 플랫폼 클라이언트 키로 OAuthError", () => {
    const c = cfg({ platform: "asana", clientId: "" });
    expect(() => assertConfigured(c)).toThrow(OAuthError);
    try {
      assertConfigured(c);
    } catch (e) {
      expect((e as OAuthError).platform).toBe("asana");
      expect((e as Error).message).toContain("notConfiguredClient");
    }
  });

  it("needsProxy인데 proxyUrl 누락이면 공용 proxy 키로 OAuthError", () => {
    const c = cfg({ proxyUrl: "" });
    try {
      assertConfigured(c);
      expect.unreachable("throw 해야 함");
    } catch (e) {
      expect(e).toBeInstanceOf(OAuthError);
      expect((e as Error).message).toContain("notConfiguredProxy");
    }
  });

  // 빌드에 client_id·proxy URL이 안 박힌 건 사용자 장애가 아니라 배포 사고다. 집계에서
  // token_exchange_* 와 섞이면 "프록시가 죽었나"를 의심하며 엉뚱한 데를 파게 된다.
  it("두 경로 모두 reason=config_missing을 단다", () => {
    for (const c of [cfg({ clientId: "" }), cfg({ proxyUrl: "" })]) {
      try {
        assertConfigured(c);
        expect.unreachable("throw 해야 함");
      } catch (e) {
        expect((e as OAuthError).reason).toBe("config_missing");
      }
    }
  });

  it("구성 완료면 throw 없음 (PKCE 포함)", () => {
    expect(() => assertConfigured(cfg())).not.toThrow();
    expect(() =>
      assertConfigured(cfg({ needsProxy: false, proxyUrl: "" })),
    ).not.toThrow();
  });
});

describe("isCancellation", () => {
  it("cancelCodes에 있는 코드는 true", () => {
    expect(isCancellation(cfg(), "access_denied")).toBe(true);
  });

  it("없는 코드·null은 false", () => {
    expect(isCancellation(cfg(), "server_error")).toBe(false);
    expect(isCancellation(cfg(), null)).toBe(false);
  });
});

describe("OAUTH_CONFIG 테이블", () => {
  it("8개 PlatformId 전부 항목 존재 (jira 포함)", () => {
    for (const p of ALL_PLATFORMS) {
      expect(OAUTH_CONFIG[p], p).toBeDefined();
      expect(OAUTH_CONFIG[p].platform).toBe(p);
      expect(OAUTH_CONFIG[p].cancelCodes).toBeInstanceOf(Set);
    }
  });

  it("linear·gitlab만 PKCE(needsProxy=false), 나머지 6개는 proxy 경유", () => {
    for (const p of ALL_PLATFORMS) {
      expect(OAUTH_CONFIG[p].needsProxy, p).toBe(p !== "linear" && p !== "gitlab");
    }
  });
});


describe("Jira direct OAuth availability", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("requires explicit internal dual auth, direct transport, client ID and secret", () => {
    vi.stubEnv("MODE", "internal");
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "auto");
    vi.stubEnv("VITE_JIRA_OAUTH_TRANSPORT", "direct");
    vi.stubEnv("VITE_ATLASSIAN_CLIENT_ID", "cid");
    vi.stubEnv("VITE_OAUTH_PROXY_URL", "");
    vi.stubEnv("VITE_ATLASSIAN_CLIENT_SECRET", "");
    expect(isConfigured(OAUTH_CONFIG.jira)).toBe(false);
    vi.stubEnv("VITE_ATLASSIAN_CLIENT_SECRET", "fake");
    expect(isConfigured(OAUTH_CONFIG.jira)).toBe(true);
    expect(() => assertConfigured(OAUTH_CONFIG.jira)).not.toThrow();
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "api-token");
    expect(isConfigured(OAUTH_CONFIG.jira)).toBe(false);
    expect(() => assertConfigured(OAUTH_CONFIG.jira)).toThrow(OAuthError);
  });
});
