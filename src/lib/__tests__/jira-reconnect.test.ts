import { describe, expect, it } from "vitest";
import { applySettingsIntent } from "../settings-mutations";
import type { JiraAccount } from "@/types/platform";
const old: JiraAccount = { platform: "jira", connectedAt: 1, auth: { kind: "apiKey", baseUrl: "https://company.atlassian.net/", email: "qa@example.com", apiToken: "old", accountId: "u1" }, projectKey: "QA", issueTypeId: "10001" };
const input = { accounts: { jira: old }, lastSubmitFields: {}, titlePrefix: "" };
describe("Jira API token reconnect", () => {
  it("preserves project and issue type for the same verified account but replaces its token", () => {
    const next: JiraAccount = { platform: "jira", connectedAt: 2, auth: { kind: "apiKey", baseUrl: "https://company.atlassian.net", email: "qa@example.com", apiToken: "new", accountId: "u1" } };
    const result = applySettingsIntent(input, { kind: "connect", platform: "jira", account: next });
    expect(result.accounts.jira).toMatchObject({ projectKey: "QA", issueTypeId: "10001", auth: { apiToken: "new" } });
  });
  it("does not inherit defaults for a different account or workspace", () => {
    const next: JiraAccount = { platform: "jira", connectedAt: 2, auth: { kind: "apiKey", baseUrl: "https://company.atlassian.net", email: "qa@example.com", apiToken: "new", accountId: "u2" } };
    expect(applySettingsIntent(input, { kind: "connect", platform: "jira", account: next }).accounts.jira?.projectKey).toBeUndefined();
  });
  it("disconnect removes the entire persisted account", () => {
    expect(applySettingsIntent(input, { kind: "disconnect", platform: "jira" }).accounts.jira).toBeUndefined();
  });
});
