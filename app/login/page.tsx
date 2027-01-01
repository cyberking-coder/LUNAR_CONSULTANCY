import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  // Only ever go back to a page on this site.
  const target = typeof next === "string" && /^\/[a-z]/i.test(next) ? next : "/";
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-12">
      <p className="font-display text-5xl font-bold">LUNAR ERP</p>
      <p className="mt-1 text-muted">Material supplies and excavation, by LUNAR Consultancy</p>
      <LoginForm next={target} />
    </main>
  );
}
