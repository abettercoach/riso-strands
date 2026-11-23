import json, numpy as np, colour
M=json.load(open('measured.json'))
sh=colour.SpectralShape(380,730,10)
cmfs=colour.MSDS_CMFS['CIE 1931 2 Degree Standard Observer'].copy().align(sh).values
S=colour.SDS_ILLUMINANTS['D65'].copy().align(sh).values
W=(S[:,None]*cmfs); W=W/np.sum(W[:,1])          # spectrum -> XYZ (white Y=1)
Mx=colour.RGB_COLOURSPACES['sRGB'].matrix_XYZ_to_RGB
inks={ # id: (solid, paper, profile, fluorescent)
 'blue':('SOLID_BLUE','PAPER_BLUE_FPINK_YELLOW','RISO_MZ770_BlueFPinkYellow',False),
 'yellow':('SOLID_YELLOW','PAPER_BLUE_FPINK_YELLOW','RISO_MZ770_BlueFPinkYellow',False),
 'fluorescentPink':('SOLID_FLUORESCENT_PINK','PAPER_BLUE_FPINK_YELLOW','RISO_MZ770_BlueFPinkYellow',True),
 'red':('SOLID_RED','PAPER_RED_BLACK','RISO_MZ770_RedBlack',False),
 'black':('SOLID_BLACK','PAPER_RED_BLACK','RISO_MZ770_RedBlack',False),
 'green':('SOLID_GREEN','PAPER_RED_GREEN_BLUE','RISO_MZ770_RedGreenBlue',False),
 'teal':('SOLID_TEAL','PAPER_FORANGE_TEAL','RISO_MZ770_FOrangeTeal',False),
 'fluorescentOrange':('SOLID_FLUORESCENT_ORANGE','PAPER_FORANGE_TEAL','RISO_MZ770_FOrangeTeal',True),
 'gray':('SOLID_GRAY','PAPER_BLUE_GRAY','DuploPress_MultiColor_BlueGray',False),
}
pub={'blue':'#0078bf','yellow':'#ffe800','fluorescentPink':'#ff48b0','red':'#f15060','black':'#000000','green':'#00a95c','teal':'#00838a','fluorescentOrange':'#ff7477','gray':'#928d88'}
def srgb_hex(R):
    lin=np.clip(Mx@(W.T@R),0,1); e=colour.cctf_encoding(lin); return '#'+''.join(f'{int(round(v*255)):02x}' for v in e)
print(f"{'ink':18s} measured  published(stencil/p5.riso)  dE00")
for k,(s,p,_,_) in inks.items():
    h=srgb_hex(np.array(M[s]))
    lab=lambda hx: colour.XYZ_to_Lab(colour.sRGB_to_XYZ(colour.notation.HEX_to_RGB(hx)))
    print(f"{k:18s} {h}   {pub[k]}   {float(colour.delta_E(lab(h),lab(pub[k]),method='CIE 2000')):5.1f}")
print("paper (BlueFPinkYellow sheet):", srgb_hex(np.array(M['PAPER_BLUE_FPINK_YELLOW'])))
r=lambda a:[round(float(x),5) for x in a]
data={'W':[r(W[i]) for i in range(36)],'M':[r(row) for row in Mx],
      'paper':r(M['PAPER_BLUE_FPINK_YELLOW']),
      'inks':{k:{'solid':r(M[s]),'paper':r(M[p]),'profile':pr,'fluorescent':f} for k,(s,p,pr,f) in inks.items()}}
js=f"""// riso-spectra.js — measured Riso ink spectra + CIE tables for riso.js
//
// INK DATA: spectrophotometer readings, 380–730 nm in 10 nm steps, from the
// Exploriso ICC profile collection (https://en.exploriso.info/exploriso-colour-profiles/),
// printed on a RISO MZ770 (gray: Duplo DuploPress). Extracted by the
// hafacc/color-separation project (MIT): src/lib/utils/measured-spectra.ts.
// Exploriso does not state a license for the compilation. Check with them
// before shipping this file on a commercial site.
//
// CIE TABLES: CIE 1931 2° observer × D65, normalized so a perfect white has
// Y = 1, and the XYZ→linear-sRGB matrix. Generated with colour-science
// {colour.__version__}.
//
// Each ink is stored with the paper from the SAME sheet it was printed on,
// because only the ratio solid/paper is meaningful across sheets.
const RISO_SPECTRA = {json.dumps(data, separators=(',',':'))};
"""
open('../prototype-shader/riso-spectra.js','w').write(js)
print("wrote", len(js)//1024, "KB")
