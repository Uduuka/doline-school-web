/** In bytes, as in the apps' Platform.kt: the badge travels in the school's row, which the server holds to 20,000 characters. */
const MAX_BADGE = 10_500;

export const badgeUrl = (badge: string) => `data:image/jpeg;base64,${badge}`;

/** Any picture the browser can show as a small JPEG on white, in base64; null when it cannot be read. */
export async function shrinkBadge(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: w, naturalHeight: h } = image, canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
    if (!w || !h || !pen) return null;
    for (const side of [300, 240, 180, 120]) for (const quality of [0.88, 0.75, 0.6]) {
      const scale = Math.min(1, side / Math.max(w, h));
      canvas.width = Math.max(1, Math.trunc(w * scale)); canvas.height = Math.max(1, Math.trunc(h * scale));
      pen.fillStyle = "white"; pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingQuality = "high";
      pen.drawImage(image, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
      if (jpeg && jpeg.length * 0.75 <= MAX_BADGE) return jpeg;
    }
    return null;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
