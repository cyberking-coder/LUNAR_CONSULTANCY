"use client";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { ExternalLink, LocateFixed, Route } from "lucide-react";
import { bearing, haversineKm } from "@/lib/domain";
import { area, detailed, placePin, satellite, streets, text } from "@/lib/map";
import type { Crusher, LatLng } from "@/lib/types";

/** Hywa from above, nose up (north). */
const TRUCK = `<svg viewBox="0 0 64 64" aria-hidden="true">
  <g fill="#0c0d10"><rect x="21" y="14" width="4" height="7" rx="1"/><rect x="39" y="14" width="4" height="7" rx="1"/><rect x="20" y="36" width="4" height="8" rx="1"/><rect x="40" y="36" width="4" height="8" rx="1"/><rect x="20" y="46" width="4" height="8" rx="1"/><rect x="40" y="46" width="4" height="8" rx="1"/></g>
  <rect x="23" y="8" width="18" height="14" rx="3" fill="#eceef1"/><path d="M25 11.5Q32 9 39 11.5L38 16H26Z" fill="#2b4a5c"/>
  <rect x="22" y="24" width="20" height="32" rx="1.5" fill="#ff5a1f"/><rect x="25" y="27" width="14" height="26" rx="1" fill="#b98a55"/><path d="M27 33Q32 29 37 33M27 41Q32 37 37 41M27 49Q32 45 37 49" stroke="#8d6538" stroke-width="1.5" fill="none"/>
</svg>`;
const truckIcon = () => L.divIcon({ className: "", html: `<div class="truck-pin">${TRUCK}</div>`, iconSize: [64, 64], iconAnchor: [32, 32] });
const dot = L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: '<div class="start-dot"></div>' });
const FOLLOW_ZOOM = 17;
const FIT: L.FitBoundsOptions = { padding: [44, 44], maxZoom: 16 };
// Leaflet ignores a view change while another one is still animating, so automatic ones don't animate.
const FIT_NOW: L.FitBoundsOptions = { ...FIT, animate: false };
const NO_PATH: LatLng[] = [];
type Point = { name: string; pos: LatLng };

/** Load with next/dynamic and ssr: false. Without `heading`, the truck turns to face the way it last moved. */
export default function RouteMap({ route, real, crusher, site, crushers, truck, trail = NO_PATH, heading, halted, label, className = "h-[68dvh] min-h-96" }: {
  route: LatLng[] | null; real: boolean; crusher: Point | null; site: Point | null; crushers: Crusher[]; truck: LatLng | null; trail?: LatLng[]; heading: number | null; halted: boolean; label: string; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<L.LayerGroup | null>(null);
  const areas = useRef<L.LayerGroup | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const turned = useRef(0);
  const view = useRef<L.LatLngBounds | null>(null);
  const driven = useRef<L.Polyline | null>(null);
  // A live truck is followed up close, like in Google Maps. The sample trip shows its whole route.
  const [follow, setFollow] = useState(heading === null);
  const following = useRef(follow);
  function show(mode: "truck" | "route") {
    const m = map.current!, here = marker.current?.getLatLng();
    following.current = mode === "truck"; setFollow(following.current);
    if (mode === "truck" && here) m.setView(here, Math.max(m.getZoom(), FOLLOW_ZOOM));
    if (mode === "route" && view.current) { const b = L.latLngBounds(view.current.getSouthWest(), view.current.getNorthEast()); if (here) b.extend(here); m.fitBounds(b, FIT); }
  }
  const shapeKey = JSON.stringify([route, crusher, site]), areaKey = JSON.stringify(crushers.map((c) => [c.name, c.lat, c.lng, c.radius_km]));

  useEffect(() => {
    const m = L.map(box.current!).setView([18.5204, 73.8567], 11);
    map.current = m;
    const plain = streets().addTo(m);
    L.control.layers({ Map: plain, Detailed: detailed(), Satellite: satellite() }, undefined, { collapsed: false }).addTo(m);
    L.control.scale({ imperial: false }).addTo(m);
    m.on("dragstart", () => { following.current = false; setFollow(false); });
    areas.current = L.layerGroup().addTo(m);
    layers.current = L.layerGroup().addTo(m);
    const ro = new ResizeObserver(() => { m.invalidateSize(); const here = marker.current?.getLatLng(); if (following.current && here) m.setView(here, undefined, { animate: false }); else if (view.current && !following.current) m.fitBounds(view.current, FIT_NOW); });
    ro.observe(box.current!);
    return () => { ro.disconnect(); m.remove(); map.current = marker.current = driven.current = null; view.current = null; };
  }, []);

  useEffect(() => {
    areas.current!.clearLayers();
    for (const [name, lat, lng, km] of JSON.parse(areaKey) as [string, number, number, number][]) {
      area(lat, lng, km).addTo(areas.current!);
      L.marker([lat, lng], { icon: L.divIcon({ className: "area-name", html: text(name), iconSize: [120, 18], iconAnchor: [60, 9] }), interactive: false, keyboard: false }).addTo(areas.current!);
    }
  }, [areaKey]);

  useEffect(() => {
    const m = map.current!, g = layers.current!;
    const [pts, from, to] = JSON.parse(shapeKey) as [LatLng[] | null, Point | null, Point | null];
    g.clearLayers();
    if (pts) {
      L.polyline(pts, { color: "#1557b0", weight: 9, opacity: 0.9, lineJoin: "round", dashArray: real ? undefined : "2 14" }).addTo(g);
      L.polyline(pts, { color: "#4a90f5", weight: 5.5, lineJoin: "round", dashArray: real ? undefined : "2 14" }).addTo(g);
      if (!marker.current) turned.current = bearing(pts[0], pts[1]);
    }
    if (from) L.marker(from.pos, { icon: dot, title: from.name, alt: from.name }).bindTooltip(text(from.name)).addTo(g);
    if (to) L.marker(to.pos, { icon: placePin(), title: to.name, alt: `Site: ${to.name}` }).bindTooltip(text(to.name), { direction: "top", offset: [0, -36] }).addTo(g);
    const all = [...(pts ?? []), ...(from ? [from.pos] : []), ...(to ? [to.pos] : [])];
    const here = marker.current?.getLatLng();
    if (here) all.push([here.lat, here.lng]);
    if (all.length) { view.current = L.latLngBounds(all); if (!following.current || !here) m.fitBounds(view.current, FIT_NOW); }
  }, [shapeKey, real]);

  const lat = truck?.[0], lng = truck?.[1];
  useEffect(() => {
    const m = map.current!;
    if (lat === undefined || lng === undefined) { marker.current?.remove(); marker.current = null; return; }
    const to: LatLng = [lat, lng], isNew = !marker.current;
    const pinned = (marker.current ??= L.marker(to, { icon: truckIcon(), zIndexOffset: 1000, alt: label }).addTo(m));
    const at = pinned.getLatLng(), from: LatLng = [at.lat, at.lng], km = haversineKm(from, to);
    if (heading !== null) turned.current = heading;
    else if (km > 0.008) turned.current = bearing(from, to); // less than 8 m is GPS jitter
    const el = pinned.getElement()?.querySelector<HTMLElement>(".truck-pin");
    el?.classList.toggle("halted", halted);
    const svg = el?.querySelector("svg");
    if (svg) svg.style.transform = `rotate(${turned.current}deg)`;
    if (isNew) {
      view.current = view.current ? view.current.extend(to) : L.latLngBounds([to, to]);
      if (following.current) m.setView(to, FOLLOW_ZOOM, { animate: false });
      else if (!m.getBounds().contains(to) || view.current.getNorthEast().equals(view.current.getSouthWest())) m.fitBounds(view.current, FIT_NOW);
    } else if (following.current ? km > 0 : !m.getBounds().contains(to)) m.panTo(to, { animate: km < 2, duration: 1.2, easeLinearity: 1 }); // keep the truck in view
    // Live positions arrive every couple of seconds: glide between them.
    if (heading !== null || km > 2 || km === 0 || matchMedia("(prefers-reduced-motion: reduce)").matches) { pinned.setLatLng(to); return; }
    const began = performance.now();
    let frame = requestAnimationFrame(function step(t) {
      const f = Math.min(1, Math.max(0, (t - began) / 1200));
      pinned.setLatLng([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]);
      if (f < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [lat, lng, heading, halted, label]);

  useEffect(() => {
    driven.current ??= L.polyline([], { color: "#ff5a1f", weight: 5, opacity: 0.95, lineJoin: "round", lineCap: "round", interactive: false }).addTo(map.current!);
    driven.current.setLatLngs(lat === undefined || lng === undefined || !trail.length ? trail : [...trail, [lat, lng]]);
  }, [trail, lat, lng]);

  const tool = "inline-flex min-h-10 items-center gap-1.5 rounded-sm border border-line bg-card px-3 text-sm font-medium shadow hover:bg-sunk";
  return (
    <div className="relative">
      <div ref={box} className={`fleet-map ${className} w-full rounded-sm border border-line`} role="region" aria-label="Live map" />
      <div className="absolute right-2 bottom-7 z-[1] flex flex-wrap justify-end gap-2">
        {truck && !follow && <button type="button" className={tool} onClick={() => show("truck")}><LocateFixed size={16} /> Follow truck</button>}
        {follow && route && <button type="button" className={tool} onClick={() => show("route")}><Route size={16} /> Whole route</button>}
        {truck && <a className={tool} href={`https://www.google.com/maps/search/?api=1&query=${truck[0].toFixed(6)},${truck[1].toFixed(6)}`} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Google Maps</a>}
      </div>
    </div>
  );
}
