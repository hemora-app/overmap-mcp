import copy
import unittest
from uuid import uuid4

from rows import HERE, load, published_rows, unique_keys


class InspectionRows(unittest.TestCase):
    def setUp(self):
        self.data = load(HERE / "sample.json")
        self.revision = self.data["revisions"][0]
        self.fields = self.revision["fields"][0]["fields"]
        self.tag, self.time, self.pressure, self.state = (f["id"] for f in self.fields)
        self.published = self.data["answers"][1]
        self.values = self.published["values"]

    def test_named_columns(self):
        self.assertEqual(load(HERE / "fields.json"), self.revision["fields"])
        first, second = published_rows(self.data)
        self.assertEqual(first["answer_id"], self.published["uuid"])
        self.assertEqual(first["equipment_id"], "P-002")
        self.assertEqual(first["pressure_kpa"], 435.5)
        self.assertEqual(first["condition"], "clear")
        self.assertEqual(first["inspected_at"], "2026-01-10T08:06:00-07:00")
        self.assertEqual(second["equipment_id"], "P-003")
        self.assertEqual(second["pressure_kpa"], 0)
        self.assertEqual(second["condition"], "unknown")

    def test_separate_revision_changed_order_and_ids(self):
        other = copy.deepcopy(self.revision)
        other["uuid"] = str(uuid4())
        self.data["revisions"].insert(0, other)
        self.data["submissions"][1]["form_revision"] = other["uuid"]
        fields = other["fields"][0]["fields"]
        fields.reverse()
        values = self.data["answers"][2]["values"]
        for field in fields:
            old = field["id"]
            field["id"] = str(uuid4())
            values[field["id"]] = values.pop(old)
        self.assertEqual([r["pressure_kpa"] for r in published_rows(self.data)], [435.5, 0])

    def test_draft_only(self):
        self.data["answers"].remove(self.published)
        with self.assertRaisesRegex(ValueError, "publication missing"):
            published_rows(self.data)
        self.data["expected"][self.published["form_submission"]] = None
        self.assertEqual([r["equipment_id"] for r in published_rows(self.data)], ["P-003"])

    def test_two_publications(self):
        self.data["answers"][0]["published_at"] = "2026-01-12T00:00:00Z"
        with self.assertRaisesRegex(ValueError, "multiple publications"):
            published_rows(self.data)

    def test_wrong_project_or_asset(self):
        for key, value in [("project", str(uuid4())), ("asset", self.data["submissions"][1]["asset"])]:
            data = copy.deepcopy(self.data)
            data["submissions"][0][key] = value
            with self.assertRaises(ValueError):
                published_rows(data)

    def test_changed_units_or_choices(self):
        self.fields[2]["label"] = "Discharge pressure (psi)"
        with self.assertRaisesRegex(ValueError, "units"):
            published_rows(self.data)
        self.fields[2]["label"] = "Discharge pressure (kPa)"
        self.fields[3]["options"][0]["label"] = "Failed"
        with self.assertRaisesRegex(ValueError, "choices"):
            published_rows(self.data)

    def test_bad_publication(self):
        for field, value in [(self.pressure, "435"), (self.pressure, True),
                             (self.pressure, float("nan")), (self.state, "other"),
                             (self.time, "2026-01-10T08:06:00"), (self.time, "2026-02-30T10:00:00Z"),
                             (self.tag, "P-002 ")]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                data = copy.deepcopy(self.data)
                data["answers"][1]["values"][field] = value
                published_rows(data)
        del self.values[self.pressure]
        with self.assertRaisesRegex(ValueError, "answer fields"):
            published_rows(self.data)

    def test_stale_version_or_missing_visit(self):
        self.published["uuid"] = str(uuid4())
        with self.assertRaisesRegex(ValueError, "version"):
            published_rows(self.data)
        self.data["submissions"].pop()
        with self.assertRaisesRegex(ValueError, "expected visits"):
            published_rows(self.data)

    def test_time_order_and_format(self):
        for invalid in ["2026-01-10X15:07:00Z", "2026-01-10T15:07:00+00:95", "2026-01-10T15:05:59Z"]:
            self.published["published_at"] = invalid
            with self.assertRaises(ValueError):
                published_rows(self.data)
        self.published["published_at"] = "2026-01-18T09:07:00.825+01:00"
        self.assertEqual(published_rows(self.data)[0]["pressure_kpa"], 435.5)

    def test_duplicates(self):
        with self.assertRaisesRegex(ValueError, "Duplicate JSON"):
            unique_keys([("x", 1), ("x", 2)])
        self.data["submissions"].append(self.data["submissions"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate record"):
            published_rows(self.data)


if __name__ == "__main__":
    unittest.main()
