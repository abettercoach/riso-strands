# Riso projects (reference)

> **Reference only.** This is the Nov 17, 2026 handoff bundle from the Claude chat prototype,
> kept unedited (its `CLAUDE.md` was renamed to this file). Don't change files here: copy what a
> spike needs into `spikes/`. riso.strands is built from this. `HANDOFF.md` section 14, about the owner,
> was removed before the repo was shared; nothing here goes to the public repo (ADR-0023).


Read HANDOFF.md first. It holds everything learned while prototyping: the measured-ink color model, the p5.strands print shader and its gotchas, how Riso Room works, p5.riso parity, open design questions for riso.strands, and the licensing checklist.

- `riso-room/`: the Riso Room app (v3.1). Build with `python3 build.py` (CDN p5) or `python3 build.py p5.min.js dist/test.html` (local p5 2.4.0 for tests).
- `color-data/`: the Python scripts and data that produce the ink spectra (colour-science 0.4.7).
- `prototype-shader/`: the first standalone shader, before Riso Room.
- `tests/`: exploratory Playwright scripts from the prototype. See HANDOFF.md section 11 before reusing them.

Work in p5.js 2.x instance mode for library code, and check any p5.strands behavior against the p5 source or docs before relying on it.
