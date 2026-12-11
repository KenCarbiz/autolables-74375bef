"""Offline retail legacy digest denial policy. No publication or asset writes.

Exact digests prevent byte-identical reuse. They do not detect all derivatives;
independent provenance and visual review are mandatory before production.
Historical manifests are immutable audit inputs, not new generation inputs.
"""
import hashlib
import json
from pathlib import Path
from functools import lru_cache

ROOT = Path(__file__).resolve().parent
POLICY = ROOT / "retail-artwork-retirement-v1.json"
PINNED = {
    "marketpass.json": ("425fe36a3f49b2dca553243d6e0228e39cca23ff",489,{"composite-hero":476,"oem-reference":13}),
    "customer-room.json": ("cfa9c0931b3b92f80df2f3d4c339f329c6f552a0",210,{"device-export":168,"composite-master":42}),
    "showroom-backgrounds.json": ("48ca3dd6641e8d40b85fe4ae5872ce88f9f95c75",17,{"background-candidate":16,"design-reference":1}),
}
REFERENCE_KINDS = {"oem-reference","design-reference"}
RENDER_ROLES = {"plate","vehicle_layer","shadow_layer","composite"}

def digest_ok(h):
    return isinstance(h,str) and len(h)==64 and all(c in "0123456789abcdef" for c in h)

@lru_cache(maxsize=1)
def legacy_digests():
    policy=json.loads(POLICY.read_text())
    if policy.get("schema")!="mp-retail-clean-room-v1" or policy.get("revision")!="retail-new-only-v1" or policy.get("approved") is not False or policy.get("production_eligible") is not False:
        raise ValueError("retirement policy unavailable or invalid")
    sources=policy.get("sources")
    if not isinstance(sources,list) or len(sources)!=len(PINNED) or {r["file"] for r in sources}!=set(PINNED):
        raise ValueError("retirement sources incomplete")
    generated, references=set(),set()
    for s in sources:
        name=s["file"]
        git_sha,count,kinds=PINNED[name]
        raw=(ROOT/"audit-manifests"/name).read_bytes()
        actual=hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\x00"+raw).hexdigest()
        if actual!=git_sha or s["git_blob"]!=git_sha or s["records"]!=count:
            raise ValueError("retirement source pin mismatch")
        rows=json.loads(raw)["records"]
        from collections import Counter
        if len(rows)!=count or dict(Counter(r["kind"] for r in rows))!=kinds:
            raise ValueError("retirement manifest incomplete")
        for r in rows:
            h=r["sha256"]
            if not digest_ok(h):
                raise ValueError("invalid legacy digest")
            (references if r["kind"] in REFERENCE_KINDS else generated).add(h)
    pilots=policy.get("prior_pilots")
    if not isinstance(pilots,list) or len(pilots)!=13 or len({r["id"] for r in pilots})!=13:
        raise ValueError("prior pilot records incomplete")
    for r in pilots:
        if not digest_ok(r["sha256"]):
            raise ValueError("invalid pilot digest")
        generated.add(r["sha256"])
    if len(generated)!=715 or len(references)!=14 or generated&references:
        raise ValueError("retirement digest count mismatch")
    return frozenset(generated),frozenset(references)

def assert_new_render_digest(h):
    if not digest_ok(h):
        raise ValueError("invalid artwork digest")
    generated,references=legacy_digests()
    if h in generated or h in references:
        raise ValueError("legacy artwork or source reference cannot be rendered asset")

def assert_new_scene_assets(assets):
    if not isinstance(assets,dict) or set(assets)!=(RENDER_ROLES|{"source"}):
        raise ValueError("five exact asset roles required")
    generated,_=legacy_digests()
    # The old cinematic design reference is not an authentic OEM vehicle photo.
    old_design_reference = "7f7cfc33d461f435d760b79881b2498c6fcd421e9307eb3b0ddca7ec27e8f87c"
    if not digest_ok(assets["source"]) or assets["source"] in generated or assets["source"] == old_design_reference:
        raise ValueError("prior generated artwork or cinematic design cannot be source")
    for role in RENDER_ROLES:
        assert_new_render_digest(assets[role])
