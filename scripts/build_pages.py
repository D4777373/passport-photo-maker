"""Create a static GitHub Pages site from the same editor."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import sys
from urllib.parse import urlsplit
from xml.sax.saxutils import escape
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import public_pages

def build(base_url, output, ort_dir, model, model_license):
    base=base_url.rstrip("/")
    parsed=urlsplit(base)
    if parsed.scheme!="https" or not parsed.hostname or parsed.query or parsed.fragment or parsed.username or parsed.password or not re.fullmatch(r"(/[A-Za-z0-9._-]+)*",parsed.path):
        raise ValueError("Use the actual HTTPS GitHub Pages base URL, including the repository path")
    output=output.resolve()
    if output==ROOT or output.exists():
        raise ValueError("Output must be a new directory")
    if hashlib.md5(model.read_bytes()).hexdigest()!="8e83ca70e441ab06c318d82300c84806":
        raise ValueError("U2NETP model checksum differs from rembg's published checksum")
    public_pages.PUBLIC_BASE=base
    prefix=parsed.path.rstrip("/")
    privacy=public_pages.GUIDES["/privacy"]
    public_pages.GUIDES["/privacy"]=(privacy[0], "Privacy in the no-server edition.", """
<h1>Privacy and image processing</h1><p>This static edition processes photographs, signatures and impressions entirely on your device. Image pixels are not sent to GitHub or an AI server. The first optional background-removal job downloads the U2NETP model and runtime; your browser then runs the model locally.</p>
<p>The web host receives normal connection information, including IP addresses, as described in the <a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub Privacy Statement</a>. No user accounts, analytics or tracking scripts are included in the application. Downloaded files stay on your device. Images and masks are held in browser memory until replaced or the page closes.</p>
<p>This is an independent, non-government tool. Check the relevant application instructions and complete mandatory live photo capture inside the official portal. Review the model output before submitting.</p>
<p>AI attribution: <a href="https://github.com/xuebinqin/U-2-Net">U²-Net, Qin et al.</a>, ONNX conversion distributed by <a href="https://github.com/danielgatis/rembg">Rembg</a>, inference with <a href="https://onnxruntime.ai/">ONNX Runtime Web</a>.</p><p><a href="/licenses/">Third-party notices</a></p>
""")
    output.mkdir(parents=True)
    shutil.copytree(ROOT/"static",output/"static",ignore=shutil.ignore_patterns("index.html"))
    vendor=output/"vendor";vendor.mkdir()
    for filename in ["cropper.min.js","cropper.min.css"]:
        shutil.copy2(ROOT/"node_modules/cropperjs/dist"/filename,vendor/filename)
    ort=vendor/"ort";ort.mkdir()
    for filename in ["ort.wasm.min.mjs","ort-wasm-simd-threaded.mjs","ort-wasm-simd-threaded.wasm"]:
        shutil.copy2(ort_dir/"dist"/filename,ort/filename)
    models=output/"models";models.mkdir();shutil.copy2(model,models/"u2netp.onnx")
    licenses=output/"licenses";licenses.mkdir()
    shutil.copy2(model_license,licenses/"U2NET-LICENSE.txt")
    for src in [ort_dir,ROOT/"node_modules/cropperjs"]:
        matches=[p for p in src.iterdir() if p.is_file() and (p.name.lower().startswith("license") or "notice" in p.name.lower())]
        if not matches: raise ValueError("Missing third-party license notices: "+str(src))
        for p in matches: shutil.copy2(p,licenses/(src.name+"-"+p.name))
    (licenses/"index.html").write_text('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Third-party notices</title><h1>Third-party notices</h1><ul>'+''.join('<li><a href="'+p.name+'">'+p.name+'</a></li>' for p in licenses.iterdir())+'</ul></html>',encoding="utf-8")
    def rewrite(html):
        for path in public_pages.GUIDES:
            html=html.replace('href="'+path+'"','href="'+path+'/"').replace('href="'+base+path+'"','href="'+base+path+'/"')
        html=re.sub(r'(href|src)="/(?!/)',lambda m:m[1]+'="'+prefix+'/',html)
        csp='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'wasm-unsafe-eval\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' blob: data:; connect-src \'self\'; worker-src \'self\'; object-src \'none\'; base-uri \'none\'; form-action \'self\'"><meta name="referrer" content="no-referrer">'
        return html.replace('<meta charset="utf-8">','<meta charset="utf-8">'+csp,1)
    home=public_pages.home_html().replace('<!-- SEARCH_VERIFICATION -->','')
    verification=os.getenv("GOOGLE_SITE_VERIFICATION","").strip()
    if verification:
        if not re.fullmatch(r"[A-Za-z0-9_=-]+",verification): raise ValueError("Invalid Search Console verification token")
        home=home.replace("</head>",'<meta name="google-site-verification" content="'+verification+'"></head>',1)
    home=home.replace('<script defer src="/static/app.js"></script>','<script defer src="/static/local-ai.js"></script><script defer src="/static/app.js"></script>')
    home=home.replace('Crop and compression run in your browser; optional AI sends a reduced photo to the app server.','Crop, compression and optional AI background removal run in your browser.')
    home=home.replace('without sending them to the AI server','without uploading them to a server')
    (output/"index.html").write_text(rewrite(home),encoding="utf-8")
    for path in public_pages.GUIDES:
        directory=output/path.lstrip("/");directory.mkdir()
        (directory/"index.html").write_text(rewrite(public_pages.guide_html(path)),encoding="utf-8")
    urls=[base+"/",*[base+path+"/" for path in public_pages.GUIDES]]
    (output/"sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+''.join('<url><loc>'+escape(url)+'</loc></url>' for url in urls)+'</urlset>',encoding="utf-8")
    (output/"robots.txt").write_text("User-agent: *\nAllow: /\nSitemap: "+base+"/sitemap.xml\n",encoding="utf-8")
    (output/".nojekyll").touch()

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("--base-url",required=True);p.add_argument("--output",type=Path,default=Path("_site"));p.add_argument("--ort-dir",type=Path,required=True);p.add_argument("--model",type=Path,required=True);p.add_argument("--model-license",type=Path,required=True)
    a=p.parse_args();build(a.base_url,a.output,a.ort_dir,a.model,a.model_license)
