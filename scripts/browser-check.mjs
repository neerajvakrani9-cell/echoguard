import assert from "node:assert/strict";
import { once } from "node:events";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { createApp } from "../app.js";
import { createCommunityStore } from "../services/community.js";

const retryKeys = [];
const app = createApp({
  communityStore: createCommunityStore({ databaseUrl: "", abuseSecret: "" }),
  async voiceAnalyzer(_file, options) {
    retryKeys.push(options?.idempotencyKey);
    if (retryKeys.length === 2) return { status: "error", message: "Voice service temporarily unavailable." };
    return { status: "success", result: { verdict: "not_sure", duration_seconds: 7, segments: [] } };
  },
});
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const screenshot = process.env.ECHOGUARD_TEST_SCREENSHOT;
let browser;
let page;
try {
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_EXECUTABLE || undefined,
    headless: true,
  });
  // Axe opens a second page in the same context to finish its analysis.
  const context = await browser.newContext();
  page = await context.newPage();
  const url = "http://127.0.0.1:" + server.address().port;
  await page.goto(url);
  await page.getByLabel("Message or transcript").fill("Send your password immediately. <img src=x onerror=alert(1)> Send your OTP.");
  await page.getByRole("button", { name: "Assess text" }).click();
  await page.getByRole("heading", { name: "Likely a scam" }).waitFor();
  assert.equal(await page.locator("#text-result img").count(), 0);
  await page.getByLabel("Recording", { exact: true }).setInputFiles({
    name: "test.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFF0000WAVEtest"),
  });
  await page.getByRole("button", { name: "Check recording" }).click();
  await page.getByRole("heading", { name: "Inconclusive" }).waitFor();
  assert.equal(await page.locator("#text-result").isVisible(), true);
  await page.getByRole("button", { name: "Check recording" }).click();
  await page.getByText("Voice service temporarily unavailable.", { exact: true }).waitFor();
  assert.equal(await page.locator("#voice-result").isVisible(), false);
  assert.ok(retryKeys[0]);
  assert.equal(retryKeys[0], retryKeys[1]);
  await page.route("**/api/transcript-analysis", (route) => route.fulfill({
    status: 503, json: { message: "Text assessment is unavailable." },
  }));
  await page.getByRole("button", { name: "Assess text" }).click();
  await page.getByText("Text assessment is unavailable.", { exact: true }).waitFor();
  assert.equal(await page.locator("#text-result").isVisible(), false);

  const lookup = page.waitForRequest((request) => request.url().includes("/api/community/search"));
  await page.locator("#search-phone").fill("+1 202 555 0100");
  await page.getByRole("button", { name: "Look up" }).click();
  assert.match((await lookup).url(), /phone=%2B1/);
  await page.getByText("Community reporting is unavailable.", { exact: true }).waitFor();
  const review = page.locator("details summary");
  await review.click();

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() =>
      document.documentElement.scrollWidth > document.documentElement.clientWidth), false, "Overflow at " + width);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    assert.deepEqual(results.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target }) => target) })), []);
  }
  console.log("Browser flows and automated accessibility checks passed at four widths.");
  if (screenshot) {
    await page.reload();
    await page.screenshot({ path: screenshot, fullPage: true });
  }
} catch (error) {
  if (screenshot && page && !page.isClosed()) {
    await page.screenshot({ path: screenshot, fullPage: true, timeout: 5000 })
      .catch((cause) => console.warn("Could not capture the failing page.", cause));
  }
  throw error;
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
