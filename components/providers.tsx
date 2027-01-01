"use client";
import { createContext, useCallback, useContext, useState, useSyncExternalStore } from "react";
import { CircleCheck, TriangleAlert, X } from "lucide-react";
import type { Profile } from "@/lib/types";

// ---- settings kept in this browser (demo mode, theme)
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("storage", fn);
  return () => { listeners.delete(fn); window.removeEventListener("storage", fn); };
};
const changed = () => listeners.forEach((l) => l());

export function useDemoMode(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, () => localStorage.getItem("lunar-demo") === "1", () => false);
  return [on, (v) => { localStorage.setItem("lunar-demo", v ? "1" : "0"); changed(); }];
}
export function useTheme(): ["light" | "dark", () => void] {
  const theme = useSyncExternalStore(subscribe, () => (document.documentElement.dataset.theme === "dark" ? "dark" as const : "light" as const), () => "light" as const);
  return [theme, () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("lunar-theme", next);
    changed();
  }];
}

// ---- signed-in profile
const ProfileContext = createContext<Profile | null>(null);
export const ProfileProvider = ProfileContext.Provider;
export function useProfile(): Profile {
  const p = useContext(ProfileContext);
  if (!p) throw new Error("useProfile must be used on a signed-in page");
  return p;
}

// ---- toasts
type Toast = { id: number; text: string; tone: "ok" | "error" };
const ToastContext = createContext<(text: string, tone?: Toast["tone"]) => void>(() => {});
export const useToast = () => useContext(ToastContext);
let nextId = 1;

export function Providers({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = nextId++;
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => dismiss(id), tone === "error" ? 8000 : 4000);
  }, [dismiss]);
  return (
    <ToastContext value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex max-w-md items-start gap-2.5 rounded-lg bg-ink px-4 py-3 text-sm text-on-ink shadow-lg">
            {t.tone === "ok" ? <CircleCheck size={18} className="mt-px shrink-0" /> : <TriangleAlert size={18} className="mt-px shrink-0 text-accent" />}
            <span>{t.text}</span>
            <button onClick={() => dismiss(t.id)} aria-label="Dismiss" className="-mr-1 shrink-0 p-0.5"><X size={16} /></button>
          </div>
        ))}
      </div>
    </ToastContext>
  );
}
