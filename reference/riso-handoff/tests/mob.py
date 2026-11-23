import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        pg=await (await br.new_context(viewport={"width":390,"height":844},device_scale_factor=2,has_touch=True)).new_page(); errs=[]
        pg.on("pageerror",lambda e: errs.append(str(e)))
        await pg.goto("file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""); await pg.wait_for_timeout(1000); await pg.evaluate("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3000)
        await pg.evaluate("(()=>{const o=newObj('rect',{x:100,y:100,w:500,h:400}); page().objects.push(o); dirtyAll(); selectObj(o.id);})()")
        await pg.click("#sheetBtn"); await pg.wait_for_timeout(2500); await pg.screenshot(path="/tmp/m1.png")
        print(errs, await pg.evaluate("document.querySelector('#iUpdSw').offsetParent===null")); await br.close()
asyncio.run(main())
