exec(open('synth.py').read().split('print("\\n3)')[0].replace('print("1) density','if False: print("1) density'))
import re
measured_ids={'Black':'black','Blue':'blue','Yellow':'yellow','Red':'red','Green':'green','Teal':'teal','Gray':'gray','Fluorescent Pink':'fluorescentPink','Fluorescent Orange':'fluorescentOrange'}
cols=json.load(open('source/riso-colors.json'))
def camel(n): w=re.sub(r'[^A-Za-z0-9 ]','',n).split(); return w[0].lower()+''.join(x.capitalize() for x in w[1:])
info={}; extra={}; bad=[]
for c in cols:
    n,h=c['name'],c['hex']
    if n=='White': continue
    if n in measured_ids: info[measured_ids[n]]={'name':n,'hex':h,'measured':True}; continue
    Tf,err=fit_hex(h); id_=camel(n)
    solid=rs+(Rp-rs)*Tf
    extra[id_]={'solid':[round(float(v),5) for v in solid],'paper':[round(float(v),5) for v in Rp],'measured':False,'fluorescent':n.startswith('Fluorescent')}
    info[id_]={'name':n,'hex':h,'measured':False,'fitError':round(err,1)}
    if err>3: bad.append((n,h,round(err,1)))
js="\n// ---- Published-color inks (approximate) ----\n// Riso doesn't publish spectra for these, so each film spectrum is fitted to the ink's\n// published color (riso-colors 1.0.1, MIT, from stencil.wiki) as a smooth sigmoid-polynomial\n// curve (after Jakob & Hanika 2019), at the published swatches' film thickness (density %.2f\n// relative to the measured MZ770 inks), then scaled to the measured inks' thickness.\n// Validated by rebuilding measured inks from their published colors alone: overprint error\n// mean dE2000 7.1 vs 5.7 with measured spectra (17.3 with sRGB multiply).\n" % d0
js+="Object.assign(RISO_SPECTRA.inks, %s);\nconst RISO_INK_INFO = %s;\n" % (json.dumps(extra,separators=(',',':')), json.dumps(info,separators=(',',':')))
open('../riso-room/src/spectra-extra.js','w').write(js)
print(len(extra),"fitted,",sum(1 for v in info.values() if v['measured']),"measured, total",len(info)); print("fits worse than dE 3 (outside what ink on this paper can reach):",bad)
print("worst/median fit dE:", max(v['fitError'] for v in info.values() if not v['measured']), np.median([v['fitError'] for v in info.values() if not v['measured']]))
