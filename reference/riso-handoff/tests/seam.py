import asyncio, io
from playwright.async_api import async_playwright
from PIL import Image
import numpy as np
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        pg=await (await br.new_context(viewport={"width":1440,"height":900})).new_page(); E=pg.evaluate
        await pg.goto("file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""); await pg.wait_for_timeout(1000); await E("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3000)
        await E("(()=>{beginChange(); const P=page().objects; P.push(newObj('rect',{x:100,y:100,w:700,h:900})); P.push(newObj('ellipse',{x:300,y:300,w:600,h:600,ink:{swatch:null,amounts:[0,100,40]}})); dirtyAll(); SETTINGS.boil=0;})()")
        await pg.wait_for_timeout(1500)
        get=lambda: E("(async()=>{exporting=true; frozenSeed=currentSeed(); const b=await printPNG(0,120); exporting=false; frozenSeed=null; return Array.from(new Uint8Array(await b.arrayBuffer()))})()")
        await E("EXPORT_TILE=4096"); a=np.array(Image.open(io.BytesIO(bytes(await get())))).astype(int)
        await E("EXPORT_TILE=300"); b=np.array(Image.open(io.BytesIO(bytes(await get())))).astype(int)
        d=np.abs(a-b).max(axis=2); ys,xs=np.nonzero(d>2)
        print("off",len(ys)); 
        if len(ys): print("x mod 300 hist", np.bincount(xs%300)[:5], np.bincount(xs%300)[-5:], "y mod 300", np.bincount(ys%300)[:5]); print(list(zip(xs[:15],ys[:15])))
        Image.fromarray((d>2).astype('uint8')*255).save('/tmp/seamdiff.png')
        await br.close()
asyncio.run(main())
