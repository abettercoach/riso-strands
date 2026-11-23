import asyncio, json
from playwright.async_api import async_playwright
URL="file://"+__import__("os").path.abspath("../riso-room/dist/test.html")+""
async def main():
    async with async_playwright() as p:
        br=await p.chromium.launch(executable_path="/usr/bin/google-chrome",args=["--use-angle=swiftshader","--enable-unsafe-swiftshader","--allow-file-access-from-files"])
        ctx=await br.new_context(viewport={"width":1440,"height":900}, accept_downloads=True)
        pg=await ctx.new_page(); logs=[]
        pg.on("pageerror",lambda e: logs.append("PAGEERROR "+str(e)[:700]))
        await pg.goto(URL); await pg.wait_for_timeout(1500); await pg.evaluate("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(3000)
        E=lambda js: pg.evaluate(js); R={}
        M="(L,x,y)=>{const c=document.createElement('canvas');c.width=doc.w;c.height=doc.h;composeLayer(page(),L,c.getContext('2d'));return c.getContext('2d').getImageData(x,y,1,1).data[0]}"
        ms=lambda x,y: E(f"[0,1,2].map(L=>({M})(L,{x},{y}))")
        async def dp(x,y): return await E(f"(()=>{{const r=document.querySelector('#stage').getBoundingClientRect();return [r.left+view.tx+{x}*view.s, r.top+view.ty+{y}*view.s]}})()")
        async def drag(a,b,mods=()):
            for m in mods: await pg.keyboard.down(m)
            x,y=await dp(*a); await pg.mouse.move(x,y); await pg.mouse.down(); x,y=await dp(*b); await pg.mouse.move(x,y,steps=8); await pg.mouse.up()
            for m in mods: await pg.keyboard.up(m)
        async def click(a): x,y=await dp(*a); await pg.mouse.click(x,y)
        async def tool(t): await pg.click(f'.tool[data-tool="{t}"]')
        async def slider(sel_js, v):  # set a range input inside the inspector by label text
            await E(f"(()=>{{const r={sel_js}; r.value={v}; r.dispatchEvent(new Event('input',{{bubbles:true}}));}})()")
        R['swatches']=await E("doc.swatches.map(swatchName)")
        await tool("rect"); await drag((100,100),(500,400))
        R['rect_ink']=await E("JSON.stringify(selObj().ink)"); R['rect_master']=await ms(300,250)
        R['tab']=await E("panelTab"); R['insp_head']=await E("document.querySelector('.insp-head').textContent.slice(0,20)")
        # inspector: Blue slider (second drum in print order) -> 60
        await slider("[...document.querySelectorAll('#objPanel .insp')[0].querySelectorAll('input[type=range]')][1]", 60)
        R['detached']=await E("JSON.stringify(selObj().ink)"); R['rect_master_60']=await ms(300,250)
        R['update_btn_visible']=await E("!document.querySelector('#iUpdSw').hidden")
        await pg.click("#iNewSw"); R['new_swatch']=await E("JSON.stringify([doc.swatches.length, swatchName(doc.swatches[4]), selObj().ink.swatch===doc.swatches[4].id])")
        # edit the swatch in the Swatches tab: Blue -> 30, object follows
        await pg.click('#tabs [data-tab="swatches"]')
        await slider("document.querySelectorAll('#swatchPanel .sw-card')[4].querySelectorAll('input[type=range]')[1]", 30)
        R['linked_follow']=await ms(300,250)
        # text with the same swatch prints on two drums
        await E("T.ink={swatch:doc.swatches[4].id, amounts:doc.swatches[4].amounts.slice()}")
        await tool("text"); await click((150,700)); await pg.wait_for_timeout(300); await pg.keyboard.type("Two drums"); await E("endTextEdit(); setTool('select')")
        t=json.loads(await E("JSON.stringify((()=>{const o=page().objects.find(o=>o.type==='text');return {x:o.x,y:o.y,w:o.w,h:o.h,ink:o.ink}})())"))
        R['text_drums']=await E(f"""(()=>{{const o=page().objects.find(o=>o.type==='text'); return objLayers(o)}})()""")
        # knockout with Paper swatch over the rect
        await E("""(()=>{beginChange(); const p=doc.swatches.find(s=>s.name==='Paper'); const o=newObj('ellipse',{x:250,y:180,w:150,h:150,ink:{swatch:p.id,amounts:[0,0,0]},overprint:false}); page().objects.push(o); dirtyAll();})()""")
        R['knockout_center']=await ms(325,255); R['outside_knock']=await ms(150,150)
        # invert mode: pink rect inverting over the left half of the first rect and beyond it
        await E("""(()=>{beginChange(); const o=newObj('rect',{x:50,y:300,w:200,h:200,ink:{swatch:null,amounts:[100,0,0]},mode:'invert'}); page().objects.push(o); dirtyAll();})()""")
        R['invert_overlap_vs_outside']=[ (await ms(150,350))[0], (await ms(100,450))[0] ]
        # drum invert on drum 2 (yellow)
        await pg.click('#tabs [data-tab="drums"]'); cards=await pg.query_selector_all('.drum [data-act="inv"]'); await cards[2].click()
        R['drum_invert_empty_vs_text']=[ (await ms(900,1200))[2] ]
        await cards[2].click() if False else None
        # separations view via key 1
        await pg.keyboard.press("1"); R['view']=await E("viewMode"); await pg.keyboard.press("0")
        # brush with the current recipe, then erase across it
        await tool("brush"); await drag((600,900),(950,1000)); R['drawing']=await E("JSON.stringify(page().objects.filter(o=>o.type==='drawing').map(o=>o.ink.amounts))")
        R['drawing_master']=await ms(775,950)
        await tool("eraser"); await drag((775,850),(775,1050)); R['erased']=await ms(775,950)
        # fill
        await tool("fill"); await click((1000,1300)); R['fill_obj']=await E("page().objects[page().objects.length-1].type")
        # image: place, switch to duotone in the inspector
        await pg.set_input_files("#fileInput",__import__("os").path.abspath("testphoto.png")); await pg.wait_for_timeout(1500)
        R['image']=await E("JSON.stringify([selObj().type, selObj().conv.mode, selObj().mode, objLayers(selObj())])")
        await E("[...document.querySelectorAll('#objPanel .seg button')].find(b=>b.textContent==='Duotone').click()"); await pg.wait_for_timeout(500)
        R['image_duo']=await E("JSON.stringify([selObj().conv.mode, objLayers(selObj())])")
        # undo the swatch edit trail: find undo restores
        n=await E("undoStack.length"); R['undo_depth']=n
        # pick tool
        await E("selectObj(null)"); await tool("pick"); await click((300,150)); R['picked']=await E("JSON.stringify(T.ink)")
        # save/open
        before=await E("JSON.stringify(serializeDoc().doc)")
        async with pg.expect_download() as dl: await pg.click("#saveBtn")
        d=await dl.value; await d.save_as("/tmp/v4.json")
        await E("localStorage.clear()"); await pg.reload(); await pg.wait_for_timeout(2500)
        await pg.click("#openBtn"); await pg.set_input_files("#docInput","/tmp/v4.json"); await pg.wait_for_timeout(3500)
        after=await E("JSON.stringify(serializeDoc().doc)")
        A=json.loads(before); B=json.loads(after)
        strip=lambda D:[{k:v for k,v in o.items() if k not in('bitmap','srcBitmap','maskBitmap','maskId')} for pp in D['pages'] for o in pp['objects']]
        R['roundtrip']=(strip(A)==strip(B), A['swatches']==B['swatches'], json.load(open('/tmp/v4.json'))['version'])
        # v3 file migration
        v3={"format":"riso-room","version":3,"app":"2.4","doc":{"w":1080,"h":1350,"settings":{},"pages":[{"id":"a","drums":{"layers":[{"ink":"teal"},{"ink":"red"},{"ink":"yellow"}],"order":[0,1,2]},"objects":[
          {"id":"r","type":"rect","layer":1,"x":100,"y":100,"w":400,"h":200,"rot":0,"tone":60,"tone2":20,"fillStyle":"linear","gradAngle":0},
          {"id":"s","type":"ellipse","layer":0,"x":600,"y":100,"w":200,"h":200,"rot":0,"tone":80,"tone2":0,"fillStyle":"solid","gradAngle":90}]}]}}
        json.dump(v3,open('/tmp/v3.json','w'))
        await pg.click("#openBtn"); await pg.set_input_files("#docInput","/tmp/v3.json"); await pg.wait_for_timeout(2500)
        R['v3_migrated']=await E("JSON.stringify(page().objects.map(o=>[o.type,o.ink.amounts,Math.round(o.fadeFrom),Math.round(o.fadeTo),o.overprint,o.mode]))")
        R['v3_values']=[ (await ms(102,200))[1], (await ms(498,200))[1], (await ms(700,200))[0] ]   # expect ~153, ~51, 204
        await pg.click('#tabs [data-tab="swatches"]'); await pg.wait_for_timeout(300)
        for k,v in R.items(): print(k, v)
        print(logs)
        await br.close()
asyncio.run(main())
