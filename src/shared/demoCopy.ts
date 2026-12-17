// "Get the demo songs": the button in Settings → Account, shown only to these accounts. The server checks the same
// list (ALLOWED in supabase/functions/demo-copy/handler.ts): keep the two in step.
export const DEMO_COPY_ACCOUNTS = ['vaidasmakselis@gmail.com'];
export const canCopyDemo = (email: string | null | undefined) => !!email && DEMO_COPY_ACCOUNTS.includes(email.trim().toLowerCase());

/** What the function did. */
export interface DemoCopyResult { added: number; updated: number; kept: number; takes: number; playlists: number; pictures: number }

export function demoCopyText(r: DemoCopyResult): string {
  const parts = [
    r.added && `${r.added} new song${r.added === 1 ? '' : 's'}`,
    r.updated && `${r.updated} updated`,
    r.takes && `takes for ${r.takes} song${r.takes === 1 ? '' : 's'}`,
    r.playlists && `${r.playlists} playlist${r.playlists === 1 ? '' : 's'}`,
    r.pictures && `${r.pictures} picture${r.pictures === 1 ? '' : 's'}`,
  ].filter(Boolean);
  const kept = r.kept ? ` ${r.kept} song${r.kept === 1 ? '' : 's'} changed here more recently kept your version.` : '';
  return (parts.length ? `Got from the demo: ${parts.join(', ')}.` : 'Already up to date with the demo.') + kept;
}
