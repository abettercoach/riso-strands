# ADR-0012: The ink data ships, with credit

- **Status:** Proposed
- **Deciders:** Owner
- **Issues:** #51 (ink data we can ship), #8 (license check)

## Context
The ink table has two kinds of ink:
- **Measured:** spectra from the Exploriso colour profiles, extracted from the ICC files by
  hafacc/color-separation (MIT). The profiles were Sven Tillack's graduation project (about 2016):
  one RISO MZ770, one neutral copy paper, the ink combinations printed on it. Exploriso stated no
  license for redistributing the data, so it was held back (#8), and #51 planned riso-colors as the
  default with user-loaded profiles.
- **Fitted:** films fitted to riso-colors 1.0.1's published colors (MIT, Copyright (c) 2017 Matt
  DesLauriers). Approximate.

On 2026-12-01 Sven Tillack replied to the owner's request in writing: "Redistributing them under
the MIT license is just fine." He asked for credit to **Studio Tillack Knöll, Sven Tillack**, and
optionally Exploriso; he works under the studio's name now.

## Decision
- **The measured spectra ship** in the ink table, as they do in development, under MIT.
- **Credit**, wherever the ink table ships: "Measured ink spectra: the Exploriso colour profiles by
  Studio Tillack Knöll, Sven Tillack (https://en.exploriso.info/), extracted with
  hafacc/color-separation (MIT)." With it, riso-colors' copyright and MIT notice. The package
  carries both in `NOTICE.md` (in its `files`); the README credits and the generated
  `src/color/data.js` header say the same.
- **Say what the data is:** one printer, one paper, the combinations measured. The docs don't call
  it "the" color of an ink.
- **No ICC loader for the beta.** Loading other measurements (other papers, printers, our own,
  #22) is later work, not a licensing need.

## Consequences
- #51 shrinks to this record and the notices; the beta isn't blocked on ink data.
- #8 keeps the rest: the library's own license, the clean-room check, trimming HANDOFF §14.
- Sven suggested comparing the profiles with Spectrolite's separation results to improve accuracy:
  noted on #22.
- AGENTS.md rule 2 now names the credit instead of the open question.
