"""Optional browser integration test using a deterministic mask, not an AI model."""
import io
import os
import re
from pathlib import Path
import socket
import sys
import threading
import time

from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright, expect
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app


def segment_stub(image):
    mask = Image.new("L", image.size, 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((160, 100, image.width - 160, image.height - 60), fill=255)
    image = image.copy()
    image.putalpha(mask)
    return image


def synthetic_photo():
    image = Image.new("RGB", (900, 1100), "#90aeba")
    draw = ImageDraw.Draw(image)
    draw.ellipse((315, 130, 585, 480), fill="#b98669")
    draw.ellipse((170, 500, 730, 1150), fill="#344a56")
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    return {"name": "portrait.png", "mimeType": "image/png", "buffer": stream.getvalue()}


def run():
    # Bind the socket once, so another process cannot race us for the port.
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    # Shorten cooldown for deterministic UI tests; production default is 10 seconds.
    from security import Policy
    app.gate.policy = Policy(limit=5, window=600, rest=1)
    def slow_segment(image):
        time.sleep(1.25)
        return segment_stub(image)
    app.segment = slow_segment
    server = uvicorn.Server(uvicorn.Config(app.app, log_level="warning"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
    thread.start()
    deadline = time.monotonic() + 10
    while not server.started and time.monotonic() < deadline:
        time.sleep(.05)
    assert server.started, "Test server did not start"
    try:
        with sync_playwright() as p:
            options = {"headless": True}
            if os.environ.get("CHROMIUM_PATH"):
                options["executable_path"] = os.environ["CHROMIUM_PATH"]
                options["args"] = ["--no-sandbox", "--disable-dev-shm-usage", "--no-zygote", "--single-process"]
            browser = p.chromium.launch(**options)
            desktop = browser.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
            errors = []
            desktop.on("pageerror", lambda e: errors.append(str(e)))
            desktop.goto(f"http://127.0.0.1:{port}/")
            assert desktop.locator("#generate").is_disabled()
            desktop.locator("#file").set_input_files({"name":"bad.txt","mimeType":"text/plain","buffer":b"invalid"})
            expect(desktop.locator("#upload-status")).to_have_class(re.compile("error"))
            desktop.locator("#file").set_input_files(synthetic_photo())
            expect(desktop.locator("#generate")).to_be_enabled(timeout=15000)
            desktop.locator("#before").wait_for(state="visible")
            bounds = desktop.locator(".cropper-face").bounding_box()
            assert abs(bounds["width"] / bounds["height"] - 35 / 45) < .03
            handle = desktop.locator(".cropper-point.point-se").bounding_box()
            x, y = handle["x"] + handle["width"]/2, handle["y"] + handle["height"]/2
            desktop.mouse.move(x, y)
            desktop.mouse.down()
            desktop.mouse.move(x-20, y-25, steps=5)
            desktop.mouse.up()
            resized = desktop.locator(".cropper-face").bounding_box()
            assert resized["width"] < bounds["width"]
            assert abs(resized["width"] / resized["height"] - 35/45) < .03
            desktop.locator("#preset").select_option("50.8,50.8")
            assert desktop.locator("#pixel-size").inner_text() == "600 × 600 px"
            desktop.locator("#generate").click()
            desktop.locator("#processing-dialog").wait_for(state="visible")
            expect(desktop.locator("#download-png")).to_be_enabled(timeout=15000)
            assert not desktop.locator("#processing-dialog").is_visible()
            assert desktop.request.get(f"http://127.0.0.1:{port}/api/limits").json()["remaining"] == 4
            desktop.locator("#inspect").click()
            assert desktop.locator("#inspect-dialog").is_visible()
            desktop.locator("#close-inspect").click()
            assert not desktop.locator("#inspect-dialog").is_visible()
            for fmt in ("png", "jpg"):
                with desktop.expect_download() as event:
                    desktop.locator("#download-" + fmt).click()
                with Image.open(event.value.path()) as output:
                    assert output.size == (600,600)
                    assert abs(output.info["dpi"][0] - 300) < .2
            desktop.locator("#dpi").select_option("150")
            assert desktop.locator("#download-png").is_disabled()
            assert desktop.locator("#pixel-size").inner_text() == "300 × 300 px"
            desktop.locator("#width").fill("5")
            expect(desktop.locator("#width")).to_have_attribute("aria-invalid","true")
            expect(desktop.locator("#generate-label")).to_have_text("Fix settings")
            desktop.locator("#generate").click()
            expect(desktop.locator("#width")).to_be_focused()
            assert not desktop.locator("#processing-dialog").is_visible()
            desktop.locator("#width").fill("50.8")
            expect(desktop.locator("#generate")).to_be_enabled(timeout=15000)
            desktop.locator("#remove-photo").click()
            assert desktop.locator("#dropzone").is_visible()
            assert desktop.locator("#generate").is_disabled()
            assert not errors, errors
            browser.close()
            browser = p.chromium.launch(**options)

            mobile = browser.new_page(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
            mobile.goto(f"http://127.0.0.1:{port}/")
            mobile.locator("#file").set_input_files(synthetic_photo())
            expect(mobile.locator("#generate")).to_be_enabled(timeout=15000)
            mobile.locator("#generate").click()
            mobile.locator("#processing-dialog").wait_for(state="visible")
            expect(mobile.locator("#download-png")).to_be_enabled(timeout=15000)
            assert mobile.request.get(f"http://127.0.0.1:{port}/api/limits").json()["remaining"] == 3
            assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
            assert mobile.locator("#result-meta").inner_text().startswith("413 × 531 px")
            # Upload a fresh image to invalidate the browser mask cache.
            mobile.locator("#file").set_input_files(synthetic_photo())
            # Abandon a request after the server admits it. Native inference may
            # still be running; the allowance and cooldown remain server-owned.
            expect(mobile.locator("#generate")).to_be_enabled(timeout=15000)
            mobile.locator("#generate").click()
            mobile.locator("#processing-dialog").wait_for(state="visible")
            deadline = time.monotonic() + 3
            while time.monotonic() < deadline:
                if mobile.request.get(f"http://127.0.0.1:{port}/api/limits").json()["reason"] == "busy":
                    break
                time.sleep(.05)
            else:
                raise AssertionError("Expected admitted request")
            mobile.locator("#stop-waiting").click()
            expect(mobile.locator("#processing-dialog")).not_to_be_visible()
            expect(mobile.locator("#download-png")).to_be_disabled()
            expect(mobile.locator("#usage-count")).to_contain_text("2 of 5", timeout=15000)
            expect(mobile.locator("#generate")).to_be_enabled(timeout=15000)
            browser.close()
        print("Browser smoke tests passed: upload, fixed ratio resize, custom settings, JPG/PNG, loading dialog, allowance, invalidation, remove, mobile.")
    finally:
        server.should_exit = True
        thread.join(timeout=5)


if __name__ == "__main__":
    run()
