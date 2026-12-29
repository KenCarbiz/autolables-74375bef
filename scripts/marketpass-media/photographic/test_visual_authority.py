import copy
import io
import json
import sys
import unittest
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import authority_fixtures as A  # noqa: E402
import image_fingerprint as FP  # noqa: E402
import six_layout_authority as S  # noqa: E402
import visual_authority as VA  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]
ANN, _, AUTH, FPS = VA.load()
LEDGER = json.loads((HERE / "out" / "six-layout-authority-v1.json").read_text())
BY = {L["id"]: L for L in LEDGER["layouts"]}


def met(L, state, prefix):
    return next(r["met"] for r in L["readiness"][state]["requirements"] if r["id"].startswith(prefix))


class Bindings(unittest.TestCase):
    def test_committed_ledger_matches_a_fresh_derivation(self):
        self.assertEqual(S.derive_ledger(), LEDGER)

    def test_marketpass_dusk_is_bound_to_the_dusk_reference_and_daylight_to_daylight(self):
        self.assertEqual(BY["MP-G01"]["visual_authority"]["primary"]["sha256"], "4109e2ca24fccd76b038d5c45ddef2139c86b975c8dc650c96a2df4fa104db9e")
        self.assertEqual(BY["MP-G02"]["visual_authority"]["primary"]["sha256"], "73433010c07ce57f8a029b725a279ea555d606263a703e4000e91c14e3c391bf")

    def test_one_camera_record_survives_the_dusk_binding(self):
        self.assertTrue(LEDGER["marketpass_camera"]["uniform"])
        cams = {c["camera_profile"] for L in LEDGER["layouts"] if L["destination"] == "marketpass" for c in L["compositions"].values()}
        self.assertEqual(cams, {"mp-locked-straight"})
        self.assertIn("marketpass-dusk-specification-measured-on-daylight-sheet", {f["kind"] for f in LEDGER["findings"]})

    def test_inventory_has_no_infiniti_reference_and_stays_unbound_with_the_blocker_stated(self):
        for lid in ("RI-G01", "RI-G02"):
            v = BY[lid]["visual_authority"]
            self.assertFalse(v["bound"])
            self.assertIn("none of the seven images shows an INFINITI vehicle", v["blocker"])
            self.assertFalse(met(BY[lid], "generation_eligible", "G9"))

    def test_hyundai_tiles_are_never_primary_or_corroborating(self):
        for lid, v in ANN["visual_authority"]["layouts"].items():
            for ref in [v["primary"]] + v["corroborating"]:
                if ref:
                    self.assertEqual(ANN["images"][ref["image"]]["tiles"][ref["tile"]]["vehicle"], "infiniti", (lid, ref))

    def test_a_hyundai_tile_bound_as_primary_is_refused(self):
        a = copy.deepcopy(ANN)
        a["visual_authority"]["layouts"]["RI-G01"]["primary"] = {"image": "ref-grid-a", "tile": "RI-G01"}
        a["visual_authority"]["layouts"]["RI-G01"]["corroborating"] = []
        self.assertFalse(VA.evaluate(a, REG, AUTH, FPS)["RI-G01"]["bound"])

    def test_an_unauthenticated_image_does_not_bind(self):
        au = copy.deepcopy(AUTH)
        for f in au["files"]:
            if f["registry_id"] == "ref-mp-dusk":
                f["authenticated"] = False
        self.assertFalse(VA.evaluate(ANN, REG, au, FPS)["MP-G01"]["bound"])

    def test_class_is_visual_direction_and_illustrations_still_fail_g7(self):
        for L in LEDGER["layouts"]:
            self.assertEqual(L["visual_authority"]["evidence_class"], "visual-direction")
        for lid in ("MP-G01", "MP-G02", "RI-G01", "RI-G02"):
            self.assertFalse(met(BY[lid], "generation_eligible", "G7"), lid)
        for lid in A.ALL:
            self.assertEqual(BY[lid]["status"], "held")
            self.assertFalse(BY[lid]["production_authority"])


class CustomerRoomIdentity(unittest.TestCase):
    def test_distinct_visual_references_pass_g8_while_shared_measurement_evidence_holds_g10(self):
        for lid in ("CR-G01", "CR-G02"):
            self.assertTrue(met(BY[lid], "generation_eligible", "G8"), lid)
            self.assertFalse(met(BY[lid], "generation_eligible", "G10"), lid)
        self.assertEqual(BY["CR-G02"]["held_at"], "generation_eligible")
        self.assertEqual((BY["CR-G01"]["visual_authority"]["primary"]["image"], BY["CR-G01"]["visual_authority"]["primary"]["tile"]), ("ref-grid-a", "CR-G01"))
        self.assertEqual((BY["CR-G02"]["visual_authority"]["primary"]["image"], BY["CR-G02"]["visual_authority"]["primary"]["tile"]), ("ref-grid-a", "CR-G02"))

    def test_the_two_layouts_differ_by_digest_pixel_digest_and_perceptual_hash(self):
        a, b = FPS["images"]["ref-grid-a#CR-G01"], FPS["images"]["ref-grid-a#CR-G02"]
        self.assertEqual(FP.same_image(a, b), [])

    def test_a_reencoded_copy_of_cr_g01_as_cr_g02_is_rejected(self):
        im = Image.new("RGB", (200, 120), (10, 20, 30))
        for x in range(0, 200, 7):
            for y in range(0, 120, 5):
                im.putpixel((x, y), ((x * 3) % 255, (y * 5) % 255, (x + y) % 255))
        buf = io.BytesIO()
        im.save(buf, "PNG")
        orig = FP.fingerprint(buf.getvalue())
        jb = io.BytesIO()
        im.save(jb, "JPEG", quality=90)
        copy_fp = FP.fingerprint(jb.getvalue())
        fps = copy.deepcopy(FPS)
        fps["images"]["ref-grid-a#CR-G01"], fps["images"]["ref-grid-a#CR-G02"] = orig, copy_fp
        r = VA.evaluate(ANN, REG, AUTH, fps)["_customer_room_identity"]
        self.assertFalse(r["distinct"])
        self.assertIn("perceptual-hash", r["same"])

    def test_missing_fingerprints_are_not_assumed_distinct(self):
        fps = copy.deepcopy(FPS)
        del fps["images"]["ref-grid-a#CR-G02"]
        self.assertFalse(VA.evaluate(ANN, REG, AUTH, fps)["_customer_room_identity"]["distinct"])

    def test_the_same_region_for_both_layouts_is_rejected(self):
        a = copy.deepcopy(ANN)
        a["visual_authority"]["layouts"]["CR-G02"]["primary"] = a["visual_authority"]["layouts"]["CR-G01"]["primary"]
        self.assertIn("same-registry-image-and-region", VA.evaluate(a, REG, AUTH, FPS)["_customer_room_identity"]["same"])

    def test_non_distinct_identity_holds_cr_g02_in_the_ledger(self):
        specs, reg, ev = A.full(SPECS, REG)
        ev["visual"]["_customer_room_identity"] = {"distinct": False, "same": ["perceptual-hash"], "rule": "x"}
        lg = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}
        self.assertEqual(lg["CR-G02"]["status"], "held")
        self.assertFalse(met(lg["CR-G02"], "generation_eligible", "G8"))


class HistoricalSecondary(unittest.TestCase):
    def test_historical_references_cap_reproduced_values_at_image_space_estimate(self):
        for lid in ("CR-G01", "CR-G02"):
            p = BY[lid]["compositions"]["CR-01" if lid == "CR-G01" else "CR-02"]["parameters"]
            k = "building_perspective_angle"
            self.assertEqual(p[k]["class"], "image-space-estimate", (lid, k))
            self.assertEqual(p[k]["capped_by"], "historical-artwork-is-secondary-measurement-evidence")
            # Third review M4 removed the superseded fitted Customer Room camera, so its distance is missing, never above the cap.
            self.assertEqual(p["vehicle_distance_scale"]["class"], "missing", lid)

    def test_an_authoritative_calibration_record_lifts_the_cap(self):
        specs = copy.deepcopy(SPECS)
        reg = copy.deepcopy(REG)
        reg["references"].append({"id": "cal", "file": "cal.json", "role": "calibration record", "sha256": "c" * 64})
        acct = "00000000-0000-4000-8000-0000000000c1"
        specs["CR-01"]["evidence"]["authoritative_calibration"] = {"evidence_sha256": "c" * 64, "calibrated_by_id": acct}
        p = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, {"accounts": [acct]})["layouts"]}["CR-G01"]["compositions"]["CR-01"]["parameters"]
        self.assertEqual(p["building_perspective_angle"]["class"], "reproduced-virtual")


if __name__ == "__main__":
    unittest.main()
