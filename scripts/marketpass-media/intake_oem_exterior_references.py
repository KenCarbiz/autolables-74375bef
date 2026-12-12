"""Stage original Nissan/VW reference files, not retail masters or live assets.

Reuse the exact-byte archive reader. Accept only seven entries from the pinned
Phase 1 manifest. Phase 2 duplicate bytes are never staged as new assets.
"""
import argparse
import json
from pathlib import Path
from intake_infiniti_references import stage, verify_directory, safe_parts, MAX_BYTES

ROOT = Path(__file__).parent
MANIFEST = ROOT / "nissan-volkswagen-retail-reference-intake-v1.json"
PINNED = ROOT / "audit-manifests" / "showroom-backgrounds.json"
OEM_PATHS = {
    "nissan": {"candidate-01.png", "candidate-02.png", "candidate-03.png",
               "blank-sign-dusk-candidate.png"},
    "volkswagen": {"candidate-01.png", "candidate-02.png", "candidate-03.png"},
}


def validate_manifest(doc, source):
    if doc.get("schema") != "mp-nissan-volkswagen-retail-reference-intake-v1" or doc.get("state") != "reference-only" or doc.get("surface") != "retail-inventory":
        raise ValueError("wrong reference intake")
    for k in ("approved", "production_eligible", "remote_bytes_verified", "source_modified"):
        if doc.get(k) is not False:
            raise ValueError("reference-only holds required")
    expected = {"assets/"+oem+"/"+name for oem,names in OEM_PATHS.items() for name in names}
    pinned = {r["path"]:r for r in source["records"] if r["path"] in expected}
    if set(pinned) != expected:
        raise ValueError("missing canonical source references")
    rows = doc.get("records")
    if not isinstance(rows,list) or len(rows)!=len(expected) or doc.get("record_count")!=len(expected):
        raise ValueError("wrong record count")
    paths, digests = set(), set()
    for row in rows:
        path=row["source_path"]
        parts=safe_parts(path)
        if path not in expected or path in paths or len(parts)!=3 or row["oem"]!=parts[1]:
            raise ValueError("unexpected or duplicate source path")
        original=pinned[path]
        if any(row[k]!=original[k] for k in ("sha256","width","height","byte_count","id")):
            raise ValueError("canonical source metadata mismatch")
        h=row["sha256"]
        if not isinstance(h,str) or len(h)!=64 or any(c not in "0123456789abcdef" for c in h) or h in digests:
            raise ValueError("invalid or duplicate digest")
        if type(row["byte_count"]) is not int or not 0<row["byte_count"]<=MAX_BYTES:
            raise ValueError("invalid source size")
        if row["archive"]!="MarketPASS_Phase1_Reviewed_Originals.zip" or row["archive_member"]!=path:
            raise ValueError("only canonical archive allowed")
        if (row["width"],row["height"],row["mode"],row["format"],row["orientation"],row["frames"])!=(1672,941,"RGB","PNG",1,1):
            raise ValueError("incorrect native source geometry")
        if row["role"]!="cinematic-background-reference" or row["pose"]!="diagonal" or row["lighting"]!="dusk" or row["wet_pavement"] is not True:
            raise ValueError("cannot recategorize original as retail master")
        baked=original["review_state"]=="hold-baked-oem-mark"
        if row["baked_oem_mark"] is not baked or row["phase2_identical_copy"] is not ("blank-sign" not in path):
            raise ValueError("branding or duplicate provenance mismatch")
        required={"frontal-facade-required","native-3x2-required","daylight-light-profile-required","dimension-evidence","rights"}
        if baked:
            required.add("embedded-branding-review")
        if set(row["retail_holds"])!=required or row["approved"] is not False or row["production_eligible"] is not False or row["local_bytes_verified"] is not True:
            raise ValueError("artwork hold missing")
        paths.add(path)
        digests.add(h)
    if paths!=expected:
        raise ValueError("missing reference")
    return rows


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--archive-dir",type=Path)
    ap.add_argument("--reference-dir",type=Path,required=True)
    ap.add_argument("--verify-only",action="store_true")
    args=ap.parse_args()
    rows=validate_manifest(json.loads(MANIFEST.read_text()),json.loads(PINNED.read_text()))
    if args.verify_only:
        count=verify_directory(rows,args.reference_dir)
    else:
        if args.archive_dir is None:
            ap.error("--archive-dir required for staging")
        count=stage(rows,args.archive_dir,args.reference_dir)
    print(json.dumps({"reference_count":count,"local_bytes_verified":True,"remote_bytes_verified":False,
                      "approved":False,"production_eligible":False,"delivery_authorized":False}))


if __name__=="__main__":
    main()
