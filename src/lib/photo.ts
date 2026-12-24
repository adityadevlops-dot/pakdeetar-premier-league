/**
 * Player photo preparation.
 *
 * iPhone gallery photos are usually HEIC/HEIF, which browsers and the photo
 * bucket cannot use. Such a photo is turned into a normal JPEG on the phone
 * before it is uploaded, so it displays everywhere (and stays small).
 */

export const PHOTO_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // 5 MB
// HEIC originals can be bigger; they are shrunk to a small JPEG before upload.
const MAX_CONVERT_INPUT_BYTES = 25 * 1024 * 1024;
const MAX_SIDE = 1600; // plenty for a DP, keeps uploads light
const JPEG_QUALITY = 0.86;

const HEIC_EXTENSION = /\.(heic|heif)$/i;
const HEIC_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
]);

/** Reasons a photo cannot be used, shown as friendly text by the form. */
export type PhotoProblem = "too-big" | "unsupported" | "unreadable";

export class PhotoError extends Error {
  readonly problem: PhotoProblem;
  constructor(problem: PhotoProblem) {
    super(problem);
    this.name = "PhotoError";
    this.problem = problem;
  }
}

/** True for iPhone HEIC/HEIF photos, including when the phone sends no type. */
export function isHeicFile(file: { type?: string | null; name?: string | null }): boolean {
  const type = (file.type ?? "").toLowerCase();
  if (HEIC_TYPES.has(type)) return true;
  return HEIC_EXTENSION.test(file.name ?? "");
}

function isReadyType(type: string): boolean {
  return Boolean(type) && Object.prototype.hasOwnProperty.call(PHOTO_TYPES, type);
}

/** Decode a picked file, using whichever decoder this browser supports. */
async function decodeImage(
  blob: Blob
): Promise<{ source: CanvasImageSource; width: number; height: number } | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      return { source: bitmap, width: bitmap.width, height: bitmap.height };
    } catch {
      // Fall through to the <img> decoder below.
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("decode-failed"));
      img.src = url;
    });
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    return { source: image, width, height };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Re-draw a decoded photo into a small JPEG file. */
async function toJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  quality: number
): Promise<File> {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const targetWidth = Math.max(1, Math.round(width * scale));
  const targetHeight = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new PhotoError("unreadable");
  // White background, so transparent PNGs stay readable in the round avatar.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.drawImage(source, 0, 0, targetWidth, targetHeight);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", quality);
  });
  if (!blob) throw new PhotoError("unreadable");
  return new File([blob], "player-photo.jpg", { type: "image/jpeg" });
}

type HeicConvert = (options: {
  blob: Blob;
  toType?: string;
  quality?: number;
  multiple?: boolean;
}) => Promise<Blob | Blob[]>;

/**
 * Pick the converter function out of whatever a bundler hands back for the
 * heic2any module (it is CommonJS: the function may sit at `default` or one
 * level deeper). Exported so the shapes can be unit-tested.
 */
export function resolveHeicConverter(mod: unknown): HeicConvert | null {
  let current: unknown = mod;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current === "function") return current as HeicConvert;
    if (typeof current === "object" && "default" in (current as object)) {
      current = (current as { default?: unknown }).default;
    } else {
      break;
    }
  }
  return null;
}

/** Last resort for HEIC on browsers that cannot read it themselves. */
async function viaHeicConverter(file: Blob): Promise<Blob> {
  try {
    const mod = await import("heic2any");
    const convert = resolveHeicConverter(mod);
    if (!convert) throw new Error("no converter");
    const result = await convert({ blob: file, toType: "image/jpeg", quality: 0.9 });
    const blob = Array.isArray(result) ? result[0] : result;
    if (!blob) throw new Error("empty");
    return blob;
  } catch {
    throw new PhotoError("unreadable");
  }
}

/**
 * Turn a picked photo into something the site can store: normal photos pass
 * through untouched, HEIC/HEIF (and other unreadable types) become a JPEG.
 */
export async function preparePhoto(file: File): Promise<File> {
  const type = (file.type || "").toLowerCase();
  if (isReadyType(type)) {
    if (file.size > MAX_PHOTO_BYTES) throw new PhotoError("too-big");
    return file;
  }
  if (file.size > MAX_CONVERT_INPUT_BYTES) throw new PhotoError("too-big");

  let decoded = await decodeImage(file);
  if (!decoded) {
    // Phones often send HEIC with an empty or odd type; convert and retry.
    const jpegBlob = await viaHeicConverter(file);
    decoded = await decodeImage(jpegBlob);
  }
  if (!decoded) throw new PhotoError("unreadable");

  // Shrink to a light JPEG; lower the quality if it is still over the limit.
  for (const quality of [JPEG_QUALITY, 0.7, 0.55]) {
    const out = await toJpeg(decoded.source, decoded.width, decoded.height, quality);
    if (out.size <= MAX_PHOTO_BYTES) return out;
  }
  throw new PhotoError("too-big");
}
