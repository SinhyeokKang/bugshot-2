import { resolveJiraEnvDefaults } from "./jira-defaults";
import { t } from "@/i18n";

export function isInternalBuild(): boolean {
  return import.meta.env.MODE === "internal";
}

export function isJiraApiTokenOnly(): boolean {
  const mode = import.meta.env.VITE_JIRA_AUTH_MODE;
  return mode === "api-token" || (isInternalBuild() && mode !== "auto");
}

export function jiraDefaultProjectKey(): string | undefined {
  return (import.meta.env.VITE_JIRA_DEFAULT_PROJECT_KEY ?? "").trim() || undefined;
}

// Cloud site lock is a background egress constraint, not just a disabled input.
// Compare normalized, root-only HTTPS origins. Never silently unlock invalid config.
export function normalizeJiraCloudSite(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || url.port) return null;
    return url.origin;
  } catch { return null; }
}

export function assertJiraSiteAllowed(site: string, configuredSite?: string, lock?: string): void {
  if ((lock ?? "").trim().toLowerCase() !== "true") return;
  const expected = normalizeJiraCloudSite(configuredSite ?? "");
  if (!expected || normalizeJiraCloudSite(site) !== expected) {
    throw new Error(t("jira.siteLocked"));
  }
}

export function enforceJiraSite(site: string): void {
  assertJiraSiteAllowed(site, import.meta.env.VITE_JIRA_DEFAULT_SITE_URL, import.meta.env.VITE_JIRA_LOCK_SITE_URL);
}

export function isJiraSiteLocked(): boolean {
  return (import.meta.env.VITE_JIRA_LOCK_SITE_URL ?? "").trim().toLowerCase() === "true";
}

export function jiraEnvDefaults() {
  return resolveJiraEnvDefaults({
    siteUrl: import.meta.env.VITE_JIRA_DEFAULT_SITE_URL,
    lockSiteUrl: import.meta.env.VITE_JIRA_LOCK_SITE_URL,
  });
}
