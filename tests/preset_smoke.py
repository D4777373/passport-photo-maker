"""V4 browser integration: local exports, exact sizes, mask reuse and quota."""
import io
import os
from pathlib import Path
import socket
import sys
import threading
import time

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright, expect
import uvicorn

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import app
from security import Policy

def synthetic():
    im=Image.new("RGB",(900,1100),"#98bac4")
    d=ImageDraw.Draw(im)
    d.ellipse((315,120,585,490),fill="#a67a5c")
    d.ellipse((180,500,720,1150),fill="#263c47")
    b=io.BytesIO();im.save(b,format="PNG")
    return {"name":"test.png","mimeType":"image/png","buffer":b.getvalue()}

def stub(im):
    time.sleep(.45)
    mask=Image.new("L",im.size,0)
    ImageDraw.Draw(mask).ellipse((im.width*.2,im.height*.1,im.width*.8,im.height*.98),fill=255)
    result=im.copy();result.putalpha(mask);return result

def download(page,fmt,size,dpi,minimum=0,maximum=10**8):
    with page.expect_download() as e: page.locator("#download-"+fmt).click()
    path=e.value.path()
    assert minimum<=path.stat().st_size<=maximum, (fmt,path.stat().st_size)
    with Image.open(path) as img:
        assert img.size==size,(img.size,size)
        assert abs(img.info["dpi"][0]-dpi)<.2,img.info
    return path.stat().st_size

def run():
    app.segment=stub
    app.gate.policy=Policy(limit=2,window=600,rest=10)
    sock=socket.socket();sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
    server=uvicorn.Server(uvicorn.Config(app.app,log_level="warning"))
    thread=threading.Thread(target=server.run,kwargs={"sockets":[sock]},daemon=True);thread.start()
    deadline=time.monotonic()+10
    while not server.started and time.monotonic()<deadline:time.sleep(.05)
    assert server.started
    try:
        with sync_playwright() as p:
            opts={"headless":True}
            if os.getenv("CHROMIUM_PATH"):
                opts["executable_path"]=os.environ["CHROMIUM_PATH"]
                opts["args"]=["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]
            browser=p.chromium.launch(**opts)
            page=browser.new_page(viewport={"width":1280,"height":900},accept_downloads=True)
            errors=[];calls=[];page.on("pageerror",lambda e:errors.append(str(e)))
            page.on("request",lambda req:calls.append(req.url) if req.method=="POST" and req.url.endswith("/api/process") else None)
            page.goto(f"http://127.0.0.1:{port}/")
            page.locator("#file").set_input_files(synthetic())
            expect(page.locator("#generate")).to_be_enabled(timeout=15000)
            page.locator("#generate").click()
            expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
            assert len(calls)==1
            download(page,"jpg",(413,531),300)
            download(page,"png",(413,531),300)
            # Cached mask: another background, exact pixel dimensions, no server POST.
            page.locator("#background").select_option("blue")
            page.locator("#unit").select_option("px")
            page.locator("#width").fill("200");page.locator("#height").fill("230")
            page.locator("#generate").click()
            expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
            assert len(calls)==1
            download(page,"jpg",(200,230),300)
            # V6: identify invalid fields and scroll/focus without any AI job.
            page.locator("#width").fill("10")
            page.locator("#height").fill("2500")
            page.locator("#min-kb").fill("100")
            page.locator("#max-kb").fill("50")
            expect(page.locator("#validation-count")).to_have_text("3 settings need attention")
            for field in ("width","height","max-kb"):
                expect(page.locator("#"+field)).to_have_attribute("aria-invalid","true")
                expect(page.locator("#"+field+"-field-error")).to_be_visible()
            expect(page.locator("#generate-label")).to_have_text("Fix settings")
            page.locator("#generate").click()
            expect(page.locator("#width")).to_be_focused()
            expect(page.locator("#processing-dialog")).not_to_be_visible()
            page.locator("#validation-list button").filter(has_text="Maximum JPG size").click()
            expect(page.locator("#max-kb")).to_be_focused()
            page.locator("#width").fill("200")
            page.locator("#height").fill("230")
            page.locator("#min-kb").fill("")
            page.locator("#max-kb").fill("")
            expect(page.locator("#settings-error")).not_to_be_visible()
            expect(page.locator("#width")).not_to_have_attribute("aria-invalid","true")
            assert len(calls)==1
            # V5: enter form measurements exactly, including physical units.
            for size,output in [("3.5 × 4.5 cm","413 × 531 px"),("2 x 2 in","600 × 600 px"),("6 cm x 2 cm","709 × 236 px"),("200 x 230 px","200 × 230 px")]:
                page.locator("#form-size").fill(size)
                page.locator("#apply-size").click()
                expect(page.locator("#pixel-size")).to_have_text(output)
            page.locator("#form-size").fill("invalid")
            page.locator("#apply-size").click()
            expect(page.locator("#form-size")).to_have_attribute("aria-invalid","true")
            expect(page.locator("#pixel-size")).to_have_text("200 × 230 px")
            bbox=page.locator(".cropper-crop-box").bounding_box()
            assert abs(bbox["width"]/bbox["height"]-200/230)<.03
            page.locator("#zoom-slider").fill("250")
            expect(page.locator("#zoom-value")).to_have_text("250%")
            zoomed=page.evaluate("cropper.getData().width")
            page.locator("#fit-photo").click()
            expect(page.locator("#zoom-value")).not_to_have_text("250%")
            assert page.evaluate("cropper.getData().width") > zoomed
            page.locator("#min-kb").fill("1000")
            page.locator("#max-kb").fill("1100")
            page.locator("#generate").click()
            expect(page.locator("#download-anyway")).to_be_visible(timeout=15000)
            expect(page.locator("#download-jpg")).to_be_disabled()
            expect(page.locator("#size-result")).to_contain_text("Required: 1000 KB")
            page.locator("#download-anyway").click()
            expect(page.locator("#size-dialog")).to_be_visible()
            page.locator("#cancel-size-download").click()
            page.locator("#download-anyway").click()
            with page.expect_download() as event:
                page.locator("#confirm-size-download").click()
            with Image.open(event.value.path()) as fallback:
                assert fallback.size==(200,230)
            assert event.value.path().stat().st_size<1000000
            page.locator("#pad-retry").click()
            expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
            download(page,"jpg",(200,230),300,1000000,1100000)
            assert len(calls)==1
            # Preset signature stays local and obeys min/max after explicit padding opt-in.
            page.locator("#preset").select_option("ibps-sign")
            page.locator("#pad-min").check()
            expect(page.locator("#generate")).to_be_enabled()
            page.locator("#generate").click()
            expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
            assert not page.locator("#download-png").is_visible()
            download(page,"jpg",(140,60),300,10000,20000)
            assert len(calls)==1
            assert page.request.get(f"http://127.0.0.1:{port}/api/limits").json()["remaining"]==1
            page.locator("#preset").select_option("neet-postcard")
            page.locator("#generate").click()
            expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
            download(page,"jpg",(1200,1800),300)
            page.locator("#preset").select_option("name-date")
            page.locator("#caption-name").fill("Example Applicant")
            page.locator("#caption-date").fill("2026-12-27")
            page.locator("#pad-min").check()
            page.locator("#generate").click()
            expect(page.locator("#download-jpg")).to_be_enabled(timeout=15000)
            download(page,"jpg",(413,531),300,10000,50000)
            assert len(calls)==1
            assert not errors,errors
            browser.close()
            browser=p.chromium.launch(**opts)
            mobile=browser.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True,accept_downloads=True)
            mobile.goto(f"http://127.0.0.1:{port}/")
            mobile.locator("#preset").select_option("ibps-thumb")
            mobile.locator("#file").set_input_files(synthetic())
            mobile.locator("#min-kb").fill("80")
            expect(mobile.locator("#max-kb-field-error")).to_contain_text("80 KB")
            mobile.locator("#generate").click()
            expect(mobile.locator("#max-kb")).to_be_focused()
            mobile.wait_for_function("document.querySelector('#max-kb').getBoundingClientRect().top >= 0 && document.querySelector('#max-kb').getBoundingClientRect().bottom <= innerHeight")
            mobile.locator("#min-kb").fill("20")
            expect(mobile.locator("#settings-error")).not_to_be_visible()
            mobile.locator("#pad-min").check()
            expect(mobile.locator("#generate")).to_be_enabled(timeout=15000)
            mobile.locator("#generate").click()
            expect(mobile.locator("#download-jpg")).to_be_enabled(timeout=15000)
            download(mobile,"jpg",(240,240),200,20000,50000)
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            browser.close()
        print("V4 smoke passed: exact pixels, DPI, compression, padding, mask caching, local documents, mobile.")
    finally:
        server.should_exit=True;thread.join(timeout=5)

if __name__=="__main__":run()
