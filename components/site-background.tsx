"use client";
import { useEffect, useRef, useState } from "react";
import { startScene } from "@/lib/site-scene";

/**
 * Full-screen construction site behind the sign-in and home screens.
 * Plays public/media/site-bg.mp4 when that file exists, otherwise an animated scene.
 */
export function SiteBackground() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (playing || !canvas.current) return;
    return startScene(canvas.current, matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, [playing]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (v.readyState >= 2) queueMicrotask(() => setPlaying(true)); // it loaded before React was ready
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { v.autoplay = false; v.pause(); }
  }, []);
  return (
    <div aria-hidden="true" className="site-bg fixed inset-0 -z-10 overflow-hidden">
      {!playing && <canvas ref={canvas} className="absolute inset-0 size-full" />}
      <video ref={video} autoPlay muted loop playsInline src="/media/site-bg.mp4" onLoadedData={() => setPlaying(true)} className={`absolute inset-0 h-full w-full object-cover ${playing ? "" : "invisible"}`} />
      <div className="absolute inset-0 bg-[#090A0C]/55" />
      <div className="site-bg-grid absolute inset-0" />
      <div className="bracket site-bg-frame absolute inset-3 sm:inset-5" />
    </div>
  );
}
