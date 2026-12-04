# Internal Jira-only authentication build

This profile is for Jira Cloud teams that are allowed to install unpacked Chrome extensions and create individual API tokens. No OAuth application, OAuth proxy, server, shared token or database is needed. It does not override organization policy.

## Build and distribute

Use Node 24 and the repository's pnpm version. From the repository root:

```sh
pnpm install --frozen-lockfile
cp .env.internal.example .env.internal.local
```

Configure the local file:

```dotenv
VITE_JIRA_DEFAULT_SITE_URL=https://company.atlassian.net
VITE_JIRA_LOCK_SITE_URL=true
VITE_JIRA_DEFAULT_PROJECT_KEY=QA
VITE_JIRA_AUTH_MODE=api-token
```

Use your real Jira site and project key, or leave the project blank. A locked site must be a root HTTPS URL. Incorrect or absent locked site configuration rejects Jira requests rather than silently unlocking them. If site lock is not wanted, set it to false explicitly. The default project is used only when the authenticated account can retrieve that project; otherwise select it manually.

```sh
pnpm build:internal
(cd dist && zip -r ../bugshot-internal.zip .)
```

This mode forces Jira API-token authentication, clears the Jira OAuth client ID and shared proxy URL, and disables PostHog analytics. Proxy-dependent OAuth methods are therefore unavailable in this mode; normal builds are unchanged. Process environment variables have Vite's normal precedence for site/project defaults. Do not put any user's token into environment files.

Extract the ZIP, open `chrome://extensions`, enable Developer mode if allowed, and choose Load unpacked with the extracted directory. Update by replacing the files in the same directory and pressing Reload. Internal builds have a distinct, stable manifest public key. The first switch from an older/original build creates a separate extension storage namespace: users must reconnect, and existing drafts/settings do not migrate automatically. Keep the old extension until its local drafts have been safely exported or submitted. Do not change the key between internal releases.

## Connect

1. Open Integrations → Jira.
2. Use the Jira workspace URL and your Atlassian account email. If configured, the workspace input is locked.
3. Visit [Atlassian API tokens](https://id.atlassian.com/manage-profile/security/api-tokens). Create a token in your own account and set an expiry date according to organization policy.
4. Prefer **Scoped token** and choose the Jira scopes that cover the functions you need. Check the current [Jira REST scope reference](https://developer.atlassian.com/cloud/jira/platform/scopes-for-oauth-2-3LO-and-forge-apps/) and [Jira Software REST scope reference](https://developer.atlassian.com/cloud/jira/software/jira-software-rest-api-scopes/). For granular scopes, verify access to your profile, projects, issue types, issue creation/editing, attachments, users and optional board/sprint features against the individual endpoint documentation. Scope names and availability in the token creation UI may vary. A successful profile request does not prove all submission permissions.
5. Paste the token and choose Verify. Scoped tokens use the Atlassian API gateway and the Cloud ID is resolved automatically. Choose Standard API token only if your organization allows unscoped tokens.
6. Select a project and issue type if not already configured. For a smoke test create a disposable issue and verify that its screenshot/video/log attachment opens in Jira.

The user's Jira permissions still apply: Browse Projects, Create Issues, Create Attachments, Edit Issues and, where used, Assign Issues and Link Issues. A 403 or a scoped endpoint's 401 can indicate insufficient scope or project access, not token expiration. If the profile also rejects the stored token, reconnect with a replacement token; the original issue/draft recovery flow remains available. Disconnect removes the locally saved credential but does not revoke it at Atlassian; revoke it separately if needed.

## Privacy and limitations

Reports go directly to Jira. Cloud ID discovery performs a credential-free request to the configured site at `/_edge/tenant_info`. Scoped API requests send the user's API token to `https://api.atlassian.com/ex/jira/{cloudId}`; standard token requests go to the selected Jira site. API credentials are held in local Chrome extension storage, not a hardware-backed/encrypted vault. The internal build limits storage access to trusted extension contexts; Jira background messages require the extension's own origin and ID.

The extension still needs broad host permissions for its existing screenshot, replay and recording behavior (see [permission rationale](PERMISSION.md)). This profile does not turn BugShot into a company-wide security policy enforcement tool. Review captured material before submission and deploy only where approved. The normal build and other integrations remain available according to their configuration.

## Verification

```sh
pnpm typecheck
pnpm test
pnpm build:internal
BUGSHOT_INTERNAL_SMOKE=1 pnpm test:e2e internal-build.spec.ts
```

For CI/browser smoke tests use a fake site and token; never store real credentials in CI or source. The automated smoke tests do not replace a real Jira permission/attachment check.
