"""Synthetic locked-plate regressions; no OEM artwork or rights certified."""
import hashlib
import io
import unittest
from PIL import Image, ImageDraw
from retail_locked_compositor import (
    REVISION, TARGET, render_candidate, verify_locked_scene,
)
from test_retail_scene_gate import fixture


def encode(im):
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def shadow(box=(250, 1000, 1650, 1090), fill=(0, 0, 0, 100)):
    im = Image.new("RGBA", TARGET)
    ImageDraw.Draw(im).rectangle(box, fill=fill)
    return encode(im)


def setup(oem="hyundai"):
    ident, inputs, digests, review = fixture()
    ident["oem"] = oem
    review["identity"] = dict(ident)
    pin = {"oem": oem, "plate_sha256": digest(inputs["plate"]),
           "pavement_start_y": 850, "revision": REVISION}
    inputs["shadow_layer"] = shadow()
    inputs["composite"] = render_candidate(oem, pin, inputs["plate"],
                                            inputs["vehicle_layer"], inputs["shadow_layer"])
    digests = {k: digest(v) for k, v in inputs.items()}
    review["scene_digests"] = {k: v for k, v in digests.items() if k != "shadow_layer"}
    return ident, pin, inputs, digests, {"scene_review": review,
        "shadow_sha256": digests["shadow_layer"], "plate_pin": dict(pin)}


class LockedPlateTests(unittest.TestCase):
    def test_all_brands_and_exact_unchanged_background(self):
        for oem in ("hyundai", "infiniti", "nissan", "volkswagen"):
            ident, pin, inputs, digests, review = setup(oem)
            report = verify_locked_scene(ident, pin, inputs, digests, review)
            self.assertTrue(report["deterministic_composite_verified"])
            self.assertGreater(report["unchanged_background_pixels"], 0)
            self.assertFalse(report["delivery_authorized"])
            self.assertFalse(report["production_eligible"])
            self.assertEqual(report["review_holds"], [])
            with Image.open(io.BytesIO(inputs["plate"])) as plate, Image.open(io.BytesIO(inputs["composite"])) as composite:
                # Upper architecture and far-left area are unoccluded.
                self.assertEqual(plate.crop((0, 0, TARGET[0], 500)).tobytes(),
                                 composite.crop((0, 0, TARGET[0], 500)).tobytes())
                self.assertEqual(plate.getpixel((5, 1000)), composite.getpixel((5, 1000)))
                self.assertNotEqual(plate.getpixel((960, 1070)), composite.getpixel((960, 1070)))

    def test_wrong_oem_pin(self):
        ident, pin, inputs, digests, _ = setup()
        pin["oem"] = "nissan"
        with self.assertRaisesRegex(ValueError, "OEM"):
            verify_locked_scene(ident, pin, inputs, digests)

    def test_plate_substitution_even_with_new_submission_digest(self):
        ident, pin, inputs, digests, _ = setup()
        inputs["plate"] = encode(Image.new("RGB", TARGET, "gray"))
        digests["plate"] = digest(inputs["plate"])
        with self.assertRaisesRegex(ValueError, "locked plate digest"):
            verify_locked_scene(ident, pin, inputs, digests)

    def test_facade_pixel_mutation_even_with_new_submission_digest(self):
        ident, pin, inputs, digests, _ = setup()
        with Image.open(io.BytesIO(inputs["composite"])) as im:
            im.load()
            im.putpixel((40, 80), (200, 100, 0))
            inputs["composite"] = encode(im)
        digests["composite"] = digest(inputs["composite"])
        with self.assertRaisesRegex(ValueError, "deterministic locked-plate"):
            verify_locked_scene(ident, pin, inputs, digests)

    def test_low_alpha_hidden_overlay(self):
        ident, pin, inputs, _, _ = setup()
        with Image.open(io.BytesIO(inputs["vehicle_layer"])) as im:
            im.load()
            im.putpixel((40, 80), (255, 0, 0, 1))
            raw = encode(im)
        with self.assertRaisesRegex(ValueError, "local support"):
            render_candidate(ident["oem"], pin, inputs["plate"], raw, inputs["shadow_layer"])

    def test_bad_shadows(self):
        ident, pin, inputs, _, _ = setup()
        for box, fill in (
            ((250, 500, 1650, 1090), (0, 0, 0, 100)),
            ((250, 1000, 1650, 1090), (255, 0, 0, 100)),
            ((250, 1000, 1650, 1090), (0, 0, 0, 255)),
            ((10, 1000, 30, 1090), (0, 0, 0, 100)),
            ((250, 1000, 1650, 1250), (0, 0, 0, 100)),
        ):
            with self.subTest(box=box, fill=fill), self.assertRaises(ValueError):
                render_candidate(ident["oem"], pin, inputs["plate"],
                                 inputs["vehicle_layer"], shadow(box, fill))

    def test_missing_review_never_approves(self):
        ident, pin, inputs, digests, _ = setup()
        report = verify_locked_scene(ident, pin, inputs, digests)
        self.assertTrue(report["review_holds"])
        self.assertFalse(report["approved"])

    def test_stale_shadow_review(self):
        ident, pin, inputs, digests, review = setup()
        review["shadow_sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "stale"):
            verify_locked_scene(ident, pin, inputs, digests, review)

    def test_reflection_review_stays_required(self):
        ident, pin, inputs, digests, review = setup()
        review["scene_review"]["checks"]["reflection-coherence"] = False
        report = verify_locked_scene(ident, pin, inputs, digests, review)
        self.assertIn("reflection-coherence", report["review_holds"])

    def test_missing_role(self):
        ident, pin, inputs, digests, _ = setup()
        del inputs["shadow_layer"]
        with self.assertRaises(ValueError):
            verify_locked_scene(ident, pin, inputs, digests)


if __name__ == "__main__":
    unittest.main(verbosity=2)
