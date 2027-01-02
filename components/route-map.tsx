"use client";
import { useEffect, useRef } from "react";
import L from "leaflet";
import { bearing, haversineKm } from "@/lib/domain";
import type { LatLng } from "@/lib/types";

const pin = (text: string) => L.divIcon({ className: "", html: `<div class="map-pin" style="width:28px;height:28px">${text}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
/** Hywa from above, nose up (north). */
const TRUCK = `<svg viewBox="0 0 64 64" aria-hidden="true">
  <g fill="#0c0d10"><rect x="21" y="14" width="4" height="7" rx="1"/><rect x="39" y="14" width="4" height="7" rx="1"/><rect x="20" y="36" width="4" height="8" rx="1"/><rect x="40" y="36" width="4" height="8" rx="1"/><rect x="20" y="46" width="4" height="8" rx="1"/><rect x="40" y="46" width="4" height="8" rx="1"/></g>
  <rect x="23" y="8" width="18" height="14" rx="3" fill="#eceef1"/><path d="M25 11.5Q32 9 39 11.5L38 16H26Z" fill="#2b4a5c"/>
  <rect x="22" y="24" width="20" height="32" rx="1.5" fill="#ff5a1f"/><rect x="25" y="27" width="14" height="26" rx="1" fill="#b98a55"/><path d="M27 33Q32 29 37 33M27 41Q32 37 37 41M27 49Q32 45 37 49" stroke="#8d6538" stroke-width="1.5" fill="none"/>
</svg>`;
const truckIcon = () => L.divIcon({ className: "", html: `<div class="truck-pin">${TRUCK}</div>`, iconSize: [64, 64], iconAnchor: [32, 32] });
const text = (s: string) => { const d = document.createElement("span"); d.textContent = s; return d; };

/** Load with next/dynamic and ssr: false. Without `heading`, the truck turns to face the way it last moved. */
export default function RouteMap({ route, real, crusher, site, truck, heading, halted, label }: {
  route: LatLng[]; real: boolean; crusher: string; site: string; truck: LatLng | null; heading: number | null; halted: boolean; label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const turned = useRef(0);
  const routeKey = JSON.stringify(route);

  useEffect(() => {
    const pts = JSON.parse(routeKey) as LatLng[];
    const m = L.map(box.current!, { scrollWheelZoom: false });
    map.current = m;
    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", { maxZoom: 20, subdomains: "abcd", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>' }).addTo(m);
    L.polyline(pts, { color: "#ff5a1f", weight: 10, opacity: 0.18 }).addTo(m);
    const line = L.polyline(pts, { color: "#ff5a1f", weight: 3.5, dashArray: real ? undefined : "8 8" }).addTo(m);
    L.marker(pts[0], { icon: pin("A"), title: crusher, alt: `Point A, ${crusher}` }).bindTooltip(text(`A: ${crusher}`)).addTo(m);
    L.marker(pts[pts.length - 1], { icon: pin("B"), title: site, alt: `Point B, ${site}` }).bindTooltip(text(`B: ${site}`)).addTo(m);
    turned.current = bearing(pts[0], pts[1]);
    const fit = () => { m.invalidateSize(); m.fitBounds(line.getBounds(), { padding: [36, 36] }); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(box.current!);
    return () => { ro.disconnect(); m.remove(); map.current = null; marker.current = null; };
  }, [routeKey, real, crusher, site]);

  const lat = truck?.[0], lng = truck?.[1];
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (lat === undefined || lng === undefined) { marker.current?.remove(); marker.current = null; return; }
    const to: LatLng = [lat, lng];
    const isNew = !marker.current;
    const pinned = (marker.current ??= L.marker(to, { icon: truckIcon(), zIndexOffset: 1000, alt: label }).addTo(m));
    const at = pinned.getLatLng(), from: LatLng = [at.lat, at.lng], km = haversineKm(from, to);
    if (heading !== null) turned.current = heading;
    else if (km > 0.008) turned.current = bearing(from, to); // less than 8 m is GPS jitter
    const el = pinned.getElement()?.querySelector<HTMLElement>(".truck-pin");
    el?.classList.toggle("halted", halted);
    const svg = el?.querySelector("svg");
    if (svg) svg.style.transform = `rotate(${turned.current}deg)`;
    if (isNew && !m.getBounds().contains(to)) m.fitBounds(m.getBounds().extend(to), { padding: [20, 20] });
    // Live positions arrive every couple of seconds: glide between them.
    if (heading !== null || km > 2 || km === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) { pinned.setLatLng(to); return; }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const f = Math.min(1, (t - began) / 1200);
      pinned.setLatLng([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]);
      if (f < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [lat, lng, heading, halted, label, routeKey, real, crusher, site]);

  return <div ref={box} className="h-96 w-full rounded-sm border border-line sm:h-[30rem]" role="region" aria-label="Route map" />;
}
