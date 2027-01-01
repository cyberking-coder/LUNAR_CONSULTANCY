import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "@fontsource/barlow/400.css";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/600.css";
import "@fontsource/barlow-condensed/600.css";
import "@fontsource/barlow-condensed/700.css";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SetupBanner, SetupScreen } from "@/components/setup";
import { isConfigured, missingEnv } from "@/lib/env";

export const metadata: Metadata = {
  title: "LUNAR ERP",
  description: "Construction and excavation project management by LUNAR Consultancy",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// Applies the saved theme before first paint so dark mode never flashes white.
const themeScript = `try{var t=localStorage.getItem("lunar-theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection(); // settings are read when the page is requested, not baked in at build
  const missing = missingEnv();
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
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
