import asyncio, json, struct, zlib, io
from playwright.async_api import async_playwright
from PIL import Image
import numpy as np
URL="file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""
def png_info(path):
    b=open(path,'rb').read(); i=8; info={}
    while i<len(b):
        n=struct.unpack('>I',b[i:i+4])[0]; t=b[i+4:i+8].decode(); d=b[i+8:i+8+n]
        if t=='IHDR': info['w'],info['h'],info['depth'],info['ctype']=struct.unpack('>IIBB',d[:10])
        if t=='pHYs': info['ppm']=struct.unpack('>I',d[:4])[0]
        i+=12+n
    return info
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        ctx=await br.new_context(viewport={"width":1440,"height":900}, accept_downloads=True, device_scale_factor=2)
        pg=await ctx.new_page(); logs=[]
        pg.on("pageerror",lambda e: logs.append("PAGEERROR "+str(e)[:600]))
        await pg.goto(URL); await pg.wait_for_timeout(1200); await pg.evaluate("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3500)
        E=pg.evaluate; R={}
        R['doc']=await E("JSON.stringify([doc.w,doc.h,doc.paper,previewR,RT.w,RT.h])")
        # brush stroke stored as vector ops
        async def dp(x,y): return await E(f"(()=>{{const r=document.querySelector('#stage').getBoundingClientRect();return [r.left+view.tx+{x}*view.s, r.top+view.ty+{y}*view.s]}})()")
        async def drag(a,b):
            x,y=await dp(*a); await pg.mouse.move(x,y); await pg.mouse.down(); x,y=await dp(*b); await pg.mouse.move(x,y,steps=10); await pg.mouse.up()
        await pg.click('.tool[data-tool="brush"]'); await drag((200,200),(700,500))
        R['ops']=await E("(()=>{const o=page().objects[0]; return [o.type, o.ops.length, o.ops[0].k, o.ops[0].pts.length/3, !!o.canvas]})()")
        # outline circle, then fill its inside
        await E("(()=>{beginChange(); page().objects.push(newObj('ellipse',{x:300,y:700,w:400,h:400,outline:true,stroke:10})); dirtyAll();})()")
        await pg.wait_for_timeout(800)
        await E("bucketFill(500, 900)")
        R['fill']=await E("(()=>{const o=page().objects[page().objects.length-1]; const op=o.ops[0]; return [o.type, op.k, op.rings.length, op.rings[0].length/2, Math.round(o.x), Math.round(o.y), Math.round(o.w), Math.round(o.h)]})()")
        # zoom in → sharper preview
        await E("zoomAt(2.5, 400, 300)"); await pg.wait_for_timeout(1500)
        R['zoomR']=await E("JSON.stringify([view.s.toFixed(2), previewR, RT.w, RT.h, overlay.width])")
        await E("fitView()"); await pg.wait_for_timeout(1200); R['fitR']=await E("previewR")
        # masters at 300 dpi
        await E("SETTINGS.exportDpi=300")
        await pg.click("#exportBtn"); R['expInfo']=await E("$('#expInfo').textContent")
        async with pg.expect_download(timeout=120000) as dl: await pg.click("#expMasters")
        d=await dl.value; await d.save_as("/tmp/m1.png"); R['master_name']=d.suggested_filename; R['master_png']=png_info("/tmp/m1.png")
        await pg.wait_for_timeout(3000)
        im=np.array(Image.open("/tmp/m1.png")); R['master_mode']=(Image.open("/tmp/m1.png").mode, im.shape)
        # brush passes ~ (450,350) in units → 300dpi px = 2.5x
        R['master_ink_on_stroke']=int(im[int(350*2.5), int(450*2.5)]); R['master_paper']=int(im[50,50])
        # fill inside circle → pink drum 
        R['master_fill_center']=int(im[int(900*2.5), int(500*2.5)])
        await pg.click('#dlgExport [data-close]')
        # tile seams: export print at 120 dpi (R=1) with small tiles vs one tile
        await E("SETTINGS.exportDpi=120; SETTINGS.boil=0; EXPORT_TILE=4096")
        b1=await E("printPNG(0,120).then(b=>b.arrayBuffer()).then(a=>Array.from(new Uint8Array(a)))")
        await E("EXPORT_TILE=300")
        b2=await E("printPNG(0,120).then(b=>b.arrayBuffer()).then(a=>Array.from(new Uint8Array(a)))")
        await E("exporting=false; applyRenderScale(previewR)")
        a1=np.array(Image.open(io.BytesIO(bytes(b1)))).astype(int); a2=np.array(Image.open(io.BytesIO(bytes(b2)))).astype(int)
        diff=np.abs(a1-a2); R['tile_shape']=(a1.shape, a2.shape); R['tile_maxdiff']=int(diff.max()); R['tile_pixels_off']=int((diff.max(axis=2)>2).sum())
        Image.fromarray(a2.astype('uint8')).save('/tmp/tiled.png')
        # compare against the live preview at R=1
        await E("wantedPreviewR=()=>1; previewR=1; applyRenderScale(1)"); await pg.wait_for_timeout(500)
        u=await E("renderedPrint()"); import base64
        a3=np.array(Image.open(io.BytesIO(base64.b64decode(u.split(',')[1]))).convert('RGB')).astype(int)
        d3=np.abs(a1-a3); R['vs_preview_maxdiff']=int(d3.max()); R['vs_preview_off']=int((d3.max(axis=2)>2).sum())
        # 600 dpi print of a small postcard to check scale behaviour
        await E("(()=>{doc.paper={id:'postcard',landscape:false}; const d=paperDims(doc.paper); setDocSize(d.w,d.h); beginChange(); page().objects=[newObj('rect',{x:60,y:60,w:240,h:300})]; dirtyAll();})()")
        await pg.wait_for_timeout(800)
        b4=await E("(async()=>{exporting=true; frozenSeed=currentSeed(); const b=await printPNG(0,600); exporting=false; frozenSeed=null; applyRenderScale(previewR); return Array.from(new Uint8Array(await b.arrayBuffer()))})()")
        open('/tmp/p600.png','wb').write(bytes(b4)); R['p600']=png_info('/tmp/p600.png')
        # v4 tabloid migration
        v4={"format":"riso-room","version":4,"app":"3.0","doc":{"w":1020,"h":1576,"settings":{"slop":4,"layers":[{"ink":"blue","cell":9,"offX":2}]},"tool":{"size":36},"swatches":[],"pages":[{"id":"a","drums":{"layers":[{"ink":"blue","cell":9,"offX":2},{"ink":"red"},{"ink":"yellow"}],"order":[0,1,2]},"objects":[
          {"id":"r","type":"rect","x":100,"y":100,"w":400,"h":200,"rot":0,"ink":{"swatch":None,"amounts":[100,0,0]},"overprint":True,"mode":"normal","fillStyle":"solid"}]}]}}
        json.dump(v4,open('/tmp/v4tab.json','w'))
        await pg.click("#openBtn"); await pg.set_input_files("#docInput","/tmp/v4tab.json"); await pg.wait_for_timeout(2500)
        R['v4tab']=await E("JSON.stringify([doc.w,doc.h,doc.paper, page().objects[0].x.toFixed(1), page().objects[0].w.toFixed(1), SETTINGS.layers[0].cell.toFixed(2), SETTINGS.layers[0].offX.toFixed(2), SETTINGS.slop.toFixed(2), T.size.toFixed(1)])")
        # new document dialog
        await pg.click("#newBtn"); await pg.wait_for_timeout(300)
        await E("[...document.querySelectorAll('#sizeList button')].find(b=>b.textContent.startsWith('A4')).click(); document.querySelector('#orient [data-o=\"1\"]').click()")
        R['summary']=await E("$('#newSummary').textContent")
        await pg.click("#newGo"); await pg.wait_for_timeout(1500)
        R['a4land']=await E("JSON.stringify([doc.w.toFixed(1),doc.h.toFixed(1),doc.paper])")
        await pg.click('#tabs [data-tab="drums"]'); await pg.wait_for_timeout(400)
        R['drum_labels']=await E("[...document.querySelectorAll('#rack .drum')[0].querySelectorAll('.row .num')].map(n=>n.textContent).join(' | ')")
        await pg.screenshot(path="/tmp/r_drums.png")
        for k,v in R.items(): print(k, v)
        print(logs); await br.close()
asyncio.run(main())
