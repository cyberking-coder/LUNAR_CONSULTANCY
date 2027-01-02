"use client";
import { useEffect, useRef, useState } from "react";

/** Full-screen construction footage behind the sign-in and home screens. Without public/media/site-bg.mp4 a dusk gradient shows. */
export function SiteBackground() {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) v.pause();
    if (v.error || v.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) queueMicrotask(() => setFailed(true)); // it failed before React was ready
  }, []);
  return (
    <div aria-hidden="true" className="site-bg fixed inset-0 -z-10 overflow-hidden">
      {!failed && <video ref={video} autoPlay muted loop playsInline poster="/media/site-bg.jpg" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" src="/media/site-bg.mp4" />}
      <div className="absolute inset-0 bg-[#090A0C]/65 backdrop-blur-[2px]" />
      <div className="site-bg-grid absolute inset-0" />
      <div className="bracket site-bg-frame absolute inset-3 sm:inset-5" />
    </div>
  );
}
