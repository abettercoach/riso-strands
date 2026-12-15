// bidi-js ships no types; the part the shaper uses.
declare module "bidi-js" {
  export default function bidiFactory(): {
    getEmbeddingLevels(
      text: string,
      direction?: "ltr" | "rtl",
    ): { levels: Uint8Array; paragraphs: unknown[] };
  };
}
