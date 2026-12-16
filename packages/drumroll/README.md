# drumroll

The engine under [drumroll-p5](https://www.npmjs.com/package/drumroll-p5): risograph printing on
the GPU, without p5. It holds the ink color model (Riso's inks as spectra, and the color every
overlap prints) and the print, a WebGL2 pass that screens each separation, puts it a little out of
register and inks it onto the paper.

To print from a p5.js sketch, use drumroll-p5, which brings this package along. The overview and
the examples are in the [drumroll README](https://github.com/abettercoach/drumroll#readme), and
[how it works](https://github.com/abettercoach/drumroll/blob/main/docs/architecture.md) explains
the color model and the print.

## What's in it

- `drumroll`: the inks (`INKS`, `getInk`), the color model that works out the overlaps
  (`overprintTable`, and `deltaE2000` and the conversions it uses), and the print engine
  (`createEngine`).
- `drumroll/draw`: draws placed shapes and glyphs into every ink's plate at once
  (`createDrawing`).

They come with TypeScript declarations, but they aren't documented beyond those yet, and they can
change in any 0.x release as drumroll-p5 needs.

## License

Anti-Capitalist Software License v1.4 (`LICENSE`). The measured ink spectra and the ink names are
others' work, under the MIT license (`NOTICE.md`).
