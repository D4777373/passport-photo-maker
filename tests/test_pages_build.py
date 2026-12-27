"""Structural static-build checks without downloading the actual model."""
import tempfile
from pathlib import Path
from unittest import TestCase,mock
from scripts import build_pages
import public_pages

class PagesBuild(TestCase):
    def test_repo_subpath_and_privacy(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);ort=root/"onnxruntime-web";(ort/"dist").mkdir(parents=True)
            for f in ["ort.wasm.min.mjs","ort-wasm-simd-threaded.mjs","ort-wasm-simd-threaded.wasm"]:
                (ort/"dist"/f).write_bytes(b"test asset")
            (ort/"LICENSE").write_text("fixture")
            model=root/"u2netp.onnx";model.write_bytes(b"fixture")
            license=root/"LICENSE";license.write_text("fixture")
            # In CI, the real model's checksum is checked without this mock.
            with mock.patch.object(build_pages.hashlib,"md5") as checksum, mock.patch.object(public_pages,"PUBLIC_BASE",""), mock.patch.dict(public_pages.GUIDES), mock.patch.dict("os.environ",{"GOOGLE_SITE_VERIFICATION":"test_token"}):
                checksum.return_value.hexdigest.return_value="8e83ca70e441ab06c318d82300c84806"
                build_pages.build("https://example.github.io/photo-maker",root/"out",ort,model,license)
            out=root/"out"
            page=(out/"index.html").read_text()
            self.assertIn('src="/photo-maker/static/local-ai.js"',page)
            self.assertIn('href="https://example.github.io/photo-maker/"',page)
            self.assertIn('name="google-site-verification" content="test_token"',page)
            self.assertIn('href="/photo-maker/photo-size-guide/"',page)
            self.assertNotIn("AI sends a reduced photo",page)
            privacy=(out/"privacy/index.html").read_text()
            self.assertIn("Image pixels are not sent",privacy)
            self.assertIn('href="https://example.github.io/photo-maker/privacy/"',privacy)
            self.assertIn("https://example.github.io/photo-maker/privacy/",(out/"sitemap.xml").read_text())
            self.assertFalse((out/"app.py").exists())
            self.assertTrue((out/"models/u2netp.onnx").exists())
    def test_bad_model_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);model=root/"invalid.onnx";model.write_bytes(b"bad")
            with self.assertRaises(ValueError):
                build_pages.build("https://example.github.io/photo-maker",root/"out",root,model,root)
