/**
 * One ink in the ink table. Spectra are reflectances at 380–730 nm in 10 nm steps (36 bands).
 * @typedef {object} Ink
 * @property {string} name Display name (RISO's name for the ink).
 * @property {string} hex Published color, for reference only.
 * @property {boolean} measured True for spectrophotometer data, false for a fitted (approximate) film.
 * @property {boolean} fluorescent
 * @property {number[]} solid Reflectance of a solid patch.
 * @property {number[]} paper Reflectance of the bare paper on the same sheet.
 * @property {string} source Where the numbers come from.
 * @property {number} [fitError] For fitted inks: ΔE2000 between the fit and the published color.
 */

export {};
