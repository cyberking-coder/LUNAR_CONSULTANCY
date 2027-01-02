// Next.js 16 name for middleware.ts: runs before every route and protects it.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";

const DEVICE_ROUTES = new Set(["/api/anpr/scan", "/api/anpr/material", "/api/excavator/state", "/api/bridge", "/api/tracking/ping"]);
/** Dump photo of one load: /api/material-logs/<id>/dump-proof */
const DEVICE_PHOTO = /^\/api\/material-logs\/[^/]+\/dump-proof$/;
/** Open to visitors: both create a login of their own. */
const PUBLIC_ROUTES = new Set(["/api/signup", "/api/demo"]);
/** A truck's GPS link, opened on a phone without a login. The signed code in it is checked by the page and the route. */
const GPS_LINK = /^\/(api\/)?gps\/[^/]+$/;

/** True for a click, a refresh or a background load inside the ERP. */
function cameFromInside(request: NextRequest) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  // Browsers leave that header out on plain http addresses such as http://192.168.1.5:3000.
  try { return new URL(request.headers.get("referer") ?? "").host === request.headers.get("host"); } catch { return false; }
}

export async function proxy(request: NextRequest) {
  if (!isConfigured) return NextResponse.next(); // the layout shows the setup screen
  const { pathname } = request.nextUrl;
  // Devices: these routes check the x-api-key themselves.
  if (GPS_LINK.test(pathname)) return NextResponse.next();
  if (request.headers.has("x-api-key") && (DEVICE_ROUTES.has(pathname) || DEVICE_PHOTO.test(pathname))) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list, headers) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const signedIn = !!data?.claims;

  const redirect = (to: string) => {
    const url = new URL(to, request.url);
    if (to === "/login" && pathname !== "/") url.searchParams.set("next", pathname);
    const r = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => r.cookies.set(c));
    return r;
  };
  if (!signedIn && pathname.startsWith("/api/") && !PUBLIC_ROUTES.has(pathname)) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!signedIn && pathname !== "/login" && !PUBLIC_ROUTES.has(pathname)) return redirect("/login");
  // Opening the app (typed address, bookmark, link from elsewhere) always starts at the login page, also when still signed in.
  if (pathname === "/" && !cameFromInside(request)) return redirect("/login");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|ocr/|pdfjs/|media/|ocr-worker.mjs|.*\\.(?:png|jpg|svg|webmanifest)$).*)"],
};
