import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { crx } from "@crxjs/vite-plugin";
import path from "node:path";
import manifest from "./manifest.config";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const isInternalBuild = mode === "internal";
  const internalAuthMode = env.VITE_JIRA_AUTH_MODE === "auto" ? "auto" : "api-token";
  const directOAuth = isInternalBuild && internalAuthMode === "auto" &&
    env.VITE_JIRA_OAUTH_TRANSPORT === "direct";
  // Use a non-VITE input so the credential is never implicitly exposed to other
  // bundles. Only an explicit internal direct build injects it (still extractable).
  const directSecret = directOAuth ? (env.ATLASSIAN_CLIENT_SECRET ?? "").trim() : "";
  if (directOAuth && (!directSecret || !(env.VITE_ATLASSIAN_CLIENT_ID ?? "").trim())) {
    throw new Error("Direct Jira OAuth requires VITE_ATLASSIAN_CLIENT_ID and ATLASSIAN_CLIENT_SECRET");
  }
  const isStoreBuild = process.env.BUGSHOT_STORE_BUILD === "1";
  if (directOAuth && isStoreBuild) throw new Error("Direct Jira OAuth must not be built for the public store");
  const isE2eBuild = process.env.BUGSHOT_E2E_BUILD === "1";
  // PostHog 키도 store 빌드에서만 PROD 값을 승격 → dev/일반/e2e는 빈 값으로 전송 no-op.
  const posthogKey = isInternalBuild ? "" : isStoreBuild
    ? env.VITE_POSTHOG_KEY_PROD ?? ""
    : env.VITE_POSTHOG_KEY ?? "";
  // e2e 전용: 앱을 부팅하지 않는 빈 확장 페이지. Playwright는 crxjs가 type:module로 emit하는
  // 서비스워커의 실행 컨텍스트를 못 잡아 worker.evaluate가 hang하므로, chrome.* API 평가를 이
  // 특권 확장 페이지(page.evaluate는 정상)에서 수행한다. dist(배포)엔 미포함.
  const e2eEvalHostPlugin: Plugin | false = isE2eBuild && {
    name: "e2e-eval-host",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "e2e-eval.html",
        source: "<!doctype html><meta charset=utf-8><title>e2e-eval</title>",
      });
    },
  };
  return {
    plugins: [react(), crx({ manifest }), e2eEvalHostPlugin].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    define: {
      "import.meta.env.VITE_ATLASSIAN_CLIENT_SECRET": JSON.stringify(directSecret),
      "import.meta.env.VITE_JIRA_OAUTH_TRANSPORT": JSON.stringify(directOAuth ? "direct" : "proxy"),
      ...(isInternalBuild ? {
        "import.meta.env.VITE_JIRA_AUTH_MODE": JSON.stringify(internalAuthMode),
        "import.meta.env.VITE_ATLASSIAN_CLIENT_ID": JSON.stringify(internalAuthMode === "auto" ? env.VITE_ATLASSIAN_CLIENT_ID ?? "" : ""),
        "import.meta.env.VITE_OAUTH_PROXY_URL": JSON.stringify(internalAuthMode === "auto" && !directOAuth ? env.VITE_OAUTH_PROXY_URL ?? "" : ""),
      } : {}),
      "import.meta.env.VITE_POSTHOG_KEY": JSON.stringify(posthogKey),
      // 여기 없으면 SW 번들에서 값이 통째로 사라져 analytics가 코드 폴백으로 떨어진다 —
      // 집계 host는 docs/privacy에 명시된 값이라 빌드 타임에 박아 둔다.
      "import.meta.env.VITE_POSTHOG_HOST": JSON.stringify(env.VITE_POSTHOG_HOST ?? ""),
    },
    build: { outDir: isE2eBuild ? "dist-e2e" : "dist" },
    server: {
      port: 5173,
      strictPort: true,
      hmr: { port: 5173 },
    },
  };
});
