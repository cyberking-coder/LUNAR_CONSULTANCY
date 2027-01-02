/* eslint-disable @next/next/no-location-assign-relative-destination -- a full page load clears cached data after sign-out */
"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, Camera, LogOut, MapPin, Settings, User } from "lucide-react";
import { db } from "@/lib/supabase/client";
import { useProfile, useToast } from "./providers";

export function AccountMenu() {
  const p = useProfile();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", out);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", out); document.removeEventListener("keydown", esc); };
  }, [open]);
  const item = "flex min-h-12 w-full items-center gap-3 px-4 text-left hover:bg-sunk";
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account" className="grid size-11 place-items-center rounded-full border border-edge bg-card hover:border-accent"><User size={20} /></button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-72 overflow-hidden rounded-sm border border-edge bg-card shadow-xl">
          <div className="border-b border-line px-4 py-3">
            <p className="font-semibold break-words">{p.is_demo ? "Live demo" : p.full_name || p.login_id}</p>
            <p className="text-sm break-all text-muted">{p.is_demo ? "Sample data. Changes are removed after a day." : `User ID: ${p.login_id}`}</p>
          </div>
          <Link href="/company" className={item}><Building2 size={18} /> Company Profile</Link>
          <Link href="/gate-camera" className={item}><Camera size={18} /> Gate Camera</Link>
          <Link href="/tracker" className={item}><MapPin size={18} /> Mobile GPS Tracker</Link>
          <Link href="/settings" className={item}><Settings size={18} /> Logins & Materials</Link>
          <button className={`${item} border-t border-line`} onClick={async () => {
            const { error } = await db().auth.signOut({ scope: "local" });
            if (error) toast(error.message, "error"); else window.location.assign("/login");
          }}><LogOut size={18} /> {p.is_demo ? "Exit demo" : "Sign Out"}</button>
        </div>
      )}
    </div>
  );
}
