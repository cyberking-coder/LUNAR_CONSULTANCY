import L from "leaflet";

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services", ESRI_TEXT = "Map &copy; Esri and its data providers";
const esri = (name: string, maxNativeZoom: number) => L.tileLayer(`${ESRI}/${name}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 20, maxNativeZoom, attribution: ESRI_TEXT });
// None of these maps needs a key.
/** Roads, lanes, shops and landmarks */
export const streets = () => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 20, maxNativeZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' });
/** A plainer road map from another provider, in case the first one doesn't load */
export const roads = () => esri("World_Street_Map", 18);
/** Aerial photos with road and place names on top */
export const satellite = () => L.layerGroup([esri("World_Imagery", 18), esri("Reference/World_Transportation", 18), esri("Reference/World_Boundaries_and_Places", 18)]);
export const placePin = (color = "#e5342b") => L.divIcon({
  className: "", iconSize: [30, 40], iconAnchor: [15, 38],
  html: `<svg viewBox="0 0 30 40" width="30" height="40" aria-hidden="true"><ellipse cx="15" cy="38" rx="5" ry="1.8" fill="#000" opacity=".25"/><path d="M15 38C13 29 3 24 3 14a12 12 0 0 1 24 0c0 10-10 15-12 24Z" fill="${color}" stroke="#fff" stroke-width="1.6"/><circle cx="15" cy="14" r="4.6" fill="#fff"/></svg>`,
});
/** Soft circle around a crusher */
export const area = (lat: number, lng: number, km: number) => L.circle([lat, lng], { radius: km * 1000, color: "#c2570c", weight: 1.2, opacity: 0.55, fillColor: "#f59e0b", fillOpacity: 0.13, interactive: false });
export const text = (s: string) => { const d = document.createElement("span"); d.textContent = s; return d; };
