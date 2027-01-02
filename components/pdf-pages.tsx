"use client";
import { useEffect, useRef, useState } from "react";

/** Shows every page of a PDF as a picture. Phones often download a PDF instead of showing it. */
export default function PdfPages({ url, label }: { url: string; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "locked" | "failed">("loading");
  useEffect(() => {
    let stopped = false, close = () => {};
    (async () => {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
      if (stopped) return;
      const task = pdfjs.getDocument({ url, cMapUrl: "/pdfjs/cmaps/", standardFontDataUrl: "/pdfjs/standard_fonts/", wasmUrl: "/pdfjs/wasm/", iccUrl: "/pdfjs/iccs/" });
      close = () => void task.destroy();
      const pdf = await task.promise;
      const width = (box.current?.clientWidth ?? 600) * Math.min(3, Math.max(2, devicePixelRatio));
      for (let n = 1; n <= pdf.numPages && !stopped; n++) {
        const page = await pdf.getPage(n), view = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(width, 2400) / view.width });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width; canvas.height = viewport.height;
        canvas.className = "block w-full rounded-sm border border-line bg-white";
        canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", `${label}, page ${n} of ${pdf.numPages}`);
        await page.render({ canvas, viewport }).promise;
        if (stopped) return;
        box.current?.append(canvas);
        setState("ready");
      }
    })().catch((e: Error) => { if (!stopped) setState((s) => (s === "ready" ? s : e.name === "PasswordException" ? "locked" : "failed")); });
    const el = box.current;
    return () => { stopped = true; close(); el?.replaceChildren(); };
  }, [url, label]);
  return (
    <>
      {state === "loading" && <div role="status" aria-label="Loading" className="aspect-[1/1.3] animate-pulse rounded-sm bg-line" />}
      {(state === "locked" || state === "failed") && <p role="alert" className="rounded-sm bg-warn-bg px-4 py-3 text-warn">{state === "locked" ? "This PDF is locked with a password. Open it in a new tab and enter the password, or upload a photo of the certificate instead." : "This PDF can't be shown here. Open it in a new tab."}</p>}
      <div ref={box} className="space-y-3" />
    </>
  );
}
