"use client";
import { useEffect, useRef } from "react";
import L from "leaflet";
import type { LatLng } from "@/lib/types";

const pin = (text: string, cls = "", size = 30) => L.divIcon({ className: "", html: `<div class="map-pin ${cls}" style="width:${size}px;height:${size}px">${text}</div>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
const TRUCK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';
const text = (s: string) => { const d = document.createElement("span"); d.textContent = s; return d; };

/** Leaflet + OpenStreetMap. Load with next/dynamic and ssr: false. */
export default function RouteMap({ route, crusher, site, truck, halted, label }: { route: LatLng[]; crusher: string; site: string; truck: LatLng | null; halted: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const routeKey = JSON.stringify(route);

  useEffect(() => {
    const pts = JSON.parse(routeKey) as LatLng[];
    const m = L.map(box.current!, { scrollWheelZoom: false });
    map.current = m;
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
    L.polyline(pts, { color: "#ffffff", weight: 8, opacity: 0.9 }).addTo(m);
    const line = L.polyline(pts, { color: "#1d5fb0", weight: 4 }).addTo(m);
    L.marker(pts[0], { icon: pin("A"), title: crusher, alt: `Point A, ${crusher}` }).bindTooltip(text(`A: ${crusher}`)).addTo(m);
    L.marker(pts[pts.length - 1], { icon: pin("B"), title: site, alt: `Point B, ${site}` }).bindTooltip(text(`B: ${site}`)).addTo(m);
    const fit = () => { m.invalidateSize(); m.fitBounds(line.getBounds(), { padding: [36, 36] }); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    return () => { ro.disconnect(); m.remove(); map.current = null; marker.current = null; };
  }, [routeKey, crusher, site]);

  const lat = truck?.[0], lng = truck?.[1];
  useEffect(() => {
    if (!map.current) return;
    if (lat === undefined || lng === undefined) { marker.current?.remove(); marker.current = null; return; }
    marker.current ??= L.marker([lat, lng], { icon: pin(TRUCK, "truck", 38), zIndexOffset: 1000, alt: label }).addTo(map.current);
    marker.current.setLatLng([lat, lng]);
  }, [lat, lng, label, routeKey, crusher, site]);
  useEffect(() => { marker.current?.setIcon(pin(TRUCK, halted ? "halted" : "truck", 38)); }, [halted, routeKey]);

  return <div ref={box} className="h-80 w-full rounded-lg sm:h-[26rem]" role="region" aria-label="Route map" />;
}
