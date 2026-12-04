import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/i18n", () => ({ t: (key: string) => key }));
import { assertJiraSiteAllowed, isJiraApiTokenOnly, normalizeJiraCloudSite, jiraDefaultProjectKey } from "../jira-build-policy";

afterEach(() => vi.unstubAllEnvs());
describe("Jira internal policy", () => {
  it("normalizes a root HTTPS origin and rejects credentials, path, query and non-HTTPS", () => {
    expect(normalizeJiraCloudSite(" https://COMPANY.atlassian.net/ ")).toBe("https://company.atlassian.net");
    for (const value of ["https://user@company.atlassian.net", "https://company.atlassian.net/other", "https://company.atlassian.net/?q=1", "http://company.atlassian.net", "https://company.atlassian.net:8443"]) {
      expect(normalizeJiraCloudSite(value)).toBeNull();
    }
  });
  it("rejects mismatched and missing locked sites", () => {
    expect(() => assertJiraSiteAllowed("https://company.atlassian.net/", "https://company.atlassian.net", "TRUE")).not.toThrow();
    expect(() => assertJiraSiteAllowed("https://other.atlassian.net", "https://company.atlassian.net", "true")).toThrow("jira.siteLocked");
    expect(() => assertJiraSiteAllowed("https://company.atlassian.net", "", "true")).toThrow();
    expect(() => assertJiraSiteAllowed("https://company.atlassian.net", "", "false")).not.toThrow();
  });
  it("defaults internal builds to API token, but permits explicit dual authentication", () => {
    vi.stubEnv("MODE", "internal");
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "");
    expect(isJiraApiTokenOnly()).toBe(true);
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "auto");
    expect(isJiraApiTokenOnly()).toBe(false);
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "api-token");
    expect(isJiraApiTokenOnly()).toBe(true);
    vi.stubEnv("MODE", "test");
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "api-token");
    expect(isJiraApiTokenOnly()).toBe(true);
    vi.stubEnv("VITE_JIRA_AUTH_MODE", "");
    expect(isJiraApiTokenOnly()).toBe(false);
  });
  it("reads the optional project key", () => {
    vi.stubEnv("VITE_JIRA_DEFAULT_PROJECT_KEY", " QA ");
    expect(jiraDefaultProjectKey()).toBe("QA");
  });
});
