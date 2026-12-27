"""Local-only passport photo editor. No photos are saved by the application."""
import base64
import io
import math
import os
import threading
from pathlib import Path
from typing import Annotated, Literal

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse, PlainTextResponse, Response
from fastapi.exceptions import RequestValidationError
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware
from security import AdmissionGate, SecurityMiddleware, client_key
import public_pages
from PIL import Image, ImageOps, UnidentifiedImageError

ROOT = Path(__file__).resolve().parent
MAX_UPLOAD = 32 * 1024 * 1024
MAX_PIXELS = 20_000_000
MAX_OUTPUT_SIDE = 2400
Image.MAX_IMAGE_PIXELS = MAX_PIXELS
MODEL = os.getenv("PASSPORT_MODEL", "u2net")
_session = None
_inference_lock = threading.Lock()
gate = AdmissionGate()
app = FastAPI(title="Passport Photo Maker", docs_url=None, redoc_url=None,
              openapi_url=None, redirect_slashes=False)
allowed_hosts = [h.strip() for h in os.getenv("PASSPORT_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h.strip()]
if not allowed_hosts or "*" in allowed_hosts:
    raise RuntimeError("Specify explicit PASSPORT_ALLOWED_HOSTS")
if public_pages.PUBLIC_BASE and public_pages.PUBLIC_BASE.removeprefix("https://") not in allowed_hosts:
    raise RuntimeError("PASSPORT_PUBLIC_URL hostname must appear in PASSPORT_ALLOWED_HOSTS")
app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts, www_redirect=False)
app.add_middleware(SecurityMiddleware, gate=gate)
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")


@app.exception_handler(RequestValidationError)
async def invalid_request(request, exc):
    return JSONResponse({"detail": "Invalid photo or crop settings."}, status_code=422)


@app.get("/", include_in_schema=False)
def home():
    return HTMLResponse(public_pages.home_html())


@app.get("/photo-size-guide", include_in_schema=False)
@app.get("/jpeg-compression-guide", include_in_schema=False)
@app.get("/privacy", include_in_schema=False)
def public_guide(request: Request):
    return HTMLResponse(public_pages.guide_html(request.url.path))


@app.get("/robots.txt", include_in_schema=False)
def robots():
    return PlainTextResponse(public_pages.robots_text())


@app.get("/sitemap.xml", include_in_schema=False)
def sitemap():
    if not public_pages.PUBLIC_BASE:
        raise HTTPException(404)
    return Response(public_pages.sitemap_xml(), media_type="application/xml")


@app.get("/vendor/{filename}", include_in_schema=False)
def cropper_asset(filename: str):
    if filename not in {"cropper.min.js", "cropper.min.css"}:
        raise HTTPException(404)
    path = ROOT / "node_modules" / "cropperjs" / "dist" / filename
    if not path.is_file():
        raise HTTPException(503, "Cropper.js is missing. Run npm install in the project directory.")
    return FileResponse(path)


@app.get("/api/health")
def health():
    return {"status": "ok", "model": MODEL, "model_loaded": _session is not None,
            "cropper_installed": (ROOT / "node_modules/cropperjs/dist/cropper.min.js").is_file()}


@app.get("/api/limits")
def limits(request: Request):
    return gate.snapshot(client_key(request.scope))


def read_image(raw: bytes) -> Image.Image:
    if not raw or len(raw) > MAX_UPLOAD:
        raise HTTPException(413, "Photo is empty or exceeds 32 MB.")
    try:
        with Image.open(io.BytesIO(raw)) as src:
            if src.format not in {"JPEG", "PNG", "WEBP"}:
                raise HTTPException(415, "Use a JPEG, PNG or WebP photo.")
            if getattr(src, "n_frames", 1) != 1:
                raise HTTPException(400, "Choose a still photograph, not an animated image.")
            if src.width * src.height > MAX_PIXELS:
                raise HTTPException(413, "Photo exceeds 20 megapixels.")
            return ImageOps.exif_transpose(src).convert("RGBA")
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise HTTPException(413, "Photo exceeds the image size limit.") from None
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(400, "The selected file is not a readable photo.") from None


def dimensions(width_mm: float, height_mm: float, dpi: int) -> tuple[int, int]:
    if not all(math.isfinite(v) and 10 <= v <= 100 for v in (width_mm, height_mm)):
        raise HTTPException(422, "Width and height must be between 10 and 100 mm.")
    if not 72 <= dpi <= 600:
        raise HTTPException(422, "DPI must be between 72 and 600.")
    w, h = (math.floor(v / 25.4 * dpi + 0.5) for v in (width_mm, height_mm))
    if max(w, h) > MAX_OUTPUT_SIDE:
        raise HTTPException(422, "Output is too large. Choose smaller dimensions or DPI.")
    return w, h


def crop_bounds(image: Image.Image, x: float, y: float, w: float, h: float,
                aspect: float) -> tuple[float, float, float, float]:
    if not all(math.isfinite(v) for v in (x, y, w, h)) or min(w, h) < 2:
        raise HTTPException(422, "Invalid crop box.")
    if abs(w / h / aspect - 1) > 0.015:
        raise HTTPException(422, "Crop box does not match the selected photo ratio.")
    if x < -1 or y < -1 or x + w > image.width + 1 or y + h > image.height + 1:
        raise HTTPException(422, "Crop box must be inside the photo.")
    return max(0.0, x), max(0.0, y), min(float(image.width), x+w), min(float(image.height), y+h)


def segment(image: Image.Image) -> Image.Image:
    """Lazily cache the local ONNX model; serialize inference to limit memory use."""
    global _session
    os.environ.setdefault("OMP_NUM_THREADS", "2")
    from rembg import new_session, remove
    with _inference_lock:
        if _session is None:
            _session = new_session(MODEL, providers=["CPUExecutionProvider"])
        return remove(image, session=_session).convert("RGBA")


def white_background(foreground: Image.Image) -> Image.Image:
    white = Image.new("RGBA", foreground.size, (255, 255, 255, 255))
    return Image.alpha_composite(white, foreground.convert("RGBA")).convert("RGB")


def encode(image: Image.Image, fmt: str, dpi: int) -> str:
    output = io.BytesIO()
    options = {"dpi": (dpi, dpi)}
    if fmt == "JPEG":
        options.update(quality=97, subsampling=0, optimize=True)
    image.save(output, format=fmt, **options)
    return base64.b64encode(output.getvalue()).decode("ascii")


@app.post("/api/process")
def process(
    request: Request,
    photo: Annotated[UploadFile, File()],
    x: Annotated[float, Form()], y: Annotated[float, Form()],
    crop_width: Annotated[float, Form()], crop_height: Annotated[float, Form()],
    width_mm: Annotated[float, Form()], height_mm: Annotated[float, Form()],
    dpi: Annotated[int, Form()],
    mode: Annotated[Literal["photo", "mask"], Form()] = "photo",
):
    try:
        image = read_image(photo.file.read(MAX_UPLOAD + 1))
    finally:
        photo.file.close()
    if mode == "mask":
        if max(image.size) > 1600:
            raise HTTPException(422, "AI mask input exceeds 1600 pixels per side.")
    else:
        size = dimensions(width_mm, height_mm, dpi)
        box = crop_bounds(image, x, y, crop_width, crop_height, width_mm / height_mm)
    request.state.inference_started = True
    try:
        foreground = segment(image)
    except Exception as exc:
        # Keep paths and raw exception detail out of the browser response.
        import logging
        logging.getLogger(__name__).exception("Background model failed")
        raise HTTPException(503, "Background processing is temporarily unavailable. Please try again later.") from exc
    if foreground.size != image.size:
        raise HTTPException(500, "Background model returned an unexpected image size.")
    if mode == "mask":
        # Only transmit the alpha channel; original pixels remain in the browser.
        return {"width": image.width, "height": image.height,
                "mask": encode(foreground.getchannel("A"), "PNG", 96)}
    result = white_background(foreground).resize(size, Image.Resampling.LANCZOS, box=box)
    return {"width": size[0], "height": size[1], "dpi": dpi,
            "png": encode(result, "PNG", dpi), "jpg": encode(result, "JPEG", dpi)}
