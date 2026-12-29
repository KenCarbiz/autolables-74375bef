"""Baseline for same-VIN, same-layout print comparisons. No white-pixel pass."""
import argparse
import hashlib
import json
import re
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

def grade(a,b,exclude=None):
    # RGB edge preserves colored panels rather than accidentally treating them as text.
    ink=lambda im:1-np.asarray(im,dtype=np.float32)/255.0
    aa,bb=(ink(im) for im in (a,b))
    if exclude is not None:
        # Same points in each sheet. Erase excluded pixels before finding edges or blurring ink.
        aa[exclude]=0
        bb[exclude]=0
    def edges(x):
        y=ndi.gaussian_filter(x,sigma=(.6,.6,0))
        dx=np.gradient(y,axis=1); dy=np.gradient(y,axis=0)
        return (np.maximum(abs(dx),abs(dy)).max(axis=-1)>.09)
    ea,eb=edges(aa),edges(bb)
    if exclude is not None:
        near=ndi.binary_dilation(exclude,iterations=EDGE_TOL_PX+2)
        ea[near]=False
        eb[near]=False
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
        valid = ~exclude[sel] if exclude is not None else slice(None)
        i=loss(ink_a[sel][valid],ink_b[sel][valid])
        results[z]={"score":round(100*(.60*i+.40*e),2),"content_color":round(100*i,2),"edge":round(100*e,2)}
    diff=np.minimum(1.,np.abs(ink_a-ink_b).mean(axis=-1)*3.0)
    return results,round(sum(v["score"]*w for v,w in zip(results.values(),WEIGHT)),2),Image.fromarray(np.uint8(diff*255))

def approved_mask(manifest, source_digest, dimensions, size):
    if source_digest != manifest.get("source_sha256") or list(dimensions) != manifest.get("dimensions_pt"):
        raise ValueError("Scope must match the pinned OEM source and dimensions")
    w,h=size
    mask=np.zeros((h,w),dtype=bool)
    regions=manifest.get("regions",[])
    if not regions:
        raise ValueError("Mask must enumerate specific approved exclusions")
    for item in regions:
        if item.get("reason") not in {"required_notice","qr_replacement","oem_ad"} or not item.get("description","").strip():
            raise ValueError("An approved exclusion must have an allowed reason and a description")
        x0,y0,x1,y1=item["rect_pt"]
        dw,dh=dimensions
        if not (0<=x0<x1<=dw and 0<=y0<y1<=dh):
            raise ValueError("Exclusion outside the physical sheet")
        mask[round(y0*h/dh):round(y1*h/dh),round(x0*w/dw):round(x1*w/dw)]=True
    if mask.mean() > .20:
        raise ValueError("Manual methodology review required for >20% excluded area")
    for zone,(x0,y0,x1,y1) in ZONES.items():
        if mask[round(y0*h):round(y1*h),round(x0*w):round(x1*w)].mean()>.40:
            raise ValueError(f"Over 40% of {zone} excluded")
    return mask

def compare(src, actual, output, rotate_original=0, manifest_path=None):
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
    source_digest=hashlib.sha256(src.read_bytes()).hexdigest()
    report={"scorer":"oem-raw-layout-v1","visual_index":index,"geometry_pass":geo,"source_dimensions_pt":a0,"pdf_dimensions_pt":b0,
            "zones":zones,"geometry_gate_note":"A resized geometry mismatch is diagnostic, never a pass.",
            "source_sha256":source_digest,
            "candidate_sha256":hashlib.sha256(actual.read_bytes()).hexdigest(), "rotate_original":rotate_original,
            "mode":"Raw layout diagnostic; includes disclosures and QR. Not compliance, a same-VIN check, or release assurance."}

    if manifest_path:
        if not geo:
            raise ValueError("Physical sheet geometry must match for the comparable release gate")
        manifest=json.loads(manifest_path.read_text())
        vin=manifest.get("reference_vin","")
        if not re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}",vin):
            raise ValueError("Comparison manifest needs the exact reference VIN")
        for pdf in (src,actual):
            with fitz.open(pdf) as doc:
                if not re.search(r"(?<![A-Z0-9])"+vin+r"(?![A-Z0-9])",doc[0].get_text().upper()):
                    raise ValueError(f"Exact reference VIN not in printable text: {pdf.name}")
        mask=approved_mask(manifest,source_digest,a0,a.size)
        comparable,score,_=grade(a,b,mask)
        # Draw the excluded geometry on a separate diagnostic, not the PDFs.
        marked=Image.blend(a,b,.5)
        marked_arr=np.array(marked)
        marked_arr[mask]=(marked_arr[mask].astype(float)*.46 + np.array([55,115,242])*.54).astype(np.uint8)
        marked=Image.fromarray(marked_arr)
        marked.thumbnail((1050,690))
        marked.save(output/"approved-exclusions.png")
        report["comparable"]={"scorer":"oem-comparable-layout-v1","visual_index":score,
            "threshold":95,"visual_gate_pass":bool(score>=95),"zones":comparable,"excluded_sheet_pct":round(100*mask.mean(),2),
            "mask_sha256":hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
            "note":"Visual gate only. The exact VIN, data truth, QR, disclosure, and render fit need independent checks."}
    return report

if __name__ == "__main__":
    cli = argparse.ArgumentParser(description="Compare an authenticated OEM label and a matching AutoLabels PDF.")
    cli.add_argument("original", type=Path, help="Unaltered, VIN-matched OEM target.")
    cli.add_argument("candidate", type=Path, help="Same VIN and data. Provenance must be verified separately.")
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--rotate-original", type=int, choices=(0,90,180,270), default=0, help="Set only for a confirmed sideways original.")
    cli.add_argument("--approved-mask", type=Path, help="Checked-in source-pinned mask for separately reporting comparable layout.")
    args = cli.parse_args()
    result = compare(args.original, args.candidate, args.output, args.rotate_original, args.approved_mask)
    text = json.dumps(result, indent=2)
    (args.output / "measurement.json").write_text(text + "\n")
    print(text)
