"""Canonical image fingerprints and perceptual duplicate detection.

Three identifiers per image, all computed from the decoded pixels so that a re-encode, a metadata change or a
resize does not give a new identity:
  file_sha256            SHA-256 of the file bytes (identity of the file);
  canonical_pixel_sha256 SHA-256 of "RGBA8 <w>x<h>" followed by the decoded RGBA8 pixels, converted to sRGB
                         when an embedded ICC profile is present and ImageCms is available, metadata stripped;
  dhash64                64-bit difference hash (9x8 grayscale, LANCZOS) of the whole image, 16 lowercase hex digits;
  scene_dhash64          the same hash of the central 70 percent, which leaves out borders and annotation panels
                         that two different crops of one sheet share.
Two images are near-duplicates when the Hamming distance of either hash is at most DHASH_THRESHOLD bits (the
scene hash is compared only when both fingerprints carry it). The threshold is 6 of 64 (about 9 percent):
re-encodes and resizes of one picture measure 0 to 2. Whole-image hashes of different crops of one annotated
sheet measure only 8 to 13 bits apart because they share the annotation panel, so they are not far apart; the scene
hash is what separates them. A dHash does not survive rotation, mirroring or heavy cropping; such copies need
a human or a stronger method, and that limit is part of the contract.
"""
import hashlib
import io

from PIL import Image

DHASH_THRESHOLD = 6


def _open(src):
    if isinstance(src, Image.Image):
        return src
    if isinstance(src, (bytes, bytearray)):
        return Image.open(io.BytesIO(bytes(src)))
    return Image.open(src)


def _srgb(im):
    icc = im.info.get("icc_profile")
    if icc:
        try:
            from PIL import ImageCms
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            im = ImageCms.profileToProfile(im.convert("RGBA"), src, ImageCms.createProfile("sRGB"), outputMode="RGBA")
        except Exception:
            pass
    return im.convert("RGBA")


def canonical_pixel_sha256(src):
    im = _srgb(_open(src))
    h = hashlib.sha256(f"RGBA8 {im.width}x{im.height}\n".encode())
    h.update(im.tobytes())
    return h.hexdigest()


def dhash64(src):
    g = _srgb(_open(src)).convert("L").resize((9, 8), Image.LANCZOS)
    px = list(g.getdata())
    bits = 0
    for row in range(8):
        for col in range(8):
            bits = (bits << 1) | (1 if px[row * 9 + col] > px[row * 9 + col + 1] else 0)
    return f"{bits:016x}"


def scene_dhash64(src):
    im = _srgb(_open(src))
    w, h = im.size
    mx, my = int(w * 0.15), int(h * 0.15)
    return dhash64(im.crop((mx, my, w - mx, h - my)))


def hamming(a, b):
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def fingerprint(src, file_bytes=None):
    data = file_bytes if file_bytes is not None else (bytes(src) if isinstance(src, (bytes, bytearray)) else open(src, "rb").read())
    return {"file_sha256": hashlib.sha256(data).hexdigest(), "canonical_pixel_sha256": canonical_pixel_sha256(src), "dhash64": dhash64(src),
            "scene_dhash64": scene_dhash64(src)}


def same_image(a, b, threshold=DHASH_THRESHOLD):
    """Why two fingerprints are the same picture, as a list; empty means distinct."""
    why = []
    if a["file_sha256"] == b["file_sha256"]:
        why.append("file-sha256")
    if a["canonical_pixel_sha256"] == b["canonical_pixel_sha256"]:
        why.append("canonical-pixel-sha256")
    if hamming(a["dhash64"], b["dhash64"]) <= threshold or (
            a.get("scene_dhash64") and b.get("scene_dhash64") and hamming(a["scene_dhash64"], b["scene_dhash64"]) <= threshold):
        why.append("perceptual-hash")
    return why
