import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/600.css";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SetupBanner, SetupScreen } from "@/components/setup";
import { isConfigured, missingEnv } from "@/lib/env";

export const metadata: Metadata = {
  title: "LUNAR ERP",
  description: "Operations system for building material suppliers and excavation services",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#090a0c" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection(); // settings are read when the page is requested, not baked in at build
  const missing = missingEnv();
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">
        {isConfigured ? (
          <>
            {missing.length > 0 && <SetupBanner missing={missing} />}
            <Providers>{children}</Providers>
          </>
        ) : (
          <SetupScreen missing={missing} />
        )}
      </body>
    </html>
  );
}
