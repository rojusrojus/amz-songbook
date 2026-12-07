// Subscribers of the AMZ YouTube channel get in free: after a Google sign-in, the app sends the Google token it got
// (YouTube read-only); this checks, with YouTube, that the account is subscribed to the channel, and lets the account
// in for 30 days. Invited people and the owner are never touched. Pure logic with its services passed in, so it is
// tested in Vitest (test/subscriberFn.test.ts) without Deno or the network.

export const DAYS = 30;
export interface Member { via: 'invite' | 'subscriber'; validUntil: string | null }
export interface Services {
  /** The caller (their songbook account), from their access token; null if not valid. */
  caller(token: string): Promise<{ id: string; email: string } | null>;
  isAdmin(id: string): Promise<boolean>;
  member(id: string): Promise<Member | null>;
  /** The Google account behind a Google token, and whether it may read YouTube; null if the token is not valid. */
  googleAccount(googleToken: string): Promise<{ email: string; youtube: boolean } | null>;
  /** The AMZ channel's id. */
  channelId(googleToken: string): Promise<string>;
  /** Is the Google account subscribed to the channel? */
  subscribed(googleToken: string, channelId: string): Promise<boolean>;
  saveSubscriber(id: string, validUntil: Date): Promise<void>;
  now(): Date;
}
export interface Reply { status: number; body: unknown }

export async function handle(token: string | null, body: unknown, svc: Services): Promise<Reply> {
  const me = token ? await svc.caller(token) : null;
  if (!me) return { status: 401, body: { error: 'Sign in first.' } };
  if (await svc.isAdmin(me.id)) return { status: 200, body: { member: true, via: 'owner', validUntil: null } };
  const was = await svc.member(me.id);
  if (was?.via === 'invite') return { status: 200, body: { member: true, via: 'invite', validUntil: null } };

  const googleToken = String((body as { googleToken?: unknown } | null)?.googleToken ?? '');
  if (!googleToken) return { status: 400, body: { error: 'Sign in with Google to check your subscription.' } };
  const google = await svc.googleAccount(googleToken);
  // The Google token must be this account's own (the same email), so nobody can lend theirs.
  if (!google || google.email.toLowerCase() !== me.email.toLowerCase()) return { status: 403, body: { error: 'That Google sign-in does not match this account. Sign in with Google again.' } };
  if (!google.youtube) return { status: 403, body: { error: 'Allow the songbook to see your YouTube subscriptions (it is asked when you sign in with Google).', reason: 'scope' } };

  const channelId = await svc.channelId(googleToken);
  if (!(await svc.subscribed(googleToken, channelId))) return { status: 200, body: { member: false, reason: 'not-subscribed', channelId } };
  const until = new Date(svc.now().getTime() + DAYS * 86400_000);
  await svc.saveSubscriber(me.id, until);
  return { status: 200, body: { member: true, via: 'subscriber', validUntil: until.toISOString() } };
}
