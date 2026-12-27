"""Crawlable pages, configured canonical URLs and discovery files."""
from html import escape
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from xml.sax.saxutils import escape as xml_escape

ROOT = Path(__file__).resolve().parent

def configured_base():
    value = os.getenv("PASSPORT_PUBLIC_URL", "").strip().rstrip("/")
    if not value:
        return ""
    parts = urlsplit(value)
    if (parts.scheme != "https" or not parts.hostname or parts.path or parts.query
        or parts.fragment or parts.username or parts.password or parts.port is not None
        or not re.fullmatch(r"[a-zA-Z0-9.-]+", parts.hostname)
        or "." not in parts.hostname):
        raise RuntimeError("PASSPORT_PUBLIC_URL must be an HTTPS domain origin, without a path or port")
    return "https://" + parts.hostname.lower()

PUBLIC_BASE = configured_base()
HOME_TITLE = "Free Passport Photo Maker | Resize Photos & Signatures Online"
HOME_DESCRIPTION = "Crop passport photos, resize to exact pixels or centimetres, compress JPGs to KB limits, and prepare Indian exam signatures and thumb impressions. Optional AI background removal."

GUIDES = {
    "/photo-size-guide": (
        "Passport photo dimensions: mm, cm, inches and pixels",
        "Convert physical photo dimensions to pixels, choose DPI, and understand Indian application photo presets.",
        """
<h1>Passport photo dimensions: mm, cm, inches and pixels</h1>
<p>The size printed on your application is not always the same as the size of the digital upload. Start with the exact requirement from the form, then set the appropriate units in the editor.</p>
<h2>Convert measurements at 300 DPI</h2>
<div class="guide-table"><table><thead><tr><th>Physical size</th><th>Pixel dimensions</th></tr></thead><tbody>
<tr><td>35 × 45 mm (3.5 × 4.5 cm)</td><td>413 × 531 px</td></tr>
<tr><td>25 × 35 mm (2.5 × 3.5 cm)</td><td>295 × 413 px</td></tr>
<tr><td>2 × 2 inches</td><td>600 × 600 px</td></tr>
<tr><td>4 × 6 inches</td><td>1200 × 1800 px</td></tr></tbody></table></div>
<p>Calculation: pixels = round(millimetres ÷ 25.4 × DPI). If the application already specifies pixels, enter those directly instead. DPI is print-density metadata; increasing DPI does not recover detail from a blurry source.</p>
<h2>Prepare an Indian application photo</h2>
<ol><li>Read the current official notice. Select the corresponding template or enter the exact dimensions yourself.</li><li>Upload a clear original photograph. Adjust the locked crop, zoom and positioning so the required head and shoulders are visible.</li><li>Keep the original background when editing is prohibited. Complete mandatory live capture inside the official portal.</li><li>Set the required JPEG size range, review the actual exported dimensions and bytes, and download.</li></ol>
<h2>Examples of official instructions</h2>
<p><a href="https://voters.eci.gov.in/guidelines/Form-6_en.pdf">ECI Form 6</a> asks for a 35 × 45 mm portrait. <a href="https://www.protean-tinpan.com/downloads/pan/download/Form_49A.PDF">Printed PAN Form 49A</a> uses a 25 × 35 mm rectangular photo. Online workflows may have separate rules. Our exam presets link to the notices used to define them; they do not certify acceptance.</p>
<p><a class="button primary" href="/#editor-heading">Open photo editor</a></p>
<p>Need a particular file size? Read the <a href="/jpeg-compression-guide">JPEG compression guide</a>.</p>
"""
    ),
    "/jpeg-compression-guide": (
        "Compress a photo or signature to 20–50 KB, 100 KB or a custom size",
        "Learn how exact pixels, JPEG quality and file-size limits work together when preparing application photos and signatures.",
        """
<h1>Compress a photo or signature to a required KB range</h1>
<p>Application portals may require both particular pixel dimensions and a file size range. A 200 × 230 pixel image can have very different file sizes depending on texture, colour and JPEG quality.</p>
<h2>How to resize and compress a JPG</h2>
<ol><li>Choose the form preset or custom dimensions in the editor.</li><li>Frame the original photo or signature. Avoid cropping off any required part of the signature or impression.</li><li>Enter the minimum and maximum JPG sizes exactly as the form specifies.</li><li>Select Prepare image and compare actual size against the range. Download only after checking image clarity and the form requirements.</li></ol>
<h2>Why a JPEG can be smaller than the minimum</h2>
<p>A small image with a white background may naturally be smaller than the requested minimum even at maximum JPEG quality. Increasing the export dimensions only helps if those dimensions are allowed by your form. Optional JPEG comment padding increases bytes but not detail, and some portals may remove or reject it. Do not change official limits simply to suppress a warning.</p>
<h2>Why a JPEG can exceed the maximum</h2>
<p>The editor attempts lower JPEG quality while keeping your selected pixel dimensions. If it still cannot satisfy the maximum, check whether the form permits a smaller image or different dimensions. The editor labels a noncompliant download rather than claiming it meets the rules.</p>
<h2>Signatures and thumb impressions</h2>
<p>Use an original scan or photograph of your own writing or impression. Crop the required area, retain the original marks, and follow the ink, background, dimensions and file format instructions in the relevant notice. These operations run in the browser without an AI upload.</p>
<p><a class="button primary" href="/#editor-heading">Open photo and signature editor</a></p>
<p>For physical dimensions, see the <a href="/photo-size-guide">photo size conversion guide</a>.</p>
"""
    ),
    "/privacy": (
        "Privacy and image processing",
        "How image processing, optional background removal and server request limits work in Passport Photo Maker.",
        """
<h1>Privacy and image processing</h1>
<h2>Images and local editing</h2><p>When you keep the original background, cropping, sizing, compression and downloading happen in your browser. Signatures, impressions and other non-AI templates are processed locally. Your selected image and output remain in browser memory until you replace them or close the page; downloaded files remain on your device.</p>
<h2>Optional AI background removal</h2><p>Choosing AI background removal sends a reduced photograph to the server for segmentation. The server returns an alpha mask; the browser uses it to compose the result. The application does not intentionally save original photos or output images. Temporary multipart files and process memory can contain the uploaded image during processing. A server operator with sufficient access can inspect those data. Do not send sensitive photographs to a host you do not trust.</p>
<h2>Request limits</h2><p>The server uses client IP addresses to enforce an anonymous, in-memory rolling quota. This state is bounded and resets on server restart. Hosting infrastructure may retain connection or security logs. No user account, advertising or third-party analytics is built into this application.</p>
<h2>Independent tool</h2><p>This is not a government service or an official application portal. Check the latest issuing authority rules before submitting a file. It does not replace mandatory live capture or guarantee photo acceptance.</p>
"""
    ),
}
NAV = '<nav aria-label="Resources" class="resource-nav"><a href="/">Photo editor</a><a href="/photo-size-guide">Photo size guide</a><a href="/jpeg-compression-guide">JPEG compression guide</a><a href="/privacy">Privacy</a></nav>'

def seo_head(path, title, description):
    canonical = ('<link rel="canonical" href="' + escape(PUBLIC_BASE + path, quote=True) + '">') if PUBLIC_BASE else '<meta name="robots" content="noindex,follow">'
    return ('<meta name="description" content="' + escape(description, quote=True) + '">' + canonical +
            '<meta property="og:type" content="website"><meta property="og:title" content="' + escape(title, quote=True) +
            '"><meta property="og:description" content="' + escape(description, quote=True) + '">')

def home_html():
    content = (ROOT / "static/index.html").read_text(encoding="utf-8")
    return content.replace("<!-- SEO_HEAD -->", seo_head("/", HOME_TITLE, HOME_DESCRIPTION))

def guide_html(path):
    title, description, body = GUIDES[path]
    contact = os.getenv("PASSPORT_CONTACT_EMAIL", "").strip()
    if path == "/privacy" and contact:
        body += '<h2>Contact</h2><p>Privacy or service questions: ' + escape(contact) + '.</p>'
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
            '<title>' + escape(title) + ' | Passport Photo Maker</title>' + seo_head(path, title, description) +
            '<link rel="stylesheet" href="/static/style.css"></head><body><header class="topbar"><div class="shell head">'
            '<a class="brand" href="/">Passport Photo Maker</a></div></header><main class="shell"><article class="panel guide-page">' +
            body + '</article>' + NAV + '</main></body></html>')

def robots_text():
    if not PUBLIC_BASE:
        return "User-agent: *\nDisallow: /\n"
    return "User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: " + PUBLIC_BASE + "/sitemap.xml\n"

def sitemap_xml():
    urls = ["/", *GUIDES]
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + "".join(
        "<url><loc>" + xml_escape(PUBLIC_BASE + path) + "</loc></url>" for path in urls) + "</urlset>"
