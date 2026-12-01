import { useEffect, useRef } from 'react';

/** Calls `tick(dtSeconds)` every animation frame while `on` is true. */
export function useTicker(on: boolean, tick: (dt: number) => void) {
  const cb = useRef(tick);
  cb.current = tick;
  useEffect(() => {
    if (!on) return;
    let raf = 0; let last = performance.now();
    const loop = (now: number) => { const dt = Math.min(0.25, (now - last) / 1000); last = now; cb.current(dt); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on]);
}

let ctx: AudioContext | null = null;
/** A quiet click (accent on the downbeat). */
export function click(accent: boolean) {
  try {
    ctx ??= new AudioContext();
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.value = accent ? 1320 : 880;
    g.gain.setValueAtTime(accent ? 0.08 : 0.05, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.04);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.05);
  } catch { /* no audio: fine */ }
}

/** Keep the screen awake: Electron's power blocker on the desktop, the Wake Lock API in browsers that allow it. */
export function useWakeLock(on: boolean, desktop: (on: boolean) => void) {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    if (on) {
      desktop(true);
      const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
      nav.wakeLock?.request('screen').then(l => { if (cancelled) void l.release(); else lock = l; }).catch(() => undefined);
    }
    return () => { cancelled = true; if (on) desktop(false); void lock?.release().catch(() => undefined); };
  }, [on]);
}
