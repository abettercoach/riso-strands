import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        pg=await (await br.new_context(viewport={"width":1440,"height":900})).new_page(); errs=[]; pg.on("pageerror",lambda e: errs.append(str(e)))
        await pg.goto("file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""); await pg.wait_for_timeout(1000); await pg.evaluate("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3000)
        E=pg.evaluate
        await E("(()=>{const s=doc.swatches[1]; const o=newObj('rect',{x:100,y:100,w:300,h:300,ink:{swatch:s.id,amounts:s.amounts.slice()}}); page().objects.push(o); dirtyAll();})()")
        await pg.click('#tabs [data-tab="swatches"]')
        await E("(()=>{const r=document.querySelectorAll('#swatchPanel .sw-card')[1].querySelectorAll('input[type=range]')[2]; r.value=50; r.dispatchEvent(new Event('input',{bubbles:true}));})()")
        a=await E("JSON.stringify([doc.swatches[1].amounts, page().objects[0].ink.amounts])")
        await pg.wait_for_timeout(700); await pg.keyboard.press("Control+z"); await pg.wait_for_timeout(300)
        b=await E("JSON.stringify([doc.swatches[1].amounts, page().objects[0].ink.amounts])")
        await pg.set_input_files("#fileInput",__import__("os").path.abspath("testphoto.png")); await pg.wait_for_timeout(1500); await pg.click('#tabs [data-tab="drums"]')
        c=await E("(()=>{const o=selObj(); return [o.x+o.w/2,o.y+o.h/2]})()")
        xy=await E(f"(()=>{{const r=document.querySelector('#stage').getBoundingClientRect();return [r.left+view.tx+{c[0]}*view.s, r.top+view.ty+{c[1]}*view.s]}})()")
        await pg.mouse.dblclick(*xy); await pg.wait_for_timeout(300)
        print(a,b, await E("panelTab"), errs); await br.close()
asyncio.run(main())
