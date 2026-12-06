import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Set these in .env.local (see .env.example). Larenex has its own Supabase project.
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl?.startsWith("http") && supabaseAnonKey && supabaseAnonKey.length > 10);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

export function need(): SupabaseClient {
  if (!supabase) throw new Error("Larenex is not connected to its database yet (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).");
  return supabase;
}

/** Postgres "raise exception" messages come through with a prefix; keep only the human part. */
export function cleanError(message?: string): string {
  if (!message) return "Something went wrong";
  return message.replace(/^.*?ERROR:\s*/i, "").slice(0, 240);
}
