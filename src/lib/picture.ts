/**
 * As in the apps' Platform.kt. `most` is in bytes: a picture travels in its record's row, which the server holds to
 * 20,000 characters. A pupil's is smaller still, as a school has hundreds. `shape` is width over height.
 */
const USES = {
  BADGE: { most: 10_500, sides: [300, 240, 180, 120], shape: null },
  PHOTO: { most: 6_000, sides: [240, 200, 160, 120], shape: 0.8 },
};
export type PictureUse = keyof typeof USES;

export const pictureUrl = (data: string) => `data:image/jpeg;base64,${data}`;

/** Any picture the browser can show as a small JPEG on white, in base64; null when it cannot be read. */
export async function shrink(file: File, use: PictureUse): Promise<string | null> {
  const url = URL.createObjectURL(file), { most, sides, shape } = USES[use];
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image, canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
    if (!width || !height || !pen) return null;
    const w = shape ? Math.min(width, height * shape) : width, h = shape ? Math.min(height, width / shape) : height;
    for (const side of sides) for (const quality of [0.88, 0.75, 0.6]) {
      const scale = Math.min(1, side / Math.max(w, h));
      canvas.width = Math.max(1, Math.trunc(w * scale)); canvas.height = Math.max(1, Math.trunc(h * scale));
      pen.fillStyle = "white"; pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingQuality = "high";
      // Faces are above the middle of a tall photograph.
      pen.drawImage(image, (width - w) / 2, (height - h) / 3, w, h, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
      if (jpeg && jpeg.length * 0.75 <= most) return jpeg;
    }
    return null;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
