import { SiteBackground } from "@/components/site-background";
import { Entry } from "./entry";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  // Only ever go back to a page on this site.
  const target = typeof next === "string" && /^\/[a-z]/i.test(next) ? next : "/";
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-10">
      <SiteBackground />
      <h1 className="text-5xl font-bold sm:text-6xl">LUNAR ERP</h1>
      <p className="mt-1 mb-6 text-[#b6bcc5]">For material suppliers and excavation services</p>
      <Entry next={target} />
    </main>
  );
}
