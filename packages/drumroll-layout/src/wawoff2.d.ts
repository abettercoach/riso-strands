// wawoff2 ships no types; the decoder the shaper uses (its Emscripten module).
declare module "wawoff2/build/decompress_binding.js" {
  const woff2: {
    calledRun?: boolean;
    onRuntimeInitialized?: () => void;
    decompress(woff2: Uint8Array): Uint8Array | false;
  };
  export default woff2;
}
