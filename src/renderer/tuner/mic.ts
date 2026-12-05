// One shared microphone input for the tuner panel and the live tune check (opened once, closed when nobody listens).
let shared: Promise<{ ctx: AudioContext; analyser: AnalyserNode; stream: MediaStream }> | null = null;
let users = 0;

export function micAvailable(): boolean {
  return !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

export async function acquireMic() {
  users++;
  shared ??= (async () => {
    const ctx = new AudioContext();
    const stream = fakeMic(ctx) ?? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 16384; analyser.smoothingTimeConstant = 0;
    ctx.createMediaStreamSource(stream).connect(analyser);
    // The tuner strip starts without a click, and a context made then may start suspended: wake it now, or on the first touch.
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
      const wake = () => { if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined); else { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); } };
      window.addEventListener('pointerdown', wake, true); window.addEventListener('keydown', wake, true);
    }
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

/** Smoke tests only: localStorage "amz-fake-mic" = a frequency in Hz makes the microphone a steady string-like tone. */
function fakeMic(ctx: AudioContext): MediaStream | null {
  const hz = Number(localStorage.getItem('amz-fake-mic'));
  if (!hz) return null;
  const osc = ctx.createOscillator(); osc.frequency.value = hz;
  osc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array([0, 0, 0, 0]), new Float32Array([0, 0.5, 0.25, 0.1])));
  const gain = ctx.createGain(); gain.gain.value = 0.5;
  const dest = ctx.createMediaStreamDestination();
  osc.connect(gain).connect(dest); osc.start();
  return dest.stream;
}
