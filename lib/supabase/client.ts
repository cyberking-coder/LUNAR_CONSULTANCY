import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";

/** Browser client. createBrowserClient returns one shared instance. */
export const db = () => createBrowserClient(SUPABASE_URL, SUPABASE_ANON_KEY);
