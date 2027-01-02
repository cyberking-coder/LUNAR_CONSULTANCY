"use client";
import { useEffect, useId, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { LocateFixed, MapPin, X } from "lucide-react";
import { Input } from "./ui";

const PinMap = dynamic(() => import("./pin-map"), { ssr: false, loading: () => <div className="h-52 animate-pulse rounded-sm bg-line" /> });
export type Place = { name: string; label: string; lat: number; lng: number };
export type Spot = { lat: number; lng: number };
const PUNE = { lat: 18.5204, lng: 73.8567 };

type Feature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };
function toPlace({ geometry, properties: p }: Feature): Place | null {
  const [lng, lat] = geometry.coordinates;
  const name = p.name ?? [p.housenumber, p.street].filter(Boolean).join(" ");
  const parts = [name, p.street, p.locality, p.district, p.city, p.county, p.state].filter((x): x is string => !!x);
  const label = parts.filter((x, i) => parts.indexOf(x) === i).slice(0, 5).join(", ");
  return label && Number.isFinite(lat) && Number.isFinite(lng) ? { name: name || parts[0], label, lat, lng } : null;
}
/** "18.52, 73.85" typed, or a copied Google Maps address */
function typedSpot(text: string): Place | null {
  const m = text.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  const lat = Number(m?.[1]), lng = Number(m?.[2]);
  return m && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { name: "", label: `${lat}, ${lng}`, lat, lng } : null;
}

/**
 * Address box that suggests places while typing, with a small map to move the pin.
 * Suggestions come from Photon (OpenStreetMap). Only the typed text is sent. Without a connection it is a plain text box.
 */
export function LocationSearch({ label, value, onText, spot, onPick, onSpot, radiusKm, placeholder = "Search an area, road or landmark" }: {
  label: string; value: string; onText: (v: string) => void; spot: Spot | null; onPick: (p: Place) => void; onSpot: (s: Spot | null) => void; radiusKm?: number; placeholder?: string;
}) {
  const id = useId();
  const [found, setFound] = useState<{ for: string; places: Place[]; failed?: boolean } | null>(null);
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const query = typed.trim();

  useEffect(() => {
    if (query.length < 3 || typedSpot(query)) return;
    const abort = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6&lat=${PUNE.lat}&lon=${PUNE.lng}&lang=en`, { signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]) });
        if (!r.ok) throw new Error(String(r.status));
        const places = ((await r.json()).features as Feature[]).map(toPlace).filter((p): p is Place => !!p);
        setFound({ for: query, places: places.filter((p, i) => places.findIndex((x) => x.label === p.label) === i) });
      } catch { if (!abort.signal.aborted) setFound({ for: query, places: [], failed: true }); }
    }, 300);
    return () => { clearTimeout(t); abort.abort(); };
  }, [query]);

  const spotTyped = typedSpot(query);
  const places = spotTyped ? [spotTyped] : query.length >= 3 ? found?.places ?? [] : [];
  const note = spotTyped || query.length < 3 ? "" : !found || found.for !== query ? "Searching…" : found.failed ? "Search isn't available right now. You can still type the address and place the pin on the map." : places.length ? "" : "No place found. Try a nearby area or landmark.";
  const show = open && query.length >= 3 && (places.length > 0 || !!note);
  const pick = (p: Place) => { onPick(p); setOpen(false); setTyped(""); setActive(-1); };

  return (
    <div className="sm:col-span-2">
      <div ref={box} className="relative" onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) setOpen(false); }}>
        <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
        <Input id={id} value={value} placeholder={placeholder} autoComplete="off" role="combobox" aria-expanded={show} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          onChange={(e) => { onText(e.target.value); setTyped(e.target.value); setOpen(true); setActive(-1); }}
          onKeyDown={(e) => {
            if (!show) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (places.length ? (a + (e.key === "ArrowDown" ? 1 : -1) + places.length) % places.length : -1)); }
            else if (e.key === "Enter" && places.length) { e.preventDefault(); pick(places[Math.max(0, active)]); }
            else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          }} />
        {show && (
          <ul id={`${id}-list`} role="listbox" aria-label="Suggested places" className="absolute inset-x-0 z-20 mt-1 max-h-72 overflow-y-auto rounded border border-edge bg-sunk shadow-xl">
            {places.map((p, i) => (
              <li key={p.label} id={`${id}-${i}`} role="option" aria-selected={i === active}>
                <button type="button" tabIndex={-1} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={`flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-line ${i === active ? "bg-line" : ""}`}>
                  <MapPin size={18} className="mt-0.5 shrink-0 text-accent" />
                  <span className="min-w-0"><span className="block truncate font-medium">{p.name || "Use this point"}</span><span className="block truncate text-sm text-muted">{p.label}</span></span>
                </button>
              </li>
            ))}
            {note && <li className="px-3 py-2.5 text-sm text-muted">{note}</li>}
            {places.length > 0 && !spotTyped && <li className="border-t border-line px-3 py-1 text-right text-xs text-muted">© OpenStreetMap contributors</li>}
          </ul>
        )}
      </div>
      {spot ? <div className="mt-2">
        <PinMap spot={spot} radiusKm={radiusKm} onMove={onSpot} />
        <p className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm text-muted">Drag the pin to the exact gate. <button type="button" onClick={() => onSpot(null)} className="inline-flex items-center gap-1 hover:text-ink"><X size={15} /> Remove pin</button></p>
      </div> : <button type="button" onClick={() => onSpot(PUNE)} className="mt-2 inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"><LocateFixed size={15} /> Place the pin on a map</button>}
    </div>
  );
}
