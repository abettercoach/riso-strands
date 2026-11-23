import json, numpy as np, colour
from scipy.optimize import minimize, minimize_scalar
M=json.load(open('measured.json'))
sh=colour.SpectralShape(380,730,10)
cmfs=colour.MSDS_CMFS['CIE 1931 2 Degree Standard Observer'].copy().align(sh).values
S=colour.SDS_ILLUMINANTS['D65'].copy().align(sh).values
W=S[:,None]*cmfs; W=W/np.sum(W[:,1]); wp=W.sum(0)
Mx=colour.RGB_COLOURSPACES['sRGB'].matrix_XYZ_to_RGB
rs=0.035; Rp=np.array(M['PAPER_BLUE_FPINK_YELLOW'])
def lab_of_R(R): return colour.XYZ_to_Lab(W.T@R, colour.XYZ_to_xy(wp))
def lab_of_hex(h):
    rgb=np.array([int(h[i:i+2],16) for i in (1,3,5)])/255
    return colour.XYZ_to_Lab(colour.sRGB_to_XYZ(rgb), colour.XYZ_to_xy(wp))
dE=lambda a,b: float(colour.delta_E(a,b,method='CIE 2000'))
def film(solid,paper): return np.clip((np.array(solid)-rs)/(np.array(paper)-rs),1e-4,1)
def onpaper(T): return rs+(Rp-rs)*T
rc={c['name']:c['hex'] for c in json.load(open('source/riso-colors.json'))}
measured={'blue':('SOLID_BLUE','PAPER_BLUE_FPINK_YELLOW','Blue'),'yellow':('SOLID_YELLOW','PAPER_BLUE_FPINK_YELLOW','Yellow'),
 'red':('SOLID_RED','PAPER_RED_BLACK','Red'),'green':('SOLID_GREEN','PAPER_RED_GREEN_BLUE','Green'),'teal':('SOLID_TEAL','PAPER_FORANGE_TEAL','Teal'),'gray':('SOLID_GRAY','PAPER_BLUE_GRAY','Gray')}
print("1) density at which each measured ink matches its published color")
ds=[]
for k,(s,p,name) in measured.items():
    T=film(M[s],M[p]); tgt=lab_of_hex(rc[name])
    r=minimize_scalar(lambda d: dE(lab_of_R(onpaper(T**d)),tgt), bounds=(0.3,1.5), method='bounded')
    ds.append(r.x); print(f"   {name:8s} {rc[name]}  best density {r.x:.2f}  residual dE {r.fun:.1f}")
d0=float(np.median(ds)); print(f"   median {d0:.2f}")
json.dump({'d0':d0},open('d0.json','w'))

print("\n2) fit a smooth film spectrum to each published color")
x=(np.arange(380,731,10)-555)/175.0
sig=lambda z: 1/(1+np.exp(-z))
def T_of(c): return sig(c[0]*x*x+c[1]*x+c[2])
def fit_hex(h, d0=d0):
    tgt=lab_of_hex(h); best=None
    for c0 in ([0,0,2],[3,0,0],[-3,0,2],[0,4,0],[0,-4,0],[-6,2,1],[6,-2,-1]):
        r=minimize(lambda c: dE(lab_of_R(onpaper(T_of(c))),tgt)+1e-4*np.sum(np.square(c)), c0, method='Nelder-Mead', options={'xatol':1e-4,'fatol':1e-4,'maxiter':4000})
        if best is None or r.fun<best.fun: best=r
    Tpub=T_of(best.x); Tfilm=np.clip(Tpub**(1/d0),1e-4,1)   # film at the measured-press thickness
    return Tfilm, dE(lab_of_R(onpaper(Tpub)),tgt)

print("\n3) validation: rebuild measured inks from their published color alone, predict real overprints")
pairs=[('yellow over blue','PAPER_BLUE_FPINK_YELLOW_BLACK','SOLID_BLUE_QUAD','SOLID_YELLOW_QUAD','YELLOW_OVER_BLUE_STACK','Blue','Yellow'),
 ('green over red','PAPER_RED_GREEN_BLUE','SOLID_RED_RGB','SOLID_GREEN','GREEN_OVER_RED_STACK','Red','Green'),
 ('blue over red','PAPER_RED_GREEN_BLUE','SOLID_RED_RGB','SOLID_BLUE_RGB','BLUE_OVER_RED_STACK','Red','Blue'),
 ('blue over green','PAPER_RED_GREEN_BLUE','SOLID_GREEN','SOLID_BLUE_RGB','BLUE_OVER_GREEN_STACK','Green','Blue'),
 ('gray over blue','PAPER_BLUE_GRAY','SOLID_BLUE_ON_GRAY_SHEET','SOLID_GRAY','GRAY_OVER_BLUE_STACK','Blue','Gray')]
trap=0.7
def lab_hex_mult(hu,ho,Rpp):  # what the old sRGB multiply would give
    a=np.array([int(hu[i:i+2],16) for i in (1,3,5)])/255; b=np.array([int(ho[i:i+2],16) for i in (1,3,5)])/255
    return colour.XYZ_to_Lab(colour.sRGB_to_XYZ(a*b), colour.XYZ_to_xy(wp))
rows=[]
for name,p,u,o,s,nu,no in pairs:
    Rpp,Ru,Ro,Rs=(np.array(M[k]) for k in (p,u,o,s)); truth=lab_of_R(Rs)
    Tu,To=film(Ru,Rpp),film(Ro,Rpp)
    meas=lab_of_R(rs+(Rpp-rs)*Tu*To**trap)
    Su,_=fit_hex(rc[nu]); So,_=fit_hex(rc[no])
    syn=lab_of_R(rs+(Rpp-rs)*Su*So**trap)
    rows.append((name,dE(meas,truth),dE(syn,truth),dE(lab_hex_mult(rc[nu],rc[no],Rpp),truth)))
print(f"   {'overprint':18s} measured-ink model  published-color model  sRGB multiply")
for r in rows: print(f"   {r[0]:18s} {r[1]:10.1f} {r[2]:20.1f} {r[3]:16.1f}")
a=np.array([r[1:] for r in rows]); print(f"   {'mean':18s} {a[:,0].mean():10.1f} {a[:,1].mean():20.1f} {a[:,2].mean():16.1f}")
