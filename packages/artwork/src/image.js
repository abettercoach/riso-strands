// Loading a picture for artwork (images draft, "Loading and limits"; browser only): fetched,
// checked against the limits, decoded off the frame by createImageBitmap, and shrunk so its long
// side is at most `limits.imageSide`. Nothing here runs per frame.
//
// To check on a phone: Safari has lost EXIF orientation in createImageBitmap from a Blob
// (WebKit bug 237895), so a photo taken sideways may arrive sideways there.

import { LIMITS, srcProblem } from "./schema.js";

/**
 * A picture's size from its header, before decoding it: PNG, JPEG or WebP. Null if it's none of
 * them or the header is cut short.
 * @param {Uint8Array} b
 * @returns {[number, number] | null}
 */
export function pictureSize(b) {
  const u16 = (/** @type {number} */ i) => (b[i] << 8) | b[i + 1];
  const u32 = (/** @type {number} */ i) =>
    ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le16 = (/** @type {number} */ i) => b[i] | (b[i + 1] << 8);
  const le24 = (/** @type {number} */ i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const ascii = (/** @type {number} */ i, /** @type {number} */ n) =>
    String.fromCharCode(...b.subarray(i, i + n));
  if (b.length >= 24 && u32(0) === 0x89504e47 && u32(4) === 0x0d0a1a0a && ascii(12, 4) === "IHDR")
    return [u32(16), u32(20)];
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Markers to a start of frame (SOF0–15 but DHT C4, JPG C8 and DAC CC), which holds the size.
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [u16(i + 7), u16(i + 5)];
      i += 2 + u16(i + 2);
    }
    return null;
  }
  if (b.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const chunk = ascii(12, 4);
    if (chunk === "VP8 ") return [le16(26) & 0x3fff, le16(28) & 0x3fff];
    if (chunk === "VP8L")
      return [
        1 + (b[21] | ((b[22] & 0x3f) << 8)),
        1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)),
      ];
    if (chunk === "VP8X") return [1 + le24(24), 1 + le24(27)];
  }
  return null;
}

/**
 * Loads a picture: a `data:` URL, or an http(s) or relative URL unless `limits.imageUrls` is
 * false. Rejects (never throws) on a refused `src`, more than `limits.imageBytes` bytes, more than
 * `limits.imagePixels` pixels before shrinking, or a picture that doesn't decode. The bitmap keeps
 * straight alpha (premultiplyAlpha "none"), as a separation reads it.
 * @param {string} src
 * @param {Partial<typeof LIMITS>} [limits]
 * @returns {Promise<{bitmap: ImageBitmap, width: number, height: number}>}
 */
export async function loadImage(src, limits = {}) {
  const L = { ...LIMITS, ...limits };
  const problem = typeof src === "string" ? srcProblem(src, L) : "must be a string";
  if (problem) throw new Error(`riso-strands-artwork: image src ${problem}`);
  const response = await fetch(src);
  if (!response.ok) throw new Error(`riso-strands-artwork: image ${response.status} ${response.statusText}`);
  const declared = Number(response.headers.get("content-length"));
  if (declared > L.imageBytes) throw new Error(`riso-strands-artwork: image more than ${L.imageBytes} bytes`);
  const blob = await response.blob();
  if (blob.size > L.imageBytes)
    throw new Error(`riso-strands-artwork: image more than ${L.imageBytes} bytes`);
  const size = pictureSize(new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer()));
  if (!size) throw new Error("riso-strands-artwork: image isn't a PNG, JPEG or WebP");
  if (size[0] * size[1] > L.imagePixels)
    throw new Error(
      `riso-strands-artwork: image ${size[0]} × ${size[1]} is more than ${L.imagePixels} pixels`,
    );
  /** @type {ImageBitmap} */
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: "from-image", premultiplyAlpha: "none" });
  } catch (e) {
    throw new Error(`riso-strands-artwork: image didn't decode (${String(e)})`);
  }
  // Shrunk once it's upright, so the long side is the one the cap is on.
  const long = Math.max(bitmap.width, bitmap.height);
  if (long > L.imageSide) {
    const k = L.imageSide / long;
    const full = bitmap;
    try {
      bitmap = await createImageBitmap(full, {
        resizeWidth: Math.max(1, Math.round(full.width * k)),
        resizeHeight: Math.max(1, Math.round(full.height * k)),
        resizeQuality: "high",
        premultiplyAlpha: "none",
      });
    } finally {
      full.close();
    }
  }
  return { bitmap, width: bitmap.width, height: bitmap.height };
}
