import asyncio, io
from playwright.async_api import async_playwright
from PIL import Image
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        pg=await (await br.new_context(viewport={"width":1440,"height":900})).new_page(); E=pg.evaluate; errs=[]
        pg.on("pageerror",lambda e: errs.append(str(e)[:300]))
        await pg.goto("file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""); await pg.wait_for_timeout(1000); await E("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3000)
        await E("""(()=>{doc.paper={id:'postcard',landscape:false}; const d=paperDims(doc.paper); setDocSize(d.w,d.h); beginChange(); const P=page().objects;
          P.push(newObj('rect',{x:30,y:30,w:300,h:200})); P.push(newObj('ellipse',{x:150,y:120,w:260,h:260,ink:{swatch:null,amounts:[0,50,0]}}));
          P.push(newObj('rect',{x:40,y:450,w:280,h:200,ink:{swatch:null,amounts:[0,0,60]},fillStyle:'linear',fadeFrom:100,fadeTo:0,gradAngle:0}));
          const t=newObj('text',{text:'Riso',font:'system-ui',size:110,weight:800,align:'left',tracking:0,leading:1,x:40,y:300,w:10,h:10,ink:{swatch:null,amounts:[0,100,0]}}); fitText(t); P.push(t);
          SETTINGS.boil=0; dirtyAll();})()""")
        await pg.wait_for_timeout(1500)
        for dpi in (120,600):
            b=await E(f"(async()=>{{exporting=true; frozenSeed=currentSeed(); const b=await printPNG(0,{dpi}); exporting=false; frozenSeed=null; applyRenderScale(previewR); return Array.from(new Uint8Array(await b.arrayBuffer()))}})()")
            im=Image.open(io.BytesIO(bytes(b))); im.save(f'/tmp/q{dpi}.png'); print(dpi, im.size)
        print(errs); await br.close()
asyncio.run(main())
