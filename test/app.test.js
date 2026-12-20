import { once } from "node:events";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../app.js";
import { createCommunityStore } from "../services/community.js";
import { MAX_AUDIO_BYTES } from "../services/validation.js";

const originalAudio = Buffer.from("RIFF0000WAVEtest");
function audioForm(size = originalAudio.length) {
  const bytes = Buffer.alloc(size);
  originalAudio.copy(bytes);
  const form = new FormData();
  form.set("audio", new Blob([bytes], { type: "audio/wav" }), "test.wav");
  return form;
}

async function start(t, options) {
  const app = createApp({ communityStore: createCommunityStore({ databaseUrl: "", abuseSecret: "" }), ...options });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return "http://127.0.0.1:" + server.address().port;
}

test("serves a hardened UI, assesses text, and distinguishes unavailable community", async (t) => {
  const url = await start(t);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(page.headers.get("x-powered-by"), null);
  assert.match(await page.text(), /Text scam assessment/);
  const response = await fetch(url + "/api/transcript-analysis", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript: "Send me your password immediately." }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const text = await response.json();
  assert.equal(text.scam.outcome, "likely");
  assert.equal(text.voice.status, "unavailable");
  const encoded = new URLSearchParams({ phone: "+12025550100" });
  assert.equal((await fetch(url + "/api/community/search?" + encoded)).status, 503);
});

test("accepts one exact-limit audio upload, wipes the buffer, and validates retry headers", async (t) => {
  let received;
  let retryKey;
  const url = await start(t, { voiceAnalyzer: async (file, options) => {
    received = file.buffer;
    retryKey = options.idempotencyKey;
    assert.ok(received.subarray(0, originalAudio.length).equals(originalAudio));
    return { status: "success", result: { verdict: "real", duration_seconds: 6, segments: [] } };
  } });
  const voice = await fetch(url + "/api/voice-detection", {
    method: "POST", headers: { "Idempotency-Header": "example-retry" }, body: audioForm(),
  });
  assert.equal(voice.status, 200, await voice.clone().text());
  assert.equal(retryKey, "example-retry");
  assert.ok(received.every((byte) => byte === 0));
  const exact = await fetch(url + "/api/audio/upload", { method: "POST", body: audioForm(MAX_AUDIO_BYTES) });
  assert.equal(exact.status, 200, await exact.clone().text());
  const tooLarge = await fetch(url + "/api/audio/upload", { method: "POST", body: audioForm(MAX_AUDIO_BYTES + 1) });
  assert.equal(tooLarge.status, 413, await tooLarge.clone().text());
  const extra = audioForm();
  extra.append("unexpected", "value");
  assert.equal((await fetch(url + "/api/audio/upload", { method: "POST", body: extra })).status, 400);
  const invalid = await fetch(url + "/api/voice-detection", {
    method: "POST", headers: { "Idempotency-Key": "invalid/retry" }, body: audioForm(),
  });
  assert.equal(invalid.status, 400);
});

test("API returns a 429 after twenty per-process requests", async (t) => {
  const url = await start(t);
  for (let count = 0; count < 20; count += 1) {
    const response = await fetch(url + "/api/community/categories");
    assert.equal(response.status, 200);
    await response.text();
  }
  assert.equal((await fetch(url + "/api/community/categories")).status, 429);
  assert.equal((await fetch(url + "/api/health")).status, 200);
});
