/** Aggregate FormData size guard staying cleanly under Vercel's 4.5 MB request body ceiling. */
export const MAX_CLIENT_DOSSIER_BYTES = 4_404_019; // 4.2 MB

const CAMERA_DOWNSCALE_THRESHOLD_BYTES = 800 * 1024;
const MAX_IMAGE_DIMENSION_PX = 1600;

function shouldAttemptImageDownscale(file: File): boolean {
  if (file.size <= CAMERA_DOWNSCALE_THRESHOLD_BYTES) return false;
  const isImage = file.type.startsWith("image/") || /\.(png|jpe?g)$/i.test(file.name);
  return isImage && typeof document !== "undefined" && typeof createImageBitmap === "function";
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/** Downscales large mobile/camera scan images (> 800 KB) onto an offscreen canvas before upload. */
export async function downscaleCameraImageIfNeeded(file: File): Promise<File> {
  if (!shouldAttemptImageDownscale(file)) return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_DIMENSION_PX / Math.max(bitmap.width, bitmap.height));
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;

    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    const compressed = await canvasToJpegBlob(canvas, 0.84);
    canvas.width = 0;
    canvas.height = 0;
    if (!compressed || compressed.size >= file.size) return file;
    const outName = file.name.replace(/\.png$/i, ".jpg");
    return new File([compressed], outName, { type: "image/jpeg" });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
