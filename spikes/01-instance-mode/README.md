# Spike 01: p5 instance mode + p5.strands filter shader

**Question** (#2): can two p5 instances on one page each have their own riso filter, built
with p5.strands, with nothing global except one namespace? And what text can be drawn into a
WEBGL drum?

## How to run
```
cd spikes/01-instance-mode && python3 -m http.server 8765
```
Then open http://localhost:8765/index.html and http://localhost:8765/text.html. Each page
prints its checks as JSON. p5 2.4.0 loads from jsDelivr.

- `riso-spike.js`: the library-shaped piece. `RisoSpike.press(p, options)` returns
  `{ drum(i), set(key, value), print() }`. Each drum is a `p5.Framebuffer`.
- `index.html`: two instances, each with different inks, screens and misregistration. One
  moves with a sine wave, the other follows the mouse.
- `text.html`: text drawn into a framebuffer drum, with 2D controls.

The ink colors are a stand-in (inks multiplied in linear RGB, the 16.9 ΔE model), not the
measured model. That doesn't affect this spike's questions.

## What it showed
Checked headless in Chromium (Playwright 1.65.1, SwiftShader software GL) on 2026-11-23.
That confirms correctness, not speed.

### Instance mode works, with two rules
1. **Pass the p5 instance and the settings in through `scope`.** p5.strands rebuilds the
   callback from its source text with `new Function`, so the callback can't see any variable
   around it ([strands_transpiler.js:2238–2275][transpile]). The callback sees only `scope`'s
   keys: `p.buildFilterShader(printFilter, { p, state })`.
2. **Prefix every strands name with the instance**, math included: `p.uniformFloat`,
   `p.filterColor`, `p.mix`, `p.sin`, `p.getTexture`. p5 only makes them global while
   building a shader loaded from a file ([p5.strands.js:328][global-check],
   [material.js:19–26][with-global]). The bare names fail with
   `uniformTexture is not defined`, which is what this spike's first version hit. p5's own
   tests use the same pattern ([test p5.Shader.js:466][test-scope]).

With those two rules:
- Both instances render, each with its own inks, screen and offsets.
- Changing instance A's paper changed A and left B's pixels identical.
- Globals: p5 adds `p5`, and the spike adds `RisoSpike`, nothing else. No globals appear after
  setup either. That matters because p5's temporary-global path would leave keys on
  `window` ([p5.strands.js:211–229][global-switch]), and instance mode never takes that path.
- A `p5.Framebuffer` works directly as `uniformTexture(() => fb)`. No packing is needed to
  get drums into the shader.

Also noted:
- The uniform getters (`() => state.cell`) run every frame and read the live `state`, so
  changing a value animates it with no rebuild (as HANDOFF §3.2 says).
- Building shaders can't nest: one strands context is shared by all instances
  ([p5.strands.js:241–247][nest]). Builds are synchronous, so two instances building one after
  the other is fine.
- The two 404s in the console are p5's error-message translation files. They're harmless.

### Text into a WEBGL drum (p5 2.4.0)
| Check | Result |
|---|---|
| TTF from `loadFont` | ✅ draws |
| WOFF2 via a Google Fonts CSS URL | ❌ loads, but has no glyph data and draws nothing. p5 logs "only Opentype (.otf) and Truetype (.ttf) fonts with glyph data are supported" ([p5.Font.js:48][font-types]) |
| A font name (`"Helvetica"`) | ❌ draws nothing (same log message, no error thrown) |
| Stroked text (`noFill(); stroke(255)`) | ❌ draws nothing. WEBGL text is fill only ([text.js:699][text-stroke]) |
| Letter spacing (`textProperty("letterSpacing", "20px")`) | ❌ ignored: 74 px wide either way. The same call in 2D: 75 → 135 px |
| `textWrap(WORD)` in a text box | ✅ wraps, **but the first line sits higher than in 2D**: its top is cut off at row 0, where 2D puts it at row 6 |

## So
- **Instance mode isn't a blocker.** The API can be `riso.press(p, …)` with one namespace.
  The cost is internal: the library's shader is written with `p.` everywhere and gets its
  state through `scope`. Users never see it.
- **Drums can be separate framebuffers passed as textures.** Whether to pack them is still a
  performance question for #3 and #4.
- **Text is the real gap in the default path.** Fonts have to be TTF, OTF or WOFF files
  loaded with `loadFont`. Letter spacing and outlined text are missing, and box placement
  differs from 2D. This feeds #6 (packaging), #7 (drum architecture) and #10 (Riso Room).
  Options: document the limits, draw text through a 2D adapter, or convert text to shapes
  (`font.textToContours`). The last one needs checking.

[transpile]: https://github.com/processing/p5.js/blob/v2.4.0/src/strands/strands_transpiler.js#L2238-L2275
[global-switch]: https://github.com/processing/p5.js/blob/v2.4.0/src/strands/p5.strands.js#L211-L229
[with-global]: https://github.com/processing/p5.js/blob/v2.4.0/src/webgl/material.js#L19-L26
[test-scope]: https://github.com/processing/p5.js/blob/v2.4.0/test/unit/webgl/p5.Shader.js#L466
[global-check]: https://github.com/processing/p5.js/blob/v2.4.0/src/strands/p5.strands.js#L328-L329
[nest]: https://github.com/processing/p5.js/blob/v2.4.0/src/strands/p5.strands.js#L241-L247
[font-types]: https://github.com/processing/p5.js/blob/v2.4.0/src/type/p5.Font.js#L48
[text-stroke]: https://github.com/processing/p5.js/blob/v2.4.0/src/webgl/text.js#L699
