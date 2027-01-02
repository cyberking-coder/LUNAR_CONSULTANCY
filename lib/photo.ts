/** A chosen or taken picture as a JPEG, the right way up and no larger than `max` pixels. */
export async function photoToJpeg(file: File, max = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // a see-through scan would turn black
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } catch { throw new Error("That file isn't a picture this browser can open. Use a JPG or PNG."); } finally { URL.revokeObjectURL(url); }
}
export const fileUrl = (path: string) => `/api/files?path=${encodeURIComponent(path)}`;
