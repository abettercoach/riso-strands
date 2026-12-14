// The artwork schema (docs/artwork-schema.md): parsing, validation, limits for untrusted artwork,
// and version upgrades. Plain data in, plain data out; nothing here draws.

export const SCHEMA = "riso-artwork";
export const VERSION = 1;

export const SHAPES = /** @type {const} */ (["rect", "ellipse", "triangle", "line"]);
export const TYPES = /** @type {const} */ ([...SHAPES, "text", "group", "frame", "image"]);
export const MODES = /** @type {const} */ (["cover", "add", "invert"]);
export const PATTERNS = /** @type {const} */ ([
  "lines",
  "crosshatch",
  "contour",
  "stipple",
  "woodgrain",
  "weave",
  "topographic",
  "fingerprint",
  "brick",
  "rings",
  "rays",
  "ripple",
  "spiral",
  "waves",
]);
/** How a picture fills its box (proposed, images draft). */
export const FITS = /** @type {const} */ (["cover", "contain", "stretch"]);
/** Separation styles this version reads (proposed; "match" and dithers to come). */
export const STYLES = /** @type {const} */ (["ink", "posterize", "channels"]);
/** Bands a posterized picture may have. */
export const MAX_BANDS = 8;
/** The most drums a press has (drumroll's MAX_DRUMS; the schema imports nothing). */
export const MAX_DRUMS = 6;
/** The process channels a picture splits into (style "channels"). */
export const CHANNELS = ["c", "m", "y", "k"];
/** Patterns that grow from a point (`origin`). */
export const FROM_POINT = new Set(["rings", "rays", "ripple", "spiral", "fingerprint"]);

/** Limits applied to untrusted artwork; an app can lower them. */
export const LIMITS = {
  objects: 512,
  masks: 64,
  depth: 8,
  textPerObject: 2000,
  text: 10000,
  /** Positions and sizes within ± this many root-frame sizes (or `extent` units without a frame). */
  span: 16,
  extent: 100000,
  // Pictures (proposed, images draft; the numbers are provisional).
  /** Pictures in the artwork's `images`. */
  images: 32,
  /** Pixels of one picture: as the artwork says (`width` × `height`), and decoded on loading. */
  imagePixels: 16777216,
  /** Pixels of all the artwork's pictures, as it says (and loading holds a picture to it). */
  imagePixelsTotal: 33554432,
  /** Distinct separations: a picture with one set of settings, however often it's placed. */
  separations: 16,
  /** Pixels of all the separations, each at its picture's size once shrunk to `imageSide`. */
  separationPixels: 16777216,
  /** Bytes of a picture: a `data:` URL's characters, or what loading fetches. */
  imageBytes: 8388608,
  /** The long side a picture is shrunk to on loading, pixels. */
  imageSide: 2048,
  /** Pictures from http(s) or relative URLs; false allows only `data:` URLs. */
  imageUrls: true,
};

/** Defaults for fields left out (the renderer applies them; parsing doesn't write them). */
export const DEFAULTS = {
  mode: "cover",
  knockout: false,
  overlap: 0,
  rotate: 0,
  corner: 0,
  size: 16,
  weight: 400,
  align: "left",
  verticalAlign: "top",
  tracking: 0,
  leading: 1.25,
  stretch: [1, 1],
  inset: 0,
  wrap: true,
  pattern: { angle: 45, spacing: 8, weight: 0.4, origin: [0.5, 0.5], strands: 1, gaps: 0 },
  clip: true,
  fit: "cover",
  separation: { density: 1, brightness: 0, contrast: 0, invert: false },
};

const KNOWN = {
  artwork: ["schema", "version", "units", "name", "swatches", "images", "items"],
  common: [
    "type",
    "swatch",
    "inks",
    "mode",
    "knockout",
    "overlap",
    "holdback",
    "pattern",
    "rotate",
    "name",
    "locked",
    "stencil",
  ],
  rect: ["x", "y", "w", "h", "corner", "stroke"],
  ellipse: ["x", "y", "w", "h", "stroke"],
  triangle: ["x", "y", "w", "h", "stroke", "points"],
  line: ["points", "weight", "arrow"],
  text: [
    "x",
    "y",
    "w",
    "h",
    "text",
    "font",
    "weight",
    "italic",
    "size",
    "align",
    "verticalAlign",
    "caps",
    "tracking",
    "leading",
    "stretch",
    "inset",
    "wrap",
    "outline",
  ],
  group: ["type", "name", "mask", "items", "rotate", "locked", "stencil"],
  frame: [
    "type",
    "name",
    "x",
    "y",
    "w",
    "h",
    "corner",
    "border",
    "clip",
    "items",
    "rotate",
    "locked",
    "stencil",
  ],
  mask: ["type", "x", "y", "w", "h", "corner", "rotate", "points"],
  // Not all the common fields: an image's ink comes from its separation.
  image: [
    "type",
    "name",
    "rotate",
    "locked",
    "stencil",
    "mode",
    "knockout",
    "overlap",
    "image",
    "x",
    "y",
    "w",
    "h",
    "fit",
    "corner",
    "separation",
  ],
  separation: [
    "style",
    "inks",
    "bands",
    "channels",
    "strength",
    "density",
    "brightness",
    "contrast",
    "invert",
  ],
};

/**
 * @typedef {{path: string, message: string}} Issue
 * @typedef {{untrusted?: boolean, limits?: Partial<typeof LIMITS>}} ParseOptions
 * @typedef {{artwork: any | null, errors: Issue[], warnings: Issue[]}} ParseResult
 */

/**
 * Parses artwork: JSON text or an object. Returns the artwork (a copy) and what's wrong with it;
 * `artwork` is null when there are errors. Fields it doesn't know are kept, untouched, unless
 * `untrusted`, which also enforces the limits (clamping sizes and amounts, with warnings).
 * @param {unknown} input
 * @param {ParseOptions} [options]
 * @returns {ParseResult}
 */
export function parse(input, options = {}) {
  const untrusted = !!options.untrusted;
  const limits = { ...LIMITS, ...options.limits };
  /** @type {Issue[]} */
  const errors = [];
  /** @type {Issue[]} */
  const warnings = [];
  let data = input;
  if (typeof input === "string") {
    try {
      data = JSON.parse(input);
    } catch (e) {
      return { artwork: null, errors: [{ path: "", message: `not JSON: ${String(e)}` }], warnings };
    }
  }
  if (!isObject(data))
    return { artwork: null, errors: [{ path: "", message: "artwork must be an object" }], warnings };
  const src = /** @type {Record<string, any>} */ (data);
  if (src.schema !== SCHEMA) errors.push({ path: "schema", message: `must be "${SCHEMA}"` });
  const version = src.version ?? VERSION;
  if (!Number.isInteger(version) || version < 1)
    errors.push({ path: "version", message: "must be a whole number" });
  else if (version > VERSION) {
    errors.push({
      path: "version",
      message: `version ${version} is newer than this package reads (${VERSION})`,
    });
  }
  if (errors.length) return { artwork: null, errors, warnings };

  const ctx = {
    untrusted,
    limits,
    errors,
    warnings,
    objects: 0,
    textTotal: 0,
    /** @type {Set<string>} */
    swatchIds: new Set(["paper"]),
    /** Each swatch's ink keys. @type {Map<string, string[]>} */
    swatchInks: new Map(),
    /** @type {Set<string>} */
    imageIds: new Set(),
    /** Each image id's src and declared size. @type {Map<string, {src: string, w: number, h: number}>} */
    imageSizes: new Map(),
    /** Distinct separations (settings and src): their pixels. @type {Map<string, number>} */
    separations: new Map(),
    separationPixels: 0,
    span: limits.extent,
  };
  const out = untrusted ? {} : { ...src };
  out.schema = SCHEMA;
  out.version = VERSION;
  const units = src.units ?? "px";
  if (!["px", "mm", "in"].includes(units)) err(ctx, "units", 'must be "px", "mm" or "in"');
  out.units = units;
  if (src.name !== undefined) out.name = str(ctx, "name", src.name, 200);
  if (src.swatches !== undefined) {
    if (!isObject(src.swatches)) err(ctx, "swatches", "must be an object of swatch ids");
    else {
      /** @type {Record<string, any>} */
      const sw = {};
      let count = 0;
      for (const [id, s] of Object.entries(src.swatches)) {
        // (Set on an object, it would be its prototype, not an entry: refused.)
        if (id === "__proto__") {
          err(ctx, `swatches.${id}`, '"__proto__" can\'t be a swatch id');
          continue;
        }
        if (count++ >= 64) {
          err(ctx, "swatches", "at most 64 swatches");
          break;
        }
        if (!isObject(s)) {
          err(ctx, `swatches.${id}`, "must be an object with inks");
          continue;
        }
        const keep = untrusted ? {} : { ...s };
        keep.inks = inks(ctx, `swatches.${id}.inks`, s.inks ?? {});
        sw[id] = keep;
        ctx.swatchIds.add(id);
        ctx.swatchInks.set(id, Object.keys(keep.inks ?? {}));
      }
      out.swatches = sw;
    }
  }
  if (src.images !== undefined) out.images = images(ctx, src.images);
  if (!Array.isArray(src.items)) err(ctx, "items", "must be a list of objects");
  else {
    // Untrusted positions stay within a span of the root frame's size, or a fixed extent.
    const root = src.items.length === 1 && src.items[0]?.type === "frame" ? src.items[0] : null;
    if (root && Number.isFinite(root.w) && Number.isFinite(root.h)) {
      ctx.span = Math.min(limits.extent, limits.span * Math.max(Math.abs(root.w), Math.abs(root.h), 1));
    }
    out.items = list(ctx, "items", src.items, 1);
  }
  if (!errors.length) PARSED.add(out);
  return { artwork: errors.length ? null : out, errors, warnings };
}

/** Artwork that came out of parse(): place() and set() take it as it is. */
export const PARSED = new WeakSet();

/**
 * @param {any} ctx
 * @param {string} path
 * @param {any[]} items
 * @param {number} depth
 */
function list(ctx, path, items, depth) {
  if (depth > ctx.limits.depth) {
    err(ctx, path, `nested deeper than ${ctx.limits.depth}`);
    return [];
  }
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const o = object(ctx, `${path}[${i}]`, items[i], depth);
    if (o) out.push(o);
  }
  return out;
}

/**
 * @param {any} ctx
 * @param {string} path
 * @param {any} o
 * @param {number} depth
 */
function object(ctx, path, o, depth) {
  if (!isObject(o)) return err(ctx, path, "must be an object");
  if (!TYPES.includes(o.type)) {
    if (ctx.untrusted) {
      warn(ctx, path, `unknown type "${o.type}" dropped`);
      return null;
    }
    // Kept as it is: an app's own object type, not printed.
    return { ...o };
  }
  if (++ctx.objects > ctx.limits.objects) {
    if (ctx.objects === ctx.limits.objects + 1) err(ctx, path, `more than ${ctx.limits.objects} objects`);
    return null;
  }
  const t = o.type;
  /** @type {Record<string, any>} */
  const out = ctx.untrusted ? { type: t } : { ...o };
  const K = /** @type {Record<string, string[]>} */ (KNOWN);
  const known = t === "group" || t === "frame" || t === "image" ? K[t] : [...K.common, ...K[t]];
  if (ctx.untrusted) {
    for (const k of Object.keys(o))
      if (!known.includes(k)) warn(ctx, `${path}.${k}`, "unknown field dropped");
  }
  const P = (/** @type {string} */ k) => `${path}.${k}`;
  if (o.name !== undefined) out.name = str(ctx, P("name"), o.name, 200);
  if (o.locked !== undefined) out.locked = bool(ctx, P("locked"), o.locked);
  if (o.rotate !== undefined) out.rotate = num(ctx, P("rotate"), o.rotate);
  if (o.stencil !== undefined) out.stencil = oneOf(ctx, P("stencil"), o.stencil, ["cut", "screened"]);

  if (t === "group") {
    if (o.mask !== undefined) {
      if (!Array.isArray(o.mask)) err(ctx, P("mask"), "must be a list of shapes");
      else {
        if (o.mask.length > ctx.limits.masks) err(ctx, P("mask"), `at most ${ctx.limits.masks} mask shapes`);
        out.mask = o.mask
          .slice(0, ctx.limits.masks)
          .map((/** @type {any} */ m, /** @type {number} */ i) => mask(ctx, `${P("mask")}[${i}]`, m));
      }
    }
    out.items = Array.isArray(o.items)
      ? list(ctx, P("items"), o.items, depth + 1)
      : err(ctx, P("items"), "must be a list") || [];
    return out;
  }
  if (t === "frame") {
    for (const k of ["x", "y"]) if (o[k] !== undefined) out[k] = coord(ctx, P(k), o[k]);
    out.w = size(ctx, P("w"), o.w);
    out.h = size(ctx, P("h"), o.h);
    if (o.corner !== undefined) out.corner = nonneg(ctx, P("corner"), o.corner);
    if (o.clip !== undefined) out.clip = bool(ctx, P("clip"), o.clip);
    if (o.border !== undefined) {
      if (!isObject(o.border)) err(ctx, P("border"), "must be { width, swatch }");
      else {
        const b = ctx.untrusted ? {} : { ...o.border };
        b.width = nonneg(ctx, `${P("border")}.width`, o.border.width);
        if (o.border.swatch !== undefined)
          b.swatch = swatchRef(ctx, `${P("border")}.swatch`, o.border.swatch);
        out.border = b;
      }
    }
    out.items = Array.isArray(o.items)
      ? list(ctx, P("items"), o.items, depth + 1)
      : err(ctx, P("items"), "must be a list") || [];
    return out;
  }

  if (t === "image") return image(ctx, path, o, out);

  // Printed objects: ink fields.
  if (o.swatch !== undefined) out.swatch = swatchRef(ctx, P("swatch"), o.swatch);
  if (o.inks !== undefined) out.inks = inks(ctx, P("inks"), o.inks);
  if (o.mode !== undefined) out.mode = oneOf(ctx, P("mode"), o.mode, MODES);
  if (o.knockout !== undefined) out.knockout = bool(ctx, P("knockout"), o.knockout);
  if (o.overlap !== undefined) out.overlap = coord(ctx, P("overlap"), o.overlap);
  if (o.holdback !== undefined) out.holdback = nonneg(ctx, P("holdback"), o.holdback);
  if (o.pattern !== undefined) out.pattern = pattern(ctx, P("pattern"), o.pattern);

  if (t === "line") {
    out.points = points(ctx, P("points"), o.points, 4);
    if (o.weight !== undefined) out.weight = nonneg(ctx, P("weight"), o.weight);
    if (o.arrow !== undefined) out.arrow = oneOf(ctx, P("arrow"), o.arrow, ["start", "end", "both"]);
    return out;
  }
  for (const k of ["x", "y"]) out[k] = coord(ctx, P(k), o[k]);
  for (const k of ["w", "h"]) out[k] = size(ctx, P(k), o[k]);
  if (o.stroke !== undefined) out.stroke = nonneg(ctx, P("stroke"), o.stroke);
  if (t === "rect" && o.corner !== undefined) out.corner = nonneg(ctx, P("corner"), o.corner);
  if (t === "triangle" && o.points !== undefined) out.points = points(ctx, P("points"), o.points, 6, 6);
  if (t === "text") text(ctx, path, o, out);
  return out;
}

/**
 * @param {any} ctx
 * @param {string} path
 * @param {any} o
 * @param {Record<string, any>} out
 */
function text(ctx, path, o, out) {
  const P = (/** @type {string} */ k) => `${path}.${k}`;
  const s = typeof o.text === "string" ? o.text : err(ctx, P("text"), "must be a string") || "";
  if (s.length > ctx.limits.textPerObject)
    err(ctx, P("text"), `longer than ${ctx.limits.textPerObject} characters`);
  ctx.textTotal += s.length;
  if (ctx.textTotal > ctx.limits.text && ctx.textTotal - s.length <= ctx.limits.text) {
    err(ctx, P("text"), `more than ${ctx.limits.text} characters of text in all`);
  }
  out.text = s;
  if (o.font !== undefined) out.font = str(ctx, P("font"), o.font, 100);
  if (o.weight !== undefined) {
    const w = num(ctx, P("weight"), o.weight);
    out.weight = ctx.untrusted ? clampTo(ctx, P("weight"), w, 1, 1000) : w;
  }
  for (const k of ["italic", "caps", "wrap"]) if (o[k] !== undefined) out[k] = bool(ctx, P(k), o[k]);
  if (o.size !== undefined) out.size = size(ctx, P("size"), o.size);
  if (o.align !== undefined) out.align = oneOf(ctx, P("align"), o.align, ["left", "center", "right"]);
  if (o.verticalAlign !== undefined)
    out.verticalAlign = oneOf(ctx, P("verticalAlign"), o.verticalAlign, ["top", "middle"]);
  if (o.tracking !== undefined) out.tracking = coord(ctx, P("tracking"), o.tracking);
  if (o.leading !== undefined)
    out.leading = clampTo(ctx, P("leading"), num(ctx, P("leading"), o.leading), 0.1, 10);
  if (o.inset !== undefined) out.inset = nonneg(ctx, P("inset"), o.inset);
  if (o.stretch !== undefined) {
    if (!Array.isArray(o.stretch) || o.stretch.length !== 2) err(ctx, P("stretch"), "must be [x, y]");
    else
      out.stretch = o.stretch.map((/** @type {any} */ v, /** @type {number} */ i) =>
        clampTo(ctx, `${P("stretch")}[${i}]`, num(ctx, `${P("stretch")}[${i}]`, v), 0.01, 100),
      );
  }
  if (o.outline !== undefined) {
    if (!isObject(o.outline)) err(ctx, P("outline"), "must be { width, swatch, only }");
    else {
      const ol = ctx.untrusted ? {} : { ...o.outline };
      ol.width = nonneg(ctx, `${P("outline")}.width`, o.outline.width);
      if (o.outline.swatch !== undefined)
        ol.swatch = swatchRef(ctx, `${P("outline")}.swatch`, o.outline.swatch);
      if (o.outline.only !== undefined) ol.only = bool(ctx, `${P("outline")}.only`, o.outline.only);
      out.outline = ol;
    }
  }
}

/**
 * The artwork's pictures: id → { src, width, height }.
 * @param {any} ctx @param {any} v
 */
function images(ctx, v) {
  if (!isObject(v)) return err(ctx, "images", "must be an object of image ids");
  /** @type {Record<string, any>} */
  const out = {};
  let total = 0;
  let count = 0;
  for (const [id, im] of Object.entries(v)) {
    const path = `images.${id}`;
    // (Set on an object, it would be its prototype, not an entry: refused, like any id it can't be.)
    if (id === "__proto__") {
      err(ctx, path, '"__proto__" can\'t be an image id');
      continue;
    }
    if (count++ >= ctx.limits.images) {
      err(ctx, "images", `at most ${ctx.limits.images} images`);
      break;
    }
    if (!isObject(im)) {
      err(ctx, path, "must be { src, width, height }");
      continue;
    }
    const keep = ctx.untrusted ? {} : { ...im };
    const problem = typeof im.src === "string" ? srcProblem(im.src, ctx.limits) : "must be a string";
    if (problem) err(ctx, `${path}.src`, problem);
    keep.src = im.src;
    for (const k of ["width", "height"]) {
      if (!Number.isInteger(im[k]) || im[k] < 1) err(ctx, `${path}.${k}`, "must be a whole number of pixels");
      keep[k] = im[k];
    }
    const px = (Number(im.width) || 0) * (Number(im.height) || 0);
    if (px > ctx.limits.imagePixels) err(ctx, path, `more than ${ctx.limits.imagePixels} pixels`);
    total += px;
    if (total > ctx.limits.imagePixelsTotal && total - px <= ctx.limits.imagePixelsTotal)
      err(ctx, path, `more than ${ctx.limits.imagePixelsTotal} pixels of images in all`);
    out[id] = keep;
    ctx.imageIds.add(id);
    ctx.imageSizes.set(id, { src: im.src, w: Number(im.width) || 0, h: Number(im.height) || 0 });
  }
  return out;
}

/**
 * A swatch's density in a separation: a number for all, or a map by swatch id (own keys only; 1
 * for a swatch it leaves out).
 * @param {any} s @param {string} id
 */
export function densityOf(s, id) {
  const d = s.density ?? DEFAULTS.separation.density;
  return isObject(d) ? (Object.hasOwn(d, id) ? d[id] : 1) : d;
}

/**
 * The settings a separation depends on, as a key: a picture with equal keys is one separation.
 * The one key, for the limits when parsing and for what run time holds. Style "ink": the ink is
 * the draw's, not the separation's, but its density is the separation's (a map resolved for its
 * swatch).
 * @param {any} s
 */
export function separationKey(s) {
  const d = DEFAULTS.separation;
  const density =
    s.style === "ink"
      ? densityOf(s, s.inks?.[0])
      : isObject(s.density)
        ? JSON.stringify(s.density)
        : (s.density ?? d.density);
  const key = `${s.style}|${density}|${s.brightness ?? d.brightness}|${s.contrast ?? d.contrast}|${!!(s.invert ?? d.invert)}`;
  return s.style === "ink"
    ? key
    : `${key}|${JSON.stringify([s.bands ?? null, s.channels ?? null, s.strength ?? null])}`;
}

/**
 * The textures a separation holds: one for style "ink"; for styles of several inks, one per four
 * drums up to the highest its swatches name. An ink named rather than numbered may be on any drum:
 * counted as the last (MAX_DRUMS); a drum past it is drawn by nothing, and isn't separated.
 * @param {any} sep @param {(id: string) => string[]} inksOf A swatch's ink keys.
 */
export function separationTextures(sep, inksOf) {
  if (sep.style === "ink") return 1;
  const ids = [
    ...(sep.bands ?? []).map((/** @type {any} */ b) => b?.ink),
    ...Object.values(sep.channels ?? {}),
  ].filter((id) => typeof id === "string");
  let top = 0;
  for (const id of ids)
    for (const k of inksOf(id)) {
      const drum = /^\d+$/.test(k) ? Number(k) : MAX_DRUMS - 1;
      if (drum < MAX_DRUMS) top = Math.max(top, drum + 1);
    }
  return Math.max(1, Math.ceil(top / 4));
}

/**
 * A picture's size once loading has shrunk it so its long side is at most `side`.
 * @param {number} w @param {number} h @param {number} side
 */
export function shrunk(w, h, side) {
  const long = Math.max(w, h);
  if (long <= side) return [w, h];
  const k = side / long;
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/**
 * Counts an image object's separation against the limits, once per picture and settings.
 * @param {any} ctx @param {string} path @param {string} id @param {any} sep
 */
function countSeparation(ctx, path, id, sep) {
  const im = ctx.imageSizes.get(id);
  if (!im) return;
  const key = `${separationKey(sep)}|${im.src}`;
  if (ctx.separations.has(key)) return;
  const [w, h] = shrunk(im.w, im.h, ctx.limits.imageSide);
  // Pixels × the textures it holds (two for five or six inks).
  const px = w * h * separationTextures(sep, (s) => ctx.swatchInks.get(s) ?? []);
  ctx.separations.set(key, px);
  ctx.separationPixels += px;
  if (ctx.separations.size === ctx.limits.separations + 1)
    err(ctx, path, `at most ${ctx.limits.separations} separations (a picture with one set of settings)`);
  if (
    ctx.separationPixels > ctx.limits.separationPixels &&
    ctx.separationPixels - px <= ctx.limits.separationPixels
  )
    err(ctx, path, `more than ${ctx.limits.separationPixels} pixels of separations in all`);
}

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]*={0,2}$/;

/**
 * What's wrong with a picture's `src`, or null: a `data:` URL of a PNG, JPEG or WebP in base64, or
 * (unless `limits.imageUrls` is false) an http(s) or relative URL. Judged by the scheme the URL
 * resolves to, as fetch would resolve it; and since fetch drops spaces around a URL and tabs and
 * newlines inside it, a src with any whitespace or control character is refused outright.
 * @param {string} src
 * @param {{imageBytes: number, imageUrls: boolean}} limits
 * @returns {string | null}
 */
export function srcProblem(src, limits) {
  if (!src) return "must not be empty";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what's refused
  if (/[\s\u0000-\u001f\u007f-\u009f]/u.test(src)) return "must not hold spaces or control characters";
  /** @type {URL} */
  let url;
  try {
    url = new URL(src, globalThis.location?.href ?? "https://relative.invalid/");
  } catch {
    return "must be a data:, http(s) or relative URL";
  }
  if (url.protocol === "data:") {
    if (src.length > limits.imageBytes) return `a data: URL longer than ${limits.imageBytes} bytes`;
    return DATA_URL.test(src) ? null : "a data: URL must be a PNG, JPEG or WebP in base64";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return "must be a data:, http(s) or relative URL";
  if (!limits.imageUrls) return "only data: URLs are allowed here";
  if (src.length > 2000) return "a URL longer than 2000 characters";
  return null;
}

/**
 * A placed picture.
 * @param {any} ctx @param {string} path @param {any} o @param {Record<string, any>} out
 */
function image(ctx, path, o, out) {
  const P = (/** @type {string} */ k) => `${path}.${k}`;
  if (o.mode !== undefined) out.mode = oneOf(ctx, P("mode"), o.mode, MODES);
  if (o.knockout !== undefined) out.knockout = bool(ctx, P("knockout"), o.knockout);
  if (o.overlap !== undefined) out.overlap = coord(ctx, P("overlap"), o.overlap);
  if (typeof o.image !== "string") err(ctx, P("image"), "must be an image id");
  else if (!ctx.imageIds.has(o.image)) err(ctx, P("image"), `no image "${o.image}" in the artwork's images`);
  out.image = o.image;
  for (const k of ["x", "y"]) out[k] = coord(ctx, P(k), o[k]);
  for (const k of ["w", "h"]) out[k] = size(ctx, P(k), o[k]);
  if (o.fit !== undefined) out.fit = oneOf(ctx, P("fit"), o.fit, FITS);
  if (o.corner !== undefined) out.corner = nonneg(ctx, P("corner"), o.corner);
  const s = o.separation;
  if (!isObject(s)) {
    err(ctx, P("separation"), "must be { style, inks, ... }");
    return out;
  }
  const sp = (/** @type {string} */ k) => `${P("separation")}.${k}`;
  if (ctx.untrusted)
    for (const k of Object.keys(s))
      if (!KNOWN.separation.includes(k)) warn(ctx, sp(k), "unknown field dropped");
  /** @type {Record<string, any>} */
  const sep = ctx.untrusted ? {} : { ...s };
  sep.style = oneOf(ctx, sp("style"), s.style, STYLES);
  /** An ink: a swatch id, not "paper". @param {string} at @param {any} id */
  const inkRef = (at, id) => {
    if (id === "paper") err(ctx, at, '"paper" has no ink');
    return swatchRef(ctx, at, id);
  };
  if (s.style === "ink") {
    // One swatch, which carries the ink.
    if (!Array.isArray(s.inks) || s.inks.length !== 1)
      err(ctx, sp("inks"), "must be a list of one swatch id");
    else
      sep.inks = s.inks.map((/** @type {any} */ id, /** @type {number} */ i) =>
        inkRef(`${sp("inks")}[${i}]`, id),
      );
  } else if (s.inks !== undefined && STYLES.includes(s.style))
    err(
      ctx,
      sp("inks"),
      `"${s.style}" takes its inks from its ${s.style === "posterize" ? "bands" : "channels"}`,
    );
  if (s.style === "posterize") {
    const b = s.bands;
    if (!Array.isArray(b) || b.length < 1 || b.length > MAX_BANDS)
      err(ctx, sp("bands"), `must be a list of 1 to ${MAX_BANDS} bands`);
    else
      sep.bands = b.map((/** @type {any} */ band, /** @type {number} */ i) => {
        const at = `${sp("bands")}[${i}]`;
        if (!isObject(band)) return err(ctx, at, "must be { from, ink }");
        const from = within(ctx, `${at}.from`, band.from, 0, 1);
        if (i === 0 && band.from !== 0) err(ctx, `${at}.from`, "the first band starts at 0");
        if (i > 0 && !(band.from > b[i - 1]?.from))
          err(ctx, `${at}.from`, "bands are sorted by from, each above the one before");
        const ink = band.ink === null ? null : inkRef(`${at}.ink`, band.ink);
        if (ctx.untrusted) {
          for (const k of Object.keys(band))
            if (k !== "from" && k !== "ink") warn(ctx, `${at}.${k}`, "unknown field dropped");
          return { from, ink };
        }
        return { ...band, from, ink };
      });
  } else if (s.bands !== undefined) err(ctx, sp("bands"), 'only "posterize" has bands');
  if (s.style === "channels") {
    const c = s.channels;
    if (!isObject(c) || !Object.keys(c).length)
      err(ctx, sp("channels"), "must map c, m, y or k to swatch ids");
    else {
      /** @type {Record<string, any>} */
      const m = {};
      for (const [k, id] of Object.entries(c)) {
        if (!CHANNELS.includes(k)) err(ctx, `${sp("channels")}.${k}`, "a channel is c, m, y or k");
        else m[k] = inkRef(`${sp("channels")}.${k}`, id);
      }
      sep.channels = m;
    }
    if (s.strength !== undefined) {
      if (!isObject(s.strength)) err(ctx, sp("strength"), "must map c, m, y or k to 0–2");
      else {
        /** @type {Record<string, any>} */
        const m = {};
        for (const [k, v] of Object.entries(s.strength)) {
          if (!CHANNELS.includes(k)) err(ctx, `${sp("strength")}.${k}`, "a channel is c, m, y or k");
          else m[k] = within(ctx, `${sp("strength")}.${k}`, v, 0, 2);
        }
        sep.strength = m;
      }
    }
  } else {
    if (s.channels !== undefined) err(ctx, sp("channels"), 'only "channels" has channels');
    if (s.strength !== undefined) err(ctx, sp("strength"), 'only "channels" has strength');
  }
  if (isObject(s.density)) {
    /** @type {Record<string, any>} */
    const m = {};
    for (const [id, v] of Object.entries(s.density)) {
      if (id === "__proto__") {
        err(ctx, `${sp("density")}.${id}`, "must be a swatch id");
        continue;
      }
      inkRef(`${sp("density")}.${id}`, id);
      m[id] = within(ctx, `${sp("density")}.${id}`, v, 0, 2);
    }
    sep.density = m;
  } else if (s.density !== undefined) sep.density = within(ctx, sp("density"), s.density, 0, 2);
  if (s.brightness !== undefined) sep.brightness = within(ctx, sp("brightness"), s.brightness, -1, 1);
  if (s.contrast !== undefined) sep.contrast = within(ctx, sp("contrast"), s.contrast, -1, 1);
  if (s.invert !== undefined) sep.invert = bool(ctx, sp("invert"), s.invert);
  out.separation = sep;
  if (typeof o.image === "string") countSeparation(ctx, P("separation"), o.image, sep);
  return out;
}

/** @param {any} ctx @param {string} path @param {any} m */
function mask(ctx, path, m) {
  if (!isObject(m) || !["rect", "ellipse", "triangle"].includes(m.type)) {
    return err(ctx, path, "a mask shape is a rect, ellipse or triangle");
  }
  /** @type {Record<string, any>} */
  const out = ctx.untrusted ? { type: m.type } : { ...m };
  for (const k of ["x", "y"]) out[k] = coord(ctx, `${path}.${k}`, m[k]);
  for (const k of ["w", "h"]) out[k] = size(ctx, `${path}.${k}`, m[k]);
  if (m.corner !== undefined) out.corner = nonneg(ctx, `${path}.corner`, m.corner);
  if (m.rotate !== undefined) out.rotate = num(ctx, `${path}.rotate`, m.rotate);
  if (m.type === "triangle" && m.points !== undefined)
    out.points = points(ctx, `${path}.points`, m.points, 6, 6);
  return out;
}

/** @param {any} ctx @param {string} path @param {any} p */
function pattern(ctx, path, p) {
  if (!isObject(p)) return err(ctx, path, "must be { kind, ... }");
  /** @type {Record<string, any>} */
  const out = ctx.untrusted ? {} : { ...p };
  out.kind = oneOf(ctx, `${path}.kind`, p.kind, PATTERNS);
  if (p.angle !== undefined) out.angle = num(ctx, `${path}.angle`, p.angle);
  if (p.spacing !== undefined)
    out.spacing = clampTo(ctx, `${path}.spacing`, num(ctx, `${path}.spacing`, p.spacing), 0.01, ctx.span);
  if (p.weight !== undefined)
    out.weight = clampTo(ctx, `${path}.weight`, num(ctx, `${path}.weight`, p.weight), 0, 1);
  for (const k of ["strands", "gaps"]) if (p[k] !== undefined) out[k] = amount(ctx, `${path}.${k}`, p[k]);
  if (p.origin !== undefined) {
    if (!Array.isArray(p.origin) || p.origin.length !== 2)
      err(ctx, `${path}.origin`, "must be [x, y] (0–1 of the box)");
    else
      out.origin = p.origin.map((/** @type {any} */ v, /** @type {number} */ i) =>
        clampTo(ctx, `${path}.origin[${i}]`, num(ctx, `${path}.origin[${i}]`, v), -1, 2),
      );
  }
  return out;
}

/** Ink amounts by drum index or ink name: numbers 0–1 or gradients. @param {any} ctx @param {string} path @param {any} v */
function inks(ctx, path, v) {
  if (!isObject(v)) return err(ctx, path, "must be an object of ink amounts");
  /** @type {Record<string, any>} */
  const out = {};
  for (const [k, a] of Object.entries(v)) {
    if (!/^([0-5]|[A-Za-z][A-Za-z0-9]{0,40})$/.test(k)) {
      err(ctx, `${path}.${k}`, "an ink is a drum index (0–5) or an ink name");
      continue;
    }
    if (isObject(a)) {
      /** @type {Record<string, any>} */
      const g = { from: amount(ctx, `${path}.${k}.from`, a.from), to: amount(ctx, `${path}.${k}.to`, a.to) };
      if (a.radial !== undefined) g.radial = bool(ctx, `${path}.${k}.radial`, a.radial);
      if (a.angle !== undefined) g.angle = num(ctx, `${path}.${k}.angle`, a.angle);
      out[k] = g;
    } else out[k] = amount(ctx, `${path}.${k}`, a);
  }
  return out;
}

/** @param {any} ctx @param {string} path @param {any} v */
function swatchRef(ctx, path, v) {
  if (typeof v !== "string") return err(ctx, path, "must be a swatch id");
  if (!ctx.swatchIds.has(v)) err(ctx, path, `no swatch "${v}" in the artwork's swatches`);
  return v;
}

/** @param {any} ctx @param {string} path @param {any} v @param {number} min @param {number} [max] */
function points(ctx, path, v, min, max = Infinity) {
  if (!Array.isArray(v) || v.length < min || v.length > max || v.length % 2) {
    return (
      err(
        ctx,
        path,
        max === min ? `must be ${min} numbers` : `must be an even list of at least ${min} numbers`,
      ) || []
    );
  }
  if (v.length > 2 * 4096) return err(ctx, path, "at most 4096 points") || [];
  return v.map((p, i) => coord(ctx, `${path}[${i}]`, p));
}

// Values.

const isObject = (/** @type {unknown} */ v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** @param {any} ctx @param {string} path @param {string} message @returns {null} */
function err(ctx, path, message) {
  ctx.errors.push({ path, message });
  return null;
}
/** @param {any} ctx @param {string} path @param {string} message */
function warn(ctx, path, message) {
  ctx.warnings.push({ path, message });
}
/** @param {any} ctx @param {string} path @param {any} v */
function num(ctx, path, v) {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    err(ctx, path, "must be a finite number");
    return 0;
  }
  return v;
}
/** In untrusted artwork, clamps with a warning. @param {any} ctx @param {string} path @param {number} v @param {number} lo @param {number} hi */
function clampTo(ctx, path, v, lo, hi) {
  if (v >= lo && v <= hi) return v;
  if (!ctx.untrusted) return v;
  warn(ctx, path, `clamped to ${lo}–${hi}`);
  return Math.min(hi, Math.max(lo, v));
}
/** @param {any} ctx @param {string} path @param {any} v */
const coord = (ctx, path, v) => clampTo(ctx, path, num(ctx, path, v), -ctx.span, ctx.span);
/** @param {any} ctx @param {string} path @param {any} v */
const size = (ctx, path, v) => clampTo(ctx, path, num(ctx, path, v), 0, ctx.span);
/** @param {any} ctx @param {string} path @param {any} v */
const nonneg = (ctx, path, v) => clampTo(ctx, path, num(ctx, path, v), 0, ctx.span);
/** @param {any} ctx @param {string} path @param {any} v */
function amount(ctx, path, v) {
  const a = num(ctx, path, v);
  if (a >= 0 && a <= 1) return a;
  warn(ctx, path, "clamped to 0–1");
  return Math.min(1, Math.max(0, a));
}
/** A number within lo–hi, else an error. @param {any} ctx @param {string} path @param {any} v @param {number} lo @param {number} hi */
function within(ctx, path, v, lo, hi) {
  const n = num(ctx, path, v);
  if (n < lo || n > hi) err(ctx, path, `must be within ${lo}–${hi}`);
  return n;
}
/** @param {any} ctx @param {string} path @param {any} v */
function bool(ctx, path, v) {
  if (typeof v !== "boolean") err(ctx, path, "must be true or false");
  return !!v;
}
/** @param {any} ctx @param {string} path @param {any} v @param {number} max */
function str(ctx, path, v, max) {
  if (typeof v !== "string") return err(ctx, path, "must be a string") ?? "";
  if (v.length > max) err(ctx, path, `longer than ${max} characters`);
  return v;
}
/** @param {any} ctx @param {string} path @param {any} v @param {readonly string[]} options */
function oneOf(ctx, path, v, options) {
  if (!options.includes(v)) err(ctx, path, `must be one of ${options.join(", ")}`);
  return v;
}
