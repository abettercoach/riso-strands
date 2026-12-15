"""Best match: the inverse of the colour model, as a table from sRGB to ink amounts (reference).

The forward model is gen.py's: Neugebauer primaries from the measured inks (paper, trapping, print
order), mixed with Demichel weights and Yule–Nielsen n = 1.6. The inverse is a table on a 33-point
sRGB grid, built per ink set and paper by constrained least squares (`build`):

- the colour difference is CIELAB's Euclidean one (ΔE76), through a robust loss (Cauchy, scale
  ROBUST): least squares near the colour, flattening far from it, so out of gamut the neighbour term
  decides between near-equal answers instead of the colour flipping them;
- amounts stay in 0–1 and their sum under a total ink limit;
- coarse to fine (3, 5, 9, 17, 33 points a side): the coarsest grid point by point from several
  starts, each finer one started from the coarser one interpolated with a penalty toward it, then
  REFINE passes pulling each point toward its six neighbours' mean.

Targets are media-relative: an sRGB colour is multiplied by the paper's linear RGB, so white is the
paper and prints no ink. The solver is a projected Levenberg–Marquardt in plain loops over inks, so
it ports line for line to JS (`solve`).

Run with `just fixtures`: writes packages/drumroll/test/fixtures/best-match.json.
"""

import json
from pathlib import Path

import numpy as np

import gen

YN = 1.6
GRID = 33
LIMIT = 2.5  # total ink limit (a sum of amounts); the default is the owner's
LAMBDA = 10.0  # neighbour penalty, in ΔE76² per amount² per neighbour
ROBUST = 2.0  # the colour loss's scale, in ΔE76: c² log(1 + ΔE²/c²)
REFINE = 2  # neighbour passes per grid
TIE = 1e-3  # Σ TIE·(k + 1)·a_k²: less ink, earlier drums first, so equal answers resolve one way
ITERS = 40  # most solver iterations a point
TOL = 1e-6  # a point is done when no amount moves more than this
PAPER = [245, 240, 228]  # riso-strands' default paper, "natural"

# Linear sRGB → XYZ, the inverse of the shipped matrix, rounded once (stored in the fixtures).
MINV = np.array([[round(float(x), 7) for x in row] for row in np.linalg.inv(gen.MX)])
WHITE = MINV.sum(1)  # Lab's white: sRGB (1, 1, 1)
E3 = (6 / 29) ** 3
K3 = 1 / (3 * (6 / 29) ** 2)

INK_SETS = {  # name: inks, in print order (first printed first)
    "black": ["black"],
    "pink-blue": ["fluorescentPink", "blue"],
    "yellow-pink-blue": ["yellow", "fluorescentPink", "blue"],
    "five": ["yellow", "fluorescentPink", "teal", "blue", "black"],
    "five-black": ["black"] * 5,
}


# ---------- the forward model, with its derivative ----------
def ink_set(inks, paper=PAPER, density=None, order=None):
    """Q: the primaries (rounded to float32, as the JS model stores them) to the power 1/n."""
    n = len(inks)
    density = density or [1] * n
    order = order or list(range(n))
    P = np.array(gen.primaries(inks, density, order, paper), dtype=np.float32).astype(float)
    bits = np.array([[(m >> k) & 1 for k in range(n)] for m in range(1 << n)], bool)
    return {"inks": inks, "P": P, "Q": P ** (1 / YN), "bits": bits}


def lab_f(t):
    return np.where(t > E3, np.cbrt(np.maximum(t, E3)), t * K3 + 4 / 29)


def lab_df(t):
    return np.where(t > E3, 1 / (3 * np.cbrt(np.maximum(t, E3)) ** 2), K3)


def linear_to_lab(rgb):
    t = (rgb @ MINV.T) / WHITE
    f = lab_f(t)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def forward(a, s, jac=True):
    """a: B × N amounts. Returns Lab (B × 3), linear RGB, and the Jacobian dLab/da (B × 3 × N)."""
    bits = s["bits"]
    F = np.where(bits[None], a[:, None, :], 1 - a[:, None, :])  # B × 2^N × N
    w = F.prod(2)  # Demichel weights
    S = np.maximum(w @ s["Q"], 1e-12)
    rgb = S**YN
    t = (rgb @ MINV.T) / WHITE
    f = lab_f(t)
    lab = np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]), 200 * (f[:, 1] - f[:, 2])], -1)
    if not jac:
        return lab, rgb, None
    n = a.shape[1]
    dw = np.empty(F.shape)
    for k in range(n):  # dw_m/da_k: the product without factor k, signed
        G = F.copy()
        G[:, :, k] = np.where(bits[:, k], 1.0, -1.0)
        dw[:, :, k] = G.prod(2)
    dS = np.einsum("bmk,mc->bck", dw, s["Q"])
    drgb = YN * (S ** (YN - 1))[:, :, None] * dS
    dt = np.einsum("ij,bjk->bik", MINV, drgb) / WHITE[None, :, None]
    df = lab_df(t)[:, :, None] * dt
    J = np.stack([116 * df[:, 1], 500 * (df[:, 0] - df[:, 1]), 200 * (df[:, 1] - df[:, 2])], 1)
    return lab, rgb, J


# ---------- the solver ----------
def project(x, limit):
    """The closest point with amounts in 0–1 and their sum ≤ limit: clip(x − τ) with τ ≥ 0 found by
    bisection (a fixed 40 halvings, so JS gets the same τ)."""
    y = np.clip(x, 0, 1)
    over = y.sum(1) > limit
    if not over.any():
        return y
    lo = np.zeros(len(x))
    hi = x.max(1)
    for _ in range(40):
        tau = (lo + hi) / 2
        big = np.clip(x - tau[:, None], 0, 1).sum(1) > limit
        lo = np.where(big, tau, lo)
        hi = np.where(big, hi, tau)
    return np.where(over[:, None], np.clip(x - hi[:, None], 0, 1), y)


def cholesky_solve(H, g):
    """Solve H x = g for symmetric positive definite N × N H, batched (plain loops, as JS will)."""
    B, n = g.shape
    L = np.zeros_like(H)
    for j in range(n):
        d = H[:, j, j] - (L[:, j, :j] ** 2).sum(1)
        L[:, j, j] = np.sqrt(np.maximum(d, 1e-300))
        for i in range(j + 1, n):
            L[:, i, j] = (H[:, i, j] - (L[:, i, :j] * L[:, j, :j]).sum(1)) / L[:, j, j]
    y = np.zeros_like(g)
    for i in range(n):
        y[:, i] = (g[:, i] - (L[:, i, :i] * y[:, :i]).sum(1)) / L[:, i, i]
    x = np.zeros_like(g)
    for i in reversed(range(n)):
        x[:, i] = (y[:, i] - (L[:, i + 1 :, i] * x[:, i + 1 :]).sum(1)) / L[:, i, i]
    return x


def solve(target, a0, s, limit=LIMIT, pen=None, anchor=None, c=ROBUST, iters=ITERS):
    """Projected Levenberg–Marquardt. Minimises ρ(|Lab(a) − target|²) + pen·|a − anchor|² over amounts
    in 0–1 with sum ≤ limit, from a0, plus Σ tie_k a_k²; ρ is c² log(1 + q/c²) (plain least squares when c is 0), its
    Gauss–Newton form weighting J and r by ρ'. An amount at a bound whose gradient points out of the box is held
    (an active set), the damped Gauss–Newton step is projected, and a step that doesn't lower the
    cost is refused and the damping raised. Returns amounts and the iterations each point took."""
    B, n = a0.shape
    a = project(a0, limit)
    pen = np.zeros(B) if pen is None else pen
    anchor = a if anchor is None else anchor
    lab, _, J = forward(a, s)
    r = lab - target
    tie = TIE * (1 + np.arange(n))  # cost Σ tie_k a_k²
    rho = (lambda q: q) if not c else (lambda q: c * c * np.log1p(q / (c * c)))  # noqa: E731
    cost = rho((r**2).sum(1)) + pen * ((a - anchor) ** 2).sum(1) + (tie * a**2).sum(1)
    mu = np.full(B, 1.0)
    done = np.zeros(B, bool)
    took = np.full(B, iters)
    eye = np.eye(n)[None]
    for it in range(iters):
        w = np.ones(B) if not c else 1 / (1 + (r**2).sum(1) / (c * c))
        g = w[:, None] * np.einsum("bik,bi->bk", J, r) + pen[:, None] * (a - anchor) + tie * a
        H = w[:, None, None] * np.einsum("bik,bil->bkl", J, J) + pen[:, None, None] * eye + tie * eye
        held = ((a <= 0) & (g > 0)) | ((a >= 1) & (g < 0))
        g = np.where(held, 0, g)
        H = np.where(held[:, :, None] | held[:, None, :], 0, H) + held[:, :, None] * eye
        step = -cholesky_solve(H + mu[:, None, None] * eye, g)
        a2 = project(a + step, limit)
        lab2, _, J2 = forward(a2, s)
        r2 = lab2 - target
        cost2 = rho((r2**2).sum(1)) + pen * ((a2 - anchor) ** 2).sum(1) + (tie * a2**2).sum(1)
        ok = (cost2 < cost) & ~done
        moved = np.abs(a2 - a).max(1)
        a = np.where(ok[:, None], a2, a)
        r = np.where(ok[:, None], r2, r)
        J = np.where(ok[:, None, None], J2, J)
        cost = np.where(ok, cost2, cost)
        mu = np.where(ok, mu * 0.3, mu * 10)
        # Done: an accepted step that moved less than TOL, or damping so high no step can help.
        fin = ~done & ((ok & (moved < TOL)) | (mu > 1e10))
        took = np.where(fin, it + 1, took)
        done |= fin
        if done.all():
            break
    return a, took


# ---------- the table ----------
def grid_targets(paper=PAPER, grid=GRID):
    v = np.arange(grid) / (grid - 1) * 255
    lin = gen.srgb8_to_linear(v)
    r, g, b = np.meshgrid(lin, lin, lin, indexing="ij")
    rgb = np.stack([r, g, b], -1).reshape(-1, 3) * gen.srgb8_to_linear(paper)
    return linear_to_lab(rgb)


def neighbours(grid):
    idx = np.arange(grid**3).reshape(grid, grid, grid)
    pairs = []
    for ax in range(3):
        a = np.moveaxis(idx, ax, 0)
        pairs.append(np.stack([a[:-1].ravel(), a[1:].ravel()], 1))
    return np.concatenate(pairs)


def build_independent(target, s, limit=LIMIT):
    """No neighbour term: each point from several starts, the lowest colour error kept."""
    n = len(s["inks"])
    B = len(target)
    starts = [np.zeros(n), np.full(n, 0.5)] + [np.eye(n)[k] for k in range(n)]
    best, best_cost, iters = None, None, np.zeros(B)
    for st in starts:
        a, took = solve(target, np.tile(st, (B, 1)), s, limit, c=0)
        c = ((forward(a, s, False)[0] - target) ** 2).sum(1)
        if best is None:
            best, best_cost = a, c
        else:
            # Only a gain of 0.01 ΔE76 counts: ties (identical drums) keep the earlier start.
            better = np.sqrt(c) < np.sqrt(best_cost) - 0.01
            best = np.where(better[:, None], a, best)
            best_cost = np.where(better, c, best_cost)
        iters += took
    return best, iters


def grid_index(grid):
    ijk = np.stack(np.meshgrid(*[np.arange(grid)] * 3, indexing="ij"), -1).reshape(-1, 3)
    return ijk, lambda q: (q[:, 0] * grid + q[:, 1]) * grid + q[:, 2]


def relax(A, target, s, limit, lam, grid, passes, c=ROBUST):
    """Jacobi passes: each point re-solved from where it is with lam·k·|a − m|² added, m the mean of
    its k neighbours (as they were before the pass)."""
    ijk, flat = grid_index(grid)
    iters = np.zeros(len(A))
    for _ in range(passes):
        acc, cnt = np.zeros_like(A), np.zeros(len(A))
        for ax in range(3):
            for d in (-1, 1):
                q = ijk.copy()
                q[:, ax] += d
                has = (q[:, ax] >= 0) & (q[:, ax] < grid)
                acc[has] += A[flat(q[has])]
                cnt += has
        mean = acc / cnt[:, None]
        A, took = solve(target, A, s, limit, lam * cnt, mean, c)
        iters += took
    return A, iters


def build_sweep(target, s, limit=LIMIT, lam=0.0, grid=GRID, c=0.0):
    """For comparison: a sweep from white. Layer d holds the points d grid steps from white, each
    started from the mean of its solved neighbours one step lighter, with lam·k·|a − that mean|²."""
    n = len(s["inks"])
    ijk, flat = grid_index(grid)
    depth = 3 * (grid - 1) - ijk.sum(1)
    A = np.zeros((grid**3, n))
    iters = np.zeros(grid**3)
    for d in range(depth.max() + 1):
        pts = np.nonzero(depth == d)[0]
        acc, cnt = np.zeros((len(pts), n)), np.zeros(len(pts))
        for ax in range(3):
            q = ijk[pts].copy()
            q[:, ax] += 1
            has = q[:, ax] < grid
            acc[has] += A[flat(q[has])]
            cnt += has
        mean = np.where(cnt[:, None] > 0, acc / np.maximum(cnt, 1)[:, None], 0)
        A[pts], iters[pts] = solve(target[pts], mean, s, limit, lam * cnt, mean, c)
    return A, iters


def upsample(A, g):
    """A table on a g-point grid to a (2g − 1)-point one, by linear interpolation along each axis."""
    T = A.reshape(g, g, g, -1)
    for ax in range(3):
        T = np.moveaxis(T, ax, 0)
        U = np.empty((2 * g - 1,) + T.shape[1:])
        U[0::2] = T
        U[1::2] = (T[:-1] + T[1:]) / 2
        T = np.moveaxis(U, 0, ax)
    return T.reshape(-1, A.shape[1])


def build_pyramid(paper, s, limit=LIMIT, lam=LAMBDA, refine=REFINE, c=ROBUST, grid=GRID, coarse=3):
    """Coarse to fine. Returns the table and the mean solver iterations per point of the last grid
    (all grids' iterations counted)."""
    g = coarse
    A, iters = build_independent(grid_targets(paper, g), s, limit)
    total = iters.sum()
    while g < grid:
        A0 = upsample(A, g)
        g = 2 * g - 1
        target = grid_targets(paper, g)
        A, took = solve(target, A0, s, limit, np.full(len(A0), float(lam)), A0, c)
        A, more = relax(A, target, s, limit, lam, g, refine, c)
        total += took.sum() + more.sum()
    return A, total / grid**3


def build(inks, paper=PAPER, limit=LIMIT, grid=GRID):
    """The table: grid³ × N amounts, r slowest, b fastest."""
    return build_pyramid(paper, ink_set(inks, paper), limit, grid=grid)[0]


# ---------- measures ----------
def de2000(a, b):
    return np.asarray(gen.colour.delta_E(a, b, method="CIE 2000"))


def jumps(A, pairs, mask=None):
    j = np.abs(A[pairs[:, 0]] - A[pairs[:, 1]]).max(1)
    if mask is not None:
        j = j[mask[pairs[:, 0]] & mask[pairs[:, 1]]]
    return {"max": float(j.max()) if len(j) else 0.0, "over0.2": float((j > 0.2).mean()) if len(j) else 0.0}


# ---------- fixtures ----------
FIXTURE_GRID = 9
FIXTURE_SETS = ["black", "pink-blue", "yellow-pink-blue", "five", "five-black"]
FIXTURE_SAMPLE = 40  # points per set with their printed colour


def fixtures():
    """Per ink set: the whole table on a 9-point grid (JS can build it in a test and compare every
    point), and the predicted colour at a sample of its points. The stability check re-solves with the primaries
    moved by 1e-6 (more than float32 rounding) and records how far any amount moved: the tolerance a
    port can be held to."""
    out = {
        "_": "Generated by tools/color-data/best_match.py (colour-science %s). Don't edit." % gen.colour.__version__,
        "yn": YN,
        "limit": LIMIT,
        "lambda": LAMBDA,
        "robust": ROBUST,
        "refine": REFINE,
        "tie": TIE,
        "iters": ITERS,
        "tol": TOL,
        "paper": PAPER,
        "grid": FIXTURE_GRID,
        "xyzFromLinear": [list(r) for r in MINV],
        "sets": [],
    }
    rnd = lambda a, d: [round(float(x), d) for x in a]  # noqa: E731
    for name in FIXTURE_SETS:
        inks = INK_SETS[name]
        s = ink_set(inks)
        target = grid_targets(PAPER, FIXTURE_GRID)
        A, _ = build_pyramid(PAPER, s, grid=FIXTURE_GRID)
        s2 = dict(s, Q=(s["P"] * (1 + 1e-6)) ** (1 / YN))
        A2, _ = build_pyramid(PAPER, s2, grid=FIXTURE_GRID)
        moved = float(np.abs(A - A2).max())
        A = np.round(A, 5)  # what the fixture holds; the colours below are computed from it
        pick = np.sort(np.random.default_rng(7).choice(len(A), FIXTURE_SAMPLE, replace=False))
        pick[-1] = len(A) - 1  # white
        lab, rgb, _ = forward(A[pick], s, False)
        out["sets"].append(
            {
                "name": name,
                "inks": inks,
                "primaries": [rnd(p, 9) for p in s["P"]],
                "moved": moved,
                "amounts": [rnd(a, 5) for a in A],
                "sample": [int(i) for i in pick],
                "linearRGB": [rnd(c, 6) for c in rgb],
                "lab": [rnd(c, 4) for c in lab],
                "dE2000": rnd(de2000(lab, target[pick]), 4),
            }
        )
    return out


def write_fixtures(path):
    fx = fixtures()
    again = fixtures()
    assert json.dumps(fx) == json.dumps(again), "best match: two builds differ"
    for st in fx["sets"]:
        assert st["moved"] < 1e-3, f"best match {st['name']}: unstable, an amount moved {st['moved']}"
    Path(path).write_text(json.dumps(fx) + "\n")  # `just fixtures` lays it out with Biome
    print("best match: " + ", ".join(f"{st['name']} moved {st['moved']:.1e}" for st in fx["sets"]))


if __name__ == "__main__":
    write_fixtures(gen.LIB / "test" / "fixtures" / "best-match.json")
