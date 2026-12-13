import tempfile
import unittest
from pathlib import Path
from uuid import uuid4

from roster import assignments, export
from rows import HERE, SnapshotError, load


class RosterTest(unittest.TestCase):
    def setUp(self):
        self.data = load(HERE / "sample.json")
        self.dest = Path(self.enterContext(tempfile.TemporaryDirectory())) / "round"
        self.source = self.data["answers"][-1]
        self.tag, self.visit, _, self.condition = (
            f["id"] for f in self.data["revisions"][0]["fields"][0]["fields"]
        )

    def add_clear_visit(self, time):
        visit = dict(self.data["submissions"][-1], uuid=str(uuid4()))
        values = dict(self.source["values"])
        values.update({self.visit: time, self.condition: "clear"})
        answer = dict(self.source, uuid=str(uuid4()), form_submission=visit["uuid"],
                      published_at="2026-02-01T10:00:00Z", values=values)
        self.data["submissions"].append(visit)
        self.data["answers"].append(answer)
        self.data["expected"][visit["uuid"]] = answer["uuid"]

    def test_revisit_only_discloses_the_unresolved_tag(self):
        self.assertEqual(export(self.data, self.dest), 1)
        self.assertEqual((self.dest / "equipment.csv").read_bytes(), b"name,label\nP-003,P-003\n")
        with self.assertRaises(FileExistsError):
            export(self.data, self.dest, all_visited=True)
        self.assertEqual((self.dest / "equipment.csv").read_bytes(), b"name,label\nP-003,P-003\n")

    def test_complete_example_file(self):
        self.assertEqual(export(self.data, self.dest, all_visited=True), 2)
        self.assertEqual((self.dest / "equipment.csv").read_bytes(), (HERE / "equipment.csv").read_bytes())

    def test_newer_draft_and_late_upload_do_not_override_status(self):
        self.add_clear_visit("2026-01-10T08:09:59-07:00")
        self.data["answers"].reverse()
        self.assertEqual(assignments(self.data), ["P-003"])

    def test_newer_clear_visit_leaves_no_file(self):
        self.add_clear_visit("2026-01-10T08:10:01-07:00")
        with self.assertRaisesRegex(SnapshotError, "No matching"):
            export(self.data, self.dest)
        self.assertFalse(self.dest.exists())

    def test_equal_instants_stop_the_export(self):
        self.add_clear_visit("2026-01-10T08:10:00-07:00")
        with self.assertRaisesRegex(SnapshotError, "tied"):
            export(self.data, self.dest)
        self.assertFalse(self.dest.exists())

    def test_preserve_zeros_and_reject_unsafe_or_repeated_tags(self):
        asset = self.data["submissions"][-1]["asset"]
        for tag in ("=1+1", "P-002", "bad,tag", "P-003\n", "P-003 "):
            self.data["register"][asset] = self.source["values"][self.tag] = tag
            with self.subTest(tag=tag), self.assertRaises(SnapshotError):
                export(self.data, self.dest)
        self.data["register"][asset] = self.source["values"][self.tag] = "002"
        self.source["values"][self.condition] = "review"
        export(self.data, self.dest)
        self.assertEqual((self.dest / "equipment.csv").read_bytes(), b"name,label\n002,002\n")

    def test_wrong_equipment_and_stale_snapshot_stop_before_writing(self):
        self.source["values"][self.tag] = "P-002"
        with self.assertRaises(SnapshotError):
            export(self.data, self.dest)
        self.source["values"][self.tag] = "P-003"
        self.data["expected"].clear()
        with self.assertRaises(SnapshotError):
            export(self.data, self.dest)
        self.assertFalse(self.dest.exists())


if __name__ == "__main__":
    unittest.main()
