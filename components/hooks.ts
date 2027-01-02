"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Load data, optionally re-polling while the tab is visible. `key` identifies the query. */
export function useData<T>(key: string, fetcher: () => Promise<T>, pollMs = 0) {
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key });
  const fetchRef = useRef(fetcher);
  const seq = useRef(0); // ignores replies that arrive out of order
  useEffect(() => { fetchRef.current = fetcher; });

  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const data = await fetchRef.current();
      if (mine === seq.current) setState({ key, data });
    } catch (e) {
      // keep showing the last good data if a background refresh fails
      if (mine === seq.current) setState((s) => ({ key, data: s.key === key ? s.data : undefined, error: (e as Error).message }));
    }
  }, [key]);

  useEffect(() => {
    const first = setTimeout(reload, 0);
    const timer = pollMs ? setInterval(() => { if (!document.hidden) void reload(); }, pollMs) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a counter, not a DOM node; the latest value is wanted
    return () => { clearTimeout(first); clearInterval(timer); seq.current++; };
  }, [reload, pollMs]);

  const current = state.key === key ? state : { key };
  return { data: current.data, error: current.error, reload };
}

/** Current time, ticking. */
export function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Throw on a Supabase error, return typed data otherwise. */
export async function q<T>(query: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) {
    if (error.code === "23503") throw new Error("Other records depend on this one, so it can't be deleted.");
    if (error.code === "23505") throw new Error("That already exists. Use a different value.");
    if (error.code === "42501") throw new Error("This login has no access to that.");
    if (["PGRST205", "PGRST204", "PGRST202", "42703", "42P01"].includes(error.code ?? "")) throw new Error("The database needs an update. Run supabase/schema.sql again in the Supabase SQL Editor.");
    throw new Error(error.message);
  }
  return data as T;
}
/** For update/delete with .select("id"): security rules hide rows silently, so zero rows means it wasn't saved. */
export async function qWrite(query: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>) {
  const rows = await q<unknown[]>(query);
  if (!rows?.length) throw new Error("Nothing was changed. It may have been deleted. Reload the page.");
}

export class ApiError extends Error {
  constructor(message: string, public code?: string, public status?: number, public data: Record<string, unknown> = {}) { super(message); }
}
export async function api<T = Record<string, unknown>>(path: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(json.error ?? `Request failed (${r.status})`, json.code, r.status, json);
  return json as T;
}
