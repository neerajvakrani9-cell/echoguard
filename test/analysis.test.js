import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeTranscript } from "../services/scam-analysis.js";
import { MAX_AUDIO_BYTES, validateAudio, validateTranscript } from "../services/validation.js";
import { analyzeVoice, voiceConfigured } from "../services/detectifai.js";

const wav = () => ({
  originalname: "private-file-name.wav",
  mimetype: "audio/wav",
  buffer: Buffer.from("RIFF0000WAVEtest"),
});
const env = { DETECTIF_API_KEY: "isolated-test-value" };
const success = {
  object: "deepfake.detection", request_id: "test-request", credits: 100,
  result: { verdict: "not_sure", duration_seconds: 5, segments: [{ start: 0, end: 5, score: 0.4 }] },
};

test("audio validation checks size, format, MIME and signatures", () => {
  assert.equal(validateAudio(wav()), null);
  assert.equal(validateAudio({ ...wav(), mimetype: "image/png" }), "The file type does not match its extension.");
  assert.match(validateAudio({ ...wav(), buffer: Buffer.from("not audio") }), /header/);
  assert.match(validateAudio({ ...wav(), buffer: Buffer.alloc(MAX_AUDIO_BYTES + 1) }), /10 MB/);
  assert.equal(validateAudio({
    originalname: "voice.mp3", mimetype: "audio/mpeg", buffer: Buffer.from([0xff, 0xfb, 0x90, 0x64]),
  }), null);
  const m4a = Buffer.alloc(16);
  m4a.writeUInt32BE(16);
  m4a.write("ftypM4A ", 4);
  assert.equal(validateAudio({ originalname: "voice.m4a", mimetype: "audio/mp4", buffer: m4a }), null);
});

test("text validation handles blank, length, non-text and Unicode", () => {
  assert.equal(validateTranscript("a".repeat(12_000)), null);
  assert.equal(validateTranscript("हैलो"), null);
  for (const input of [null, 7, " \n ", "\u0000", "\ud800", "a".repeat(12_001)]) {
    assert.equal(typeof validateTranscript(input), "string");
  }
});

test("rules preserve verbatim evidence and distinguish context", () => {
  const samples = [
    ["Pay an upfront registration fee for this job.", "employment"],
    ["Send me the OTP right now.", "credentials"],
    ["Transfer funds through UPI to verify your bank account.", "banking"],
    ["Upload your Aadhaar and complete KYC.", "identity"],
    ["Invest in crypto for guaranteed returns.", "investment"],
    ["Pay the processing fee up front.", "advance_fee"],
    ["Pay a fee to claim your lottery prize.", "prize"],
    ["Click the link to pay the delivery fee.", "delivery"],
    ["Install AnyDesk and allow remote access.", "remote_support"],
    ["Police demand you pay this fine or face arrest.", "authority"],
    ["Act now or your account will be frozen.", "pressure"],
    ["I’m stranded and in an emergency. Send money to my family.", "emotional"],
    ["Click https://example.test/login to verify this account.", "link"],
  ];
  for (const [input, rule] of samples) {
    const result = analyzeTranscript(input);
    assert.ok(result.findings.some(({ id }) => id === rule), input);
    for (const finding of result.findings) assert.ok(input.includes(finding.excerpt));
    assert.equal("score" in result, false);
  }
  assert.equal(analyzeTranscript("Send me the OTP right now.").outcome, "likely");
  assert.equal(analyzeTranscript("Click the link to pay a delivery fee.").outcome, "suspicious");
  assert.equal(analyzeTranscript("We have changed tomorrow’s meeting time.").outcome, "low");
  assert.equal(analyzeTranscript("Hello").outcome, "insufficient");
  const protective = analyzeTranscript("Never share your OTP with anyone.");
  assert.equal(protective.outcome, "low");
  assert.equal(protective.findings[0].context, "educational");
  const reported = analyzeTranscript("A caller said: “Send me your OTP.”");
  assert.equal(reported.outcome, "low");
  assert.equal(reported.findings[0].context, "reported");
  assert.equal(analyzeTranscript("Never share your PIN. Send me your password.").outcome, "likely");
});

test("voice wraps one multipart file and returns only the intended response fields", async () => {
  const file = wav();
  const result = await analyzeVoice(file, {
    env, idempotencyKey: "test-retry",
    async fetchImpl(url, init) {
      assert.equal(url, "https://platform.detectif.ai/v1/deepfake/detect");
      assert.equal(init.method, "POST");
      assert.equal(init.redirect, "error");
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(init.headers.Authorization, "Bearer isolated-test-value");
      assert.equal(init.headers["Idempotency-Key"], "test-retry");
      const chunks = [];
      for await (const chunk of init.body) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      assert.equal(Number(init.headers["Content-Length"]), body.length);
      assert.match(body.toString(), /name="file"; filename="recording.wav"/);
      assert.equal(body.includes("private-file-name"), false);
      assert.match(body.toString(), /RIFF0000WAVEtest/);
      return Response.json(success);
    },
  });
  assert.deepEqual(result, { status: "success", request_id: "test-request", result: success.result });
  assert.ok(file.buffer.every((byte) => byte === 0));
});

test("voice errors are sanitized and buffers are cleared on all exits", async () => {
  assert.equal(voiceConfigured({ ...env, DETECTIF_DEEPFAKE_URL: "https://example.test" }), false);
  assert.equal((await analyzeVoice(wav(), { env: {} })).status, "unavailable");
  for (const [status, code] of [[401, "VOICE_AUTH"], [402, "VOICE_CREDITS"], [403, "VOICE_PERMISSION"],
    [429, "VOICE_RATE_LIMIT"], [503, "VOICE_UNAVAILABLE"]]) {
    const file = wav();
    const result = await analyzeVoice(file, {
      env, fetchImpl: async () => new Response("private-upstream-body", { status }),
    });
    assert.equal(result.code, code);
    assert.doesNotMatch(JSON.stringify(result), /private-upstream-body|isolated-test-value/);
    assert.ok(file.buffer.every((byte) => byte === 0));
  }
  const file = wav();
  assert.equal((await analyzeVoice(file, {
    env, fetchImpl: async () => { throw new DOMException("private diagnostic", "TimeoutError"); },
  })).code, "VOICE_TIMEOUT");
  assert.ok(file.buffer.every((byte) => byte === 0));
  assert.equal((await analyzeVoice(wav(), {
    env, fetchImpl: async () => Response.json({ ...success, result: { ...success.result, verdict: "unknown" } }),
  })).code, "VOICE_ERROR");
});
