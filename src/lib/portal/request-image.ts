/**
 * Prepare a photo attached to a portal change request: accept real images only,
 * resize large phone photos to a web size, keep a safe type, never /img/.
 */
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

export const MAX_EDGE = 1600;
export const JPEG_QUALITY = 80;

const JPEG = { magic: [0xff, 0xd8, 0xff], type: "image/jpeg" as const, ext: "jpg" };
const PNG_MAGIC = { magic: [0x89, 0x50, 0x4e, 0x47], type: "image/png" as const, ext: "png" };
const GIF = { magic: [0x47, 0x49, 0x46, 0x38], type: "image/gif" as const, ext: "gif" };
const WEBP_RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP_TAG = [0x57, 0x45, 0x42, 0x50];

export type PreparedImage = { name: string; type: "image/jpeg" | "image/png" | "image/gif" | "image/webp"; bytes: Buffer; width: number; height: number };
export type PrepareFail = { error: string };

function startsWith(buf: Buffer, sig: number[], at = 0): boolean {
  return sig.every((b, i) => buf[at + i] === b);
}

export function sniffImageType(bytes: Buffer): PreparedImage["type"] | undefined {
  if (bytes.length < 12) return undefined;
  if (startsWith(bytes, JPEG.magic)) return "image/jpeg";
  if (startsWith(bytes, PNG_MAGIC.magic)) return "image/png";
  if (startsWith(bytes, GIF.magic)) return "image/gif";
  if (startsWith(bytes, WEBP_RIFF) && startsWith(bytes, WEBP_TAG, 8)) return "image/webp";
  return undefined;
}

/** Read JPEG EXIF Orientation (1–8). Phone photos are often 6 (90° CW). */
export function jpegOrientation(bytes: Buffer): number {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (len < 2 || i + 2 + len > bytes.length) break;
    if (marker === 0xe1) {
      const start = i + 4;
      if (
        start + 12 < bytes.length &&
        bytes[start] === 0x45 &&
        bytes[start + 2] === 0x69 &&
        bytes[start + 1] === 0x78 &&
        bytes[start + 3] === 0x66 &&
        bytes[start + 4] === 0 &&
        bytes[start + 5] === 0
      ) {
        const tiff = start + 6;
        const le = bytes[tiff] === 0x49 && bytes[tiff + 1] === 0x49;
        const rd16 = (o: number) =>
          le ? bytes[tiff + o]! | (bytes[tiff + o + 1]! << 8) : (bytes[tiff + o]! << 8) | bytes[tiff + o + 1]!;
        const rd32 = (o: number) =>
          le
            ? bytes[tiff + o]! | (bytes[tiff + o + 1]! << 8) | (bytes[tiff + o + 2]! << 16) | (bytes[tiff + o + 3]! << 24)
            : (bytes[tiff + o]! << 24) | (bytes[tiff + o + 1]! << 16) | (bytes[tiff + o + 2]! << 8) | bytes[tiff + o + 3]!;
        if (tiff + 8 > bytes.length) break;
        const ifd0 = tiff + rd32(4);
        if (ifd0 + 2 > bytes.length) break;
        const n = rd16(ifd0 - tiff);
        for (let e = 0; e < n; e++) {
          const o = ifd0 - tiff + 2 + e * 12;
          if (tiff + o + 12 > bytes.length) break;
          const tag = rd16(o);
          if (tag === 0x0112) {
            const typ = rd16(o + 2);
            const val = typ === 3 ? rd16(o + 8) : rd32(o + 8);
            if (val >= 1 && val <= 8) return val;
          }
        }
      }
    }
    i += 2 + len;
  }
  return 1;
}

export function safeImageName(name: string, type: PreparedImage["type"]): string {
  const ext = type === "image/jpeg" ? "jpg" : type === "image/png" ? "png" : type === "image/gif" ? "gif" : "webp";
  const base = name
    .replace(/\\/g, "/")
    .split("/")
    .pop()!
    .replace(/\.[a-z0-9]+$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "upload";
  return `${base}.${ext}`;
}

type Raster = { data: Buffer; width: number; height: number };

/** Rotate/flip a raster so pixels match on-screen orientation, then EXIF can be dropped. */
export function applyOrientation(src: Raster, orientation: number): Raster {
  const o = orientation | 0;
  if (o <= 1 || o > 8) return src;
  const swap = o >= 5;
  const w = swap ? src.height : src.width;
  const h = swap ? src.width : src.height;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      let dx = x;
      let dy = y;
      switch (o) {
        case 2:
          dx = src.width - 1 - x;
          dy = y;
          break;
        case 3:
          dx = src.width - 1 - x;
          dy = src.height - 1 - y;
          break;
        case 4:
          dx = x;
          dy = src.height - 1 - y;
          break;
        case 5:
          dx = y;
          dy = x;
          break;
        case 6:
          dx = src.height - 1 - y;
          dy = x;
          break;
        case 7:
          dx = src.height - 1 - y;
          dy = src.width - 1 - x;
          break;
        case 8:
          dx = y;
          dy = src.width - 1 - x;
          break;
        default:
          break;
      }
      const si = (y * src.width + x) * 4;
      const di = (dy * w + dx) * 4;
      out[di] = src.data[si]!;
      out[di + 1] = src.data[si + 1]!;
      out[di + 2] = src.data[si + 2]!;
      out[di + 3] = src.data[si + 3]!;
    }
  }
  return { data: out, width: w, height: h };
}

function scale(src: Raster, maxEdge: number): Raster {
  const longest = Math.max(src.width, src.height);
  if (longest <= maxEdge) return src;
  const w = Math.max(1, Math.round((src.width * maxEdge) / longest));
  const h = Math.max(1, Math.round((src.height * maxEdge) / longest));
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / w));
      const si = (sy * src.width + sx) * 4;
      const di = (y * w + x) * 4;
      out[di] = src.data[si]!;
      out[di + 1] = src.data[si + 1]!;
      out[di + 2] = src.data[si + 2]!;
      out[di + 3] = src.data[si + 3]!;
    }
  }
  return { data: out, width: w, height: h };
}

function decodeRaster(bytes: Buffer, type: PreparedImage["type"]): Raster | undefined {
  try {
    if (type === "image/jpeg") {
      const img = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 256, maxResolutionInMP: 40 });
      if (!img?.width || !img?.height) return undefined;
      return { data: Buffer.from(img.data), width: img.width, height: img.height };
    }
    if (type === "image/png") {
      const img = PNG.sync.read(bytes);
      return { data: Buffer.from(img.data), width: img.width, height: img.height };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function encodeRaster(raster: Raster, type: PreparedImage["type"]): { type: PreparedImage["type"]; bytes: Buffer } | undefined {
  try {
    if (type === "image/png") {
      const png = new PNG({ width: raster.width, height: raster.height });
      png.data = Buffer.from(raster.data);
      return { type: "image/png", bytes: PNG.sync.write(png) };
    }
    // GIF and WebP have no encoder here: convert to JPEG when we have to resize.
    const frame = jpeg.encode({ data: raster.data, width: raster.width, height: raster.height }, JPEG_QUALITY);
    return { type: "image/jpeg", bytes: Buffer.from(frame.data) };
  } catch {
    return undefined;
  }
}

/**
 * Validate and (if needed) resize an uploaded photo. Rejects non-images.
 * JPEG/PNG stay in type when possible; oversized GIF/WebP become JPEG.
 */
export function prepareUploadedImage(input: { name: string; type: string; bytes: Buffer }, maxEdge = MAX_EDGE): PreparedImage | PrepareFail {
  if (!input.bytes?.length) return { error: "That file is empty." };
  const sniffed = sniffImageType(input.bytes);
  if (!sniffed) return { error: "Please attach a photo (JPEG, PNG, GIF or WebP)." };
  const claimed = (input.type || "").toLowerCase();
  if (claimed && claimed !== "application/octet-stream" && !claimed.startsWith("image/")) {
    return { error: "Please attach a photo (JPEG, PNG, GIF or WebP)." };
  }
  let raster = decodeRaster(input.bytes, sniffed);
  if (!raster) {
    // GIF/WebP we cannot decode: keep as-is only when already a web size (bytes are modest).
    if ((sniffed === "image/gif" || sniffed === "image/webp") && input.bytes.length <= 800_000) {
      return { name: safeImageName(input.name, sniffed), type: sniffed, bytes: input.bytes, width: 0, height: 0 };
    }
    if (sniffed === "image/gif" || sniffed === "image/webp") {
      return { error: "That image is too large to use as a GIF or WebP. Please attach a JPEG or PNG." };
    }
    return { error: "That image could not be read. Please try a JPEG or PNG." };
  }
  if (sniffed === "image/jpeg") {
    raster = applyOrientation(raster, jpegOrientation(input.bytes));
  }
  const fitted = scale(raster, maxEdge);
  const mustReencode = fitted.width !== raster.width || fitted.height !== raster.height || sniffed === "image/jpeg";
  // Re-encode JPEGs too so a 2.3 MB phone photo is compressed to a web size even when already ≤1600px on a side.
  const encoded = mustReencode || fitted !== raster ? encodeRaster(fitted, sniffed === "image/png" ? "image/png" : "image/jpeg") : { type: sniffed, bytes: input.bytes };
  if (!encoded) return { error: "That image could not be saved. Please try a JPEG or PNG." };
  return {
    name: safeImageName(input.name, encoded.type),
    type: encoded.type,
    bytes: encoded.bytes,
    width: fitted.width,
    height: fitted.height,
  };
}

export function isPrepareFail(value: PreparedImage | PrepareFail): value is PrepareFail {
  return "error" in value;
}
