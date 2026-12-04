import { describe, expect, it } from "vitest";
import { resolveJiraEnvDefaults } from "../jira-defaults";

describe("resolveJiraEnvDefaults", () => {
  it("값이 없으면 기본값도 잠금도 없다", () => {
    expect(resolveJiraEnvDefaults({})).toEqual({ siteUrl: null, lockSiteUrl: false });
  });

  it("https site URL을 trailing slash 없이 정규화한다", () => {
    expect(
      resolveJiraEnvDefaults({ siteUrl: " https://company.atlassian.net/ " }),
    ).toEqual({ siteUrl: "https://company.atlassian.net", lockSiteUrl: false });
  });

  it("평문 http 원격 호스트는 기본값으로 쓰지 않는다(Basic 헤더 보호)", () => {
    expect(resolveJiraEnvDefaults({ siteUrl: "http://jira.corp", lockSiteUrl: "true" }))
      .toEqual({ siteUrl: null, lockSiteUrl: false });
  });

  it("loopback http는 credential-safe라 허용한다", () => {
    expect(resolveJiraEnvDefaults({ siteUrl: "http://localhost:8080" }).siteUrl)
      .toBe("http://localhost:8080");
  });

  it("잘못된 URL은 null이다", () => {
    expect(resolveJiraEnvDefaults({ siteUrl: "not a url" }).siteUrl).toBeNull();
  });

  it("lock은 'true'일 때만 켜지고 site가 있어야 유효하다", () => {
    expect(resolveJiraEnvDefaults({ siteUrl: "https://a.atlassian.net", lockSiteUrl: "TRUE" }).lockSiteUrl)
      .toBe(true);
    expect(resolveJiraEnvDefaults({ siteUrl: "https://a.atlassian.net", lockSiteUrl: "1" }).lockSiteUrl)
      .toBe(false);
    expect(resolveJiraEnvDefaults({ lockSiteUrl: "true" }).lockSiteUrl).toBe(false);
  });
});
