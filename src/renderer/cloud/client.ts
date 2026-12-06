// The account (Supabase) for the web app on iPad and iPhone. Only the publishable key is in the app; every table is
// limited to the signed-in user's own rows (supabase/migrations), and sign-ups are off.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
export { SupabaseRemote } from '../../shared/cloud/remote';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
export const cloudConfigured = !!url && !!key;

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!cloudConfigured) throw new Error('This build has no account set up.');
  client ??= createClient(url!, key!, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storageKey: 'amz-auth' } });
  return client;
}

