"""The committed files agree with the owner approvals the QX60 pilot relies on; each check fails on one planted defect."""
import copy
import unittest

from common import MEDIA, OUT, REPO, load

import configuration_batch as CB  # noqa: E402
import evidence_intake as EI  # noqa: E402
import owner_approvals as OA  # noqa: E402

AUTHORITY = REPO / "services" / "marketpass-media-storage" / "CAMERA-AUTHORITY.md"


class Agreement(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.authority = AUTHORITY.read_text()
        cls.scene = load(MEDIA / "marketpass-virtual-scene-contract-v1.json")
        cls.spec = load(MEDIA / "camera-calibration-spec-v1.json")
        cls.packet = (MEDIA / "marketpass_virtual_scene.py").read_text()
        cls.runbook = load(MEDIA / "out" / "mp-g01-calibration-runbook-v1.json")["plan"]
        cls.confirmation = load(MEDIA / "provider-confirmation-v1.json")["cost_comparison"]
        cls.calculator = load(MEDIA / "out" / "infiniti-regeneration-requirement-v1.json")["calculator"]["generation_attempts_and_projected_cost"]

    def test_camera_height_is_the_approved_one_everywhere(self):
        self.assertEqual(OA.camera_problems(self.authority, self.scene, self.spec, self.packet), [])
        self.assertTrue(OA.camera_problems(self.authority.replace("0.65 m,", "1.10 m,"), self.scene, self.spec, self.packet))
        self.assertTrue(OA.camera_problems(self.authority, self.scene, self.spec, "targets are 1.10 m"))
        spec = copy.deepcopy(self.spec)
        next(c for c in spec["cameras"] if c["id"] == "mp-locked-straight")["design_targets"]["camera_height_m"] = 0.61
        self.assertTrue(OA.camera_problems(self.authority, self.scene, spec, self.packet))

    def test_dusk_and_daylight_ground_is_dry_light_grey_concrete(self):
        self.assertEqual(OA.ground_problems(self.scene), [])
        planted = copy.deepcopy(self.scene)
        planted["backgrounds"]["marketpass-angled-dusk"]["reflection"]["surface"] = "dry dark asphalt with soft specular sheen"
        self.assertEqual(len(OA.ground_problems(planted)), 1)

    def test_model_order_is_qx60_qx65_qx80(self):
        ranks = {"configuration batch": CB.ORDER, "evidence review priority": EI.PRIORITY}
        self.assertEqual(OA.order_problems(ranks), [])
        self.assertEqual(len(OA.order_problems(dict(ranks, planted={"QX60": 0, "QX80": 1, "QX65": 2}))), 1)
        self.assertEqual(load(OUT / "configuration-batch-v1.json")["order"], "QX60 first, then QX65, then QX80")

    def test_price_figures_keep_their_recorded_relationship(self):
        args = (self.runbook["planning_cents_per_attempt"], self.calculator["price"]["plate_cents_per_attempt"], self.runbook["max_attempts"],
                self.confirmation["repository_estimate_cents_per_2560x1440_attempt"]["value"])
        self.assertEqual(OA.price_problems(*args), [])
        self.assertTrue(OA.price_problems(75, *args[1:]))
        self.assertTrue(OA.price_problems(*args[:3], 300))

    def test_a_calibration_canvas_is_never_a_destination(self):
        self.assertEqual(OA.destination_problems(["mp-ref02-desktop", "mp-ref02-tablet"]), [])
        self.assertEqual(len(OA.destination_problems(["mp-ref02-desktop-hidpi", "2560x1440", "mp-ref02-desktop"])), 2)


if __name__ == "__main__":
    unittest.main()
