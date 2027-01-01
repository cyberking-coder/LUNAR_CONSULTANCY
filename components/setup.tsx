import { TriangleAlert } from "lucide-react";

export function SetupBanner({ missing }: { missing: string[] }) {
  return (
    <div role="alert" className="flex items-center justify-center gap-2 bg-warn-bg px-4 py-2 text-sm text-warn">
      <TriangleAlert size={16} className="shrink-0" />
      <span>Setup isn&apos;t finished. Add {missing.join(" and ")} to .env.local, then restart the app.</span>
    </div>
  );
}

export function SetupScreen({ missing }: { missing: string[] }) {
  const code = "rounded bg-sunk px-1.5 py-0.5 font-mono text-[0.85em] break-all";
  return (
    <main className="mx-auto max-w-xl px-5 py-12">
      <p className="font-display text-xl font-bold">LUNAR ERP</p>
      <h1 className="mt-6 text-4xl">Connect your Supabase project</h1>
      <p className="mt-3 text-muted">The app is running, but it has no database yet. These settings are missing:</p>
      <ul className="mt-3 space-y-1.5">{missing.map((m) => <li key={m}><code className={code}>{m}</code></li>)}</ul>
      <ol className="mt-8 list-decimal space-y-4 pl-5 marker:font-semibold">
        <li>In Supabase, open <b>SQL Editor</b>, paste all of <code className={code}>supabase/schema.sql</code> and select <b>Run</b>.</li>
        <li>Copy <code className={code}>.env.local.example</code> to <code className={code}>.env.local</code>, then fill it in from <b>Project Settings &gt; API</b>.</li>
        <li>Create your first login: <code className={code}>npm run create-user -- LUNAR-01 Admin &quot;Your Name&quot;</code></li>
        <li>Restart with <code className={code}>npm run dev</code>. For a production copy, run <code className={code}>npm run build</code> again first.</li>
      </ol>
      <p className="mt-8 text-sm text-muted">README.md has the full guide, including connecting your phone camera.</p>
    </main>
  );
}
