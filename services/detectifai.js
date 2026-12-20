import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { validateAudio } from "./validation.js";

const ENDPOINT = "https://platform.detectif.ai/v1/deepfake/detect";
const VERDICTS = new Set(["real", "fake", "not_sure"]);
const CONTENT_TYPES = { wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4" };
const MAX_RESPONSE_BYTES = 1024 * 1024;

const failures = {
  401: ["VOICE_AUTH", "Voice service authentication failed. Contact the operator."],
  402: ["VOICE_CREDITS", "Voice detection is temporarily unavailable. Contact the operator."],
  403: ["VOICE_PERMISSION", "The voice service is not authorized. Contact the operator."],
  413: ["VOICE_AUDIO", "The provider could not accept this recording."],
  415: ["VOICE_AUDIO", "Choose a supported audio recording."],
  422: ["VOICE_AUDIO", "Use valid audio longer than 4 seconds and at most 120 seconds."],
  429: ["VOICE_RATE_LIMIT", "The voice provider is busy. Wait and retry the same recording."],
  503: ["VOICE_UNAVAILABLE", "The voice provider is unavailable. Try again later."],
};

function configuration(env) {
  const key = env.DETECTIF_API_KEY?.trim();
  if (!key || !/^[\x21-\x7e]+$/.test(key)) return null;
  return (env.DETECTIF_DEEPFAKE_URL || ENDPOINT) === ENDPOINT ? key : null;
}

export function voiceConfigured(env = process.env) {
  return Boolean(configuration(env));
}

export function isVoiceRetryKey(value) {
  return typeof value === "string" && /^[a-zA-Z0-9-]{1,128}$/.test(value);
}

export function voiceFailure(error) {
  if (error?.name === "TimeoutError" || error?.name === "AbortError") {
    return { status: "error", code: "VOICE_TIMEOUT", message: "Voice detection timed out. Retry the same recording." };
  }
  return { status: "error", code: "VOICE_ERROR", message: "Voice detection failed. Try again later." };
}

async function readResult(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing response");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error("Response limit");
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function formatResult(payload) {
  const result = payload?.result;
  const duration = result?.duration_seconds;
  if (payload?.object !== "deepfake.detection" || !VERDICTS.has(result?.verdict) ||
      !Number.isFinite(duration) || duration <= 0 || !Array.isArray(result.segments)) {
    throw new Error("Unexpected response");
  }
  const segments = result.segments.map(({ start, end, score }) => {
    if (![start, end, score].every(Number.isFinite) || start < 0 || end < start) {
      throw new Error("Unexpected segment");
    }
    return { start, end, score };
  });
  const requestId = /^[a-zA-Z0-9_-]{1,128}$/.test(payload.request_id ?? "") ? payload.request_id : undefined;
  return {
    status: "success",
    ...(requestId ? { request_id: requestId } : {}),
    result: { verdict: result.verdict, duration_seconds: duration, segments },
  };
}

export async function analyzeVoice(file, {
  idempotencyKey,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  let body;
  try {
    const key = configuration(env);
    if (!key) {
      return { status: "unavailable", message: "Voice detection is not configured." };
    }
    const audioError = validateAudio(file);
    if (audioError) return { status: "invalid", message: audioError };
    if (idempotencyKey !== undefined && !isVoiceRetryKey(idempotencyKey)) {
      return { status: "invalid", message: "Invalid retry identifier." };
    }

    const boundary = `echoguard-${randomUUID()}`;
    const extension = file.originalname.split(".").at(-1).toLowerCase();
    const open = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.${extension}"\r\n` +
      `Content-Type: ${CONTENT_TYPES[extension]}\r\n\r\n`,
    );
    const close = Buffer.from(`\r\n--${boundary}--\r\n`);
    body = Readable.from([open, file.buffer, close]);
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": String(open.length + file.buffer.length + close.length),
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      body,
      duplex: "half",
      redirect: "error",
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const [code, message] = failures[response.status] ??
        ["VOICE_ERROR", "Voice detection failed. Try again later."];
      return { status: "error", code, message };
    }
    return formatResult(await readResult(response));
  } catch (error) {
    return voiceFailure(error);
  } finally {
    body?.destroy();
    if (Buffer.isBuffer(file?.buffer)) file.buffer.fill(0);
  }
}
