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
