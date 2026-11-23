# riso-strands

**riso.strands**: a p5.js 2.x library, built with p5.strands, that gives sketches a real-time
risograph look on the GPU. It aims to do everything p5.riso does and more: measured ink color
with print order and trapping, misregistration, paper and ink texture, physical units, 600 dpi
export, and riso parameters you can animate every frame.

**Status: M0 (Foundation).** Nothing usable yet. Spikes and ADRs are settling the architecture.
The repo is private until the license check is done.

- Agents and contributors: start with [`AGENTS.md`](AGENTS.md)
- Prototype background: [`reference/riso-handoff/HANDOFF.md`](reference/riso-handoff/HANDOFF.md)
- Roadmap: the GitHub milestones (M0 Foundation → M1 Core → M2 p5.riso parity →
  M3 Beyond p5.riso → M4 Public release)

## Credits
Inspired by [p5.riso](https://antiboredom.github.io/p5.riso/). riso.strands contains no p5.riso
code. Ink names and colors from riso-colors (MIT); measured ink spectra from Exploriso. The
licensing for both is still being checked before release.
