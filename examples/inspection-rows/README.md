# Export published equipment inspections as named Python rows

How do you keep familiar column names when an inspection form changes? Look up each submission’s original revision. Match its field IDs to the questions and units you expect. Then read that submission’s published answer by field ID.

This example turns a local Overmap REST snapshot into one row per selected visit. It works with Overmap alone. A separate [XLSForm template](pump-inspection.xlsx) uses the same column names for teams that also work in ODK or KoboToolbox.

## Run the example

From this directory, use Python 3.11 or newer. Both commands run offline with the standard library and synthetic data.

```sh
python3 rows.py
python3 test_rows.py
```

| equipment_id | inspected_at | pressure_kpa | condition |
| --- | --- | ---: | --- |
| P-002 | 2026-01-10T08:06:00-07:00 | 435.5 | clear |
| P-003 | 2026-01-10T15:10:00Z | 0 | unknown |

P-002 also has a draft reading of 900. The reader skips that draft. P-003 has a measured zero and a separate visual check marked unable to assess. A missing measurement is never replaced with zero. Each output row includes the asset, original revision, submission, answer ID and publication time for tracing it back.

For example, list equipment that needs another look.

```python
from rows import load, published_rows

visits = published_rows(load("sample.json"))
print([v["equipment_id"] for v in visits if v["condition"] in {"review", "unknown"}])
# ['P-003']
```

## Use your own inspection records

[The example snapshot](sample.json) is a **local file layout**. Collect these inputs from one project and one form. Keep credentials and real exports in private storage outside this checkout. Use a [read-only key](https://api.overmap.ai/docs/guides/authentication/) and follow [all cursor pages](https://api.overmap.ai/docs/guides/conventions/).

1. Supply the project and form UUIDs as `project` and `form`. Build `register` from your equipment register, mapping each [asset UUID](https://api.overmap.ai/docs/reference/assets/) to its unique physical tag. Keep leading zeros. The crew reads the physical tag independently so a mismatch with the linked asset can be caught.
2. Collect [submissions](https://api.overmap.ai/docs/reference/form-submissions/) for those assets in `submissions`. Keep the identifiers shown in the sample. Collect the original [revisions](https://api.overmap.ai/docs/reference/form-revisions/) in `revisions`. Filter by form and revision UUID. Use each revision once, even if several visits share it.
3. Gather [answer versions](https://api.overmap.ai/docs/reference/form-submission-field-values/) into `answers`. Keep `form_submission`, `uuid`, `published_at` and `values`. A draft can arrive after publication, so avoid filtering to the latest version. If a visit has multiple publications, review the edits and retain just the intended publication for that visit.
4. Separately confirm each visit’s selected answer ID against the source. Put that submission-to-answer map in `expected`. Use JSON `null` only for visits confirmed to have no publication. Generating this map from the answers you are testing defeats the check. A missing correction can otherwise make an old reading look current. An outdated register or selection can still produce an outdated report.
5. Run `python3 rows.py /private/path/snapshot.json`. Resolve errors before sharing the output. The reader checks the supplied selection. It cannot discover visits omitted from both the snapshot and the independent selection.

Publication records a saved version. If a decision requires supervisor approval, separately verify sign-off on that exact submission and answer ID. The `review` condition means the equipment needs attention. It says nothing about who approved the record.

## Reuse the four questions

[Overmap fields](fields.json) shows the section array for this example. Use the four labels, types and stored choices below when building your own flat, unconditional form. Field UUIDs can differ across revisions. Keep the labels and units exact or review the mapping in [rows.py](rows.py) before using the data. Never infer units from the newest form. The reader only handles this checklist. For this exercise, the section and fields use UUIDs. Other field ID formats require a mapping change.

| Column | Question | Overmap field | XLSForm type |
| --- | --- | --- | --- |
| equipment_id | Equipment ID | Short Text | text |
| inspected_at | Visit time with UTC offset | Short Text | text |
| pressure_kpa | Discharge pressure (kPa) | Number | decimal |
| condition | Condition | Radio | select_one condition_codes |

Enter the visit time with seconds and an offset, for example `2026-01-10T08:06:00-07:00`. Use the time on site even if the crew uploads later. Tags start with a letter or digit and can contain ASCII letters, digits, periods, hyphens and underscores. Condition choices are `clear` (Clear), `review` (Review needed) and `unknown` (Unable to assess).

The workbook passed conversion with pyxform 5.0.0 and ODK Validate. It follows [XLSForm](https://xlsform.org/en/). Preview it in a disposable project using [ODK](https://docs.getodk.org/xlsform/) or [KoboToolbox](https://support.kobotoolbox.org/getting_started_xlsform.html) before collecting data. Its timestamp constraint checks the format. Check actual calendar dates separately. The workbook and Overmap fields are two implementations of the checklist. This example does not import workbooks into Overmap, read ODK or Kobo exports, or sync data.

## Send a follow-up list to ODK or KoboToolbox

Which pumps should a contractor revisit? In the sample, P-002 was clear. The crew could not assess P-003, even though it recorded a pressure of zero. Give the contractor a list containing only P-003, without sending the answers or the project export.

Use [equipment-round.xlsx](equipment-round.xlsx) for this workflow. It replaces the free-text equipment question with a selection from [equipment.csv](equipment.csv) and adds a required text check. The crew reads the physical tag independently. The supplied CSV includes **both pumps** so you can try a mismatch. It contains synthetic tags only.

From this directory, choose new private output folders outside the checkout.

```sh
python3 roster.py sample.json ~/pump-follow-up
python3 roster.py sample.json ~/pump-all-visited --all-visited
python3 test_roster.py
```

| Output | Tags | Selection |
|---|---|---|
| `pump-follow-up/equipment.csv` | P-003 | Latest selected visit needs review or could not be assessed |
| `pump-all-visited/equipment.csv` | P-002, P-003 | All assets with a selected published visit |

The [generator](roster.py) compares visit times with UTC offsets. A newer draft or a late upload does not supersede a later visit. Ties at the latest instant stop the export. It also stops for an empty list. Do not reuse an old file in either case. Neither mode covers assets with no published visit.

1. Start with a complete, reviewed [snapshot](#use-your-own-inspection-records) for one authorized crew and site. Record the issue date and scope separately. Check for missing visits, recent corrections and reused tags. Confirm which assets should be sent. Membership in a follow-up list can disclose inspection status.
2. Share only the workbook and the chosen `equipment.csv` with authorized recipients. Keep the snapshot and tag-to-asset mapping private. Transfer the CSV unchanged. A spreadsheet can turn `002` into `2`. The form uses the [external file](https://docs.getodk.org/form-datasets/) as both the visible label and the saved equipment code.
3. In [ODK Central](https://docs.getodk.org/central-forms/#forms-with-attachments), add the CSV to the form draft. In [KoboToolbox](https://support.kobotoolbox.org/select_from_file_xls.html), use **Settings → Media** and redeploy after replacing the CSV. Keep the exact filename. Refresh the form and media on each device before leaving connectivity. Retire the previous list.
4. Test with the two synthetic pumps first. Select P-002 and enter P-003. The tag check should fail. Enter P-002 and finish the form. Change the selection to P-003 and verify that validation requires the matching tag. For a real handover, recheck both tag fields and the assigned list before accepting results.

Local JavaRosa tests loaded the external CSV and rejected a mismatched tag. Check the actual client and offline setup before rollout. Matching text alone cannot prove physical presence. Results stay in the field collection system until your team reconciles them.

For historical ODK records, the [Central comparison](../odk/README.md) uses the same equipment, visit time and pressure names. It requires ODK review metadata in addition to the answers.
