/* eslint-disable @next/next/no-location-assign-relative-destination -- a full page load clears cached data after sign-out */
"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Camera, LogOut, MapPin, Moon, Settings, Sun, User } from "lucide-react";
import { db } from "@/lib/supabase/client";
import { useProfile, useTheme, useToast } from "./providers";

export function AccountMenu() {
  const p = useProfile();
  const [theme, toggleTheme] = useTheme();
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
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account" className="grid size-11 place-items-center rounded-full bg-ink text-on-ink"><User size={20} /></button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-72 overflow-hidden rounded-xl border border-line bg-card shadow-xl">
          <div className="border-b border-line px-4 py-3">
            <p className="font-semibold break-words">{p.full_name || p.login_id}</p>
            <p className="text-sm break-all text-muted">User ID: {p.login_id}</p>
            <p className="text-sm text-muted">Role: {p.role}</p>
          </div>
          <Link href="/gate-camera" className={item}><Camera size={18} /> Gate Camera</Link>
          <Link href="/tracker" className={item}><MapPin size={18} /> Mobile GPS Tracker</Link>
          {p.role !== "Operator" && <Link href="/settings" className={item}><Settings size={18} /> Settings</Link>}
          <button onClick={toggleTheme} className={item}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />} {theme === "dark" ? "Light mode" : "Dark mode"}</button>
          <button className={`${item} border-t border-line`} onClick={async () => {
            const { error } = await db().auth.signOut({ scope: "local" });
            if (error) toast(error.message, "error"); else window.location.assign("/login");
          }}><LogOut size={18} /> Sign Out</button>
        </div>
      )}
    </div>
  );
}
