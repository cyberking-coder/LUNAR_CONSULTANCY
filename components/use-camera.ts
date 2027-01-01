"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** Opens a camera and attaches it to a <video>. Remembers which camera was used last. */
export function useCamera() {
  const video = useRef<HTMLVideoElement>(null);
  const [element, setElement] = useState<HTMLVideoElement | null>(null);
  // The camera can start before the page has drawn its <video>, so both are tracked.
  const attach = useCallback((el: HTMLVideoElement | null) => { video.current = el; setElement(el); }, []);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState("");

  const start = useCallback(async (deviceId?: string) => {
    setError("");
    if (!navigator.mediaDevices) { setError("The camera needs https, or localhost on this computer. Start the ERP with npm run dev:phone and open its https address."); return; }
    const id = deviceId ?? localStorage.getItem("lunar-camera") ?? "";
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    try {
      let s: MediaStream;
      try { s = await navigator.mediaDevices.getUserMedia({ video: { ...size, ...(id ? { deviceId: { exact: id } } : { facingMode: { ideal: "environment" } }) } }); }
      catch (e) { if (!id || (e as Error).name === "NotAllowedError") throw e; s = await navigator.mediaDevices.getUserMedia({ video: size }); } // the remembered camera was unplugged
      const used = s.getVideoTracks()[0]?.getSettings().deviceId;
      if (used) localStorage.setItem("lunar-camera", used);
      s.getVideoTracks()[0]?.addEventListener("ended", () => { setStream(null); setError("The camera was disconnected. Start it again."); });
      setStream(s);
      setCameras((await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput" && d.deviceId));
    } catch (e) {
      const n = (e as Error).name;
      setError(n === "NotAllowedError" ? "Camera access is blocked. Select the camera icon in the address bar and allow it."
        : n === "NotReadableError" ? "Another program is using the camera. Close it (Zoom, Teams, the Python bridge), then start again." : "No camera was found.");
    }
  }, []);
  const stop = useCallback(() => setStream(null), []);
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [element, stream]);
  useEffect(() => () => { stream?.getTracks().forEach((t) => t.stop()); }, [stream]);
  const current = stream?.getVideoTracks()[0]?.getSettings().deviceId ?? "";
  return { video, attach, stream, cameras, current, error, start, stop };
}
