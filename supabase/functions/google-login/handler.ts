// Sign in with Google without leaving the app: the page gets a Google token itself (Google Identity Services, on
// amz-songbook.vercel.app) and sends it here; this checks the token was made for OUR Google client, finds (or, for a
// channel subscriber, creates) the songbook account with that email, and returns a one-time sign-in token that the
// page turns into a session. So Google never sends people back through the Supabase address, and the app can pass
// Google's verification. The subscription itself is then checked as before (the "subscriber" function).
// Pure logic with its services passed in, so it is tested in Vitest (test/googleLoginFn.test.ts).

export const GOOGLE_CLIENT_ID = '549064105244-9d5d30bkoqbegsf975em03dkm7igjkjh.apps.googleusercontent.com';
export const YOUTUBE_READONLY = 'https://www.googleapis.com/auth/youtube.readonly';

export interface TokenInfo { aud: string; email: string; emailVerified: boolean; scopes: string[] }
export interface Services {
  /** What Google says about the token; null if it is not valid. */
  tokenInfo(googleToken: string): Promise<TokenInfo | null>;
  findUser(email: string): Promise<{ id: string } | null>;
  /** Is the Google account subscribed to the AMZ channel? */
  subscribed(googleToken: string): Promise<boolean>;
  createUser(email: string): Promise<{ id: string }>;
  /** A one-time sign-in token (hashed) for the account with this email. */
  signInToken(email: string): Promise<string>;
}
export interface Reply { status: number; body: unknown }

export async function handle(body: unknown, svc: Services): Promise<Reply> {
  const googleToken = String((body as { googleToken?: unknown } | null)?.googleToken ?? '');
  if (!googleToken) return { status: 400, body: { error: 'Sign in with Google first.' } };
  const info = await svc.tokenInfo(googleToken);
  // Only tokens made for this app: a token another app got from the same person must not open their songbook.
  if (!info || info.aud !== GOOGLE_CLIENT_ID || !info.emailVerified || !info.email) return { status: 401, body: { error: 'That Google sign-in is not valid. Try again.' } };
  const email = info.email.toLowerCase();
  const youtube = info.scopes.includes(YOUTUBE_READONLY) || info.scopes.includes('https://www.googleapis.com/auth/youtube');
  let user = await svc.findUser(email);
  if (!user) {
    // New people get an account only once they subscribe (sign-ups are otherwise closed).
    if (!youtube) return { status: 403, body: { error: 'Allow the songbook to see your YouTube subscriptions (it is asked when you sign in with Google).', reason: 'scope' } };
    if (!(await svc.subscribed(googleToken))) return { status: 200, body: { ok: false, reason: 'not-subscribed', email } };
    user = await svc.createUser(email);
  }
  return { status: 200, body: { ok: true, email, tokenHash: await svc.signInToken(email) } };
}
