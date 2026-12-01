"""Generate riso.strands' ink table and the color-model test fixtures.

Run with `just fixtures` (or `uv run python gen.py` here). Writes:
- packages/riso-strands/src/color/data.js        CIE tables + ink table (generated, don't edit)
- packages/riso-strands/test/fixtures/color.json  expected values for the JS color model

This file is the Python reference for the color model (HANDOFF section 2). The JS model in
packages/riso-strands/src/color/ must agree with it; the fixtures check that.

Data (credits in packages/riso-strands/NOTICE.md, ADR-0012):
- source/measured.json: Exploriso ICC-profile spectra (Studio Tillack Knöll, Sven Tillack; MIT by
  permission) via hafacc/color-separation (MIT).
- source/fitted-inks.json: 68 inks fitted to riso-colors 1.0.1 (MIT) published colors,
  copied from the handoff's Riso Room build (reference/riso-handoff/color-data/gen_extra.py).
"""

import json
import warnings
from pathlib import Path

import numpy as np

warnings.filterwarnings("ignore", module="colour")
import colour  # noqa: E402

HERE = Path(__file__).parent
ROOT = HERE.parent.parent
LIB = ROOT / "packages" / "riso-strands"

RS = 0.035  # surface reflection (fitted, HANDOFF 2.1)
TRAP = 0.7  # transfer of an ink printed onto ink (fitted, HANDOFF 2.1)

M = json.loads((HERE / "source" / "measured.json").read_text())
FITTED = json.loads((HERE / "source" / "fitted-inks.json").read_text())
RISO_COLORS = json.loads((HERE / "source" / "riso-colors.json").read_text())

# ---------- CIE tables ----------
SHAPE = colour.SpectralShape(380, 730, 10)
CMFS = colour.MSDS_CMFS["CIE 1931 2 Degree Standard Observer"].copy().align(SHAPE).values
D65 = colour.SDS_ILLUMINANTS["D65"].copy().align(SHAPE).values
W = D65[:, None] * CMFS
W = W / np.sum(W[:, 1])  # spectrum -> XYZ, perfect white has Y = 1
WHITE_XYZ = W.sum(0)
MX = colour.RGB_COLOURSPACES["sRGB"].matrix_XYZ_to_RGB

# Round the shipped tables once, and compute the fixtures from the rounded values, so JS and
# Python start from identical numbers.
r5 = lambda a: [round(float(x), 5) for x in a]  # noqa: E731
W = np.array([r5(row) for row in W])
MX = np.array([[round(float(x), 7) for x in row] for row in MX])
WHITE_XYZ = W.sum(0)

# ---------- ink table ----------
MEASURED = {  # id: (solid, paper of the same sheet, ICC profile, fluorescent)
    "blue": ("SOLID_BLUE", "PAPER_BLUE_FPINK_YELLOW", "RISO_MZ770_BlueFPinkYellow", False),
    "yellow": ("SOLID_YELLOW", "PAPER_BLUE_FPINK_YELLOW", "RISO_MZ770_BlueFPinkYellow", False),
    "fluorescentPink": ("SOLID_FLUORESCENT_PINK", "PAPER_BLUE_FPINK_YELLOW", "RISO_MZ770_BlueFPinkYellow", True),
    "red": ("SOLID_RED", "PAPER_RED_BLACK", "RISO_MZ770_RedBlack", False),
    "black": ("SOLID_BLACK", "PAPER_RED_BLACK", "RISO_MZ770_RedBlack", False),
    "green": ("SOLID_GREEN", "PAPER_RED_GREEN_BLUE", "RISO_MZ770_RedGreenBlue", False),
    "teal": ("SOLID_TEAL", "PAPER_FORANGE_TEAL", "RISO_MZ770_FOrangeTeal", False),
    "fluorescentOrange": ("SOLID_FLUORESCENT_ORANGE", "PAPER_FORANGE_TEAL", "RISO_MZ770_FOrangeTeal", True),
    "gray": ("SOLID_GRAY", "PAPER_BLUE_GRAY", "DuploPress_MultiColor_BlueGray", False),
}
HEX = {c["name"]: c["hex"] for c in RISO_COLORS}
REFERENCE_PAPER = "PAPER_BLUE_FPINK_YELLOW"


def ink_table():
    inks = {}
    for ink_id, info in FITTED["info"].items():
        entry = {"name": info["name"], "hex": info["hex"], "measured": info["measured"]}
        if info["measured"]:
            solid, paper, profile, fluo = MEASURED[ink_id]
            entry.update(
                fluorescent=fluo,
                solid=r5(M[solid]),
                paper=r5(M[paper]),
                source=f"Exploriso ICC profile {profile} (RISO MZ770"
                + (", gray: Duplo DuploPress" if ink_id == "gray" else "")
                + "), via hafacc/color-separation",
            )
        else:
            f = FITTED["inks"][ink_id]
            entry.update(
                fluorescent=f["fluorescent"],
                solid=r5(f["solid"]),
                paper=r5(f["paper"]),
                fitError=info["fitError"],
                source="Fitted to the riso-colors 1.0.1 published color (approximate)",
            )
        inks[ink_id] = entry
    return inks


INKS = ink_table()
R_PAPER = np.array(r5(M[REFERENCE_PAPER]))


# ---------- the model (reference implementation) ----------
def film(ink, rs=RS):
    solid, paper = np.array(ink["solid"]), np.array(ink["paper"])
    return (solid - rs) / (paper - rs)


def overlap_spectrum(layers, paper=R_PAPER, rs=RS, trap=TRAP):
    """layers: [(film, density)] in print order (first printed first)."""
    T = np.ones(36)
    for k, (t, d) in enumerate(layers):
        t = np.maximum(t, 1e-4) if len(layers) == 1 else np.clip(t, 1e-4, 1)
        T = T * np.power(t, d * (1 if k == 0 else trap))
    return rs + (paper - rs) * T


def linear_rgb(R):
    return np.maximum(0, MX @ (W.T @ R))


def srgb8_to_linear(v):
    v = np.asarray(v, float) / 255
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4)


def paper_gain(rgb8):
    return srgb8_to_linear(rgb8) / linear_rgb(R_PAPER)


def primaries(ink_ids, density, order, paper_rgb8, rs=RS, trap=TRAP):
    films = [film(INKS[i], rs) for i in ink_ids]
    gain = paper_gain(paper_rgb8)
    out = []
    for mask in range(1 << len(ink_ids)):
        present = [L for L in order if mask & (1 << L)]
        R = overlap_spectrum([(films[L], density[L]) for L in present], R_PAPER, rs, trap)
        out.append(np.minimum(1, linear_rgb(R) * gain))
    return out


def lab(R):
    return colour.XYZ_to_Lab(W.T @ R, colour.XYZ_to_xy(WHITE_XYZ))


def de2000(a, b):
    return float(colour.delta_E(a, b, method="CIE 2000"))


# ---------- validation against measured overprints (HANDOFF 2.1: mean dE2000 5.8) ----------
PAIRS = [  # name, paper, under, over, measured stack
    ("yellow over blue", "PAPER_BLUE_FPINK_YELLOW_BLACK", "SOLID_BLUE_QUAD", "SOLID_YELLOW_QUAD", "YELLOW_OVER_BLUE_STACK"),
    ("black over blue", "PAPER_BLUE_FPINK_YELLOW_BLACK", "SOLID_BLUE_QUAD", "SOLID_BLACK_QUAD", "BLACK_OVER_BLUE_STACK"),
    ("black over yellow", "PAPER_BLUE_FPINK_YELLOW_BLACK", "SOLID_YELLOW_QUAD", "SOLID_BLACK_QUAD", "BLACK_OVER_YELLOW_STACK"),
    ("green over red", "PAPER_RED_GREEN_BLUE", "SOLID_RED_RGB", "SOLID_GREEN", "GREEN_OVER_RED_STACK"),
    ("blue over red", "PAPER_RED_GREEN_BLUE", "SOLID_RED_RGB", "SOLID_BLUE_RGB", "BLUE_OVER_RED_STACK"),
    ("blue over green", "PAPER_RED_GREEN_BLUE", "SOLID_GREEN", "SOLID_BLUE_RGB", "BLUE_OVER_GREEN_STACK"),
    ("gray over blue", "PAPER_BLUE_GRAY", "SOLID_BLUE_ON_GRAY_SHEET", "SOLID_GRAY", "GRAY_OVER_BLUE_STACK"),
    ("gray over black", "PAPER_BLACK_GRAY", "SOLID_BLACK_ON_GRAY_SHEET", "SOLID_GRAY_ON_BLACK_SHEET", "GRAY_OVER_BLACK_STACK"),
]


def overprints():
    rows = []
    for name, p, u, o, s in PAIRS:
        Rp, Ru, Ro, Rs = (np.array(r5(M[k])) for k in (p, u, o, s))
        fu = (Ru - RS) / (Rp - RS)
        fo = (Ro - RS) / (Rp - RS)
        pred = overlap_spectrum([(fu, 1), (fo, 1)], Rp)
        rows.append(
            {
                "name": name,
                "paper": r5(Rp),
                "under": r5(Ru),
                "over": r5(Ro),
                "stack": r5(Rs),
                "predictedLab": [float(x) for x in lab(pred)],
                "measuredLab": [float(x) for x in lab(Rs)],
                "dE2000": de2000(lab(pred), lab(Rs)),
            }
        )
    return rows


# ---------- fixtures ----------
CASES = [  # inks, density, order, paper (sRGB 8-bit)
    (["fluorescentPink"], [1], [0], [242, 238, 228]),
    (["blue", "yellow"], [1, 1], [0, 1], [242, 238, 228]),
    (["blue", "yellow"], [1, 1], [1, 0], [242, 238, 228]),
    (["fluorescentPink", "blue", "yellow"], [1, 0.8, 1.2], [0, 1, 2], [255, 255, 255]),
    (["fluorescentPink", "blue", "yellow"], [1, 0.8, 1.2], [2, 0, 1], [236, 228, 210]),
    (["red", "teal", "black", "burgundy"], [1, 1, 0.6, 1], [3, 0, 1, 2], [242, 238, 228]),
    (["fluorescentOrange", "green", "gray", "aqua", "violet"], [1, 1, 1, 0.9, 1.1], [0, 1, 2, 3, 4], [242, 238, 228]),
    (["yellow", "fluorescentPink", "blue", "black", "teal", "mint"], [1] * 6, [5, 4, 3, 2, 1, 0], [250, 246, 238]),
]


def fixtures():
    lin = lambda a: [float(x) for x in a]  # noqa: E731
    swatch_cases = {}
    for ink_id in ["blue", "fluorescentPink", "burgundy"]:
        R = overlap_spectrum([(film(INKS[ink_id]), 1)])
        swatch_cases[ink_id] = {"spectrum": lin(R), "linearRGB": lin(linear_rgb(R)), "lab": lin(lab(R))}
    cases = []
    for ink_ids, density, order, paper in CASES:
        for i in ink_ids:
            assert i in INKS, i
        cases.append(
            {
                "inks": ink_ids,
                "density": density,
                "order": order,
                "paper": paper,
                "primaries": [lin(p) for p in primaries(ink_ids, density, order, paper)],
            }
        )
    rng = np.random.default_rng(7)
    de_pairs = []
    for _ in range(40):
        a = [float(rng.uniform(0, 100)), float(rng.uniform(-80, 80)), float(rng.uniform(-80, 80))]
        b = [a[0] + float(rng.normal(0, 8)), a[1] + float(rng.normal(0, 10)), a[2] + float(rng.normal(0, 10))]
        de_pairs.append({"a": a, "b": b, "dE2000": de2000(np.array(a), np.array(b))})
    rows = overprints()
    return {
        "_": "Generated by tools/color-data/gen.py (colour-science %s). Don't edit." % colour.__version__,
        "rs": RS,
        "trap": TRAP,
        "swatches": swatch_cases,
        "primaries": cases,
        "deltaE2000": de_pairs,
        "overprints": rows,
        "overprintMeanDE2000": float(np.mean([r["dE2000"] for r in rows])),
    }


def data_js():
    data = {"W": [list(row) for row in W], "M": [list(row) for row in MX], "paper": list(R_PAPER)}
    return f"""// GENERATED by tools/color-data/gen.py (colour-science {colour.__version__}). Don't edit; run `just fixtures`.
//
// CIE tables: CIE 1931 2° observer × D65 at 380–730 nm in 10 nm steps (36 bands), normalized so
// a perfect white has Y = 1, and the XYZ → linear sRGB matrix.
//
// Ink data (credits: NOTICE.md, ADR-0012):
// - Measured inks: spectrophotometer readings from the Exploriso colour profiles by Studio Tillack
//   Knöll, Sven Tillack (https://en.exploriso.info/), MIT by their permission; one RISO MZ770, one
//   copy paper. Extracted from the ICC profiles by hafacc/color-separation (MIT).
// - Fitted inks: films fitted to published colors from riso-colors 1.0.1 (MIT, Copyright (c) 2017
//   Matt DesLauriers; from stencil.wiki). Approximate.
// Each ink is stored with the paper from the sheet it was measured on: only solid / paper carries
// across sheets.

/** @type {{{{W: number[][], M: number[][], paper: number[]}}}} */
export const CIE = {json.dumps(data, separators=(",", ":"))};

/**
 * Every ink in the table, by name.
 * @typedef {{{" | ".join(json.dumps(k) for k in INKS)}}} InkName
 */

/** @type {{Record<InkName, import("./types.js").Ink>}} */
export const INKS = {json.dumps(INKS, separators=(",", ":"), ensure_ascii=False)};
"""


if __name__ == "__main__":
    (LIB / "src" / "color" / "data.js").write_text(data_js())
    (LIB / "test" / "fixtures").mkdir(parents=True, exist_ok=True)
    fx = fixtures()
    # One line per entry, so a regenerated file diffs by case, not by number.
    lines = ["{"]
    items = list(fx.items())
    for k, (key, val) in enumerate(items):
        end = "," if k < len(items) - 1 else ""
        if isinstance(val, list):
            rows = [json.dumps(v, separators=(",", ":")) for v in val]
            lines.append(f" {json.dumps(key)}: [\n  " + ",\n  ".join(rows) + f"\n ]{end}")
        elif isinstance(val, dict):
            rows = [f"{json.dumps(n)}: {json.dumps(v, separators=(',', ':'))}" for n, v in val.items()]
            lines.append(f" {json.dumps(key)}: {{\n  " + ",\n  ".join(rows) + f"\n }}{end}")
        else:
            lines.append(f" {json.dumps(key)}: {json.dumps(val)}{end}")
    lines.append("}")
    (LIB / "test" / "fixtures" / "color.json").write_text("\n".join(lines) + "\n")
    print(f"inks: {len(INKS)} ({sum(i['measured'] for i in INKS.values())} measured)")
    print(f"overprints: mean dE2000 {fx['overprintMeanDE2000']:.2f} (HANDOFF: 5.8)")
    for r in fx["overprints"]:
        print(f"  {r['name']:18s} {r['dE2000']:5.2f}")
