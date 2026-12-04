import type { JiraCandidateProfile } from "@/types/messages";
import { useEffect, useState } from "react";
import { ExternalLink, Eye, EyeOff, Loader2 } from "lucide-react";
import { SiJirasoftware as Jira } from "@icons-pack/react-simple-icons";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { ConnectedBadge } from "@/sidepanel/components/ConnectedBadge";
import { FieldRow } from "@/sidepanel/components/FieldRow";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { jiraEnvDefaults, isJiraApiTokenOnly, isJiraSiteLocked, enforceJiraSite } from "@/lib/jira-build-policy";
import { useSettingsStore, jiraHostLabel } from "@/store/settings-store";
import type { JiraAccount } from "@/types/platform";
import type {
  JiraApiKeyAuth,
  JiraMyself,
  JiraOAuthAuth,
  JiraSite,
} from "@/types/jira";
import { isCredentialSafeUrl } from "@/lib/loopback-host";
import type { OAuthStartResultMsg } from "@/types/messages";
import { isOAuthCancelled, sendBg } from "@/lib/bg-client";
import { AssigneeField } from "@/sidepanel/tabs/jiraFields/AssigneeField";
import { IssueTypeCombobox } from "@/sidepanel/tabs/IssueTypeCombobox";
import { ProjectCombobox } from "@/sidepanel/tabs/ProjectCombobox";
import { connectMethods, type ConnectFlowProps } from "@/sidepanel/tabs/integrationsTabUtils";
import { ConnectMethodDialog } from "./ConnectMethodDialog";
import { useAutoStart } from "./useAutoStart";
import { ReconnectConfirmDialog } from "./ReconnectConfirmDialog";

// 빌드 env 기본값. 사내 배포 빌드는 워크스페이스 URL을 고정해 사용자가 틀리게 입력하지 못하게 한다.
const JIRA_ENV_DEFAULTS = jiraEnvDefaults();

export function JiraConnectedBody() {
  const t = useT();
  return (
    <>
      <JiraSummary />
      <FieldRow label={t("jira.project")}>
        <ProjectCombobox />
      </FieldRow>
      <FieldRow label={t("jira.defaultIssueType")}>
        <IssueTypeCombobox />
      </FieldRow>
      <DefaultAssigneeField />
      <SetupDialog />
    </>
  );
}

// 유저 *검색*은 사이트 전역이라 project 없이도 고를 수 있다(6개 중 유일하게 선행 불요).
// 다만 담당자 자체는 프로젝트 스코프라(assignable user = 프로젝트 권한) 프로젝트가 바뀌면 비운다 — ProjectCombobox.
function DefaultAssigneeField() {
  const t = useT();
  const account = useSettingsStore((s) => s.accounts.jira);
  const updateJiraAccount = useSettingsStore((s) => s.updateJiraAccount);
  if (!account) return null;
  return (
    <FieldRow label={t("field.assignee.label")}>
      <AssigneeField
        value={account.assigneeId}
        fallbackLabel={account.assigneeName}
        onChange={(assigneeId, assigneeName) =>
          updateJiraAccount({ assigneeId, assigneeName })
        }
      />
    </FieldRow>
  );
}

type OAuthClassified = { kind: "noJira" } | { kind: "general"; message: string };

class NoJiraSitesError extends Error {
  constructor(message: string) { super(message); this.name = "NoJiraSitesError"; }
}

function classifyOAuthClassified(err: unknown): OAuthClassified | null {
  if (err instanceof NoJiraSitesError) return { kind: "noJira" };
  if (isOAuthCancelled(err)) return null;
  const msg = err instanceof Error ? err.message : String(err);
  return { kind: "general", message: msg };
}

export function JiraConnectFlow({
  connected,
  onConnected,
  autoStart,
  onAutoStartHandled,
}: ConnectFlowProps) {
  const t = useT();
  const setAccount = useSettingsStore((s) => s.setAccount);

  const [oauthAvailable, setOauthAvailable] = useState<boolean | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [methodOpen, setMethodOpen] = useState(false);
  const [apiKeyOpen, setApiKeyOpen] = useState(false);
  const [reconnectConfirmOpen, setReconnectConfirmOpen] = useState(false);
  const [candidate, setCandidate] = useState<OAuthStartResultMsg | null>(null);

  useEffect(() => {
    let cancelled = false;
    sendBg<{ available: boolean }>({ type: "oauth.available" })
      .then((res) => !cancelled && setOauthAvailable(res.available))
      .catch(() => !cancelled && setOauthAvailable(false));
    return () => {
      cancelled = true;
    };
  }, []);

  function showOAuthError(err: unknown) {
    const classified = classifyOAuthClassified(err);
    if (!classified) return;
    if (classified.kind === "noJira") {
      toast.error(t("jira.oauthError.noJira.title"), {
        description: t("jira.oauthError.noJira.body"),
        action: {
          label: t("jira.switchAccount"),
          onClick: () => window.open("https://id.atlassian.com/logout", "_blank"),
        },
      });
    } else {
      toast.error(classified.message);
    }
  }

  async function startOAuth() {
    setConnecting(true);
    try {
      const result = await sendBg<OAuthStartResultMsg>({ type: "oauth.start" });
      if (result.sites.length === 0) {
        throw new NoJiraSitesError(t("jira.noJiraSites"));
      }
      if (result.sites.length === 1) {
        await finalize(result, result.sites[0]);
      } else {
        setCandidate(result);
      }
    } catch (err) {
      showOAuthError(err);
    } finally {
      setConnecting(false);
    }
  }

  async function finalize(result: OAuthStartResultMsg, site: JiraSite) {
    setConnecting(true);
    try {
      const auth: JiraOAuthAuth = {
        kind: "oauth",
        grantId: crypto.randomUUID(),
        cloudId: site.id,
        siteUrl: site.url,
        email: "",
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        expiresAt: result.expiresAt,
      };
      const candidate = await sendBg<JiraCandidateProfile>({
        type: "jira.myself",
        context: "candidate",
        config: auth,
      });
      const next: JiraAccount = {
        platform: "jira",
        connectedAt: Date.now(),
        auth: { ...candidate.auth, email: candidate.profile.emailAddress },
      };
      setAccount("jira", next);
      onConnected();
      setCandidate(null);
    } catch (err) {
      showOAuthError(err);
    } finally {
      setConnecting(false);
    }
  }

  const methods = connectMethods(oauthAvailable);

  function handleClick() {
    if (methods.length === 0) return;
    if (connecting) return;
    if (methods.includes("oauth")) {
      setMethodOpen(true);
    } else if (connected) {
      // 토큰 직행은 수단 선택 다이얼로그를 안 지나므로 초기화 안내가 없다.
      setReconnectConfirmOpen(true);
    } else {
      setApiKeyOpen(true);
    }
  }

  useAutoStart({
    autoStart,
    ready: methods.length > 0 && !connecting,
    onHandled: onAutoStartHandled,
    start: handleClick,
  });

  return (
    <>
      <Button
        variant="outline"
        onClick={handleClick}
        disabled={methods.length === 0}
        aria-disabled={connecting}
        className="relative w-full justify-center gap-2 aria-disabled:cursor-not-allowed"
      >
        {connecting && (
          <span className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-4 w-4 animate-spin" />
          </span>
        )}
        <span className={`inline-flex min-w-0 max-w-full items-center gap-2 ${connecting ? "opacity-0" : ""}`}>
          <Jira className="h-4 w-4" color="default" />
          <span className="truncate">
            {connected
              ? t("platform.reconnect", { platform: t("platform.tab.jira") })
              : t("platform.connectPlatform", { platform: t("platform.tab.jira") })}
          </span>
        </span>
      </Button>

      <ReconnectConfirmDialog
        open={reconnectConfirmOpen}
        onOpenChange={setReconnectConfirmOpen}
        platformLabel={t("platform.tab.jira")}
        onConfirm={() => setApiKeyOpen(true)}
      />
      <ConnectMethodDialog
        reconnect={connected}
        open={methodOpen}
        onOpenChange={setMethodOpen}
        platformLabel={t("platform.tab.jira")}
        oauthLabel={t("platform.connectMethod.oauth")}
        tokenLabel={t("jira.apiTokenButton")}
        onChooseOAuth={() => void startOAuth()}
        onChooseToken={() => setApiKeyOpen(true)}
      />
      <ApiKeyDialog open={apiKeyOpen} onOpenChange={setApiKeyOpen} onConnected={onConnected} />
      <JiraSiteDialog
        open={!!candidate}
        onOpenChange={(v) => {
          if (!v) setCandidate(null);
        }}
        sites={candidate?.sites ?? []}
        connecting={connecting}
        onSelect={(site) => {
          if (candidate) void finalize(candidate, site);
        }}
      />
    </>
  );
}

export function JiraSiteDialog({
  open,
  onOpenChange,
  sites,
  connecting,
  onSelect,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  sites: JiraSite[];
  connecting: boolean;
  onSelect: (site: JiraSite) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[90vw] max-w-[800px] gap-5 rounded-3xl p-6 sm:rounded-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl">{t("jira.selectSite")}</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          {sites.map((site) => (
            <Button
              key={site.id}
              variant="outline"
              // 8개 폼 공통 패턴 — aria-disabled는 클릭이 실제로 들어오므로 핸들러 가드가 짝이다.
              aria-disabled={connecting}
              onClick={() => { if (connecting) return; onSelect(site); }}
              className="h-auto justify-start gap-2 px-3 py-2 text-xs aria-disabled:cursor-not-allowed"
            >
              {site.avatarUrl ? (
                <img src={site.avatarUrl} alt="" className="h-6 w-6 rounded" />
              ) : null}
              <div className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{site.name}</span>
                <span className="truncate text-muted-foreground">{site.url}</span>
              </div>
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ApiKeyDialog({
  open,
  onOpenChange,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConnected: () => void;
}) {
  const t = useT();
  const setAccount = useSettingsStore((s) => s.setAccount);
  const [baseUrl, setBaseUrl] = useState(JIRA_ENV_DEFAULTS.siteUrl ?? "");
  const [email, setEmail] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [scoped, setScoped] = useState(isJiraApiTokenOnly);
  const [showToken, setShowToken] = useState(false);
  const [validating, setValidating] = useState(false);
  const siteLocked = isJiraSiteLocked();

  useEffect(() => {
    if (!open) {
      setApiToken("");
      setShowToken(false);
    }
  }, [open]);

  const trimmed: JiraApiKeyAuth = {
    kind: "apiKey",
    baseUrl: baseUrl.trim(),
    email: email.trim(),
    apiToken: apiToken.trim(),
  };
  const canValidate =
    !!trimmed.baseUrl && !!trimmed.email && !!trimmed.apiToken && !validating;

  async function handleValidate() {
    if (validating) return;
    let parsed: URL;
    try {
      parsed = new URL(trimmed.baseUrl);
    } catch {
      toast.error(t("jira.workspaceUrl.invalid"));
      return;
    }
    // API 토큰이 Basic 헤더로 나가므로 평문 http는 loopback(로컬 인스턴스)만 허용한다.
    if (!isCredentialSafeUrl(parsed)) {
      toast.error(t("jira.workspaceUrl.insecure"));
      return;
    }
    setValidating(true);
    try {
      enforceJiraSite(trimmed.baseUrl);
      let auth: JiraApiKeyAuth = trimmed;
      if (scoped) {
        // scoped 토큰은 Cloud ID가 있어야 호출된다. 고르면 워크스페이스에서 자동으로 얻는다.
        const { cloudId } = await sendBg<{ cloudId: string }>({
          type: "jira.resolveCloudId",
          baseUrl: trimmed.baseUrl,
        });
        auth = { ...trimmed, tokenType: "scoped", cloudId };
      }
      const profile = await sendBg<JiraMyself>({
        type: "jira.myself",
        config: auth,
      });
      auth = { ...auth, accountId: profile.accountId };
      const next: JiraAccount = {
        platform: "jira",
        connectedAt: Date.now(),
        auth,
        projectKey: profile.defaultProjectKey,
      };
      setAccount("jira", next);
      setApiToken("");
      setShowToken(false);
      onConnected();
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setValidating(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!validating) onOpenChange(next); }}>
      <DialogContent className="w-[90vw] max-w-[800px] gap-5 rounded-3xl p-6 sm:rounded-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl">{t("jira.apiKeyDialog.title")}</DialogTitle>
          <DialogDescription>
            {t("jira.apiKeyDialog.body")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <FieldRow label={t("jira.workspaceUrl")} htmlFor="jira-baseUrl">
            <Input
              id="jira-baseUrl"
              placeholder={t("jira.workspaceUrlPlaceholder")}
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              disabled={siteLocked}
              autoComplete="off"
              spellCheck={false}
            />
            {siteLocked && (
              <p className="text-xs text-muted-foreground">{t("jira.siteLocked")}</p>
            )}
          </FieldRow>

          <FieldRow label={t("jira.email")} htmlFor="jira-email">
            <Input
              id="jira-email"
              type="email"
              placeholder={t("jira.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
            />
          </FieldRow>

          <FieldRow
            label={t("jira.apiToken")}
            htmlFor="jira-token"
            labelAction={
              <a
                href="https://id.atlassian.com/manage-profile/security/api-tokens"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
              >
                {t("platform.getToken")}
                <ExternalLink className="h-3 w-3" />
              </a>
            }
          >
            <div className="relative">
              <Input
                id="jira-token"
                type={showToken ? "text" : "password"}
                className="pr-10"
                placeholder={t("jira.apiTokenPlaceholder")}
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                autoComplete="off"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={t(showToken ? "jira.apiToken.hide" : "jira.apiToken.show")}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              >
                {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </FieldRow>

          <label className="flex items-center gap-2 text-sm">
            <select
              aria-label={t("jira.tokenType")}
              value={scoped ? "scoped" : "unscoped"}
              disabled={validating}
              onChange={(e) => setScoped(e.target.value === "scoped")}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            >
              <option value="scoped">{t("jira.scopedToken")}</option>
              <option value="unscoped">{t("jira.standardToken")}</option>
            </select>
          </label>
          <p className="text-xs text-muted-foreground">{t(scoped ? "jira.scopedTokenHelp" : "jira.standardTokenHelp")}</p>

        </div>

        <DialogFooter className="flex-row justify-end">
          <Button variant="outline" disabled={validating} onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button onClick={handleValidate} disabled={!canValidate && !validating} aria-disabled={validating} className="relative aria-disabled:cursor-not-allowed">
            {validating && (
              <span className="absolute inset-0 flex items-center justify-center">
                <Loader2 className="h-4 w-4 animate-spin" />
              </span>
            )}
            <span className={validating ? "opacity-0" : undefined}>
              {t("common.verify")}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SetupDialog() {
  const t = useT();
  const jiraAccount = useSettingsStore((s) => s.accounts.jira);
  const removeAccount = useSettingsStore((s) => s.removeAccount);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (jiraAccount && !jiraAccount.projectKey) {
      setOpen(true);
    }
  }, [jiraAccount]);

  function handleCancel() {
    setOpen(false);
    removeAccount("jira");
  }

  function handleComplete() {
    if (!jiraAccount?.projectKey) return;
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) handleCancel();
      }}
    >
      <DialogContent
        className="w-[90vw] max-w-[800px] gap-5 rounded-3xl p-6 sm:rounded-3xl"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="text-xl">{t("jira.projectDialog.title")}</DialogTitle>
          <DialogDescription>
            {t("jira.projectDialog.body")}
          </DialogDescription>
        </DialogHeader>

        <FieldRow label={t("jira.projectDialog.label")}>
          <ProjectCombobox />
        </FieldRow>

        <DialogFooter className="flex-row justify-end">
          <Button variant="outline" onClick={handleCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            disabled={!jiraAccount?.projectKey}
            onClick={handleComplete}
          >
            {t("common.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function JiraSummary() {
  const t = useT();
  const jiraAccount = useSettingsStore((s) => s.accounts.jira);
  if (!jiraAccount) return null;

  const auth = jiraAccount.auth;
  const host = jiraHostLabel(auth);
  const kindLabel = auth.kind === "oauth" ? t("jira.auth.kind.oauth") : t("jira.auth.kind.apiToken");

  return (
    <div className="flex flex-col gap-1.5">
      <Card>
        <CardContent className="flex items-center justify-between px-4 py-3">
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-base font-medium text-foreground">{host}</span>
            <span className="truncate text-sm text-muted-foreground">{auth.email}</span>
          </div>
          <ConnectedBadge>{kindLabel}</ConnectedBadge>
        </CardContent>
      </Card>
    </div>
  );
}
