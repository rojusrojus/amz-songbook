// One shared microphone input for the tuner panel and the live tune check (opened once, closed when nobody listens).
let shared: Promise<{ ctx: AudioContext; analyser: AnalyserNode; stream: MediaStream }> | null = null;
let users = 0;

export function micAvailable(): boolean {
  return !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

export async function acquireMic() {
  users++;
  shared ??= (async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 16384; analyser.smoothingTimeConstant = 0;
    ctx.createMediaStreamSource(stream).connect(analyser);
    return { ctx, analyser, stream };
  })();
  try { return await shared; } catch (e) { users--; shared = null; throw e; }
}

export function releaseMic() {
  users = Math.max(0, users - 1);
  if (users || !shared) return;
  const s = shared; shared = null;
  void s.then(({ ctx, stream }) => { stream.getTracks().forEach(t => t.stop()); void ctx.close(); }).catch(() => undefined);
}
