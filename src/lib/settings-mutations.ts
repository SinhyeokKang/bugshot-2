import type { JiraAccount } from "@/types/platform";
import type { Accounts, PlatformId, LastSubmitFieldsByPlatform } from "@/types/platform";
import type { SettingsData } from "./settings-migrations";
import { ACCOUNT_IDENTITY_FIELDS, accountIdentityExcluded, sameAuthIdentity, sameOAuthGrant } from "./settings-storage";

function sameJiraTokenAccount(a: JiraAccount, b: JiraAccount): boolean {
  const left = a.auth, right = b.auth;
  if (left.kind !== "apiKey" || right.kind !== "apiKey") return false;
  const site = (value: string) => value.trim().replace(/\\/+$/, "");
  if (site(left.baseUrl) !== site(right.baseUrl)) return false;
  if (left.accountId && right.accountId) return left.accountId === right.accountId;
  return left.email.trim().toLowerCase() === right.email.trim().toLowerCase();
}

type Auth = NonNullable<Accounts[PlatformId]>["auth"];
export type SettingsIntent =
  | { kind: "connect"; platform: PlatformId; account: Accounts[PlatformId] }
  | { kind: "disconnect"; platform: PlatformId }
  | { kind: "disconnectAll" }
  | { kind: "accountPatch"; platform: PlatformId; expected?: Auth; patch: object }
  | { kind: "prefill"; platform: PlatformId; expected?: Auth; fields: LastSubmitFieldsByPlatform[PlatformId] }
  | { kind: "settings"; patch: { titlePrefix?: string; lastSubmittedPlatform?: PlatformId } };

export function applySettingsIntent(input: { accounts: Accounts; lastSubmitFields: LastSubmitFieldsByPlatform; titlePrefix: string }, intent: SettingsIntent): SettingsData {
  const state = { ...input, accounts: { ...input.accounts }, lastSubmitFields: { ...input.lastSubmitFields } };
  if (intent.kind === "settings") return { ...state, ...intent.patch };
  if (intent.kind === "disconnectAll") return { ...state, accounts: {}, lastSubmitFields: {} };
  const p = intent.platform;
  const current = state.accounts[p];
  if (intent.kind === "disconnect") {
    delete state.accounts[p]; delete state.lastSubmitFields[p];
  } else if (intent.kind === "connect") {
    const next = intent.account;
    if (p === "jira" && current?.platform === "jira" && next?.platform === "jira" && sameJiraTokenAccount(current, next)) {
      // Preserve project and prefill preferences, never the old credentials.
      state.accounts.jira = { ...next, projectKey: current.projectKey ?? next.projectKey, issueTypeId: current.issueTypeId, issueTypeName: current.issueTypeName, assigneeId: current.assigneeId, assigneeName: current.assigneeName };
      return state;
    }
    const same = current && next && sameAuthIdentity(next.auth as unknown as Record<string, unknown>, current.auth as unknown as Record<string, unknown>, accountIdentityExcluded(p)) &&
      ACCOUNT_IDENTITY_FIELDS[p].every((key) => (next as unknown as Record<string, unknown>)[key] === (current as unknown as Record<string, unknown>)[key]);
    if (!same) delete state.lastSubmitFields[p];
    Object.assign(state.accounts, { [p]: next });
  } else if (current && intent.expected && sameOAuthGrant(p, intent.expected, current.auth)) {
    if (intent.kind === "accountPatch") Object.assign(state.accounts, { [p]: { ...current, ...intent.patch } });
    else Object.assign(state.lastSubmitFields, { [p]: intent.fields });
  }
  return state;
}
