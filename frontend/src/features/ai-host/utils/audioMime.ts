export function pickSupportedAudioMimeType(): string {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function"
  ) {
    return "";
  }
  for (const candidate of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"]) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {}
  }
  return "";
}

export function audioFilenameForMime(baseName: string, mimeType: string): string {
  const isMp4 = mimeType.toLowerCase().includes("mp4");
  return `${baseName}.${isMp4 ? "m4a" : "webm"}`;
}
