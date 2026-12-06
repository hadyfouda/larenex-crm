// Larenex: company logos are kept as small image data URLs (no file storage needed).

const MAX_W = 480;
const MAX_H = 160;
const MAX_CHARS = 380_000;

/** Read an image file and shrink it to fit 480×160 (sharp at the 40 px header height), as a PNG or WebP data URL. */
export async function shrinkLogo(file: File): Promise<string> {
  if (!/^image\/(png|jpe?g|webp|svg\+xml|gif)$/.test(file.type)) throw new Error("Choose a PNG, JPG, WebP or SVG image");
  if (file.size > 8 * 1024 * 1024) throw new Error("The image is larger than 8 MB");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not read the image"));
      i.src = url;
    });
    const w0 = img.naturalWidth || MAX_W;
    const h0 = img.naturalHeight || MAX_H;
    const scale = Math.min(1, MAX_W / w0, MAX_H / h0);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w0 * scale));
    canvas.height = Math.max(1, Math.round(h0 * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not read the image");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    let out = canvas.toDataURL("image/png");
    if (out.length > MAX_CHARS) out = canvas.toDataURL("image/webp", 0.9);
    if (out.length > MAX_CHARS) throw new Error("The logo is too detailed. Try a simpler or smaller image");
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}
