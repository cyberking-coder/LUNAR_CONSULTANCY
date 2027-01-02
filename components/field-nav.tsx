"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, Camera, MapPin } from "lucide-react";
import { AccountMenu } from "./account-menu";

export function FieldNav() {
  const path = usePathname();
  const link = (href: string, label: string, Icon: typeof Camera) => (
    <Link href={href} aria-current={path === href ? "page" : undefined}
      className={`inline-flex min-h-11 items-center gap-1.5 rounded px-3 text-sm font-medium ${path === href ? "bg-sunk" : "text-muted"}`}><Icon size={17} /> {label}</Link>
  );
  return (
    <nav className="flex items-center gap-1 py-3">
      <Link href="/" aria-label="Back to Home" className="grid size-11 shrink-0 place-items-center"><ArrowLeft size={20} /></Link>
      {link("/gate-camera", "Gate Camera", Camera)}
      {link("/tracker", "GPS Tracker", MapPin)}
      <span className="flex-1" />
      <AccountMenu />
    </nav>
  );
}
