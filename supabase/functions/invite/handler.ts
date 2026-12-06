// Invites (the owner only): list people, make an invite link, make a new link, remove an account.
// No email is sent: the owner copies the link and sends it by message or email themselves.
// Pure logic with its services passed in, so it is tested in Vitest (test/invite.test.ts) without Deno or the network.

export interface Person { id: string; email: string; invitedAt: string | null; lastSignIn: string | null; hasPassword: boolean; admin: boolean }
export interface Services {
  /** The caller, from their access token; null if the token is not valid. */
  caller(token: string): Promise<{ id: string } | null>;
  isAdmin(id: string): Promise<boolean>;
  listPeople(): Promise<Person[]>;
  /** A link that signs this email in once: creates the account (invite) or signs in an existing one (magiclink). */
  link(type: 'invite' | 'magiclink', email: string, redirectTo: string): Promise<string>;
  removeAccount(id: string): Promise<void>;
}
export interface Reply { status: number; body: unknown }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function handle(token: string | null, body: unknown, svc: Services, redirectTo: string): Promise<Reply> {
  const me = token ? await svc.caller(token) : null;
  if (!me) return { status: 401, body: { error: 'Sign in first.' } };
  if (!(await svc.isAdmin(me.id))) return { status: 403, body: { error: 'Only the owner can invite people.' } };
  const b = (body ?? {}) as { action?: string; email?: string; id?: string };

  if (b.action === 'list') return { status: 200, body: { people: (await svc.listPeople()).filter(p => !p.admin) } };

  if (b.action === 'invite') {
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) return { status: 400, body: { error: 'That is not an email address.' } };
    const found = (await svc.listPeople()).find(p => p.email.toLowerCase() === email);
    if (found?.admin) return { status: 400, body: { error: 'That is your own account.' } };
    if (found?.hasPassword) return { status: 409, body: { error: 'That person already has an account. They sign in with their password.' } };
    // New: create the account with an invite link. Invited before but not in yet: a fresh link.
    const link = await svc.link(found ? 'magiclink' : 'invite', email, redirectTo);
    return { status: 200, body: { email, link } };
  }

  if (b.action === 'remove') {
    const id = String(b.id ?? '');
    const found = (await svc.listPeople()).find(p => p.id === id);
    if (!found) return { status: 404, body: { error: 'No such account.' } };
    if (found.admin) return { status: 400, body: { error: 'The owner account can’t be removed here.' } };
    await svc.removeAccount(id);
    return { status: 200, body: { removed: id } };
  }

  return { status: 400, body: { error: 'Unknown action.' } };
}
