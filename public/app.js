const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const verdicts = { real: "Real", fake: "Synthetic", not_sure: "Inconclusive" };
const textForm = document.querySelector("#text-form");
const transcript = document.querySelector("#transcript");
const textSubmit = document.querySelector("#text-submit");
const textStatus = document.querySelector("#text-status");
const textResult = document.querySelector("#text-result");
const voiceForm = document.querySelector("#voice-form");
const recording = document.querySelector("#recording");
const voiceSubmit = document.querySelector("#voice-submit");
const voiceStatus = document.querySelector("#voice-status");
const voiceResult = document.querySelector("#voice-result");
const uploadProgress = document.querySelector("#upload-progress");

function setStatus(element, message, error = false) {
  element.textContent = message;
  element.dataset.error = String(error);
}

function clearResult(element) {
  element.replaceChildren();
  element.hidden = true;
}

function appendText(parent, tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  parent.append(node);
  return node;
}

function renderText(scam) {
  const content = document.createDocumentFragment();
  appendText(content, "h3", scam.assessment);
  const list = document.createElement("ul");
  for (const finding of scam.findings) {
    const label = finding.context === "reported" ? "Reported or quoted context"
      : finding.context === "educational" ? "Protective or educational context" : finding.label;
    const item = appendText(list, "li", label + ". ");
    appendText(item, "q", finding.excerpt);
  }
  if (list.childElementCount) content.append(list);
  if (scam.verificationSteps.length) {
    appendText(content, "h4", "How to verify");
    const steps = document.createElement("ul");
    for (const step of scam.verificationSteps) appendText(steps, "li", step);
    content.append(steps);
  }
  appendText(content, "p", scam.limitations);
  textResult.replaceChildren(content);
  textResult.hidden = false;
}

transcript.addEventListener("input", () => {
  clearResult(textResult);
  transcript.removeAttribute("aria-invalid");
  setStatus(textStatus, "");
});

textForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearResult(textResult);
  if (!transcript.value.trim() || transcript.value.length > 12_000) {
    transcript.setAttribute("aria-invalid", "true");
    setStatus(textStatus, "Enter between 1 and 12,000 characters of text.", true);
    transcript.focus();
    return;
  }

  textSubmit.disabled = true;
  transcript.readOnly = true;
  setStatus(textStatus, "Assessing text…");
  try {
    const response = await fetch("/api/transcript-analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transcript: transcript.value }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.scam) throw new Error(data?.message || "Text assessment is unavailable.");
    renderText(data.scam);
    setStatus(textStatus, "Assessment complete. " + data.scam.assessment + ".");
  } catch (error) {
    clearResult(textResult);
    setStatus(textStatus, error.name === "TimeoutError" ? "Text assessment timed out. Try again." : error.message, true);
  } finally {
    transcript.readOnly = false;
    textSubmit.disabled = false;
  }
});

let retryKey;
recording.addEventListener("change", () => {
  retryKey = undefined;
  clearResult(voiceResult);
  recording.removeAttribute("aria-invalid");
  setStatus(voiceStatus, "");
});

function randomRetryKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),
    (value) => value.toString(16).padStart(2, "0")).join("");
}

function uploadAudio(file) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/voice-detection");
    request.responseType = "json";
    request.timeout = 120_000;
    request.setRequestHeader("Idempotency-Key", retryKey);
    request.upload.addEventListener("progress", (event) => {
      if (event.lengthComputable) uploadProgress.value = event.loaded / event.total * 100;
    });
    request.upload.addEventListener("load", () => {
      uploadProgress.hidden = true;
      setStatus(voiceStatus, "Upload complete. Waiting for voice assessment…");
    });
    request.addEventListener("load", () => {
      const data = request.response;
      if (request.status < 200 || request.status >= 300 || data?.voice?.status !== "success") {
        reject(new Error(data?.voice?.message || data?.message || "Voice detection is unavailable."));
      } else {
        resolve(data.voice.result);
      }
    });
    request.addEventListener("error", () => reject(new Error("Could not reach EchoGuard. Try again.")));
    request.addEventListener("timeout", () => reject(new Error("Voice detection timed out. Retry the same recording.")));
    request.addEventListener("abort", () => reject(new Error("The upload was interrupted. Try again.")));
    const form = new FormData();
    form.set("audio", file);
    request.send(form);
  });
}

function renderVoice(result) {
  const verdict = verdicts[result.verdict];
  if (!verdict) throw new Error("Voice detection returned an unexpected verdict.");
  appendText(voiceResult, "h3", verdict);
  appendText(voiceResult, "p", "Recording duration: " + result.duration_seconds.toFixed(1) + " seconds.");
  if (result.segments.length) {
    appendText(voiceResult, "h4", "Provider segments");
    const segments = document.createElement("ul");
    for (const { start, end, score } of result.segments) {
      appendText(segments, "li", start.toFixed(1) + "–" + end.toFixed(1) + " s. Provider score " + score.toFixed(3) + ".");
    }
    voiceResult.append(segments);
  }
  appendText(voiceResult, "p", "The voice verdict does not assess whether the call was a scam.");
  voiceResult.hidden = false;
  setStatus(voiceStatus, "Voice assessment complete. " + verdict + ".");
}

voiceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearResult(voiceResult);
  const file = recording.files[0];
  if (!file?.size || file.size > MAX_AUDIO_BYTES || !/\.(wav|mp3|m4a)$/i.test(file.name)) {
    recording.setAttribute("aria-invalid", "true");
    setStatus(voiceStatus, "Select a non-empty WAV, MP3, or M4A file up to 10 MB.", true);
    recording.focus();
    return;
  }

  voiceSubmit.disabled = true;
  recording.disabled = true;
  uploadProgress.removeAttribute("value");
  uploadProgress.hidden = false;
  setStatus(voiceStatus, "Uploading recording…");
  try {
    retryKey ??= randomRetryKey();
    renderVoice(await uploadAudio(file));
  } catch (error) {
    clearResult(voiceResult);
    setStatus(voiceStatus, error.message, true);
  } finally {
    uploadProgress.hidden = true;
    recording.disabled = false;
    voiceSubmit.disabled = false;
  }
});
