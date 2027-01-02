"use client";
import { useState } from "react";
import { ArrowLeft, Building2, ChevronRight, Eye, EyeOff, LogIn, Play } from "lucide-react";
import { api } from "@/components/hooks";
import { Button, Field, Input } from "@/components/ui";
import { loginToEmail } from "@/lib/domain";
import { db } from "@/lib/supabase/client";

type Step = "choose" | "signin" | "create";
const readable = (e: unknown) => {
  const m = (e as Error).message;
  return /invalid login/i.test(m) ? "That User ID and password don't match. Check both and try again."
    : /fetch/i.test(m) ? "Can't reach the server. Check your internet connection and try again." : m;
};
/** The session is kept in cookies, so this device stays signed in until Sign Out. */
async function signIn(f: FormData) {
  const { error } = await db().auth.signInWithPassword({ email: loginToEmail(String(f.get("loginId"))), password: String(f.get("password")) });
  if (error) throw error;
}

/** Always opens with all three ways in, also for a device that is signed in already. */
export function Entry({ next, signedInAs }: { next: string; signedInAs?: string }) {
  const [step, setStep] = useState<Step>("choose");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = (s: Step) => { setError(""); setStep(s); };
  const run = async (action: () => Promise<unknown>, to: string) => {
    setBusy(true); setError("");
    try { await action(); window.location.assign(to); } catch (e) { setError(readable(e)); setBusy(false); }
  };
  const problem = error && <p role="alert" className="rounded-sm bg-crit-bg px-3 py-2 text-sm text-crit">{error}</p>;

  if (step === "choose") {
    const card = "bracket glass group flex min-h-20 w-full items-center gap-4 rounded-sm px-4 py-3 text-left disabled:opacity-60";
    const option = (Icon: typeof LogIn, title: string, text: string) => <>
      <span className="grid size-12 shrink-0 place-items-center rounded-sm border border-white/15 bg-black/40 text-accent"><Icon size={24} /></span>
      <span className="min-w-0 flex-1"><span className="block font-display text-2xl leading-tight font-semibold">{title}</span><span className="block text-sm text-[#b6bcc5]">{text}</span></span>
      <ChevronRight size={20} className="shrink-0 text-muted group-hover:text-accent" />
    </>;
    return (
      <div className="space-y-3">
        <button className={card} disabled={busy} onClick={() => go("signin")}>{option(LogIn, "Sign In", "Your company already has an account")}</button>
        <button className={card} disabled={busy} onClick={() => go("create")}>{option(Building2, "Create Account", "Set up your company")}</button>
        <button className={card} disabled={busy} aria-busy={busy} onClick={() => void run(() => api("/api/demo", "POST"), "/")}>{option(Play, busy ? "Opening demo…" : "Live Demo", "Look around with sample sites and trucks")}</button>
        {problem}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load, so the saved session is read again */}
        {signedInAs && <p className="pt-1 text-sm text-[#b6bcc5]">Signed in as <b className="text-ink">{signedInAs}</b>. <a href="/" className="font-semibold text-ink underline underline-offset-2">Continue to Home</a></p>}
      </div>
    );
  }
  const create = step === "create";
  return (
    <form key={step} method="post" className="bracket glass space-y-4 rounded-sm p-5" onSubmit={(e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      void run(async () => { if (create) await api("/api/signup", "POST", Object.fromEntries(f)); await signIn(f); }, create ? "/company?setup" : next);
    }}>
      <div className="flex items-center gap-2"><button type="button" onClick={() => go("choose")} aria-label="Back" className="-ml-2 grid size-11 place-items-center rounded text-muted hover:text-ink"><ArrowLeft size={20} /></button><h2 className="text-2xl">{create ? "Create Account" : "Sign In"}</h2></div>
      {create && <Field label="Company name"><Input name="companyName" required maxLength={120} autoComplete="organization" autoFocus /></Field>}
      {create && <Field label="Your name"><Input name="fullName" maxLength={80} autoComplete="name" /></Field>}
      <Field label={create ? "User ID" : "User ID or email"} hint={create ? "3 or more letters or numbers, for example SHIVAM-01" : undefined}><Input name="loginId" required autoFocus={!create} minLength={3} autoComplete="username" autoCapitalize="none" spellCheck={false} /></Field>
      <Password create={create} />
      {problem}
      <Button type="submit" kind="primary" busy={busy} className="w-full">{busy ? (create ? "Creating your account…" : "Signing in…") : create ? "Create account" : "Sign in"}</Button>
      {!create && <p className="text-sm text-[#b6bcc5]">This device stays signed in until you choose Sign Out.</p>}
    </form>
  );
}

function Password({ create }: { create: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <div className="relative">
        <Field label="Password"><Input name="password" type={show ? "text" : "password"} required minLength={create ? 8 : undefined} maxLength={72} autoComplete={create ? "new-password" : "current-password"} className="pr-12" /></Field>
        <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"} className="absolute right-0 bottom-0 grid size-11 place-items-center text-muted">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
      </div>
      {create && <p className="mt-1 text-sm text-muted">At least 8 characters</p>}
    </div>
  );
}
