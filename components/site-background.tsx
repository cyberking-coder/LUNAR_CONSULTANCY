"use client";
import { useEffect, useRef, useState } from "react";
import { startScene } from "@/lib/site-scene";

/**
 * Full-screen construction site behind the sign-in and home screens.
 * Plays public/media/site-bg.mp4 on repeat without sound. If that file is missing or can't play, an animated scene is drawn instead.
 */
export function SiteBackground() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!failed || !canvas.current) return;
    return startScene(canvas.current, matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, [failed]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) queueMicrotask(() => setFailed(true)); // it failed before React was ready
    v.muted = true; // browsers start a video by themselves only when it is silent
    const play = () => { if (!document.hidden && v.paused) void v.play().catch(() => {}); };
    play();
    // Browsers pause it in a hidden tab, to save power, or until the first tap on some phones.
    const events = ["visibilitychange", "pointerdown"] as const;
    events.forEach((e) => document.addEventListener(e, play));
    v.addEventListener("pause", play);
    return () => { events.forEach((e) => document.removeEventListener(e, play)); v.removeEventListener("pause", play); };
  }, []);
  return (
    <div aria-hidden="true" className="site-bg fixed inset-0 -z-10 overflow-hidden">
      {failed && <canvas ref={canvas} className="absolute inset-0 size-full" />}
      <video ref={video} autoPlay muted loop playsInline preload="auto" disablePictureInPicture poster="/media/site-bg.jpg" src="/media/site-bg.mp4" onError={() => setFailed(true)} className={`absolute inset-0 h-full w-full object-cover ${failed ? "invisible" : ""}`} />
      <div className="absolute inset-0 bg-[#090A0C]/55" />
      <div className="site-bg-grid absolute inset-0" />
      <div className="bracket site-bg-frame absolute inset-3 sm:inset-5" />
    </div>
  );
}
