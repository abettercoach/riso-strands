import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        pg=await (await br.new_context(viewport={"width":1440,"height":900})).new_page(); E=pg.evaluate; errs=[]
        pg.on("pageerror",lambda e: errs.append(str(e)[:300]))
        await pg.goto("file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""); await pg.wait_for_timeout(1000); await E("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3000)
        await E("(()=>{beginChange(); const P=page().objects; P.push(newObj('rect',{x:100,y:100,w:600,h:500,ink:{swatch:null,amounts:[60,0,0]}})); dirtyAll();})()")
        await pg.click('#tabs [data-tab="drums"]'); await pg.wait_for_timeout(300)
        await E("document.querySelector('#rack [data-lpi=\"71\"]').click()"); await pg.wait_for_timeout(300)
        await E("zoomAt(3, 400, 300)"); await pg.wait_for_timeout(3500)
        print(await E("JSON.stringify([previewR, RT.w, SETTINGS.layers[0].cell.toFixed(3)])"))
        await pg.screenshot(path="/tmp/u_drums.png")
        await pg.click("#newBtn"); await pg.wait_for_timeout(400)
        await E("[...document.querySelectorAll('#sizeList button')].pop().click()"); await pg.wait_for_timeout(200); await pg.screenshot(path="/tmp/u_new.png")
        await pg.click('#dlgNew [data-close]'); await pg.click("#exportBtn"); await pg.wait_for_timeout(300); await pg.screenshot(path="/tmp/u_exp.png")
        print(errs); await br.close()
asyncio.run(main())
