import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({ t: (key: string) => key }));

import { getMyself, JiraError, parseTenantCloudId, resolveCloudId } from "../jira-api";
import type { JiraApiKeyAuth } from "@/types/jira";

const CLOUD_ID = "1d2e3f4a-5b6c-7d8e-9f01-23456789abcd";
const apiKey: JiraApiKeyAuth = {
  kind: "apiKey",
  baseUrl: "https://company.atlassian.net",
  email: "a@example.com",
  apiToken: "tok",
};

function stubFetch(body: unknown, status = 200) {
  const f = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response);
  vi.stubGlobal("fetch", f);
  return f;
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("parseTenantCloudId", () => {
  it("UUID 형태 cloudId를 trim해서 돌려준다", () => {
    expect(parseTenantCloudId({ cloudId: ` ${CLOUD_ID} ` })).toBe(CLOUD_ID);
  });

  it("경로 주입 가능한 값과 누락·비객체는 null", () => {
    expect(parseTenantCloudId({ cloudId: "../../evil" })).toBeNull();
    expect(parseTenantCloudId({ cloudId: "a/b" })).toBeNull();
    expect(parseTenantCloudId({})).toBeNull();
    expect(parseTenantCloudId(null)).toBeNull();
    expect(parseTenantCloudId("x")).toBeNull();
  });
});

describe("scoped API 토큰 라우팅", () => {
  it("scoped면 api.atlassian.com 게이트웨이 + cloudId로 호출한다", async () => {
    const f = stubFetch({ accountId: "u1", emailAddress: "a@example.com", displayName: "A" });
    await getMyself({ ...apiKey, tokenType: "scoped", cloudId: CLOUD_ID });
    expect(f.mock.calls[0][0]).toBe(
      `https://api.atlassian.com/ex/jira/${CLOUD_ID}/rest/api/3/myself`,
    );
  });

  it("unscoped(또는 tokenType 누락)는 종전대로 워크스페이스 URL을 쓴다", async () => {
    const f = stubFetch({ accountId: "u1", emailAddress: "a", displayName: "A" });
    await getMyself(apiKey);
    expect(f.mock.calls[0][0]).toBe("https://company.atlassian.net/rest/api/3/myself");
  });

  it("scoped인데 cloudId가 없거나 형태가 틀리면 fetch 전에 던진다", async () => {
    const f = stubFetch({});
    await expect(getMyself({ ...apiKey, tokenType: "scoped" })).rejects.toThrow(/Cloud ID/);
    await expect(
      getMyself({ ...apiKey, tokenType: "scoped", cloudId: "../x" }),
    ).rejects.toThrow(/Cloud ID/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("resolveCloudId", () => {
  it("tenant_info를 인증 헤더 없이 호출해 cloudId를 얻는다", async () => {
    const f = stubFetch({ cloudId: CLOUD_ID });
    await expect(resolveCloudId("https://company.atlassian.net/")).resolves.toBe(CLOUD_ID);
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://company.atlassian.net/_edge/tenant_info");
    expect(init.credentials).toBe("omit");
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("평문 http 원격 호스트는 fetch 전에 끊는다", async () => {
    const f = stubFetch({ cloudId: CLOUD_ID });
    await expect(resolveCloudId("http://jira.corp")).rejects.toThrow("jira.workspaceUrl.insecure");
    expect(f).not.toHaveBeenCalled();
  });

  it("HTTP 오류는 JiraError, 본문이 이상하면 cloudId 오류", async () => {
    stubFetch({}, 404);
    await expect(resolveCloudId("https://company.atlassian.net")).rejects.toBeInstanceOf(JiraError);
    stubFetch({ cloudId: "nope" });
    await expect(resolveCloudId("https://company.atlassian.net")).rejects.toThrow("jira.cloudId.error");
  });
});


describe("locked Jira workspace egress", () => {
  it("does not send a token to a mismatched workspace", async () => {
    vi.stubEnv("VITE_JIRA_DEFAULT_SITE_URL", "https://company.atlassian.net");
    vi.stubEnv("VITE_JIRA_LOCK_SITE_URL", "true");
    const f = stubFetch({});
    await expect(getMyself({ ...apiKey, baseUrl: "https://other.atlassian.net" })).rejects.toThrow("jira.siteLocked");
    expect(f).not.toHaveBeenCalled();
  });

  it("checks a scoped token's Cloud ID against the locked site before sending credentials", async () => {
    vi.stubEnv("VITE_JIRA_DEFAULT_SITE_URL", "https://locked.atlassian.net");
    vi.stubEnv("VITE_JIRA_LOCK_SITE_URL", "true");
    const f = stubFetch({ cloudId: CLOUD_ID });
    await expect(getMyself({ ...apiKey, baseUrl: "https://locked.atlassian.net", tokenType: "scoped", cloudId: "00000000-0000-0000-0000-000000000000" })).rejects.toThrow("jira.cloudId.error");
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1].headers).not.toHaveProperty("Authorization");
  });
});
