import { test, expect, chromium, type BrowserContext } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test.skip(process.env.BUGSHOT_INTERNAL_SMOKE !== "1", "Requires pnpm build:internal");

test("internal build respects OAuth policy, protects locked site and persists local settings on restart", async () => {
  test.setTimeout(120_000);
  const dist = path.resolve("dist");
  const manifest = JSON.parse(await readFile(path.join(dist, "manifest.json"), "utf8")) as { side_panel: { default_path: string }; key?: string };
  expect(manifest.key).toBeTruthy();
  const profile = await mkdtemp(path.join(tmpdir(), "bugshot-internal-"));
  let context: BrowserContext | undefined;
  const launch = async () => {
    context = await chromium.launchPersistentContext(profile, {
      headless: false,
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--no-first-run", "--no-default-browser-check"],
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const id = new URL(worker.url()).hostname;
    const page = await context.newPage();
    await page.goto(`chrome-extension://${id}/${manifest.side_panel.default_path}`);
    return { page, id };
  };
  try {
    const first = await launch();
    const availability = await first.page.evaluate(() => chrome.runtime.sendMessage({ type: "oauth.available" }));
    expect(availability).toMatchObject({ ok: true, result: { available: process.env.BUGSHOT_INTERNAL_EXPECT_OAUTH === "1" } });
    const rejected = await first.page.evaluate(() => chrome.runtime.sendMessage({
      type: "jira.resolveCloudId", baseUrl: "https://other.invalid",
    }));
    expect(rejected.ok).toBe(false);
    await first.page.evaluate(() => chrome.storage.local.set({ "internal-smoke-marker": "fake-token-only" }));
    await context!.close();
    context = undefined;
    const second = await launch();
    expect(second.id).toBe(first.id);
    const saved = await second.page.evaluate(() => chrome.storage.local.get("internal-smoke-marker"));
    expect(saved["internal-smoke-marker"]).toBe("fake-token-only");
    await second.page.evaluate(() => chrome.storage.local.remove("internal-smoke-marker"));
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
});
