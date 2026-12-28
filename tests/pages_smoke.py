"""CI: exercise real browser-only AI before deploying the static site."""
import argparse
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import shutil
import tempfile
import threading
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
def run(site_url):
    prefix=urlsplit(site_url).path.strip("/")
    with tempfile.TemporaryDirectory() as tmp:
        if prefix:
            root=Path(tmp);dest=root/prefix;dest.parent.mkdir(parents=True,exist_ok=True)
            shutil.copytree(ROOT/"_site",dest)
        else: root=ROOT/"_site"
        server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(root)))
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            with sync_playwright() as p:
                browser=p.chromium.launch(headless=True)
                page=browser.new_page(viewport={"width":390,"height":844},accept_downloads=True)
                errors=[];requests=[]
                page.on("pageerror",lambda error: errors.append(str(error)))
                page.on("request",lambda request: requests.append((request.method,request.url)))
                page.goto(f"http://127.0.0.1:{server.server_port}/"+(prefix+"/" if prefix else ""))
                expect(page.locator("#preset")).to_be_visible()
                photo=page.evaluate("""() => {
                  const c=document.createElement('canvas'); c.width=800;c.height=1000;
                  const x=c.getContext('2d');x.fillStyle='#6486a2';x.fillRect(0,0,800,1000);
                  x.fillStyle='#25333f';x.beginPath();x.ellipse(400,810,280,340,0,0,Math.PI*2);x.fill();
                  x.fillStyle='#b68769';x.beginPath();x.ellipse(400,380,155,230,0,0,Math.PI*2);x.fill();
                  return c.toDataURL('image/png').split(',')[1];
                }""")
                page.locator("#background").select_option("original")
                page.locator("#file").set_input_files({"name":"sample.png","mimeType":"image/png","buffer":base64.b64decode(photo)})
                expect(page.locator("#generate")).to_be_enabled(timeout=15000)
                page.locator("#generate").click()
                expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
                assert not any("/models/" in url for _,url in requests)
                page.locator("#background").select_option("white")
                page.locator("#ai-mode").select_option("fast")
                page.locator("#generate").click()
                expect(page.locator("#download-jpg")).to_be_enabled(timeout=180000)
                expect(page.locator("#local-note")).to_contain_text("Background mask cached")
                expect(page.locator("#result-meta")).to_contain_text("413 × 531 px")
                page.locator("#background").select_option("blue")
                page.locator("#generate").click()
                expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
                assert not any(method=="POST" or "/api/" in url for method,url in requests),requests
                precision=page.evaluate("""async () => {
                  const worker=new Worker(new URL('static/local-ai-worker.mjs',location.href),{type:'module'});
                  const c=document.createElement('canvas');c.width=192;c.height=256;
                  const x=c.getContext('2d');x.fillStyle='#6486a2';x.fillRect(0,0,192,256);
                  x.fillStyle='#25333f';x.beginPath();x.ellipse(96,220,70,85,0,0,Math.PI*2);x.fill();
                  x.fillStyle='#b68769';x.beginPath();x.ellipse(96,95,40,55,0,0,Math.PI*2);x.fill();
                  const rgba=x.getImageData(0,0,192,256).data;
                  return await new Promise((resolve,reject)=>{
                    const timer=setTimeout(()=>{worker.terminate();reject(Error('Precision inference timed out'));},300000);
                    worker.onmessage=e=>{if(e.data.stage)return;clearTimeout(timer);worker.terminate();resolve(e.data.error?{error:e.data.error}:{method:e.data.method,size:e.data.alpha.byteLength});};
                    worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message));};
                    worker.postMessage({rgba:rgba.buffer,width:192,height:256,mode:'precision',point:[.5,.43],strict:true},[rgba.buffer]);
                  });
                }""")
                assert precision.get("size")==192*256 and "MODNet" in precision.get("method",""),precision
                assert not errors,errors
                assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
                browser.close()
            print("Static Pages browser smoke passed: real AI, cache, mobile layout and no API upload.")
        finally:
            server.shutdown();server.server_close()
if __name__=="__main__":
    parser=argparse.ArgumentParser();parser.add_argument("--site-url",required=True);run(parser.parse_args().site_url)
