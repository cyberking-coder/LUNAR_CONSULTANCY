/** A chosen or taken picture as a JPEG of at most 1600 px, the right way up. */
export async function photoToJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } catch { throw new Error("That file isn't a picture this browser can open. Use a JPG or PNG."); } finally { URL.revokeObjectURL(url); }
}
export const fileUrl = (path: string) => `/api/files?path=${encodeURIComponent(path)}`;
