"""Fetch verified model assets at build time; never at user-photo processing time."""
import hashlib
from pathlib import Path
import subprocess
import sys

ASSETS = {
    "slimsam-encoder.onnx": ("https://huggingface.co/Xenova/slimsam-77-uniform/resolve/5850ab45f587c112167512ffef949107115e26a0/onnx/vision_encoder_quantized.onnx", "cce23c7b2e5d4f330932738fb67ba518e04b0d99ccdd1cccd22a7da4e01f2971"),
    "slimsam-decoder.onnx": ("https://huggingface.co/Xenova/slimsam-77-uniform/resolve/5850ab45f587c112167512ffef949107115e26a0/onnx/prompt_encoder_mask_decoder_quantized.onnx", "cb90b279f549d2cab7fd6e20c38522438c65d84bdcca3d2a764cff7d857fdce2"),
    "modnet.onnx": ("https://huggingface.co/Xenova/modnet/resolve/7e0f55f28727b43369531f75e0539ecc4912af82/onnx/model.onnx", "07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9"),
}

def fetch(url, path):
    subprocess.run(["curl","--fail","--location","--retry","3","--max-time","240","--output",str(path),url],check=True)

def install(site):
    models=site/"models";licenses=site/"licenses"
    models.mkdir(exist_ok=True);licenses.mkdir(exist_ok=True)
    for name,(url,digest) in ASSETS.items():
        destination=models/name
        fetch(url,destination)
        if hashlib.sha256(destination.read_bytes()).hexdigest()!=digest:
            destination.unlink()
            raise ValueError("Model checksum mismatch: "+name)
    for name,url in {
        "SlimSAM-LICENSE.txt":"https://raw.githubusercontent.com/czg1225/SlimSAM/master/LICENSE",
        "MODNet-LICENSE.txt":"https://raw.githubusercontent.com/ZHKKKe/MODNet/master/LICENSE",
    }.items():
        fetch(url,licenses/name)
        if "Apache License" not in (licenses/name).read_text():raise ValueError("Unexpected license: "+name)
    (licenses/"portrait-models.txt").write_text(
        "SlimSAM: https://github.com/czg1225/SlimSAM (Apache-2.0)\n"
        "ONNX export: https://huggingface.co/Xenova/slimsam-77-uniform\n"
        "MODNet: https://github.com/ZHKKKe/MODNet (Apache-2.0)\n"
        "ONNX export: https://huggingface.co/Xenova/modnet\n"
        "Local inference and mask refinement added by this application.\n",encoding="utf-8")
    page=licenses/"index.html"
    if page.exists():
        html=page.read_text()
        extra="".join('<li><a href="'+f+'">'+f+'</a></li>' for f in ["SlimSAM-LICENSE.txt","MODNet-LICENSE.txt","portrait-models.txt"])
        page.write_text(html.replace("</ul>",extra+"</ul>",1))
    privacy=site/"privacy/index.html"
    if privacy.exists():
        html=privacy.read_text().replace("downloads the U2NETP model and runtime","downloads the selected model files (SlimSAM and MODNet in Precision mode, or U2NETP in Fast mode) and runtime")
        privacy.write_text(html)

if __name__=="__main__":
    install(Path(sys.argv[1]))
