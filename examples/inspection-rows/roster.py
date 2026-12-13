"""Prepare an offline equipment.csv from selected Overmap visits. Python 3.11+."""
import argparse
import csv
import io
from datetime import datetime
from pathlib import Path

from rows import SnapshotError, load, published_rows, require


def assignments(snapshot, *, all_visited=False):
    """One tag per asset. Resolve visits by field time, independent of upload order."""
    latest = {}
    for row in published_rows(snapshot):
        tag = row["equipment_id"]
        when = datetime.fromisoformat(row["inspected_at"])
        if tag not in latest or when > latest[tag][0]:
            latest[tag] = (when, row["condition"])
        elif when == latest[tag][0]:
            latest[tag] = (when, None)
    require(all(state is not None for _, state in latest.values()),
            "Review visits tied at the latest time")
    return sorted(tag for tag, (_, state) in latest.items()
                  if all_visited or state in ("review", "unknown"))


def export(snapshot, directory, *, all_visited=False):
    tags = assignments(snapshot, all_visited=all_visited)
    require(tags, "No matching equipment. Do not reuse an earlier list.")
    text = io.StringIO(newline="")
    writer = csv.writer(text, lineterminator="\n")
    writer.writerow(["name", "label"])
    writer.writerows((tag, tag) for tag in tags)
    # Write only the minimum choice list. Never replace an earlier assignment.
    directory.mkdir(mode=0o700)
    with (directory / "equipment.csv").open("x", encoding="utf-8", newline="") as output:
        output.write(text.getvalue())
    return len(tags)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("new_directory", type=Path)
    parser.add_argument("--all-visited", action="store_true", help="Also include clear visits")
    args = parser.parse_args()
    try:
        count = export(load(args.snapshot), args.new_directory, all_visited=args.all_visited)
    except SnapshotError as error:
        parser.exit(1, f"{error}\n")
    except FileExistsError:
        parser.exit(1, "Choose a new private output directory.\n")
    except (KeyError, ValueError, TypeError, OSError, OverflowError, AttributeError):
        parser.exit(1, "Check the snapshot and destination. Discard any partial output.\n")
    print(f"Wrote {count} equipment tags. Review the list before sharing.")
