import L from "leaflet";

/** Clean street map in the style people know from Google Maps. Free, no key. */
export const streets = () => L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
  maxZoom: 20, subdomains: "abcd", attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
});
/** Shops, lanes, landmarks and house names. Free OpenStreetMap tiles. */
export const detailed = () => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 20, maxNativeZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
/** Aerial photos with road and place names on top */
export const satellite = () => L.layerGroup([
  L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 20, maxNativeZoom: 18, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics" }),
  L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager_only_labels/{z}/{x}/{y}{r}.png", { maxZoom: 20, subdomains: "abcd", attribution: "&copy; OpenStreetMap contributors &copy; CARTO" }),
]);
export const placePin = (color = "#e5342b") => L.divIcon({
  className: "", iconSize: [30, 40], iconAnchor: [15, 38],
  html: `<svg viewBox="0 0 30 40" width="30" height="40" aria-hidden="true"><ellipse cx="15" cy="38" rx="5" ry="1.8" fill="#000" opacity=".25"/><path d="M15 38C13 29 3 24 3 14a12 12 0 0 1 24 0c0 10-10 15-12 24Z" fill="${color}" stroke="#fff" stroke-width="1.6"/><circle cx="15" cy="14" r="4.6" fill="#fff"/></svg>`,
});
/** Soft circle around a crusher */
export const area = (lat: number, lng: number, km: number) => L.circle([lat, lng], { radius: km * 1000, color: "#c2570c", weight: 1.2, opacity: 0.55, fillColor: "#f59e0b", fillOpacity: 0.13, interactive: false });
export const text = (s: string) => { const d = document.createElement("span"); d.textContent = s; return d; };
