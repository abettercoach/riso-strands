# Measuring our own riso inks (plan, 2026-11-24)

**Why:** riso.strands' measured ink spectra come from Exploriso's ICC profiles, which state no
license (#8). If we measure real riso prints ourselves:
- **the data is ours**, so the license question goes away for whatever we measure
- **the model gets better** where the handoff says it's weak (HANDOFF §2.4): only ~8 two-ink pairs
  validated, one print order, one paper, no three-ink stacks, fluorescence as a guess

Notes, not decisions: choices marked **owner** are open.

## What the color model needs (and so what to measure)
| Model input | What to measure | Used for |
|---|---|---|
| Paper reflectance | Bare paper, several spots per sheet | The base everything prints on |
| Ink film | A **solid** patch of each ink, on that paper | Each ink's transmittance (the main data) |
| Trapping, surface reflection | **Two-ink solid overprints, in both print orders** | Fit `trap` and `rs`; check that order matters as modeled |
| Dot gain, Yule–Nielsen | **Tint ramps** per ink (e.g. 10, 25, 50, 75, 90%) | How tints darken on real paper |
| Validation | A few **three-ink stacks**, tint overprints | Checks the model on cases it wasn't fitted to |
| Variation | The same patches **repeated** across the sheet, and on sheets from the start, middle and end of the run | How much prints vary, so we know which errors are real |

Each measurement is a **reflectance spectrum**: how much light the print reflects at each
wavelength. Ours are 380–730 nm in 10 nm steps (36 numbers). A camera or scanner can't do this.
It takes a **spectrophotometer**.

## Instruments
| Option | Range / steps | Notes |
|---|---|---|
| **X-Rite i1Pro 3** (or i1Pro 3 Plus) | **380–730 nm, 10 nm** | The print-industry standard, and exactly our data format. Measurement conditions M0–M3 (ISO 13655), so fluorescent inks can be measured with and without UV. Scans whole strips of patches with a ruler: fast for big charts. Buy, borrow or rent; rentals are hard to find in NYC (Doddcamera sells the i1Pro 3 and offers rentals; check whether that includes it, and where). |
| **Nix Spectro 2** | **400–700 nm, 10 nm** (31 bands) | Cheaper, pocket-sized; M0/M1/M2; exports spectral data. One patch at a time: slower for big charts. Misses 380–390 and 710–730 nm (little effect on color, but our data format would need to change to 31 bands, or the ends filled in). |
| Borrowing | Same as above | Ask both studios and NYU (photo, printmaking or color labs) whether they own an i1Pro or similar. A photo lab or print shop that does color profiling may lend or rent theirs. |

**Not useful:** colorimeters (only 3 numbers, no spectrum), monitor calibrators (the i1Display
line measures screens, not paper), phone apps, scanners.

**How to measure** (whichever instrument):
- Always the **same backing** under the sheet (a stack of blank sheets of the same paper, or the
  black backing board), and write down which.
- **3 readings per patch**, moved slightly, then averaged.
- **Patches at least twice the instrument's aperture** (e.g. 15 mm or larger).
- **Fluorescent inks:** measure in **M1** (UV included) **and M2** (UV excluded) if the instrument
  can. The difference shows how much of the color is fluorescence, which our model currently
  only clamps. Other inks: M1 or M2, the same throughout, recorded.
- Note the instrument, its serial and calibration date, the condition (M0/M1/M2) and the room
  light (it shouldn't matter for a spectrophotometer, but it's free to note).

## Questions for each studio (NYU IDM, Center for Book Arts)
**Machine**
- Brand and exact model? (RISO or Duplo; e.g. IDM lists a RISO SF9450.) Single drum or two?
- Resolution (dpi), maximum paper size, print density setting and speed: what's the default,
  and can I keep them fixed for the whole session?
- Screen options for tints (dot / grain / line; screen frequency in lpi)? What's the default?

**Inks**
- Which ink drums are there right now, by RISO's names? Any custom or non-RISO inks?
- How old is each ink cartridge, roughly? Are drums shared with other users?
- What does a drum change cost (time or money)? Can I use all the colors in one session?

**Paper**
- Which stocks do you have? Can I bring my own paper? (Bringing the same paper to both studios
  makes their results comparable.)
- Can one run go onto two different papers, so the same masters cover both?

**Process and cost**
- How do I submit files? Can I send one grayscale file per ink (PDF or TIFF), screened by the
  machine as usual?
- Price per master (stencil), per copy, and per hour or membership?
- **Does a master stay on its drum when the drum is swapped out**, so I can switch back to an ink
  without making a new master? (This makes the reverse print order nearly free; see below.)
- Can I measure prints on site, right after printing (and again a day later, once dry)?

**What they already have**
- Do you have printed swatch books, color charts or overprint charts (yours or other studios')?
  May I measure them with a spectrophotometer (non-destructive, a few minutes)?
- Do you own a spectrophotometer?
- Is it okay to credit the studio by name in an open dataset? (Measurements of prints you made are
  facts and yours to publish; only collection items, like a studio's or archive's chart, need
  permission to measure.)

## Cheapest first: three phases
**Phase 0: measure what's already printed (no printing cost).**
- Center for Book Arts' collection lists a printed *Lucky Risograph color chart (2022)*. Ask
  whether it can be measured.
- Studios' own swatch books and overprint charts (Risolve-style books, `[color/shift]`-style
  overprint charts), and any of your own past riso prints with known inks and paper.
- Gets solids and some overprints, usually in one print order, often on unknown paper or
  density. Good for checking the 68 fitted inks and as validation. Not enough on its own.

**Phase 1: one test chart per studio (the main dataset).**
- One tabloid sheet (IDM's maximum) holding, for every ink the studio has:
  - paper patches
  - a solid and a tint ramp per ink
  - solid overprints for every pair of inks
  - 50% tint overprints for a few pairs
  - about 10 three-ink stacks
  - repeated control patches in each corner
- **Both print orders for every pair** come from two sets of sheets printed in opposite ink
  order. Set A gets inks 1→n, set B n→1. If masters stay on their drums between swaps, each ink
  needs **one master** and the reverse set costs only drum swaps and paper.
- **Size it:** with 7 inks that's 7 masters (14 if masters can't be kept), plus ~20 sheets per
  set and per paper. Measure 3 sheets from each set: one from the start, middle and end of the
  run.
- About 100 patches per sheet. With an i1Pro scanning strips, about an hour; with a Nix one patch
  at a time, closer to three.

**Phase 2: validation (later, small).**
- A real image printed from riso.strands' own separations, compared with what riso.strands
  predicts on screen.
- More three-ink stacks.

## What the agent builds for this (when we start)
- **A chart generator:** one grayscale file per ink (PDF or TIFF) with the patch layout, patch
  IDs, registration marks and a key, sized for the instrument's aperture and the studio's paper.
- **An import step:** the instrument's export (CSV) → JSON with full provenance (studio, machine,
  ink, paper, order, sheet, date, instrument, condition).
- **Fitting and a report**, extending `color-data/validate.py`: fit `rs`, trap (per ink if the
  data supports it), density and Yule–Nielsen n. Then a ΔE report of the model against every
  patch, per studio.

## Open questions (owner)
1. **Instrument:** buy a Nix Spectro 2, borrow or rent an i1Pro 3, or ask the studios first?
2. ~~When~~ **Decided (2026-11-24):** we measure our own; development uses the Exploriso data
   until then. Update 2026-12-01: Studio Tillack Knöll allowed redistributing the Exploriso data
   under MIT with credit (ADR-0012), so measuring is about accuracy now, not licensing.
3. **License for our measurements** once published (for example CC BY 4.0).
4. **Which inks first:** the 4–7 at IDM, or the studio with the most inks?
