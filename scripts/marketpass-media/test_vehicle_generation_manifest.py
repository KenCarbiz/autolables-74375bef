"""Vehicle generation manifest regressions. Synthetic SYN-* codes only; no
manufacturer mapping is asserted."""
import json
import subprocess
import unittest
from pathlib import Path

from test_oem_configuration_evidence import TODAY, bundle, catalog, scope_with, set_claim, vin
from oem_configuration_evidence import load_scope
from vehicle_generation_manifest import build, generation_cells

HERE = Path(__file__).parent
BG = json.loads(subprocess.run(["node", str(HERE / "background-generation-manifest.mjs"), "--full"], check=True,
                               capture_output=True, text=True).stdout)
CELLS = generation_cells(BG)


def second_vin(serial, **kw):
    b = bundle(vin=vin(serial), **kw)
    for s in b["sources"]:
        s["vin"] = b["vin"]
    return b


class Manifest(unittest.TestCase):
    def setUp(self):
        self.cat = catalog()
        self.scope = scope_with(self.cat)
        self.b1 = bundle()
        self.inv = [{"vin": self.b1["vin"], "condition": "new"}]

    def run_build(self, bundles, inv=None, existing=(), scope=None, cats=None):
        return build(scope or self.scope, [self.cat] if cats is None else cats, bundles, self.inv if inv is None else inv, CELLS, TODAY, existing)

    def test_cells_cover_marketpass_and_inventory_but_not_customer_room(self):
        inf = CELLS["infiniti"]
        self.assertEqual(len(inf), 28)
        self.assertEqual({c["destination"] for c in inf}, {"marketpass", "inventory"})
        self.assertTrue(all(c["camera_profile"] in {"mp-locked-straight", "ri-signature-straight", "ri-sport-turned"} for c in inf))
        self.assertEqual({c["composition"] for c in inf if c["camera_profile"] == "ri-sport-turned"}, {"RI-02", "RI-04"})

    def test_qx60_qx65_qx80_await_authoritative_catalogs(self):
        out = build(load_scope(), [], [], [], CELLS, TODAY)
        qx = {m["model"]: m for m in out["catalog_intake"] if m["oem"] == "infiniti"}
        self.assertEqual(set(qx), {"QX60", "QX65", "QX80"})
        self.assertTrue(all(m["status"] == "awaiting-authoritative-catalog" for m in qx.values()))
        self.assertEqual(out["entries"], [])

    def test_a_verified_new_vehicle_needs_every_cell_and_all_are_held(self):
        out = self.run_build([("a.json", self.b1)])
        (m,) = out["missing_artwork"]
        self.assertEqual((m["cells_required"], m["cells_missing"]), (28, 28))
        self.assertEqual(len(out["entries"]), 28)
        self.assertTrue(all(e["status"] == "held" for e in out["entries"]))
        self.assertFalse(out["generation_authorized"]); self.assertFalse(out["customer_room_included"])

    def test_used_and_cpo_keep_vin_photography(self):
        used, cpo = second_vin("000002"), second_vin("000003")
        inv = self.inv + [{"vin": used["vin"], "condition": "used"}, {"vin": cpo["vin"], "condition": "cpo"}]
        out = self.run_build([("a.json", self.b1), ("u.json", used), ("c.json", cpo)], inv)
        self.assertEqual(len(out["missing_artwork"]), 1)
        self.assertEqual(sorted(h["reason"] for h in out["holds"]), ["used-or-cpo-retains-vin-photography"] * 2)
        self.assertTrue(all(used["vin"] not in m["vins"] and cpo["vin"] not in m["vins"] for m in out["missing_artwork"]))

    def test_unknown_condition_holds(self):
        out = self.run_build([("a.json", self.b1)], inv=[])
        self.assertEqual(out["entries"], [])
        self.assertEqual(out["holds"][0]["reason"], "condition-unknown")

    def test_invalid_configuration_is_rejected_not_approximated(self):
        bad = second_vin("000004"); set_claim(bad, "wheel_code", "SYN-W99")
        out = self.run_build([("b.json", bad)], [{"vin": bad["vin"], "condition": "new"}])
        self.assertEqual(out["entries"], [])
        self.assertEqual(out["holds"][0]["reason"], "code-not-in-catalog")

    def test_no_catalog_means_no_generation(self):
        out = self.run_build([("a.json", self.b1)], scope=load_scope(), cats=[])
        self.assertEqual(out["entries"], [])
        self.assertTrue(out["holds"])

    def test_configurations_come_only_from_real_vehicles(self):
        out = self.run_build([("a.json", self.b1)])
        self.assertEqual({e["configuration_sha256"] for e in out["entries"]}, {out["missing_artwork"][0]["configuration_sha256"]})

    def test_existing_library_artwork_is_not_regenerated(self):
        first = self.run_build([("a.json", self.b1)])
        cfg = first["missing_artwork"][0]["configuration_sha256"]
        have = [{"configuration_sha256": cfg, "cell_id": e["cell_id"]} for e in first["entries"][:10]]
        out = self.run_build([("a.json", self.b1)], existing=have)
        self.assertEqual(out["missing_artwork"][0]["cells_missing"], 18)
        self.assertEqual(len(out["entries"]), 18)

    def test_manifest_is_deterministic_and_order_independent(self):
        other = second_vin("000005"); set_claim(other, "paint_code", "SYN-P2"); set_claim(other, "paint_code", "SYN-P2", "dealer")
        inv = self.inv + [{"vin": other["vin"], "condition": "new"}]
        a = self.run_build([("a.json", self.b1), ("o.json", other)], inv)
        b = self.run_build([("o.json", other), ("a.json", self.b1)], list(reversed(inv)))
        self.assertEqual(a["manifest_sha256"], b["manifest_sha256"])
        self.assertEqual(len(a["missing_artwork"]), 2)

    def test_conflicting_inventory_conditions_fail(self):
        with self.assertRaises(ValueError):
            self.run_build([("a.json", self.b1)], self.inv + [{"vin": self.b1["vin"], "condition": "used"}])


if __name__ == "__main__":
    unittest.main()
