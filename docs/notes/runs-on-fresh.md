# Runs on fresh (R0: research and design)

Working note, not a decision. Built and released as 0.3.0-fresh.6, on `main` since 2026-12-15
(PR #203). The run features of the side line (`next/runs`, deleted 2026-12-15; the tag
`v0.3.0-runs.13` keeps its last commit; releases runs.1 to runs.13: a run's `tint`, `inks`, `screens`, `registration`, `paper`, `ownSheet`, and the press's
`display.texture`) rebuilt on the fresh line as data the existing passes read, not as extra
passes. The owner, 2026-12-14: this is a must before the repo goes public; the budget is all run
features together at most about 1.5 ms a frame at the usual zoom, on the iPhone, with the app's run
features on. Steps (a) to (c) are built (§10). Sources: `spikes/17-card-prints/README.md` and
`docs/decisions/NNNN-cards-printed-as-separate-runs.md` (both on `main` since PR #204), the runs line's code
at runs.13 (3d095f2) and its pull requests #181 to #202, the fresh code at b7f33b4, an app's code and
decks (read only), and recordings of the app's sessions.

## 1. What an app uses

**Screen kinds never differ between cards in the app's shipped decks, nor in any recorded
session.** Neither do inks, rulings, angles, registration or paper: no value in either shipped
deck (12 and 11 values; four drums each, dot, line, grain and line at 28, 28, 28 and 29 lpi, 45°,
15°, 0° and 29°) names its own inks or screens, and no recording has a run with `inks`, `screens`,
`registration` or `paper`. The risk is not removed, only confined: the app's deck maker lets each
value set, per drum, its own screen kind (dot, square, elliptical, line, grain, bayer or solid),
ruling (6 to 80 lpi), angle and ink, and a deck may hold 300 values. A made deck can therefore put
as many screen combinations on screen as cards.

What the app asks of the engine with its run features on (it turns them on for any engine but the
one it is given with `engine=beta`, which is how every fresh number so far was taken):
- every card: `run: { tint, ownSheet: true }`, plus `inks` and `screens` when its value has them
  (only the deck's four drums: the landing's own fifth drum stays the press's). `tint` is the
  card's fade, held at 1 while it is turned over or its corner is lifted;
- every note: `run: { ownSheet: true }`; a lifted corner's flap: `run: { inks, screens }` when the
  value has them, else no run fields;
- `press.display.texture = "canvas"`, `press.display.zoomedOut = "coarsen"` (also without runs);
- `riso.artwork(press, { board: true })` (or `{ exact: false }` with an address option);
- with the run features off, a fade makes a new artwork every 1/40 of ink.

Per drawn frame, the scripted `drag` session (iPhone-sized page, played on the Mac on both engines
with the run features on; both follow the script at 29 of 30 checks):

| | runs.13 | fresh.5, run features forced on |
|---|---|---|
| placements | 21 (max 28) | 21 (max 28) |
| with a run | 11.9 (max 12) | 11.9 (max 12) |
| on their own sheet | all of them | all of them |
| fading (tint under 1) | 2.9 | 2.8 |
| own ink sets, screen combinations, registration, paper | 0 | 0 |
| tint changes | 384 in 29 s, all in 32 frames | 384 in 29 s, all in 32 frames |

The fades are one burst: the landing's black lifting, 12 cards stepping their tint together for
about half a second. Otherwise tints hold (0 under the landing, 1 after; 0.5 for other players'
cards in a hand session). With the features off the same session makes 165 fade artworks (5.7 a
second). A hand session on runs.13 on the iPhone (12 Dec) had 30 placements and 19.6 runs a frame
(max 23), all on their own sheet. The recorder kept each run as a live object until now, so earlier
runs.13 traces show only each run's last tint: fixed with this note (section 6).

So for the shipped decks the work is: **one run per card (its own sheet), up to about 25 on screen,
one ink set, one screen combination, tints that change in bursts.**

## 2. Behaviour to rebuild (the runs line, with the fixes that define the edge cases)

From `packages/artwork/src/artwork.js`, `board.js` and the print source on `next/runs`.
- **Run options** (names approved 2026-12-08; rule 11 reasons are in the runs draft): `place(art,
  { run })` and `placed.move({ run })`; fields given replace those set, the rest stay. Changing any
  of them makes nothing new (no new separations or rows).
- **`tint`** 0 to 1 (#181): every ink amount multiplied, gradients too, as printing with less ink;
  an ink tinted down stays an ink, never paper or a knockout; tint 0 prints paper. With the board
  the composite multiplied that placement's own separation, so only its own ink fades.
- **`inks`** (#188): `inks[i]` on drum i by name, the press's where it names none; overprints from
  the measured model for that set. Where placements meet, a pixel prints in the inks of its owner.
- **`paper`** (#194): a paper name or [r, g, b]; part of the set's overprint colours (colour 0 is
  the paper), so it shows where the card's paper, knockouts and the gaps between dots are.
- **`screens`** (#192): per drum `{ kind, lpi, angle }`, the press's where none; each kind
  combination is a print variant, compiled when first needed; since runs.12 compiled in idle time
  with the press's screens standing in until it's ready (`pending` true meanwhile).
- **`registration`** (#190): per drum `{ offset, rotation }` (press units, degrees), the press's
  drum's where none; the turn pivots on the placement's corner, not the sheet's centre.
- **Ink stays on its own paper** (#190, #197): a drum the pixel's owner prints with is read only
  where the misregistered spot it comes from has the same owner, so a card's shifted ink doesn't
  spill past its edge and the card under it doesn't bleed in; drums the owner doesn't print with
  (a veil, the landing's drum) are never clipped. Test numbers: just past a card's edge, paper
  (237.7) where an ordinary print spills black (117); a veil leaves 60 of 3,902 edge pixels
  undarkened (744 before the fix).
- **`ownSheet`** (#184): the screens sit on the card: computed in its frame (turned back by its
  turn, no phase, the cell scaled by its size on screen), coarsened or faded by that size as the
  press's display says; grain screens, the texture and misregistration stay the press's.
- **Ownership** (#184, #186, #199): a pixel's owner is the top placement covering at least half of
  it **with paper or a knockout on every drum**; a placement in some inks only (a veil, a label, a
  cover's ink edge) leaves the pixel to the card under it. A deck cover with no run over a card in
  its own inks prints the cover's inks (#199: mean difference 0, against 12.1 before).
- **`display.texture`** (#183): `"sheet"` (default) or `"canvas"`: the texture (tooth, paper
  texture, mottle, streaks, edges, pinholes, the baked fields) is anchored to a view that zooms
  about the canvas's centre and never pans; screens, the grain screen and misregistration keep the
  sheet's; pinned drawing keeps its own anchor.
- **The darkest drum** (the trap's) stays the press's for every card; the app overrides
  `art.darkest()` so the landing's drum is never it.
- **`board`**: the runs line's composite of cached separations. Fresh draws everything exactly
  every frame, so it has nothing to switch; it accepts and ignores the option today (unvalidated).

## 3. What fresh already has, and where runs go

Fresh was designed for runs as data (`docs/notes/fresh-architecture.md` §4, the drumroll draft), and
part of it is written but unused: the press passes one run (`packages/riso-strands/src/press.js:755`)
and no test prints more than one.
- **Pass 1** (`packages/drumroll/src/draw/drawing.js:249`) draws each paper's inset (the rect shrunk
  by its corner radius on every side, `glsl.js:53`) into depth and writes `uRun` into the marks
  plate's blue; the artwork always gives run 0 (`packages/artwork/src/frame.js:169`). Pass 2 never
  writes that channel (`drawing.js:314`), so a run written in pass 1 survives it.
- **The print** (`packages/drumroll/src/print/shader.js`): with more than one run it reads the run
  at each pixel (`:340`) and indexes a `Runs` uniform block (`engine.js:356`): per run (table
  index, tint), then per ink five vec4s (misregistration, phase, pinned phase, cells and how much
  screen shows, the screen angle's cos and sin with visible and invert). The overprint tables of
  all runs are stacked in one 3D texture (`engine.js:287`); the table read takes the run's block
  (`shader.js:382`); tint multiplies each ink's value (`:474`). `MAX_RUNS` is 16 (`engine.js:24`).
  With one run the run is the constant 0, so every read is at a fixed index.
- **Per-instance data**: each instance's placement depth and pinned flag are rebuilt every frame
  (`frame.js:72`); the scene's rows are kept per placement while it doesn't change (`_reuse`).
- **The view** is folded into the print's uniforms on the CPU (`place.js:144`, `anchor()`): the
  screen phases and the texture's offsets from the same view.
- **Placements** keep `x, y, scale, rotate, pinned, frame`; `move()` ignores anything else
  (`artwork.js:70`), so run options are dropped silently today.

Where each piece goes:
1. **The run number.** Each frame the artwork gives a number (1 to 255) to each placement whose run
   needs the print (own sheet, inks, paper, screens, registration; tint alone doesn't), in order.
   Pass 1 writes it inside the inset as now. A second step of pass 1 writes it over the rest of the
   paper (section 4.2). It stays one byte a pixel in the marks plate's blue.
2. **Tint** goes into the per-instance data (depth, pinned, run, tint: 4 floats, in the runs
   variant only), and pass 2 multiplies the ink it writes by it (not the cut mark). A tint change
   rebuilds that buffer, which happens every frame anyway; the placement's rows stay kept (its
   `rev` must not change, only the artwork's version so it draws again).
3. **The runs table** keeps the `Runs` block. Per run: the ink set's table index, flags (own sheet,
   own screens, own registration), the drums it prints with (a bit each, for the clip), then the
   per-ink rows. Tables are stacked per distinct ink set and paper, not per run (today a list of
   12 runs with the same inks would stack 12 copies and rebuild when the list changes).
4. **Own sheet** is the per-ink rows filled on the CPU, exactly: in the card's frame the shader's
   `R(α)·sp/cell + phase` becomes `R(α − θ)·sp/(cell·s) + phase'` with `phase' = −R(α − θ)·o/(cell·s)`
   wrapped to [0, 1) in double precision, the coarsening or fade worked out from `cell·s` (o the
   card's corner on the canvas, θ its turn, s its device pixels per sheet pixel). No shader change.
5. **Own registration** likewise: the pivot moves into the offset, `offset' = offset + (R − I)·(the
   card's corner in sheet units)`; equal to the runs line's wherever the sheet's clamp doesn't
   apply.
6. **Inks and paper**: a table index. No shader change.
7. **`display.texture = "canvas"`**: `anchor()` computes the texture's offsets and the bake's
   transform from a view that keeps the canvas centre at a fixed sheet point (the zoom kept, the pan
   dropped) while the screens' phases and misregistration keep the real view. CPU only; a pan then
   moves no bake.
8. **Screens of other kinds**: a print variant with the kinds in use per drum, choosing per pixel
   from the run's kind code, only while more than one kind per drum is on screen; compiled in idle
   time with the press's screens standing in, as runs.12 does.

What the print does per pixel with runs: read the marks texel once (the pinned mark and the run
together), the run's first row, then per ink its rows (fixed index where nothing varies per run,
the run's index where it does), misregistration, the clip read where the ink has coverage, the
screen, the effects, and the table read at the run's ink set. With no runs every shader source
stays character for character as now: the runs path is a separate variant of pass 2's vertex and
fragment sources and of the print.

## 4. Where the approach needs changing

The approach (runs as data the passes read; source equality without runs; table reads free; the
risk in per-card kinds) holds. Five details don't:
1. **Tint can't be a multiplier in the print by owner.** An owner is the top paper at a pixel. A
   veil, label or flap drawn over a fading card would fade with it, and the card's own ink outside
   its paper (its border line where it crosses the card under it, its corners) would not. The runs
   line multiplied only that placement's separation. Tint per instance in pass 2 gives that, at no
   cost, and re-emits nothing.
2. **Pass 1 owns only the inset.** The app's cards have a corner radius of 15 units, so a band 15
   units wide along every edge (about 17 device px at the usual zoom, 50 zoomed in) has no run, and a
   card in its own inks or on its own sheet would print that band, its border line included, in
   the press's inks and screens. Needed: a second step of pass 1 that draws every paper's full
   rounded rect back to front into the run channel only, depth-tested (less) against pass 1, so the
   top paper wins by pixel centre (the GPU's own coverage rule) and a nearer card's inset keeps its
   run. One instanced draw from a small buffer of the papers' rows, not one call per paper.
   Ownership is then by paper rects pass 1 accepts (solid, unclipped, 40 × 40 px or more); the runs
   line counted any shape that knocks out every drum. Owner's call if a case appears.
3. **16 runs is too few.** The drag session puts 12 on screen, a hand session 23, and a deck may
   deal 300. Runs are numbered for placements that can show (a paper whose box reaches the canvas).
   Built with no limit (the owner, §8): the run number takes two bytes of the marks plate, and
   each run's info and rows are a row of a float texture that grows with them.
4. **The clip is a read, not a table field.** "Ink stays on its own paper" reads the run at each
   ink's misregistered spot: one more texel read per ink where it has coverage. With every card a
   run (own sheet) and the press misregistered, it applies at every card edge in the app.
5. **The run read assumes the plates are the canvas's size.** `texelFetch(…, ivec2(px))` reads the
   wrong texel when the drums are drawn lighter than the print (`display.masterDensity`); it must
   scale by the plate's size, as the pinned mark's read does.

## 5. Cost model and predictions

Terms: P pixels on the canvas (the owner's iPhone: 1179 × 2085, 2.46 M), D drums (5 in the app),
C placements (21), K papers (12), R runs on screen (12 here; tint-only placements aren't runs),
I ink sets with paper (1), S screen kind combinations (1), F frames with tint changes (32 in 30 s).

New work a frame:
- CPU: numbering runs and the per-instance data, O(C) and 4 floats an instance (800 instances:
  12.8 KB); the runs table, R × (1 + 5D) vec4 (5 KB); the papers' rows for the second step (K × 36
  floats). Fades stop making artworks, so the 32 fade frames get cheaper (not measured).
- Pass 1's second step: one draw; fragments ≈ the papers' bands, Σ 4·side·band ≈ 0.37 M at the
  usual zoom (15% of P) with trivial shading.
- The print, per pixel: the run read (no extra read where the pinned mark is read, as in the app),
  the run's first row (1 vec4 from the block at a varying index), the own-sheet rows (3 vec4 per ink:
  15 at five drums), the clip (D × the share of pixels each ink covers, texel reads next to the
  pixel). Inks and paper add nothing per pixel (the table read is there already).

Prices, from traces:
- A frame moves by about a third of what the print's GPU wait moves at the usual zoom (perf loop,
  cycles 2 and 3: pnoise −1.4 ms of print wait gave −0.46 ms a frame); up to all of it when the GPU
  is the bound.
- A uniform read at an index that varies per pixel: about 0.02 ms of GPU at P (spike 17 on the
  phone: per-card inks from a uniform array, 32 such reads, +0.75 ms at 3.0 M pixels). A stand-in,
  so 0.01 to 0.04.
- A texel read next to the pixel: 0.02 to 0.05 ms at P (the overprint table's four reads cost a
  frame nothing measurable; the noise tile's scattered reads about 0.1 ms of wait each).

Predictions for the phone, a frame against fresh.5 with the features off (17.2 ms), guesses:

| step | usual zoom | zoomed in | the reasoning |
|---|---|---|---|
| (a) ownership, run number, tint | +0.05 to +0.25 (+0.1) | the same | second step, upload, first row read; fade frames faster |
| (b) inks | 0 ± 0.05 for the shipped decks; up to +0.1 with own inks | the same | table index only |
| (c) own sheet, registration, paper, `display.texture` | +0.1 to +0.45 (+0.2) | +0.1 to +0.5 | 15 row reads and the clip; registration and paper unused by the app; texture CPU only |
| (d) screens | 0 for the shipped decks (no variant) | 0 | made decks only: +0.2 to +0.7 with two kinds per drum on screen; with own inks too, spike 17 saw +73% of a print (up to about +1.5) |

All features for the shipped decks: **+0.15 to +0.7 ms (+0.3)** at the usual zoom, inside the 1.5
ms budget: about 17.5 ms a frame (57 fps), against runs.13 with its features on at 36.3 to 38.4 ms
(26 to 27.5 fps). If (c) lands near its top, the own-sheet rows go compact: per run the corner, turn
and size (2 vec4) and per ink the precomputed cell and screen shown, with the angle composed in the
shader: about 5 reads instead of 15, guessed −0.1 ms. The risk worth testing early is (d) with own
inks, on a made deck, before it is built for the app.

## 6. Measurement plan

**The recorder** (`tools/bench-app/phone-record.page.js`, committed with this note):
- `?appruns=1` sets the app's `window.RISO_RUNS` before its scripts read it (the page sets it from
  its address before the engine loads, and the recorder runs at the end of the engine's script), so
  the app gives its run options to any engine, fresh included;
- every recording says which run features were on (`appRuns`: on, forced, the `board` option;
  `display.texture` was already recorded), and its summary prints a line with the runs a frame
  (with a run, own sheet, fading, ink sets, screen combinations);
- each frame's scene keeps every placement's run, also for an engine that drops them (the options
  given to `place()` and `move()`), and copies it (an engine that keeps the run changes it in place);
- `?ab=runs` flips the engine's `art._runs` each second with `art.changed()`, as `ab=pictures`
  does; the engine gets that switch in step (a). Without `appruns=1` under `engine=beta` the
  recording says it measured nothing.

**Every feature is measured inside one recording**, the app's run features forced on in both
halves (`appruns=1&ab=runs`): the app sets the same placements and run options either way, and only
whether the engine honours them changes, second by second. The summary compares the same seconds.
Each step's recording switches every run feature built so far; a step's own cost is its on-minus-off
less the previous step's (or `_runs` takes the list of features to honour, so one recording can
switch only the newest). Plan: `rf-switch` (needs an engine with `_runs`).

**Outside reference points** (iPhone, scripted drag, `canvas=set`; the controller's ledger,
`.devdata/runs-loop/ledger.md`): runs.13 with its features on, 36.3 and 38.4 ms between frames;
fresh.5 with them off, 17.1 to 17.3 ms in four runs. One more, ready and not queued:
`rf-forced`, fresh.5 with the features off and forced on in turn in one series (`alt=appruns:1`,
four runs): what the app's run options do to an engine that ignores them (the fades stop making
artworks, and tints are ignored, so cards print at full ink under the landing). Rehearsed on the
Mac through a server of its own: four runs, the script followed at 29 and 30 of 30 checks; there
the halves don't differ (median 0.00 ms a frame: the Mac draws at the display's 60 fps).

**Why runs.13 didn't follow the script on the phone** (9 of 30 checks; fresh 29): speed, not the run
features. On the Mac, runs.13 with its features on follows the script at 29 of 30 checks, and so
does fresh.5 with them forced on. fresh.5 with them **off**, with the Mac's CPU slowed 25 times to
22 frames a second, follows it at 7 of 30, leaving it the way runs.13 did on the phone (fewer
placements from the first to the sixth second, more at 17 to 19 s). The app's landing and the
pile's lift step per frame (`intro += 0.14·d`, `pileUp += 0.2·d` each frame), so at half the frame
rate the recorded touches meet another state and the session parts from the script. Any build near
55 to 60 fps follows it; runs.13 at 27 fps can't, so its figure is the app with its features on
doing about the same thing, not the same frames. The switch inside one recording plays the same
touches both ways; a script recorded with the features on isn't needed.

**Rules, set before measuring:** a recording is valid with the JavaScript speed reading in the
band the ledger accepts (1.7 to 1.8 ns so far; 1.2 to 1.3 was put back) and the script followed at
27 of 30 checks or more. Each step's share of the budget ((a) 0.3 ms, (b) 0.1, (c) 0.6, (d) 0.5
on a made deck) is guidance, not pass or fail: a step over its share is looked at again. A
2-run series reads a step to about ±0.11 to ±0.18 ms (one standard error), so parts smaller than
that can't be told apart on the phone. Step (a) read +0.31 ms (95%: +0.09 to +0.52) on frames
that move cards.

**The whole-set test** (written 2026-12-14, before the A/A series `rf-aa` and before the test):
- The recording: every feature built, `appruns=1&ab=runs`, the scripted `drag` session (the app's
  own zoom as it plays: "the usual zoom"), in pairs of runs (the second with `abflip`).
- The measure: the series report's frames that move cards (the first 4 frames after a flip left
  out; frames waited for, or just before one, left out); each second with 12 such frames or more in
  both runs of a pair gives on − off, the two runs' means at that second (the switch is opposite
  in them). The statistic is the mean over every such second of every pair, with a 95% interval:
  mean ± t(0.975, n − 1) · sd / √n, n the seconds.
- The calibration: `rf-aa` (`ab=same`, a flag nothing reads, flipped as `ab=runs` is) measured the
  same way. If its 95% interval doesn't hold 0, the measure leans: its mean is reported and taken
  off the test's. Its sd sets the size: as many pairs as make t · sd / √n at most 0.25 ms (with
  step (a)'s sd of 0.64 to 0.87 ms a second, two pairs, four runs).
- Passes if the interval's upper end is at most 1.5 ms. Not passing means looking again; dropping a
  feature is the owner's call.

## 7. Build order and acceptance

Each step on `feat/runs-on-fresh`, `just check` green, then the phone. "Bytes" are the Mac's GPU
(Chromium on Metal) at fixed scenes.

**Parity, and why it is measured within fresh.** Fresh and runs.13 print by different code (an
overprint table, a noise tile, every shape drawn exact against cached tiles), so their pictures
differ even with no runs: a direct comparison is a look check for the owner, side by side on fixed
scenes, not bytes. Parity is the runs line's own tests, which compare a run against the same thing
printed by a press set that way, re-run on fresh with their thresholds (mean channel difference out
of 255): what passed there must pass here. Inside fresh, a feature against its equivalent press is 0
bytes where the arithmetic is the same (tint, inks, paper) and within 1/255 where the CPU fold
rounds differently (own sheet, registration), with the pixels off counted.

(a) **Ownership, run number, tint.** `run` kept and merged by `move()`; `art._runs` (internal);
runs numbered per frame; the second step of pass 1; tint per instance in pass 2; the print's runs
variant reading the run (scaled, merged with the pinned mark) with per-ink rows still at the fixed
index; `MAX_RUNS` raised with numbering by what can show. Accept: with no runs, every shader
source equal to fresh.5's (listed and compared in a test) and 0 bytes on the app's fixed scenes;
tint 0.4 prints as 0.4 × the ink and tint 0 as paper (#181); a tint change keeps every row (kept =
placements); the corner band carries the card's run (a card's ring of pixels, run read back); the
phone switch inside one recording within 0.3 ms.

(b) **Inks.** Per-run ink sets through the press's measured model, tables per distinct set, the
landing's drum the press's. Accept: #188 (a card in blue and yellow on a black and pink press as the
same card on a blue and yellow press: 0; its neighbour: 0; changing inks: no rows made); #199 (a
cover with no run over a card in its own inks: 0, nothing far off); #197 (a veil over cards: edge
pixels undarkened ≤ 60 of 3,902); phone, a made deck with two ink sets, within 0.1 ms.

(c) **Own sheet, registration, paper, `display.texture`.** The per-ink rows per run, the clip, the
paper in the table, the canvas anchor. Accept: #184 (moved by odd amounts 0.24 against 60; at 2× as
the card at 1× with half the ruling, 0; turned a quarter, 0.49); #190 (drums shifted: inside as the
shifted press 0, its neighbour 0, just past its edge paper); #194 (kraft: 0, 0, 0); #183 (blank paper
on the canvas unchanged by a 16-px pan, changed by a zoom; screens still pan); phone with the app's
features (own sheet on every card) within 0.6 ms; the owner's look at the app's fixed scenes.

(d) **Screens.** Variants by the kinds in use, chosen per pixel only while more than one is on
screen, compiled in idle time with a stand-in. Accept: #192 (line and elliptical on a dot press: 0;
its neighbour 0; overlapping, no seam: 0, 0; switching to bayer: no rows made, 0); the stand-in
first, then its own screens; phone on a made deck with two kind combinations, with and without own
inks, within 0.5 ms (the spike's +73% case is the one to watch).

## 8. For the owner (rule 8)

Answered 2026-12-14 13:00 UTC.

- **Ownership** by paper rects (fresh's pass 1) rather than any shape knocking out every drum: yes.
- **The run limit**: "why is there a limit? there can't be a limit." So none, and no fallback:
  - The run number is 16 bits, the marks plate's blue and alpha (its red and green are the pinned
    mark, blended by pass 2, so they can't carry it). 65,535 runs besides the press's: reaching it
    takes that many placements with their own run, each with a paper on the canvas, at once. With
    4,000 a frame already takes 0.4 s on a Mac (nothing kept), so a sketch can't get there; past
    it the print throws, saying how many it got.
  - Each run's info and rows are texels of an RGBA32F texture, 64 runs a row, uploaded with
    `texImage2D` and read with `texelFetch`: sampleable in WebGL2 with no extension. Runs.11's
    iPhone failure was rendering into a float framebuffer, which this never does. Fresh's masks
    texture is RGBA32F made the same way and already runs on the iPhone.
  - The overprint tables of distinct ink sets are 2 × 2 bricks side by side in one 3D texture, then
    row on row, then stacked: over a million sets where 3D textures reach 2048 (Apple's GPUs), over
    260,000 at six inks on the least WebGL2 allows (256).
  - `MAX_RUNS`, the count of runs past it and `press.maxRuns` are gone.
- **`board`**: dropped. `riso.artwork(press, { board })` throws: "there's no `board` option: remove
  it. Every frame is drawn whole, which is what the board did." The app's `{ exact: false }` (from
  `?exact=0`) is inside `board`, so it goes with it (`for-the-app-agent.md`). The recorder takes
  `board` out where the engine rejects it, and says so in the recording.
- **Names**: unchanged, as approved on 2026-12-08 (`run`, `tint`, `inks`, `screens` with `kind`,
  `lpi`, `angle`, `registration` with `offset`, `rotation`, `paper`, `ownSheet`, `display.texture`
  "sheet" | "canvas"). `_runs` is an internal switch, not public.

## 9. Not done

No phone run of (b) or (c) yet (the plans `rf-forced` and `rf-switch` are in `.devdata/phone/plans/`,
not queued, and need this commit's page script in the checkout the phone's server serves). The cost
of a fade artwork on the phone with the features off (the gain of tint) isn't measured. Which
knockouts in the app's artwork aren't paper rects isn't counted.

## 10. Built

On `feat/runs-on-fresh`, `just check` green at each step. (a) c53f3bf and before; (b) and (c)
c403c38 to c4366ec, engine `rf-c` (0.3.0-fresh.6-rf.c); no limits ada9ede to 279f44c, engine
`rf-c2`.

(b) and (c) against §7, on the Mac (mean channel difference out of 255): #188 0 and 0 (as the press
41), no rows made, one colour set; #194 0, 0, 0 (as the press 60); #184 moved 0.25 (the press's
sheet 60), at 2× 0, turned 0.50; #190 inside 0, its neighbour 0, past its edge paper; #183 as there;
#197 bleed 0, edge pixels the veil leaves undarkened (by under 5%) 0 of 3,870; #199 0, none far off.
With every drum shifted 2.5 px, #197's bleed is 81 pixels without runs and 15 with them (the clip).
With no runs, the print's source is the same for 80 configurations, and the app's fixed scenes are
0 bytes from rf-a3 (and with tint-only runs); with the app's own-sheet runs they change, as meant.

Where it differs from the runs line:
- #197's count of pixels darkened by under 30 (60 of 3,902 there) is 84 of 3,870 here, 27 with no
  runs: dark pixels (RGB summing 200 to 229) the veil darkens by its share there (0.86 to 0.91, as
  every ring pixel that bright: 0.80 to 0.91). Logged beside the test's own count, darkened by
  under 5%: 0.

No limit on a card's run (the owner, 2026-12-14):
- Every paper rect carries its card's run, whatever its size or clip: pass 1 still settles in depth
  only the papers it can (40 × 40 px or more, unclipped), and its second step writes the run of
  every one, inside its clip. Before (rf-c), 1,417 of the 21,135 cards drawn in an app's session
  (6.7%, scale-in animations) printed on the press's sheet while under 40 × 40 px.
- Six drums and the marks plate need seven outputs a draw, with runs or without (the marks plate
  holds the cut's pinned mark and the run; an ink plate is (ink, cut, 0, coverage), blended by its
  coverage, so neither has room for the other). Where a GPU takes fewer (WebGL2 promises 4; the
  test browser takes 6), the plates are drawn in groups on one depth buffer: the marks with the
  first inks (passes 1 and 2), then the rest of the inks (pass 2 again, for the draws that reach
  them). The same bytes as one pass (a test, at 3 and 2 outputs); on the Mac, one ink in a second
  group costs the artwork +0.10 ms and the print after it +0.10 (the app's 12 drag moments).
  Before, such a press drew each drum in a pass of its own, with no marks plate and so no runs.

Cost, the Mac (the app's 12 drag moments, read-back): print on − off +0.19 ± 0.02 ms (rf-a3: +0.02),
the artwork's unchanged. The phone (mxndewt9, rf-c2): moved-card seconds +1.31 ms, the GPU's wait
after the print +2.26: about 12 times the Mac's, and a fail of the rule ahead.

Where the print's time goes (engine `rf-c3`: internal switches, the artwork's `_print<Part>`, each
leaving one part out; all on is rf-c2 to the byte). Mac read-back, print on − off: each ink's rows
at the pixel's run +0.17, those rows from the runs texture rather than a uniform block indexed by
the run +0.17, read at the pixel's run rather than at run 0's +0.00, the clip reads +0.11, the
run's table +0.04. So on the Mac the cost is the 26 float-texture reads a pixel (5 inks × 5 rows
and the run's info, 416 bytes), not that they depend on the run. The phone's split: plans
`rf-c3-rows`, `rf-c3-texture`, `rf-c3-clip`, guesses in the runs-loop ledger. The cut it points
to: compact rows (per run 3 vec4 in the uniform block, each ink's press rows uniform, the run's
cell, angle, phase and offset worked out per pixel), or, if the block's reads alone are enough on
the phone, the rows as they are from the block up to 39 runs.

The phone's split (rf-c3): the rows +0.96 ms of a moved card's frame, the texture against the
block +0.37, the clip −0.03; step (a)'s +0.31 and the rows make the whole set's +1.31.

Compact rows (engine `rf-e`): a run is 3 vec4s (its table and mask; its corner and turn; its size,
how its rows are made and where its extras are), in the uniform block after a header (the press's
rows at the fixed index, the zoomed-out mode, each drum's cell). On its own sheet a pixel works out
its run's cell, angle, phase and screen shown as onItsSheet does, from the press's rows (or, with
its own screens, one vec4 an ink of extras); a run with its own registration, or its own screens
on the press's sheet, has its five rows an ink as extras, made as before. Past what the block holds
(336 runs at 2 inks, 331 at 5, fewer with extras) the same layout is read from the runs texture: a
second program, made in idle time while the runs fit, so crossing over waits for nothing (a test:
330 → 347 runs mid-session, no program waited for, 0 bytes of the card above changed). Pictures:
the app's 24 scenes without own sheets as rf-d, byte for byte; the 12 with them differ in 4 to
1,210 of 2.46 million pixels, by 1 but for 0 to 2 a scene (at most 52: a dot's edge at the step
where it meets the hole, rounded the other way). The #184 tests pass at their thresholds. Mac
read-back, print on − off: shipped deck +0.14 ± 0.04 (rf-c2 +0.17 to +0.19), made deck +0.22 ±
0.04 (rf-d +0.36); worked out against read from the block −0.07, the block against the texture
−0.10. The switches kept: `_printRows`, `_printBlock` (off: the texture), `_printSheet` (off: an
own sheet's rows read as place.js makes them), `_printClip`, `_printTable`.

(d) screens (ba42d8f to 7012274, engine `rf-d`): a run's `screens` per drum; where the runs on
screen use more than one kind on a drum the print chooses per pixel by the run's code (kept with
its invert flag in its rows), else every source is as before (80 configurations without runs, 128
with). A combination the print hasn't compiled is built in idle time (on the GPU's own thread where
the browser has KHR_parallel_shader_compile) with the press's screens standing in, and the
artwork's `stats.pending` is true meanwhile. #192 as there: bayer 0, its own screens 0 (the press's
49), its neighbour 0, changed 55, overlapping 0 and 0, no rows made; the stand-in 0, then its own
after 6 frames. The app's fixed scenes: rf-d = rf-c2 (no shipped value has screens).

A made deck without changing the app: the recorder's `?deck=made` rewrites the deck file the app
fetches, in the page: every third value the deck's, the others in one of two ink sets with two
screen kind combinations (up to 2, 3 and 2 kinds on drums 0, 1 and 2). Mac, its recording, print on
− off +0.36 ± 0.04 ms, against +0.17 ± 0.03 for the shipped deck.


A held measure (the recorder's `?hold=8.8,13.5,17&holdfor=30`): the played session stops at each
point with the app's clock standing still, so the scene does (the landing's fade at 8.8 s, zoomed in
at 13.5 s, a card in hand at the usual zoom at 17 s); the artwork is drawn every frame as when a card
moves, the GPU is waited for in every frame, and the switch is set per block of 8 frames, on off
off on (the first 2 frames of a block and the first 2 blocks dropped). Blocks 2j and 2j + 1 are
paired: on − off of a frame's script and GPU waits one after the other, so a part's cost, not the
share of it a frame that overlaps them shows. Mac, the A/A (`ab=same`) with 30 s holds: 0.05 ±
0.33, 0.02 ± 0.25, −0.03 ± 0.31 ms (95%) for the whole frame, the print's GPU wait 0.06 ± 0.15,
0.00 ± 0.08, 0.07 ± 0.14; the Mac's held frames carry a slow noise (one frame's work correlates
0.6 with the next's) that pairs of 8-frame blocks only partly cancel. `_printFold` (off): an own
sheet's rows folded on the CPU into two vec4s an ink, between reading place.js's five and working
them out per pixel; the split's plans are `rf-h-*`.

The print by run (`_printDraws`, engine `rf-i`): the iPhone's held split put the print's run work
at 3.7 ms, 2.5 of it the own sheet's rows worked out per pixel and 1.0 the clip, while reading the
same rows folded cost 0.6 more: per-pixel run data, not the arithmetic. So no run data per pixel:
after pass 2 a depth step writes each pixel's run into the plates' depth buffer (the press's run
everywhere at its depth, then each run's box, where the marks plate says the pixel is that run's,
at its own depth), and the print draws each run's box with the depth test EQUAL, the run's values
uniform in its draw (two ranges of one uniform buffer: its Draw block, with its box, depth, number
and its clip's edges, and its Runs block as one run's, its info and rows, an own sheet's folded on
the CPU; every read at a fixed place), its screen kinds compiled in (a made deck's three kind sets
are three programs). Each pixel is printed once, by the run the marks plate gives
it; the plates are unchanged. Pass 1's paper depths would not do: a placement's papers sit at
different depths (the settled paper, the others behind it), and the corner band writing depth
would cut pass 2's shapes in the band. It needs the plates and the print the same size (the app's
are: 786 × 1390); otherwise, and until its programs are made, the print reads per pixel as before.
The clip reads the marks plate only within reach of an edge: its papers' and their clips', and
those of cards over it within 48 px (rounded rects, at most 12; more read everywhere), the reach
being the turn about the sheet's centre at its farthest, the shift, the wander and 3 px. In the
app's scenes about half the runs read only near their edges; the rest are deep in the deck and
pile, under more than 12 edges, with few pixels showing. On the Mac, held, the print by run against
the per-pixel print is within ±0.2 ms either way (not a guide to the phone).

Checked on the Mac: every pixel printed once, by its run (a read-back count: a pile of five runs
with the press's misregistration and every effect, and 638 runs); the near-edge clip against
reading everywhere, 0 px in every repeatable scene; against the per-pixel print, the shipped deck
2 to 1,209 px differ a scene, at most 8 by more than 1 (single pixels at a screen's threshold, up
to 99), the made deck at most 116 by more than 1, nearly all by 2 or 3 (one scene's most 11;
single pixels at a threshold up to 155); without runs and with the draws off, byte for byte as
rf-e (scene 0 of the bench isn't repeatable: its type sets differently from load to load).

## 11. Where it stands (2026-12-15)

The budget is not met. On the iPhone (an iPhone 15, held at the usual zoom, the app's run features
on, engine rf-i), the run features cost a frame about +4.9 ms: the print's GPU wait +3.5, the
script +0.9 (the artwork's +0.4, the print's +0.5) and the GPU work left from before +0.2. The
budget is 1.5 for all of it.

The print's +3.5 to +3.9 is the same at every zoom (the fade at 0.2 to 0.39, zoomed in at 1.25, the
usual 0.36): the print's wait goes from about 6 ms to about 9.7, while the artwork's is unchanged
(so not the GPU's clock). Ruled out on the phone, each by a held A/B:
- the plates made with runs (the press's print over them takes all of it back);
- per-pixel run data (the print by run, every run's values uniform in its draw, costs the same as
  the print reading each pixel's run: −0.23);
- the runs' values (each run's own rows against the press's for every run, the same program: 0);
- where the clip reads (near the edges only against everywhere: −0.09).
The print twice in a frame: the second print with runs costs about 7 of the first's 9.7 at an even
GPU clock (the GPU clocks up under the extra work; corrected by the artwork's wait, assuming the
print speeds up with the clock as the artwork does), so most of it comes with each print, not once
a frame.

The Mac (M5 Pro) doesn't show it: the same switches cost the print +11 to 13% there, the phone
+65 to 90%. One explanation fits every phone result so far (unverified): Apple's GPUs from the A17
Pro and M3 on hand a program its registers as it runs, the A16 sets them aside for the program's
worst path on every pixel, so a larger program runs fewer pixels at once whatever path a pixel
takes. It doesn't explain why the print by run, whose program is the print without runs' but for
the clip and six lines, costs as much as the per-pixel print with its own sheet's rows.

Queued for the phone (each a held A/B on one engine, rf-l, which is rf-i plus probes, all off
unless flipped): every run drawn with the print without runs' program; the clip; the print as one
flat colour; the print twice with the run features off; bands. Written, for the batch after: the
runs program drawn once over the whole target with no depth step (the cost of the draws by run and
the depth step themselves); a profile of the script on the phone with runs on and off; each GL
state read timed on the phone. Guesses and the rule each is read by are in the runs-loop ledger
(`.devdata`, not in the repo).

Bands (`_printBands`, off; 54256e0): each run printed by a program without the clip, and where a
band step finds a pixel near one of its edges (written at the run's band depth, the other half of
clip space), by one with it. On the Mac its print is the current one's to within 1 in 0 to 3 bytes,
with 16 more draws and about 190 more GL calls at the usual zoom. It is kept only if the phone shows
it saves time with the script included, and is dropped if the clip turns out to cost 0.5 ms or less.

The script's +0.9: the print by run's own share is about +0.4 (the per-pixel print's +0.1); the Mac
puts most of that in two synchronous state reads (the depth write mask and function) the print
makes so it can put them back. On the Mac, Chrome answers each depth or blend state read in about
0.3 ms just after the artwork's draw and about 0.05 straight after; what Safari on the phone does
is one of the queued measurements. If those reads are expensive there, the print sets the depth
state without reading it.

## 12. What the phone showed, and what changed (2026-12-15, morning)

Each a held A/B on the iPhone inside one recording, at the fade (8.8 s), zoomed in (13.5 s) and the
usual zoom (17 s), the app's run features on; the JavaScript speed reading in its band. Figures at
the usual zoom unless said.

**Where the print's +3.5 was.** Not the draws by run or the depth step: printing every run with the
print without runs' program (the same draws, depth step and bindings) takes the print back to 6.3
ms, the run features off's 6.2, so all of +3.5 is the runs program's code. Not the clip's reads
either: run 0's program over the whole target (the press, which never takes the clip's branch)
still prints in 9.3. It is the clip's code being there: the runs programs without it print in 6.5
(+3.2 of the 3.5 is the clip's). The likeliest reading (not told apart here): the twelve edge tests,
unrolled, either raise the registers every pixel reserves or, reading the whole Draw block (104
floats beside two Anchors and the Runs block), push the program's uniforms past what the GPU
preloads. Printed as one flat colour, the print takes 2.1 ms: its shading is ~4.2 without runs and
was ~7.7 with them.

**Bands** (fa8d1d5, default): each run printed without the clip, and with it only where the band
step finds a pixel near one of its edges: the print's wait −2.7 / −2.5 / −2.6 ms, the frame −2.9 /
−2.6 / −3.1. **Rings** (dd3b42f, default): the band step drawn as geometry, strips along each known
edge and squares at its corners, with the depth step's own fragment, in place of testing every
pixel of a run's box: −0.17 / −0.61 / −0.29 more. Both leave the picture as it was (0 bytes on the
Mac's GPU at three moments).

**The print's script.** A profile on the phone (runs on against off) put +0.42 ms a print in
drumroll's own code. Read and tried in JavaScriptCore on the Mac: each program was looked up by its
vertex and fragment shaders joined into a new string (the fragment ~30 KB), which the engine hashes
and compares in full every time, ~40 times a print, and the draws were sorted by their sources'
text. Programs are now found by vertex shader, then fragment shader as made, and the draws grouped
by an id (a7fdd0f): the print's script −0.76 / −0.17 / −0.49 ms on the shipped deck, −0.62 / −0.14
/ −0.42 on the made deck; the same programs and picture.

**The state reads** (Safari on the phone): the first read that goes to the GPU process after a
draw waits for it to take the draw's commands, ~0.5 ms; reads after that are free; the program and
texture bindings and the pixel store are kept on the page's side. `preserving()` pays that wait
once a print, in the app's frames (the recorder's own read-back hides it in its numbers). It is a
cost fresh.5 has too, noted for the owner, not changed.

**Where it stands.** rf-m (bands) read the whole set at +2.19 / +1.65 / +2.19 ms a frame (made deck
+2.6 / +2.25 / +2.6); keys and rings since take about 0.9 off at the usual zoom by their own A/Bs.
The whole set on rf-p (both in) is the next phone reading, then the whole-set test (§6). Left with
runs at the usual zoom: the print's wait ~+0.7 (the lean program's extras ~0.25, the depth step and
draws ~0.1 to 0.4, the band step and draws ~0.2), the artwork's script ~+0.3 to +0.45 (part timing
added to the frame builder to find it), the print's script ~+0.2 to +0.3 in small pieces.

## 13. The print's run cost taken apart, and what changed (2026-12-15, later)

Each a held A/B on the iPhone inside one recording (8.8 s the fade, 13.5 s zoomed in, 17 s the
usual zoom), the app's run features on, the JavaScript reading in its band; the recorder now also
compares each switch's pictures on the phone's own GPU after the recording (on, off and on again at
six zooms). From 06:56 to 08:35 UTC and again in places after, the phone read 0.8 to 1.1 ns (its
script quicker, the recorder's read-back waiting instead of the print's state reads, the GPU ~10%
quicker): those runs were put back, and only their pictures counted.

**The whole set on rf-r2** (bands, rings, keys): the frame +1.54 / +1.02 / +1.40 ms on the shipped
deck, +1.79 / +1.26 / +1.94 on the made deck. At 17 s the print's GPU wait is +0.86 of it.

**Where the print's +0.86 is** (each a probe, the picture allowed to differ):
- the draws by run with their depth step, bands and rings, against run 0's program drawn once:
  +0.52; of that, the clip's bands and rings +0.39 (and +0.1 of script);
- the lean program against the print without runs' program in the same draws: +0.20 (+0.45 zoomed
  in); of that, reading the marks plate by texelFetch with its size (to get the run and the pin in
  one read) against texture() for the pin: +0.14 (+0.23 zoomed in). The runs' table atlas: 0.

**Changed:**
- The print by run reads the pin by texture(), as the print without runs does (the run is the
  draw's): the print's wait −0.17 / −0.23 / −0.14 ms (3f6eb72).
- A uniform is sent only when its program doesn't hold that value already: the made deck's print
  script −0.20 / −0.25 / −0.20 ms, the shipped deck's −0.10 / −0.04 / −0.02 (79f59a4). The print by
  run makes 309 GL calls a print instead of 525 (1,089 → 439 on the made deck).
- The frame builder's numbering in one pass over its items (a4eeab3): 47 → 37 µs on the Mac.

**Tried and left off** (0 bytes on the phone; the switches stay for the bench):
- `_printInvalidate`: telling the GPU before the print that the target's and depth's contents
  aren't needed. The GPU saved −0.14 at 17 s, but Safari made the page wait for the GPU process:
  the print's script +3.2 to +4.1 ms.
- `_printDepthOnce`: the depth step as one draw writing each pixel's run depth from the marks: no
  saving (+0.16 / +0.07 / +0.02).
Rings were checked on the phone's GPU: 0 bytes at six zooms; −0.24 / −0.62 / −0.46 ms again.

**The clip, for the owner.** It keeps a card's misregistered ink off a neighbouring card's paper.
In the app's session it changes no pixel at 9 of 10 moments; zoomed in (13.5 s) it changes 6
pixels where a card's edge crosses another card's strokes (picture in the runs-loop folder). It
costs the app's frames about 0.5 ms (0.39 of the print's GPU wait and 0.1 of script). Whether runs
that share the press's registration may print without it is a look decision.

**The scripts.** The artwork's run work on the phone is the numbering, ~50 µs a frame; its draw
takes 2.44 ms with runs on the made deck against 2.40 without. The held A/Bs show the artwork's
script up +0.2 to +0.44 at 17 s on the shipped deck, which its timed parts don't explain; a valid
profile of the shipped deck with runs on is still to come.

**The whole-set test** (§6's rule, c068689; engine rf-t: everything above kept, the clip kept;
the guess, +1.15 (+0.8 to +1.5), written before it ran). Three valid pairs of the drag session
with the app's run features on, the switch flipped every second (a fourth pair's runs read
outside the speed band): on − off **+0.15 ms a frame (95%: −0.04 to +0.35)** over 77 seconds of
frames that move cards; the upper end is under 1.5, so it **passes**. The made deck's pair
(guidance): +0.16 (−0.33 to +0.66). The guess missed, low by a lot: the test measures the time
between the frames a user sees, where the GPU's work runs beside the script and the display's 60
Hz, while the held readings add the work up with the GPU waited for. Those still put the run
features' work at about +1.2 ms a frame on the shipped deck and +1.6 on the made deck at the usual
zoom: the frames hide most of it now, with less room left for whatever comes next.
