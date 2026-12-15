// The separation pass's shaders (GLSL ES 3.00): one fragment per pixel of the picture, which it
// reads with texelFetch (no filtering), writing every plate of the separation at once. The
// arithmetic is settings.js's separatePixel(), line for line.

/** A triangle over the whole target, from gl_VertexID alone (no attributes). */
export const SEPARATION_VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * @param {string} style One of STYLES.
 * @param {number} plates Output textures (4 inks each).
 */
export function separationFragment(style, plates) {
  if (style === "posterize" || style === "channels") return manyInks(style, plates);
  if (style !== "ink") throw new Error(`drumroll: no shader for separation style "${style}"`);
  let s = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uSource;
// brightness, contrast, invert (0 or 1), density
uniform vec4 uTone;
// 1: the source's first row is its bottom (a GL render), so it's read upside down.
uniform int uFlipY;
// Per plate, which channel takes the ink (one-hot).
uniform vec4 uPick[${plates}];
`;
  for (let k = 0; k < plates; k++) s += `layout(location = ${k}) out vec4 plate${k};\n`;
  s += `
float tone(float v) {
  float t = clamp(v + uTone.x, 0.0, 1.0);
  t = clamp((t - 0.5) * (1.0 + uTone.y) + 0.5, 0.0, 1.0);
  return uTone.z > 0.5 ? 1.0 - t : t;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (uFlipY == 1) p.y = textureSize(uSource, 0).y - 1 - p.y;
  // Straight alpha, over white.
  vec4 c = texelFetch(uSource, p, 0);
  float luma = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  float v = c.a * luma + (1.0 - c.a);
  float amount = clamp((1.0 - tone(v)) * uTone.w, 0.0, 1.0);
`;
  for (let k = 0; k < plates; k++) s += `  plate${k} = uPick[${k}] * amount;\n`;
  return `${s}}\n`;
}

/**
 * Styles of several inks: every ink's amount, packed four to a plate (ink i in plate i >> 2,
 * channel i & 3), each × its density and clamped.
 * "posterize": uFrom[i] and uBand[i · plates + k], band i's amounts for plate k; the pixel's band is
 * the last whose from its tone reaches.
 * "channels": uChan[ch · plates + k], channel ch's amounts (× its strength) for plate k; uBlack 1
 * when black takes the grey out of the other three.
 * @param {"posterize" | "channels"} style @param {number} plates
 */
function manyInks(style, plates) {
  let s = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uSource;
// brightness, contrast, invert (0 or 1)
uniform vec4 uTone;
uniform int uFlipY;
uniform vec4 uDensity[${plates}];
`;
  s +=
    style === "posterize"
      ? `uniform int uBands;
// Each band's edge on the exact luma's scale (settings.js edge()).
uniform int uEdge[8];
uniform vec4 uBand[${8 * plates}];
`
      : `uniform int uBlack;
uniform vec4 uChan[${4 * plates}];
`;
  for (let k = 0; k < plates; k++) s += `layout(location = ${k}) out vec4 plate${k};\n`;
  s += `
float tone(float v) {
  float t = clamp(v + uTone.x, 0.0, 1.0);
  t = clamp((t - 0.5) * (1.0 + uTone.y) + 0.5, 0.0, 1.0);
  return uTone.z > 0.5 ? 1.0 - t : t;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (uFlipY == 1) p.y = textureSize(uSource, 0).y - 1 - p.y;
  // Straight alpha, over white.
  vec4 c = texelFetch(uSource, p, 0);
`;
  if (style === "posterize") {
    s += `  // The exact luma, in whole numbers (settings.js exactLuma()), against each band's edge.
  ivec4 q = ivec4(floor(clamp(c, 0.0, 1.0) * 255.0 + 0.5));
  int l = q.a * (2126 * q.r + 7152 * q.g + 722 * q.b) + (255 - q.a) * 2550000;
  bool inverted = uTone.z > 0.5;
  int b = 0;
  for (int i = 1; i < 8; i++) if (i < uBands && (inverted ? l <= uEdge[i] : l >= uEdge[i])) b = i;
`;
    for (let k = 0; k < plates; k++)
      s += `  plate${k} = clamp(uBand[b * ${plates} + ${k}] * uDensity[${k}], 0.0, 1.0);\n`;
  } else {
    s += `  vec3 rgb = c.a * c.rgb + (1.0 - c.a);
  vec3 cmy = 1.0 - vec3(tone(rgb.r), tone(rgb.g), tone(rgb.b));
  float k = uBlack == 1 ? min(cmy.r, min(cmy.g, cmy.b)) : 0.0;
  cmy -= k;
`;
    for (let q = 0; q < plates; q++)
      s += `  plate${q} = clamp((cmy.r * uChan[${q}] + cmy.g * uChan[${plates + q}] + cmy.b * uChan[${2 * plates + q}] + k * uChan[${3 * plates + q}]) * uDensity[${q}], 0.0, 1.0);\n`;
  }
  return `${s}}\n`;
}
