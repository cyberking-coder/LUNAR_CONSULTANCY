"use client";
import { useEffect, useRef } from "react";
import L from "leaflet";
import { area, placePin, streets } from "@/lib/map";

type Spot = { lat: number; lng: number };
const tidy = (p: L.LatLng): Spot => ({ lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 });

/** Small map with one pin to drag. Tapping the map moves the pin too. Load with next/dynamic and ssr: false. */
export default function PinMap({ spot, radiusKm, onMove }: { spot: Spot; radiusKm?: number; onMove: (s: Spot) => void }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<L.Map | null>(null), pin = useRef<L.Marker | null>(null), ring = useRef<L.Circle | null>(null);
  const move = useRef(onMove);
  useEffect(() => { move.current = onMove; });
  useEffect(() => {
    const m = L.map(box.current!, { scrollWheelZoom: false }).setView([18.5204, 73.8567], 14);
    map.current = m;
    streets().addTo(m);
    const p = L.marker([18.5204, 73.8567], { icon: placePin(), draggable: true, alt: "Location pin. Drag to move." }).addTo(m);
    pin.current = p;
    p.on("drag", () => ring.current?.setLatLng(p.getLatLng()));
    p.on("dragend", () => move.current(tidy(p.getLatLng())));
    m.on("click", (e) => move.current(tidy(e.latlng)));
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(box.current!);
    return () => { ro.disconnect(); m.remove(); map.current = pin.current = ring.current = null; };
  }, []);
  useEffect(() => {
    const m = map.current!;
    pin.current!.setLatLng([spot.lat, spot.lng]);
    ring.current?.remove();
    ring.current = radiusKm ? area(spot.lat, spot.lng, radiusKm).addTo(m) : null;
    const around = ring.current?.getBounds();
    // Only move the view when the pin jumped out of it, so dragging feels steady.
    if (!m.getBounds().pad(-0.15).contains([spot.lat, spot.lng]) || (around && !m.getBounds().contains(around))) { if (around) m.fitBounds(around, { padding: [12, 12] }); else m.setView([spot.lat, spot.lng], 15); }
  }, [spot.lat, spot.lng, radiusKm]);
  return <div ref={box} role="region" aria-label="Map to place the pin" className="h-52 w-full rounded-sm border border-line" />;
}
