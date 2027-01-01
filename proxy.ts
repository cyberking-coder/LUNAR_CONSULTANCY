// Next.js 16 name for middleware.ts: runs before every route and protects it.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isConfigured, SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/env";

export async function proxy(request: NextRequest) {
  if (!isConfigured) return NextResponse.next(); // the layout shows the setup screen
  const { pathname } = request.nextUrl;
  // Checks its own x-api-key (or session) inside the route.
  if (pathname === "/api/anpr/scan" && request.headers.has("x-api-key")) return NextResponse.next();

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
  if (!signedIn && pathname.startsWith("/api/")) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  if (!signedIn && pathname !== "/login") return redirect("/login");
  if (signedIn && pathname === "/login") return redirect("/");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|ocr/|ocr-worker.mjs|.*\\.(?:png|jpg|svg|webmanifest)$).*)"],
};
