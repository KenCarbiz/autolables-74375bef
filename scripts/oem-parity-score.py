"""Baseline for same-VIN, same-layout print comparisons. No white-pixel pass."""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np
from scipy import ndimage as ndi
from PIL import Image,ImageOps
import fitz


ZONES={
    "top_left": (0,0,.5,.24),
    "top_right": (.5,0,1,.24),
    "body_left": (0,.24,.5,.83),
    "body_right": (.5,.24,1,.83),
    "footer": (0,.83,1,1),
}
WEIGHT=[.16,.16,.27,.27,.14]
SCALE=1.5
SIGMA=8 # approx 4 mm in print: local content/color structure rather than plain white area
EDGE_TOL_PX=2 # at 108 dpi, about 0.47 mm

def raster(pdf, rotate=0):
    with fitz.open(pdf) as doc:
        if not doc.is_pdf or len(doc)!=1: raise ValueError("expected a one-page PDF")
        page=doc[0]
        if rotate:
            page.set_rotation((page.rotation + rotate) % 360)
        pic=page.get_pixmap(matrix=fitz.Matrix(SCALE,SCALE),colorspace=fitz.csRGB,alpha=False)
        im=Image.frombytes("RGB",(pic.width,pic.height),pic.samples)
        return im,(page.rect.width,page.rect.height)

def grade(a,b):
    # RGB edge preserves colored panels rather than accidentally treating them as text.
    ink=lambda im:1-np.asarray(im,dtype=np.float32)/255.0
    aa,bb=(ink(im) for im in (a,b))
    def edges(x):
        y=ndi.gaussian_filter(x,sigma=(.6,.6,0))
        dx=np.gradient(y,axis=1); dy=np.gradient(y,axis=0)
        return (np.maximum(abs(dx),abs(dy)).max(axis=-1)>.09)
    ea,eb=edges(aa),edges(bb)
    if min(ea.sum(), eb.sum()) < 100:
        raise ValueError("Both PDFs must contain visible label content")
    dda=ndi.distance_transform_edt(~ea) if ea.any() else np.full(ea.shape,np.inf)
    ddb=ndi.distance_transform_edt(~eb) if eb.any() else np.full(eb.shape,np.inf)
    ink_a=ndi.gaussian_filter(aa,sigma=(SIGMA,SIGMA,0))
    ink_b=ndi.gaussian_filter(bb,sigma=(SIGMA,SIGMA,0))
    def loss(A,B):
        return 1-float(np.abs(A-B).sum())/float((A+B).sum()) if (A+B).sum()>0 else 1.0
    h,w=ea.shape
    results={}
    for z, (x1,y1,x2,y2) in ZONES.items():
        sel=np.s_[round(y1*h):round(y2*h),round(x1*w):round(x2*w)]
        aa0,bb0=ea[sel],eb[sel]
        na,nb=aa0.sum(),bb0.sum()
        p=(float((aa0&(ddb[sel]<=EDGE_TOL_PX)).sum())/na) if na else 0.
        r=(float((bb0&(dda[sel]<=EDGE_TOL_PX)).sum())/nb) if nb else 0.
        e=(2*p*r/(p+r)) if p+r else float(not na and not nb)
        i=loss(ink_a[sel],ink_b[sel])
        results[z]={"score":round(100*(.60*i+.40*e),2),"content_color":round(100*i,2),"edge":round(100*e,2)}
    diff=np.minimum(1.,np.abs(ink_a-ink_b).mean(axis=-1)*3.0)
    return results,round(sum(v["score"]*w for v,w in zip(results.values(),WEIGHT)),2),Image.fromarray(np.uint8(diff*255))

def compare(src, actual, output, rotate_original=0):
    b,b0=raster(actual)
    a,a0=raster(src,rotate_original)
    geo=all(abs(x-y)<=.25 for x,y in zip(a0,b0))
    if a.size!=b.size: a=a.resize(b.size,Image.Resampling.LANCZOS)
    zones,index,delta=grade(a,b)
    d=Image.blend(a.convert("RGB"),b.convert("RGB"),.5)
    delta=ImageOps.colorize(delta,"#ffffff","#8a1438")
    delta.thumbnail((1050,690))
    d.thumbnail((1050,690))
    output.mkdir(parents=True, exist_ok=True)
    delta.save(output/"difference-heatmap.png")
    d.save(output/"overlay.png")
    return {"scorer":"oem-raw-layout-v1","visual_index":index,"geometry_pass":geo,"source_dimensions_pt":a0,"pdf_dimensions_pt":b0,
            "zones":zones,"geometry_gate_note":"A resized geometry mismatch is diagnostic, never a pass.",
            "source_sha256":hashlib.sha256(src.read_bytes()).hexdigest(),
            "candidate_sha256":hashlib.sha256(actual.read_bytes()).hexdigest(), "rotate_original":rotate_original,
            "mode":"Raw layout diagnostic; includes disclosures and QR. Not compliance, a same-VIN check, or release assurance."}

if __name__ == "__main__":
    cli = argparse.ArgumentParser(description="Compare an authenticated OEM label and a matching AutoLabels PDF.")
    cli.add_argument("original", type=Path, help="Unaltered, VIN-matched OEM target.")
    cli.add_argument("candidate", type=Path, help="Same VIN and data. Provenance must be verified separately.")
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--rotate-original", type=int, choices=(0,90,180,270), default=0, help="Set only for a confirmed sideways original.")
    args = cli.parse_args()
    result = compare(args.original, args.candidate, args.output, args.rotate_original)
    text = json.dumps(result, indent=2)
    (args.output / "measurement.json").write_text(text + "\n")
    print(text)
