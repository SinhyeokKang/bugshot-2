import { describe, expect, it } from "vitest";
import { isJiraMessage, isTrustedJiraSender } from "../jira-message-guard";
describe("Jira message trust boundary", () => {
  it("covers all Jira and its OAuth routes without blocking recorder messages", () => {
    expect(isJiraMessage("jira.createIssue")).toBe(true);
    expect(isJiraMessage("jira.resolveCloudId")).toBe(true);
    expect(isJiraMessage("oauth.start")).toBe(true);
    expect(isJiraMessage("github.oauth.start")).toBe(false);
    expect(isJiraMessage("ping")).toBe(false);
  });
  it("only allows the extension's own origin and ID", () => {
    expect(isTrustedJiraSender({ id: "abc", origin: "chrome-extension://abc" }, "abc")).toBe(true);
    expect(isTrustedJiraSender({ id: "abc", origin: "https://example.com" }, "abc")).toBe(false);
    expect(isTrustedJiraSender({ id: "other", origin: "chrome-extension://abc" }, "abc")).toBe(false);
    expect(isTrustedJiraSender({}, "abc")).toBe(false);
  });
});
