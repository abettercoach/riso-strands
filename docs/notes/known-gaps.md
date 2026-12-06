# Known gaps

Things a real riso does that the library can't yet, and why. Not decisions: each one notes what
would close it.

## Tinted small type falls apart on screen
A riso master is cut at about 600 dpi. The library prints in real time at the screen's device
pixels: about 220 ppi on a 2× laptop, so roughly a third of the master's dots each way. Solid type
holds up (its edge can be cut, spike 11), but type in a tint is screened, and next to an 18 px
letter's strokes the screen's dots are coarse: the inside of the letters breaks up. A real print of
the same tinted word, at 600 dpi, holds together much better.

Closing it would mean printing finer than the screen and showing the result scaled down: about
2.7× the device pixels each way, 7× the pixels, every frame the print changes. Masters on the paper
at twice the screen's fineness were tried and set aside as too heavy (ADR-0015), so this waits for
much faster GPUs or a cheaper way to print finer than the screen.

Evidence: `spikes/11-type-atlas/small.html` (the 60% word in every column).
