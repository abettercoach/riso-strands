// The color model: ink spectra → overlap colors.
export { CIE, INKS } from "./data.js";
export { deltaE2000, spectrumToLab, white, xyzToLab } from "./lab.js";
export {
  BANDS,
  getInk,
  inkFilm,
  linearToSrgb8,
  MAX_DRUMS,
  neugebauerPrimaries,
  overlapSpectrum,
  paperGain,
  RS,
  spectrumToLinearRGB,
  spectrumToXYZ,
  srgb8ToLinear,
  TRAP,
  xyzToLinearRGB,
} from "./model.js";
export { demichelMix, overprintTable, sampleOverprintTable, YN } from "./table.js";
