# ADR-0022: License: the Anti-Capitalist Software License

- **Status:** Accepted, 2026-12-15
- **Deciders:** Owner
- **Issues:** #8 (license check before going public)

## Context
The library had no license: every release so far went privately to one app. Going public needs
one (AGENTS.md, rule 2). The choice was between MIT and the Anti-Capitalist Software License
(ACSL, https://anticapitalist.software/), and which way is easier to change later:
- **ACSL → MIT** only grants more. Nothing already released breaks, and old versions can be given
  MIT too.
- **MIT → ACSL** restricts only new versions: what was released under MIT stays MIT, free for
  anyone to keep using and to fork.
- **Contributions** turn this around: under ACSL, moving to MIT needs every contributor's consent
  (or an agreement that lets the owner relicense). Today the owner is the only author.

## Decision
- **riso.strands is under the ACSL v1.4**, `Copyright © 2026 Iris`, in `LICENSE` at the repo's
  root. It applies to the library, its examples, tools and docs. Every built file starts with a
  notice pointing to `LICENSE` and `NOTICE.md`, and `just pack` puts `LICENSE` in the zip.
- **Parts by others keep their own licenses**, all permissive, with their notices in
  `packages/riso-strands/NOTICE.md` and `packages/artwork/NOTICE.md`: the measured ink spectra
  (MIT, by Sven Tillack's permission, ADR-0012), riso-colors (MIT), tiny-sdf (BSD-2), HarfBuzz and
  harfbuzzjs, bidi-js, WOFF2 and Brotli, msdfgen.
- **The clean room for p5.riso stays** (rule 1). p5.riso is under the ACSL too, but copying from it
  would keep riso.strands from ever moving to MIT without its authors' consent.
- **As the copyright holder, the owner can license riso.strands separately** to anyone the ACSL
  doesn't cover.

## Decided along the way
- 2026-12-15: no contributor agreement. The library stays under the ACSL, and contributions come in
  under it, so once outside code is in, moving to MIT would need its authors' consent.

## Still open
- When the packages are published: each carries `LICENSE`, with `"license": "SEE LICENSE IN
  LICENSE"` in its `package.json` (the ACSL has no SPDX identifier).

## Consequences
- riso.strands isn't open source (the ACSL isn't OSI-approved): companies organised along capitalist
  lines may not use it, and some company policies, directories and funders take only OSI licenses.
- Individuals, non-profits, schools and worker-owned co-operatives may use, change and sell it.
- Moving to MIT later stays possible while the owner holds every contribution's copyright.
