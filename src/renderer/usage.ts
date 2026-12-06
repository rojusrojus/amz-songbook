// Local usage log: which controls are used, which views, shortcuts and errors, so the app can be improved from how
// it is really used. Only control labels are recorded (never lyrics, sheet text or typed text). Kept in
// usage-log.jsonl in the data folder; nothing is sent anywhere. Off in Settings.
import type { UsageEvent } from '../shared/api';
import { api } from './api';

let queue: UsageEvent[] = [];
let enabled = true;
let view = 'library'; let song: string | undefined;
let viewSince = performance.now();
const now = () => new Date().toISOString();

export function setUsageEnabled(on: boolean) { enabled = on; if (!on) queue = []; }
export function logUsage(kind: UsageEvent['kind'], what: string, ms?: number) {
  if (!enabled) return;
  queue.push({ t: now(), kind, what: what.replace(/\s+/g, ' ').trim().slice(0, 80), view, song, ms });
  if (queue.length > 200) flush();
}
/** Called on every route change: logs how long the last view was open. */
export function logView(name: string, slug?: string | null) {
  const t = performance.now();
  logUsage('view', `${view} → ${name}`, t - viewSince);
  view = name; song = slug ?? undefined; viewSince = t;
}
function flush() {
  if (!queue.length) return;
  const batch = queue; queue = [];
  void api.logEvents(batch).catch(() => undefined);
}

/** A short label for a control: its aria-label, else its own text; never text from lyrics or text fields. */
function labelOf(el: HTMLElement): string | null {
  if (el.closest('.lyr, .chunk, .sheet-line, textarea, .cho, .preview .bar')) return null;
  // Song and playlist names stay private: a card or list entry is recorded by its kind only.
  if (el.closest('.song-card')) return el.getAttribute('aria-label')?.replace(/\s+(for|of)\s.*$/, '').replace(/^Move .* (up|down)$/, 'Move $1') || '(song card)';
  if (el.closest('[aria-label="Playlist"], .pl-menu')) return el.closest('.pl-menu') ? '(playlist menu item)' : '(playlist filter)';
  if (el.closest('.results, .people')) return '(list item)';
  const aria = el.getAttribute('aria-label');
  const text = aria || (el.textContent ?? '');
  return text.trim() ? text : null;
}

export function initUsageLog() {
  logUsage('session', 'app opened');
  document.addEventListener('click', e => {
    const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>('button, [role="tab"], a, summary');
    if (!el) {
      // A click in the lyrics: record only that it happened (bar menu use), not the words.
      if ((e.target as HTMLElement | null)?.closest?.('.chunk, .square')) logUsage('click', '(word in lyrics)');
      return;
    }
    const l = labelOf(el); if (l) logUsage('click', l);
  }, true);
  document.addEventListener('change', e => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    if (!el || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'range', 'radio'].includes((el as HTMLInputElement).type))) return;
    if (el.closest('.song-card')) { logUsage('change', `${(el.getAttribute('aria-label') ?? 'song card').replace(/\s+(for|of)\s.*$/, '')} = ${el.tagName === 'SELECT' ? (el as HTMLSelectElement).value : '…'}`); return; }
    const name = el.getAttribute('aria-label') || el.closest('label')?.textContent?.replace(/\d+(\.\d+)?\s*(ms|%)?/g, '').trim() || el.name || el.tagName.toLowerCase();
    const value = el.tagName === 'SELECT' ? (el as HTMLSelectElement).value : (el as HTMLInputElement).type === 'checkbox' ? String((el as HTMLInputElement).checked) : (el as HTMLInputElement).value;
    logUsage('change', `${name} = ${value}`);
  }, true);
  document.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t?.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.key.length === 1 || /^(Arrow|Page|Escape|Enter|Home|End)/.test(e.key)) logUsage('key', `${e.metaKey ? '⌘' : ''}${e.shiftKey && e.key.length > 1 ? '⇧' : ''}${e.key === ' ' ? 'Space' : e.key}`);
  }, true);
  window.addEventListener('error', e => logUsage('error', `${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}`));
  window.addEventListener('unhandledrejection', e => logUsage('error', `promise: ${String(e.reason instanceof Error ? e.reason.message : e.reason)}`));
  window.setInterval(flush, 5000);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
}
