"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button, Field, Input } from "@/components/ui";
import { loginToEmail } from "@/lib/domain";
import { db } from "@/lib/supabase/client";

export function LoginForm({ next }: { next: string }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="mt-8 space-y-4" method="post" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true); setError("");
      try {
        const { error } = await db().auth.signInWithPassword({ email: loginToEmail(String(f.get("id"))), password: String(f.get("password")) });
        if (error) throw error;
        window.location.assign(next);
      } catch (err) {
        const m = (err as Error).message;
        setError(/invalid login/i.test(m) ? "That User ID and password don't match. Check both and try again."
          : /fetch/i.test(m) ? "Can't reach Supabase. Check your internet connection and NEXT_PUBLIC_SUPABASE_URL." : m);
        setBusy(false);
      }
    }}>
      <Field label="User ID or email"><Input name="id" required autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="LUNAR-01" /></Field>
      <div className="relative">
        <Field label="Password"><Input name="password" type={show ? "text" : "password"} required autoComplete="current-password" className="pr-12" /></Field>
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-0 bottom-0 grid size-11 place-items-center text-muted">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-crit-bg px-3 py-2 text-sm text-crit">{error}</p>}
      <Button type="submit" kind="primary" busy={busy} className="w-full">{busy ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}
