# Passport Photo Maker

A mobile-friendly photo and document preparation tool with exact dimensions, JPEG size control, optional AI background removal, and Indian government form templates. It uses **Cropper.js 1.6.2**, **FastAPI**, **Rembg (U²-Net)** and Pillow. No paid API, account, API key or GPU is required.

## 1. Requirements

- Python 3.11 or 3.12 recommended (64-bit)
- Node.js 18+ and npm
- Internet access for the one-time package installation and initial free model download
- A modern browser (Chrome, Edge, Safari or Firefox)

## 2. Install and run

Extract the ZIP and open a terminal in the `passport-photo-maker` folder (the one containing `app.py`).

### macOS or Linux

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
npm ci
python -m uvicorn app:app --host 127.0.0.1 --port 8000 --workers 1 --no-proxy-headers --no-server-header --limit-concurrency 20
```

### Windows PowerShell

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
.\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000 --workers 1 --no-proxy-headers --no-server-header --limit-concurrency 20
```

Open **http://127.0.0.1:8000** in your browser. Leave the terminal open while using the application. Press `Ctrl+C` to stop it.

If the port is already in use, substitute `8001` in both places. Cropper.js is installed locally, not loaded from a CDN.

## 3. Usage

1. Upload or drop a JPG, PNG or WebP image (up to 32 MB).
2. Choose a photo, signature, impression, declaration or custom preset. Check its source and the latest official notice. Set dimensions in mm or pixels, resolution, and optional JPEG file-size limits.
3. Drag or resize the locked-ratio crop box. Use the zoom controls, mouse wheel or touch pinch. Review the live preview.
4. For general templates, choose whether to preserve the original or use AI to replace the background. Official-form and document templates keep the original content; do not digitally alter photos or signatures where prohibited.
5. Generate and inspect the result. Crop, resize, compression and optional name/date strips run on the device. When AI is enabled, the first request may download the free model (roughly 176 MB). Subsequent edits to the same photo reuse its mask without another inference.
6. Download the JPG (if within the selected KB bounds) or PNG where available. JPG-only presets hide PNG. A minimum size may be impossible to meet naturally; the optional JPEG comment padding adds bytes, not image detail, and is not guaranteed to be accepted. Use it only if allowed by the destination.

See [PRESETS.md](PRESETS.md) for the notice-specific sources and size limitations. The app cannot replace a live capture required inside an official portal.

Examples at 300 DPI:

| Size | Output |
|---|---|
| 35 × 45 mm | 413 × 531 px |
| 50.8 × 50.8 mm (2 × 2 in) | 600 × 600 px |
| 35 × 35 mm | 413 × 413 px |

Pixels = round(mm ÷ 25.4 × DPI). Both formats have DPI metadata; PNG stores pixel density in pixels/metre, so some viewers may display a tiny rounding difference. PNG is lossless; JPEG is compressed and may introduce slight changes near edges. With printing, choose actual size / 100% rather than fit-to-page.

## 4. How it works

```text
Browser: normalize → crop → resize → JPEG/PNG export
            |
            | optional AI only (one reduced image, longest side <=1600 px)
            v
FastAPI: validate → quota / global admission gate → Rembg CPU inference
            |
            v
Browser: cache returned alpha mask → composite → crop → resize → export
```

The alpha mask blends partly transparent boundaries (e.g. fine hair) with the chosen background instead of applying a hard colour threshold. Fully transparent background pixels become white in PNG when white is selected, except for resampling around subject edges. Input images are normalized and capped at 4096 pixels on the longest side in the browser; output is capped at 2400 pixels per side. An upscaled image does not gain detail.

## 5. Privacy and limitations

- Without AI, photo/document pixels never leave the browser through the application. With AI enabled, a reduced JPEG (up to 1600 pixels on the longest side) is sent to the server and a reusable alpha mask is returned. The original, cached mask and output stay in browser memory until replaced or the page closes. The app does not intentionally persist photos or results; multipart uploads may temporarily spool to disk. A hosting operator can inspect an AI upload. Browser-side processing is not a guarantee against a malicious operator who changes the served JavaScript.
- A first-run model download is needed. Once npm/Python dependencies and the model are installed, the app can run offline.
- CPU inference time varies. Hair, glasses, shadows, white clothing and multiple people can confuse segmentation. Review the result manually. The application does not modify facial features, validate biometrics or guarantee acceptance by any issuing authority. Some authorities prohibit digitally edited backgrounds; verify their current rules before submitting.
- Mobile layout is responsive. For access from a phone on a trusted LAN, set `PASSPORT_ALLOWED_HOSTS=localhost,127.0.0.1,<computer-LAN-IP>` and bind to `--host 0.0.0.0`. Open `http://<computer-LAN-IP>:8000` on the phone. This exposes the server to other devices and uses unencrypted HTTP. Keep localhost binding unless needed. For Internet deployment, read SECURITY.md first; the built-in limits are single-process defenses, not a complete production security solution.

## 6. Project layout

```text
passport-photo-maker/
├── app.py               # FastAPI API, Rembg inference and export
├── security.py          # Admission, cooldown and HTTP safeguards
├── SECURITY.md          # Threat model and deployment checklist
├── static/
│   ├── index.html       # Responsive interface
│   ├── style.css        # UI styling
│   ├── app.js           # Upload, crop, preview and mask cache
│   ├── presets.js       # Versioned, editable templates
│   └── export.js        # On-device encoding and DPI metadata
├── PRESETS.md           # Official notice references
├── tests/test_app.py    # Backend checks with deterministic mock segmentation
├── package.json
├── package-lock.json
├── requirements.txt
├── requirements-dev.txt
└── README.md
```

## 7. Tests and troubleshooting

Run the backend unit/API tests:

```bash
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
node --check static/app.js
```

The tests use a synthetic image and simulated segmentation mask, so they don't require downloading the model. To test real inference, upload a real portrait with a non-white background in the browser and generate the photo.

- **Cropper.js missing**: run `npm ci` in this directory and reload the page.
- **Background model failed**: inspect the server terminal. Confirm the requirements installed successfully and that the first model download from GitHub is reachable.
- **Model download is slow**: leave the server running and wait for the initial download. A cached model is reused on subsequent requests. Rembg's cache location is determined by the installed Rembg version; the server terminal prints its download path. You can select a different supported model via the `PASSPORT_MODEL` environment variable before starting the server.
- **Server unavailable**: ensure Uvicorn is still running on the same port. Open `http://127.0.0.1:8000/api/health` to check status.
- **HEIC photo from iPhone**: export it as JPG or PNG first.

The upstream projects are open source: [Cropper.js](https://github.com/fengyuanchen/cropperjs), [Rembg](https://github.com/danielgatis/rembg), [FastAPI](https://github.com/fastapi/fastapi), [Pillow](https://github.com/python-pillow/Pillow). Model weights are downloaded by Rembg and are not included in this ZIP.

### Verification performed for this release

- Seven backend tests passed (including dimensions, invalid requests, alpha compositing, and JPG/PNG metadata).
- Real U²-Net CPU inference completed on a test portrait in Chromium; both downloadable exports were verified at 600 × 600 pixels, 300 DPI.
- A 390 px mobile browser viewport was tested separately, including fixed-ratio corner resizing and real inference at 413 × 531 pixels; no horizontal overflow was detected.
- Tested with Python 3.12, FastAPI 0.141.1, Rembg 2.0.98, Pillow 13.0.0 and Cropper.js 1.6.2. Physical mobile devices and other browsers were not tested.

## UI / UX update

The responsive editor now keeps the crop controls, photo settings, before/after previews and downloads together on desktop. On narrow screens, the controls stack in the order you use them.

- Select or drop a photo; use **Change photo** to replace it or **Remove** to start over.
- Choose **Standard passport photo · 35 × 45 mm** (the default), an alternate preset, or your custom measurements.
- Drag the crop box and its corner handles. Focus the crop area and use arrow keys for small movements (Shift for larger movements), or +/- to zoom.
- The preview updates as you adjust the crop. A warning appears if the selected crop needs enlargement to reach the requested output resolution.
- Click the generation button, compare the result, use **Inspect** for a larger preview, and download either format. A changed crop or output setting invalidates the old result.
- If you encounter an upload or processing error, check the nearby message. The first model download can take a few minutes.
- A generated preview is not a certification of photo compliance; review the edges and the issuing authority's requirements.

No additional runtime dependencies are required for these updates.

### Optional automated browser smoke test

Install Playwright to additionally test the frontend with a synthetic image and a mocked segmentation function:

```bash
python -m pip install -r requirements-dev.txt playwright
python -m playwright install chromium
python tests/browser_smoke.py
python tests/preset_smoke.py
```

This starts a temporary local FastAPI server and checks the editor, cropping, settings, downloads and mobile layout. It does not download or test the real AI model; use a real portrait in the normal application for that check.

## Version 3: processing experience and safeguards

The generation button opens a blocking processing dialog with an animated indeterminate bar and elapsed time. Since Rembg does not report granular completion progress, the app never displays a fabricated percentage. Users can stop waiting, but the current server inference may continue until it finishes. Accepted attempts count against the allowance.

The server enforces a rolling per-client-IP quota, one active processing request across all clients, and a cooldown after real inference. Limits are displayed by the browser and rechecked by the API, so a modified frontend cannot bypass them.

| Environment variable | Default | Meaning |
|---|---:|---|
| PASSPORT_JOB_LIMIT | 5 | Accepted attempts per client IP |
| PASSPORT_WINDOW_SECONDS | 600 | Rolling quota window (seconds) |
| PASSPORT_REST_SECONDS | 10 | Global cooldown after inference (seconds) |
| OMP_NUM_THREADS | 2 | Rembg CPU inference thread setting (defaulted on first inference) |
| PASSPORT_ALLOWED_HOSTS | localhost,127.0.0.1 | Explicit allowed hostnames or IPv4 addresses |

Example on Linux / WSL:

```bash
export PASSPORT_JOB_LIMIT=5
export PASSPORT_WINDOW_SECONDS=600
export PASSPORT_REST_SECONDS=10
python -m uvicorn app:app --host 127.0.0.1 --port 8001 --workers 1 --no-proxy-headers --no-server-header --limit-concurrency 20
```

The public API requires the `X-Photo-Request: 1` header for photo processing. It rejects browser requests with a mismatched origin and accepts multipart photo uploads only. This header is not an authentication token. `GET /api/limits` reports the caller's usage and retry time. HTTP 429 means the allowance is exhausted; 503 plus Retry-After indicates the server is busy or resting.

See [SECURITY.md](SECURITY.md) for limitations, reverse-proxy guidance and disclosure instructions.

## Version 4: government-form presets and low server use

- 28 editable templates with source links, including passport / voter ID / PAN / OCI, IBPS, UPSC, SSC, NEET, JEE and CUET, plus custom sizes and name/date strips.
- Explicit distinction between an official physical or pixel measurement and an editable suggested size. No automatic compliance claim.
- Browser-side JPEG compression and file-size validation, exact output pixels, embedded DPI, and JPG-only rules where specified.
- Signature, thumb/finger and declaration processing does not use AI or consume server inference allowance.
- One optional AI mask request per uploaded photo, cached in memory for subsequent crops, resolution changes, colours and exports. The legacy full-image API remains available under the same server protections.
- The existing rolling IP limit, global concurrency gate and cooldown remain in place. Local exports are not limited by that AI allowance.

Validation: 18 backend tests and both Chromium smoke suites passed, including mobile layout, actual downloaded pixel dimensions/DPI/KB, name/date strips and one-mask reuse. A real CPU Rembg run was also exercised in Chromium. Physical devices, all browsers, public traffic load, authority acceptance and an external penetration test were not tested.

## Version 5: exact form measurements, fit/zoom and export guidance

- Enter a measurement as written on a form (width × height), e.g. `3.5 × 4.5 cm`, `35 x 45 mm`, `2 x 2 in`, or `200 x 230 px`, then click **Apply size**. Use the individual width/height fields for further changes. Physical measurements convert using the selected DPI; pixel dimensions are exact. Switching units preserves the physical size where possible; switching to pixels uses the rounded output pixel count.
- The crop keeps the output aspect ratio. Use the zoom slider, +/- buttons, wheel or pinch to adjust the photo. **Fit photo** centres the original image and scales it to cover the existing crop without letterboxing. It does not detect the face or guarantee official framing. Drag the image or crop for manual alignment.
- The result displays actual JPEG size and the configured size range. The normal JPG download remains disabled if the file does not meet the range. You can edit the KB limits (only if permitted by the form), explicitly retry with metadata padding, or confirm **Download JPG anyway** for a noncompliant file. PNG is not subject to the JPG size limits.
- JPEG quality is already maximised within the selected cap by the browser encoder. Some minimum sizes cannot be reached without padding at fixed dimensions; padding changes file bytes, not picture detail, and a portal may reject or strip it.
- All new controls operate locally and do not trigger another AI job for a cached mask. Backend security and dependencies are unchanged.

Run the new measurement/zoom geometry checks with `node tests/geometry.js`. The expanded `python tests/preset_smoke.py` covers the new UI and export paths when Chromium is installed.

## Version 6: actionable validation and automatic navigation

Invalid output settings now show a red field border and an explanation directly under the affected input. The summary near the generation button lists the specific errors; choose any issue to scroll to and focus that field. When a photo is loaded, **Fix settings** replaces **Prepare image** while settings are invalid and automatically navigates to the first error. The app does not move focus on every keystroke; corrections clear the corresponding warnings immediately. Reduced-motion preferences are respected.

The validator is shared by the UI and export guard, including exact pixel limits, physical dimensions, DPI, min/max JPEG KB, invalid numeric entries and required name/date fields. Invalid settings cannot initiate an AI request. The existing post-export **Edit KB limits** action uses the same focus/scroll behaviour. No backend or dependency changes.

Run `node tests/validation.js` for field validation checks, `node tests/geometry.js` for geometry, and `python tests/preset_smoke.py` for UI integration with Chromium.

## Free public deployment (GitHub Pages)

See [DEPLOY_FREE.md](DEPLOY_FREE.md). The build publishes a browser-only edition using a lightweight U2NETP model in a web worker, preserves V5 Complete features, and adds crawlable guides, privacy, canonical URLs and a sitemap. The original local FastAPI application continues to work. Real browser AI must pass the deployment workflow before publication; browser performance and mask quality vary by device.
