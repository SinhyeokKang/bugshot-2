import { isCredentialSafeUrl } from "./loopback-host";

export interface JiraEnvDefaults {
  siteUrl: string | null;
  lockSiteUrl: boolean;
}

// 빌드 env(VITE_JIRA_DEFAULT_SITE_URL / VITE_JIRA_LOCK_SITE_URL)를 판정한다.
// 자격증명이 실려 나갈 URL이므로 credential-safe가 아니면 기본값으로 쓰지 않는다.
// lock은 유효한 site가 있을 때만 의미가 있다.
export function resolveJiraEnvDefaults(env: {
  siteUrl?: string;
  lockSiteUrl?: string;
}): JiraEnvDefaults {
  const raw = (env.siteUrl ?? "").trim().replace(/\/+$/, "");
  let siteUrl: string | null = null;
  if (raw) {
    try {
      if (isCredentialSafeUrl(new URL(raw))) siteUrl = raw;
    } catch {
      siteUrl = null;
    }
  }
  const lockSiteUrl =
    siteUrl !== null && (env.lockSiteUrl ?? "").trim().toLowerCase() === "true";
  return { siteUrl, lockSiteUrl };
}
