import io
import sys
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import identity as ID  # noqa: E402
import image_fingerprint as FP  # noqa: E402
import lineage as LG  # noqa: E402

U1, U2, U3 = ("00000000-0000-4000-8000-00000000000%s" % i for i in ("1", "2", "c"))


def scene(seed, size=(160, 120)):
    im = Image.new("RGB", size, (20 + seed * 7 % 200, 60, 120))
    d = ImageDraw.Draw(im)
    for i in range(6):
        x = (seed * 31 + i * 23) % size[0]
        y = (seed * 17 + i * 29) % size[1]
        d.rectangle([x, y, x + 40 + seed * 3 % 30, y + 20 + i * 4], fill=((seed * 53 + i * 40) % 255, (i * 70 + seed) % 255, (seed * 11) % 255))
    return im


def encode(im, fmt, **kw):
    b = io.BytesIO()
    im.save(b, fmt, **kw)
    return b.getvalue()


class Identity(unittest.TestCase):
    def test_only_registered_canonical_uuids_separate(self):
        acc = frozenset({U1, U2, U3})
        self.assertTrue(ID.separated([U1, U2, U3], acc))
        self.assertFalse(ID.separated([U1, U1, U3], acc))
        self.assertFalse(ID.separated([U1, U2, "Pat Lee"], acc))
        self.assertFalse(ID.separated([U1, U2, U3.upper()], acc))
        self.assertFalse(ID.separated([U1, U2, "00000000-0000-4000-8000-000000000009"], acc))

    def test_no_account_is_provisioned_today(self):
        self.assertEqual(ID.load_accounts(), frozenset())


class Fingerprint(unittest.TestCase):
    def test_reencode_changes_the_file_digest_but_not_the_pixel_digest_or_hash(self):
        im = scene(3)
        a, b = encode(im, "PNG"), encode(im, "PNG", optimize=True, compress_level=9)
        c = encode(im, "PNG", pnginfo=None)
        fa, fb = FP.fingerprint(a), FP.fingerprint(b)
        self.assertEqual(FP.canonical_pixel_sha256(a), FP.canonical_pixel_sha256(c))
        self.assertEqual(fa["canonical_pixel_sha256"], fb["canonical_pixel_sha256"])
        self.assertIn("canonical-pixel-sha256", FP.same_image(fa, fb))

    def test_metadata_does_not_change_identity(self):
        from PIL import PngImagePlugin
        im = scene(4)
        meta = PngImagePlugin.PngInfo()
        meta.add_text("note", "different metadata")
        self.assertEqual(FP.canonical_pixel_sha256(encode(im, "PNG")), FP.canonical_pixel_sha256(encode(im, "PNG", pnginfo=meta)))

    def test_lossy_reencode_and_resize_are_caught_by_the_perceptual_hash(self):
        im = scene(5, (320, 240))
        base = FP.fingerprint(encode(im, "PNG"))
        jpeg = FP.fingerprint(encode(im, "JPEG", quality=85))
        small = FP.fingerprint(encode(im.resize((160, 120), Image.LANCZOS), "PNG"))
        for other in (jpeg, small):
            self.assertNotEqual(base["canonical_pixel_sha256"], other["canonical_pixel_sha256"])
            self.assertIn("perceptual-hash", FP.same_image(base, other))

    def test_unrelated_images_are_distinct(self):
        a, b = FP.fingerprint(encode(scene(1), "PNG")), FP.fingerprint(encode(scene(9), "PNG"))
        self.assertEqual(FP.same_image(a, b), [])
        self.assertGreater(FP.hamming(a["dhash64"], b["dhash64"]), FP.DHASH_THRESHOLD)

    def test_the_scene_hash_separates_crops_of_one_annotated_sheet(self):
        import json
        d = json.loads((HERE / "reference-fingerprints-v1.json").read_text())["images"]
        a, b = d["ref-grid-a#CR-G01"], d["ref-grid-a#CR-G02"]
        self.assertLessEqual(FP.hamming(a["dhash64"], b["dhash64"]), 13)
        self.assertGreater(FP.hamming(a["scene_dhash64"], b["scene_dhash64"]), FP.DHASH_THRESHOLD)
        self.assertEqual(FP.same_image(a, b), [])
        self.assertIn("8 to 13 bits", FP.__doc__)

    def test_a_copy_matching_only_in_the_scene_region_is_caught(self):
        a = {"file_sha256": "1" * 64, "canonical_pixel_sha256": "2" * 64, "dhash64": "0" * 16, "scene_dhash64": "f" * 16}
        b = {"file_sha256": "3" * 64, "canonical_pixel_sha256": "4" * 64, "dhash64": "f" * 16, "scene_dhash64": "f" * 16}
        self.assertIn("perceptual-hash", FP.same_image(a, b))

    def test_threshold_is_documented(self):
        self.assertIn("6 of 64", FP.__doc__)
        self.assertEqual(FP.DHASH_THRESHOLD, 6)


class Lineage(unittest.TestCase):
    H = "a" * 64
    G = {"b" * 64: {"origin": "original-provider-generation", "derived_from": ["c" * 64], "provider_receipt_sha256": "5" * 64},
         "c" * 64: {"origin": "owner-supplied-reference", "registry_id": "ref-x", "registry_sha256": "c" * 64}}

    def test_a_bare_origin_label_is_not_a_clean_root(self):
        for rec in ({"origin": "original-provider-generation"}, {"origin": "original-provider-generation", "provider_receipt_sha256": "zz"},
                    {"origin": "owner-supplied-reference"}, {"origin": "synthetic-test"}):
            self.assertIn("lineage-not-recorded", LG.refusal("b" * 64, {"b" * 64: rec}, set()))

    def test_synthetic_origin_is_accepted_only_when_a_test_allows_it(self):
        self.assertIn("lineage-not-recorded", LG.refusal("b" * 64, {"b" * 64: {"origin": "synthetic-test"}}, set()))
        self.assertIsNone(LG.refusal("b" * 64, {"b" * 64: {"origin": "synthetic-test"}}, set(), allow_synthetic=True))

    def test_clean_chain_passes(self):
        self.assertIsNone(LG.refusal("b" * 64, self.G, {self.H}, registry={"c" * 64}, receipts={"5" * 64: "b" * 64}))
        # Third review LOW: without the pinned registry and the server receipts nothing is attested.
        self.assertIn("lineage-not-recorded", LG.refusal("b" * 64, self.G, {self.H}))

    def test_historical_at_any_depth_is_refused(self):
        g = {"d" * 64: {"derived_from": ["e" * 64]}, "e" * 64: {"source": ["f" * 64]}, "f" * 64: {"inputs": [self.H]}, self.H: {"origin": "owner-supplied-reference", "registry_id": "r", "registry_sha256": "1" * 64}}
        self.assertIn("lineage-reaches-historical-artwork", LG.refusal("d" * 64, g, {self.H}))

    def test_a_record_marked_historical_is_refused_even_if_not_in_the_pinned_set(self):
        g = {"d" * 64: {"derived_from": ["e" * 64]}, "e" * 64: {"origin": "historical"}}
        self.assertIn("lineage-reaches-historical-artwork", LG.refusal("d" * 64, g, set()))

    def test_unknown_parent_missing_lineage_cycle_and_malformed_are_refused(self):
        self.assertIn("lineage-parent-record-missing", LG.refusal("d" * 64, {"d" * 64: {"derived_from": ["9" * 64]}}, set()))
        self.assertIn("lineage-record-missing", LG.refusal("d" * 64, {}, set()))
        self.assertIn("lineage-not-recorded", LG.refusal("d" * 64, {"d" * 64: {}}, set()))
        self.assertIn("lineage-cycle", LG.refusal("d" * 64, {"d" * 64: {"derived_from": ["e" * 64]}, "e" * 64: {"derived_from": ["d" * 64]}}, set()))
        self.assertIn("malformed", LG.refusal("d" * 64, {"d" * 64: {"derived_from": ["zz"]}}, set()))

    def test_uppercase_and_padded_historical_digest_still_matches(self):
        g = {"d" * 64: {"derived_from": [" " + self.H.upper()]}}
        self.assertIn("lineage-reaches-historical-artwork", LG.refusal("d" * 64, g, {self.H}))


if __name__ == "__main__":
    unittest.main()
