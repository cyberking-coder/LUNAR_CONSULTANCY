"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export type CameraSource = "cctv" | "phone" | "laptop";
export const onPhone = () => typeof navigator !== "undefined" && (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent)));

/** Opens a camera on this device and attaches it to a <video>. Never opens one by itself: call start() from a tap. */
export function useCamera() {
  const video = useRef<HTMLVideoElement>(null);
  const [element, setElement] = useState<HTMLVideoElement | null>(null);
  // The camera can start before the page has drawn its <video>, so both are tracked.
  const attach = useCallback((el: HTMLVideoElement | null) => { video.current = el; setElement(el); }, []);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState("");

  const start = useCallback(async (source: CameraSource, deviceId?: string) => {
    setError("");
    if (!navigator.mediaDevices) { setError("The camera needs https, or localhost on this computer. Start the ERP with npm run dev:phone and open its https address."); return; }
    const size = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    const facing = { facingMode: { ideal: source === "phone" ? "environment" : "user" } };
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { ...size, ...(deviceId ? { deviceId: { exact: deviceId } } : facing) } });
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
