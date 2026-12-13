"""Convert local Overmap REST records to named inspection rows. Python 3.11+."""
import json
import math
import re
import sys
from datetime import datetime
from pathlib import Path
from uuid import UUID

HERE = Path(__file__).resolve().parent
COLUMNS = {
    "Equipment ID": ("equipment_id", "string"),
    "Visit time with UTC offset": ("inspected_at", "string"),
    "Discharge pressure (kPa)": ("pressure_kpa", "number"),
    "Condition": ("condition", "radio"),
}
CHOICES = {"clear": "Clear", "review": "Review needed", "unknown": "Unable to assess"}
TAG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
TIME_PREFIX = (
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]"
)
OFFSET = (
    r"(?:Z|[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00))"
)
TIMESTAMP = re.compile(TIME_PREFIX + OFFSET)
PUBLICATION = re.compile(TIME_PREFIX + r"(?:\.[0-9]{1,6})?" + OFFSET)


class SnapshotError(ValueError):
    """Report only fixed diagnostics, never the input data."""


def require(ok, reason):
    if not ok:
        raise SnapshotError(reason)


def uid(value):
    require(isinstance(value, str) and str(UUID(value)) == value, "Expected a UUID")
    return value


def index(records):
    require(isinstance(records, list), "Expected a list of records")
    result = {uid(r["uuid"]): r for r in records}
    require(len(result) == len(records), "Duplicate record ID")
    return result


def columns(revision):
    # Only this flat, unconditional template is supported. Resolve IDs anew per revision.
    section, = revision["fields"]
    require(section["type"] == "section" and not section.get("conditions"), "Unexpected section")
    names = {}
    for field in section["fields"]:
        require(field["label"] in COLUMNS, "Check label and units")
        name, kind = COLUMNS[field["label"]]
        require(field["type"] == kind and field["required"] is True, "Check field type and requirement")
        if name == "condition":
            options = field["options"]
            require(len(options) == len(CHOICES) and
                    {o["value"]: o["label"] for o in options} == CHOICES, "Changed choices")
        field_id = uid(field["id"])
        require(field_id not in names and name not in names.values(), "Ambiguous field")
        names[field_id] = name
    require(len(names) == len(COLUMNS), "Missing field")
    return names


def published_rows(data):
    """One row per unambiguous publication in one complete, single-form snapshot."""
    project, form = uid(data["project"]), uid(data["form"])
    register = data["register"]
    require(isinstance(register, dict) and len(set(register.values())) == len(register),
            "Expected unique equipment tags")
    for asset, tag in register.items():
        uid(asset)
        require(TAG.fullmatch(tag), "Invalid equipment tag")
    revisions = index(data["revisions"])
    visits = index(data["submissions"])
    expected = data["expected"]
    require(isinstance(expected, dict) and expected.keys() == visits.keys(), "Check expected visits")
    published = {}
    for answer in index(data["answers"]).values():
        key = answer["form_submission"]
        require(key in visits, "Answer without submission")
        if answer["published_at"] is None:
            continue
        require(PUBLICATION.fullmatch(answer["published_at"]), "Invalid publication time")
        require(key not in published, "Review multiple publications before reporting")
        published[key] = answer

    result = []
    for key, visit in visits.items():
        require(visit["project"] == project and visit["form"] == form, "Unexpected project or form")
        asset = visit["asset"]
        tag = register[asset]
        revision = revisions[visit["form_revision"]]
        require(revision["form"] == form, "Revision belongs to another form")
        if key not in published:
            require(expected[key] is None, "Expected publication missing")
            continue
        answer = published[key]
        require(expected[key] == answer["uuid"], "Unexpected published version")
        names = columns(revision)
        values = answer["values"]
        require(isinstance(values, dict) and values.keys() == names.keys(), "Check answer fields")
        row = {name: values[k] for k, name in names.items()}
        require(row["equipment_id"] == tag, "Physical tag differs from linked asset")
        require(TIMESTAMP.fullmatch(row["inspected_at"]), "Expected visit time with UTC offset")
        require(datetime.fromisoformat(row["inspected_at"]) <= datetime.fromisoformat(answer["published_at"]),
                "Visit after publication")
        pressure = row["pressure_kpa"]
        require(type(pressure) in (int, float) and math.isfinite(pressure), "Expected numeric kPa")
        require(row["condition"] in CHOICES, "Unknown condition code")
        result.append(dict(row, asset=asset, form_revision=revision["uuid"],
                           submission_id=key, answer_id=answer["uuid"],
                           published_at=answer["published_at"]))
    return result


def unique_keys(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON key")
    return result


def load(path):
    return json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=unique_keys)


if __name__ == "__main__":
    if len(sys.argv) > 2:
        sys.exit("Usage: python3 rows.py [snapshot.json]")
    try:
        data = load(sys.argv[1] if len(sys.argv) == 2 else HERE / "sample.json")
        print(json.dumps(published_rows(data), indent=2, allow_nan=False))
    except SnapshotError as error:
        sys.exit(str(error))
    except (KeyError, ValueError, TypeError, OverflowError, OSError, AttributeError):
        sys.exit("Cannot report this snapshot. Check scope, versions, field mapping and values.")
