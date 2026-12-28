"""Browser test with a deterministic AI mask; no real model download required."""
import base64
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import tempfile
import threading
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
def run():
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        shutil.copytree(ROOT/"static",root/"static")
        shutil.copy2(root/"static/index.html",root/"index.html")
        shutil.copytree(ROOT/"node_modules/cropperjs/dist",root/"vendor")
        server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=tmp))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(headless=True,executable_path=os.getenv("CHROMIUM_PATH") or None,args=["--no-sandbox"])
                page=browser.new_page(viewport={"width":390,"height":844},accept_downloads=True)
                errors=[];requests=[]
                page.on("pageerror",lambda e:errors.append(str(e)))
                page.on("request",lambda r:requests.append((r.method,r.url)))
                page.add_init_script("""window.calls=0;window.PhotoLocalAI={mask:async function(photo,signal,stage,data){
                  calls++;const c=document.createElement('canvas');c.width=c.height=320;
                  const x=c.getContext('2d');x.fillStyle='white';x.fillRect(80,80,160,160);return c;
                }};""")
                page.goto(f"http://127.0.0.1:{server.server_port}/")
                raw=page.evaluate("""() => {const c=document.createElement('canvas');c.width=800;c.height=1000;const x=c.getContext('2d');x.fillStyle='#b43e39';x.fillRect(0,0,800,1000);return c.toDataURL().split(',')[1];}""")
                page.locator("#file").set_input_files({"name":"test.png","mimeType":"image/png","buffer":base64.b64decode(raw)})
                expect(page.locator("#generate")).to_be_enabled()
                page.locator("#generate").click()
                expect(page.locator("#download-jpg")).to_be_enabled(timeout=30000)
                page.locator("#correct-mask").click()
                expect(page.locator("#mask-dialog")).to_be_visible()
                canvas=page.locator("#mask-preview")
                def pixel(x,y):
                    return canvas.evaluate("(c,p)=>Array.from(c.getContext('2d').getImageData(Math.floor(c.width*p[0]),Math.floor(c.height*p[1]),1,1).data)",[x,y])
                # Red subject and background: the default striped overlay must be
                # distinguishable without changing retained pixels or the exported mask.
                assert pixel(.5,.5)[:3]==[180,62,57]
                colors=canvas.evaluate("""c=>{const d=c.getContext('2d').getImageData(0,0,56,56).data;
                  const s=new Set();for(let i=0;i<d.length;i+=4)s.add([d[i],d[i+1],d[i+2]].join(','));return s.size;}""")
                assert colors>3,colors
                page.locator("#mask-view").select_option("mono")
                assert pixel(.1,.2)[:3]==[0,0,0]
                assert pixel(.5,.5)[:3]==[255,255,255]
                page.locator("#mask-view").select_option("cyan")
                page.locator("#mask-opacity").fill("100")
                assert pixel(.1,.2)[:3]==[0,217,255]
                assert pixel(.5,.5)[:3]==[180,62,57]
                page.locator("#mask-opacity").fill("20")
                assert pixel(.1,.2)[:3]!=[0,217,255]
                page.locator("#mask-view").select_option("magenta")
                page.locator("#mask-opacity").fill("100")
                assert pixel(.1,.2)[:3]==[240,0,232]
                page.locator("#mask-original").uncheck()
                def dab(x,y):
                    canvas.scroll_into_view_if_needed()
                    box=canvas.bounding_box()
                    page.mouse.click(box["x"]+box["width"]*x,box["y"]+box["height"]*y)
                    page.mouse.move(0,0)
                assert pixel(.1,.2)[:3]==[255,255,255],pixel(.1,.2)
                page.locator("#mask-brush").fill("100")
                dab(.1,.2)
                assert pixel(.1,.2)[:3]==[180,62,57],pixel(.1,.2)
                page.locator("#mask-undo").click()
                assert pixel(.1,.2)[:3]==[255,255,255]
                page.locator("#mask-redo").click()
                assert pixel(.1,.2)[:3]==[180,62,57]
                page.locator("#mask-erase").click()
                dab(.5,.5)
                assert pixel(.5,.5)[:3]==[255,255,255]
                page.locator("#mask-apply").click()
                expect(page.locator("#download-jpg")).to_be_enabled(timeout=30000)
                assert page.evaluate("calls")==1
                # Verify the exported PNG contains the correction, not just the preview.
                pix=page.locator("#after").evaluate("""async img=>{await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const x=c.getContext('2d');x.drawImage(img,0,0);return [Array.from(x.getImageData(Math.floor(c.width*.1),Math.floor(c.height*.2),1,1).data),Array.from(x.getImageData(Math.floor(c.width*.5),Math.floor(c.height*.5),1,1).data)];}""")
                assert pix[0][:3]==[180,62,57] and pix[1][:3]==[255,255,255],pix
                assert not errors,errors
                assert not any(method=="POST" or "/api/" in url for method,url in requests),requests
                browser.close()
            print("Mask editor smoke passed: restore, erase, undo/redo, export, no new AI run or upload.")
        finally:server.shutdown();server.server_close()
if __name__=="__main__":run()
