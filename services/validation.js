export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
export const MAX_TRANSCRIPT_LENGTH = 12_000;

const formats = {
  wav: {
    mimes: ["audio/wav", "audio/wave", "audio/x-wav", "audio/vnd.wave"],
    signature: (buffer) =>
      buffer.length >= 12 &&
      buffer.toString("latin1", 0, 4) === "RIFF" &&
      buffer.toString("latin1", 8, 12) === "WAVE",
  },
  mp3: {
    mimes: ["audio/mpeg", "audio/mp3", "audio/x-mp3", "audio/x-mpeg"],
    signature: (buffer) => {
      if (buffer.length >= 10 && buffer.toString("latin1", 0, 3) === "ID3") {
        return [2, 3, 4].includes(buffer[3]) && buffer.subarray(6, 10).every((byte) => byte < 128);
      }
      return buffer.length >= 4 && buffer[0] === 0xff &&
        (buffer[1] & 0xe0) === 0xe0 && (buffer[1] & 0x18) !== 0x08 &&
        (buffer[1] & 0x06) === 0x02 && (buffer[2] & 0xf0) !== 0xf0 &&
        (buffer[2] & 0x0c) !== 0x0c;
    },
  },
  m4a: {
    mimes: ["audio/mp4", "audio/m4a", "audio/x-m4a", "video/mp4"],
    signature: (buffer) =>
      buffer.length >= 16 && buffer.readUInt32BE(0) >= 16 &&
      buffer.readUInt32BE(0) <= buffer.length && buffer.toString("latin1", 4, 8) === "ftyp",
  },
};

export function validateAudio(file) {
  if (!Buffer.isBuffer(file?.buffer) || file.buffer.length === 0) {
    return "Select a non-empty WAV, MP3, or M4A recording.";
  }
  if (file.buffer.length > MAX_AUDIO_BYTES) return "The recording must be 10 MB or smaller.";
  const extension = typeof file.originalname === "string" &&
    /\.(wav|mp3|m4a)$/i.exec(file.originalname)?.[1].toLowerCase();
  if (!extension) return "Choose a WAV, MP3, or M4A file.";
  const format = formats[extension];
  if (!format.mimes.includes(file.mimetype) && file.mimetype !== "application/octet-stream") {
    return "The file type does not match its extension.";
  }
  return format.signature(file.buffer) ? null : "The recording header does not match its file format.";
}

export function validateTranscript(transcript) {
  if (typeof transcript !== "string" || !transcript.trim()) return "Enter text to assess.";
  if (transcript.length > MAX_TRANSCRIPT_LENGTH) return "Enter no more than 12,000 characters.";
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|\p{Surrogate}/u.test(transcript)) {
    return "The text contains unsupported characters.";
  }
  return null;
}
