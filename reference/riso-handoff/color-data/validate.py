import json, numpy as np, colour
M = json.load(open('measured.json'))
wl = np.arange(380, 731, 10)
cmfs = colour.MSDS_CMFS['CIE 1931 2 Degree Standard Observer'].copy().align(colour.SpectralShape(380,730,10))
D65 = colour.SDS_ILLUMINANTS['D65'].copy().align(colour.SpectralShape(380,730,10))
xbar = cmfs.values  # (36,3)
S = D65.values
k = 1/np.sum(S*xbar[:,1])
def XYZ(R): return k*np.sum((S*np.asarray(R))[:,None]*xbar, axis=0)
wp = XYZ(np.ones(36))
def Lab(R): return colour.XYZ_to_Lab(XYZ(R), colour.XYZ_to_xy(wp))
def lin(R): return colour.XYZ_to_RGB(XYZ(R), 'sRGB', apply_cctf_encoding=False)
def srgb(R): return np.clip(colour.cctf_encoding(np.clip(lin(R),0,1)),0,1)
def lab_from_lin(rgb):
    return colour.XYZ_to_Lab(colour.RGB_to_XYZ(np.clip(rgb,0,None),'sRGB',apply_cctf_decoding=False), colour.XYZ_to_xy(wp))
dE = lambda a,b: float(colour.delta_E(a,b,method='CIE 2000'))

pairs = [  # (name, paper, under, over, stack)
 ('yellow over blue','PAPER_BLUE_FPINK_YELLOW_BLACK','SOLID_BLUE_QUAD','SOLID_YELLOW_QUAD','YELLOW_OVER_BLUE_STACK'),
 ('black over blue','PAPER_BLUE_FPINK_YELLOW_BLACK','SOLID_BLUE_QUAD','SOLID_BLACK_QUAD','BLACK_OVER_BLUE_STACK'),
 ('black over yellow','PAPER_BLUE_FPINK_YELLOW_BLACK','SOLID_YELLOW_QUAD','SOLID_BLACK_QUAD','BLACK_OVER_YELLOW_STACK'),
 ('green over red','PAPER_RED_GREEN_BLUE','SOLID_RED_RGB','SOLID_GREEN','GREEN_OVER_RED_STACK'),
 ('blue over red','PAPER_RED_GREEN_BLUE','SOLID_RED_RGB','SOLID_BLUE_RGB','BLUE_OVER_RED_STACK'),
 ('blue over green','PAPER_RED_GREEN_BLUE','SOLID_GREEN','SOLID_BLUE_RGB','BLUE_OVER_GREEN_STACK'),
 ('gray over blue','PAPER_BLUE_GRAY','SOLID_BLUE_ON_GRAY_SHEET','SOLID_GRAY','GRAY_OVER_BLUE_STACK'),
 ('gray over black','PAPER_BLACK_GRAY','SOLID_BLACK_ON_GRAY_SHEET','SOLID_GRAY_ON_BLACK_SHEET','GRAY_OVER_BLACK_STACK'),
]
def run(trap=1.0, verbose=False):
    rows=[]
    for name,p,u,o,s in pairs:
        Rp,Ru,Ro,Rs = (np.array(M[x]) for x in (p,u,o,s))
        truth = Lab(Rs)
        Tu, To = Ru/Rp, Ro/Rp
        spec = Rp*Tu*np.power(To,trap)
        # RGB multiply using the SAME measured solids, in linear light
        lp, lu, lo = lin(Rp), lin(Ru), lin(Ro)
        rgb_lin = lp*(lu/lp)*np.power(lo/lp,trap)
        # gamma-encoded multiply (what v1 shader effectively does with hex colors)
        sp, su, so = srgb(Rp), srgb(Ru), srgb(Ro)
        enc = sp*(su/sp)*(so/sp)
        enc_lab = lab_from_lin(colour.cctf_decoding(np.clip(enc,0,1)))
        rows.append((name, dE(Lab(spec),truth), dE(lab_from_lin(rgb_lin),truth), dE(enc_lab,truth)))
    if verbose:
        print(f"{'pair':20s} spectral  linRGB  sRGB-encoded   (CIEDE2000 vs measured stack)")
        for r in rows: print(f"{r[0]:20s} {r[1]:7.2f} {r[2]:7.2f} {r[3]:9.2f}")
        a=np.array([r[1:] for r in rows]); print(f"{'mean':20s} {a[:,0].mean():7.2f} {a[:,1].mean():7.2f} {a[:,2].mean():9.2f}")
    return np.mean([r[1] for r in rows])
run(1.0, True)
best=min(np.arange(0.5,1.01,0.02), key=run)
print(f"\nbest single trap exponent on top film: {best:.2f} -> mean spectral dE {run(best):.2f}")
run(best, True)

print("\n--- surface reflection model: R = rs + (Rp-rs)*Tu*To,  T = (Rsolid-rs)/(Rp-rs) ---")
def run_rs(rs, verbose=False):
    out=[]
    for name,p,u,o,s in pairs:
        Rp,Ru,Ro,Rs = (np.array(M[x]) for x in (p,u,o,s))
        Tu=np.clip((Ru-rs)/(Rp-rs),1e-4,None); To=np.clip((Ro-rs)/(Rp-rs),1e-4,None)
        pred = rs+(Rp-rs)*Tu*To
        out.append((name, dE(Lab(pred),Lab(Rs))))
    if verbose:
        for n,d in out: print(f"{n:20s} {d:6.2f}")
    return np.mean([d for _,d in out])
grid=np.arange(0,0.061,0.0025)
best=min(grid,key=run_rs); print(f"best rs={best:.4f} mean dE={run_rs(best):.2f}")
run_rs(best,True)
# colored-only set (exclude black/gray, whose published model is different)

print("\n--- joint fit: surface reflection rs + top-film transfer t ---")
def run2(rs,t,verbose=False):
    out=[]
    for name,p,u,o,s in pairs:
        Rp,Ru,Ro,Rs = (np.array(M[x]) for x in (p,u,o,s))
        Tu=np.clip((Ru-rs)/(Rp-rs),1e-4,None); To=np.clip((Ro-rs)/(Rp-rs),1e-4,None)
        out.append((name,dE(Lab(rs+(Rp-rs)*Tu*To**t),Lab(Rs))))
    if verbose:
        for n,d in out: print(f"{n:20s} {d:6.2f}")
    return np.mean([d for _,d in out])
best=min(((rs,t) for rs in np.arange(0,0.061,0.005) for t in np.arange(0.6,1.01,0.05)), key=lambda x: run2(*x))
print(f"best rs={best[0]:.3f} t={best[1]:.2f} mean dE={run2(*best):.2f}"); run2(*best,True)
# leave-one-out check for overfitting
loo=[]
for i in range(len(pairs)):
    keep=pairs[:i]+pairs[i+1:]; held=pairs[i]
    def m(x):
        global pairs; saved=pairs; pairs=keep; v=run2(*x); pairs=saved; return v
    b=min(((rs,t) for rs in np.arange(0,0.061,0.005) for t in np.arange(0.6,1.01,0.05)), key=m)
    saved=pairs; pairs=[held]; loo.append(run2(*b)); pairs=saved
print(f"leave-one-out mean dE: {np.mean(loo):.2f}")
