"""Canonical metadata checks; no physical images certified by synthetic CI."""
import copy
import json
import unittest
from intake_oem_exterior_references import MANIFEST, PINNED, validate_manifest


class ExteriorReferenceTests(unittest.TestCase):
    def setUp(self):
        self.doc=json.loads(MANIFEST.read_text())
        self.source=json.loads(PINNED.read_text())

    def test_seven_canonical_originals(self):
        rows=validate_manifest(self.doc,self.source)
        self.assertEqual(sum(r["oem"]=="nissan" for r in rows),4)
        self.assertEqual(sum(r["oem"]=="volkswagen" for r in rows),3)
        self.assertEqual(sum(r["baked_oem_mark"] for r in rows),6)
        self.assertEqual(sum(r["phase2_identical_copy"] for r in rows),6)

    def test_no_promotions_or_branding_bypass(self):
        for key,value in (("approved",True),("production_eligible",True),
                          ("pose","frontal"),("lighting","daylight"),("baked_oem_mark",False),
                          ("retail_holds",[]),("role","retail-master")):
            doc=copy.deepcopy(self.doc)
            doc["records"][0][key]=value
            with self.assertRaises(ValueError):
                validate_manifest(doc,self.source)

    def test_no_substitution_or_resizing(self):
        for key,value in (("source_path","../candidate-01.png"),("sha256","0"*64),
                          ("width",1920),("height",1280),("byte_count",1),
                          ("archive","MarketPASS_OEM_Phase2.zip"),("oem","volkswagen")):
            doc=copy.deepcopy(self.doc)
            doc["records"][0][key]=value
            with self.assertRaises(ValueError):
                validate_manifest(doc,self.source)

    def test_duplicate_and_missing_rejected(self):
        doc=copy.deepcopy(self.doc)
        doc["records"][1]=doc["records"][0]
        with self.assertRaises(ValueError):
            validate_manifest(doc,self.source)
        doc=copy.deepcopy(self.doc)
        doc["records"].pop()
        with self.assertRaises(ValueError):
            validate_manifest(doc,self.source)

    def test_manifest_cannot_authorize_delivery(self):
        for key in ("approved","production_eligible","remote_bytes_verified","source_modified"):
            doc=copy.deepcopy(self.doc)
            doc[key]=True
            with self.assertRaises(ValueError):
                validate_manifest(doc,self.source)


if __name__=="__main__":
    unittest.main(verbosity=2)
