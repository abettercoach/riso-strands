// How fast plain JavaScript runs on this page: ns per step of a number loop. With a browser's fast
// compiler on it is about 0.5 to 2; without it, 25 or more. iOS 27 leaves the compiler off on
// pages served over plain http from the local network, so a phone test page served that way times
// its script 40 times too slow: every phone page checks this before its numbers are read.
export const SLOW = 15;

/** @param {number} [steps] */
export const jsSpeed = (steps = 2e7) => {
  const t = performance.now();
  let s = 0;
  for (let i = 0; i < steps; i++) s += i % 7;
  return { loop: Math.round(((performance.now() - t) * 1e7) / steps) / 10, sum: s % 7 };
};

/** What to tell the person at the page, or "" when the timings can be believed. @param {{loop: number}} js */
export const warning = (js) =>
  js.loop > SLOW
    ? `JavaScript runs without the fast compiler here (${js.loop} ns a step; about 1 is normal), so these timings are not valid. Plain http pages on iOS 27 run this way.`
    : "";
