// NEXT_PUBLIC_ values must be written out in full so Next.js can inline them.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

const filled = (v: string | undefined) => !!v && !/YOUR-PROJECT|^your-|^change-me/i.test(v);

export const isConfigured = filled(SUPABASE_URL) && /^https?:\/\//.test(SUPABASE_URL) && filled(SUPABASE_ANON_KEY);

/** Names of settings that are still missing. Server only: secrets are never visible in the browser. */
export function missingEnv(): string[] {
  const all: Record<string, string | undefined> = {
    NEXT_PUBLIC_SUPABASE_URL: SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
    ANPR_WEBHOOK_SECRET: process.env.ANPR_WEBHOOK_SECRET,
  };
  return Object.keys(all).filter((k) => !filled(all[k]));
}
