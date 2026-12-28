# V9 — precision background removal

For the GitHub Pages edition, after the V8 manual mask correction patch.

1. Upload a photograph and crop around one person first.
2. Choose an AI background, then **Precision — SlimSAM + MODNet**.
3. For a busy scene, choose **Select main person** and click/tap the intended person's upper body in the Before preview. Otherwise a central point is used. Choose Prepare image.
4. Review the output. If needed use **Correct background manually** to restore or erase original pixels using the resizable brush.
5. Download JPG/PNG. Check the issuing authority's rules before using an edited image.

The source image is retained for export. Crop-scale inference (bounded to 768 px on the longer edge) avoids sacrificing the model's resolution on irrelevant regions of a full-body photograph. Quantized SlimSAM predicts a target mask; MODNet estimates opacity. A generous subject gate, conservative component cleanup, morphological trimap, luminance-guided filtering and local colour decontamination refine the mask. A rejected subject mask or failed model can result in MODNet-only or U2NETP fallback; the actual method is displayed in the cached-mask note. Deeply occluded or touching people and individual hairs may still need manual work. No claim of guaranteed biometric or government acceptance is made.

The three Precision weight files total about 40 MB before the ONNX Web runtime. They are downloaded lazily from the same static site; no image upload or inference server is used. Fast mode downloads U2NETP only. Processing happens in one worker with progress and cancellation. Background colour, DPI, resizing and compression reuse the mask, while crop changes or selecting another model/subject invalidate it. Manual corrections preserve original pixels; automatic colour decontamination is not reapplied after manually editing the mask.

## Build/deploy

Use the existing GitHub Actions Pages workflow. It obtains model weights from their published repositories, verifies SHA-256 and packages the Apache licenses/notices. Model weights are not committed to your Git tree. Existing ONNX runtime license fixes remain required. The original FastAPI edition retains its existing server-side Rembg behavior: the new Precision selector is shown only in the browser-AI edition.

Tests:
- `node tests/portrait_refine.mjs`: deterministic mathematical tests.
- Existing geometry, validation and mask editor tests.
- `python tests/pages_smoke.py --site-url YOUR_HTTPS_SITE` after building and installing model assets: runs Fast mode and a strict two-model worker test in Chromium, before deployment. Synthetic smoke inputs verify the execution path, not accuracy on photographs.
- For a local static build, run the existing `scripts/build_pages.py` command, then `python scripts/install_precision_models.py _site`. Serve the built site at the path matching its base URL.

Compare difficult photos against Fast mode and inspect the hair, shoulders, ears, and background people before downloading. If the device runs out of memory or times out, choose Fast mode.
