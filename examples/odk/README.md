# Compare ODK Central and Overmap inspections for the same equipment

A contractor collected pump readings in ODK Collect. Your team now uses Overmap for asset inspections. How much did the pressure change since the last approved ODK visit?

Match the equipment tag to an Overmap asset UUID. Compare the selected published Overmap reading with the most recent **earlier inspection** in the approved ODK records. This offline report leaves both systems unchanged.

## Run the sample

Use Node.js 22 or later. From this directory run the following commands. They use only built-in modules and synthetic data. No install, key or account is needed.

```sh
node compare.mjs
node --test compare.test.mjs
```

The JSON output gives **+15 kPa** for P-002, with identifiers for both source records.

| System | Crew visited | Record status | Pressure |
|---|---|---|---:|
| ODK Central | Jan 10 | Approved, uploaded Jan 17 | 420 kPa |
| Overmap | Jan 16 | Published Jan 16 | 435 kPa |

The Jan 10 reading arrived after the Jan 16 visit. Sorting by upload time would miss it. The report also excludes a rejected reading and a reading for P-003. Publication in Overmap does not establish supervisor approval.

## Compare your own exports

Save four files in a private directory outside the checkout. Keep credentials, submission details and photos out of public repositories and prompts. Run `node compare.mjs /path/to/private-directory`.

1. **[odk.json](sample/odk.json)**. In Central 2024.3 or later, export the [OData Submissions table](https://docs.getodk.org/central-api-odata-endpoints/) with `$count=true`. Use a fixed snapshot of one form. Follow every `@odata.nextLink` unchanged, combine the pages into one `value` array and retain the original total count and context. Omit the continuation only once all pages are collected. Verify the count and IDs. Use the full submission metadata, including `__id`, `__system.reviewState` and `__system.deletedAt`. The sample form has ungrouped questions named `equipment_id`, `inspected_at`, `pressure_kpa` and optionally `photo`. Adapt grouped questions and repeats before use.
2. **[submission.json](sample/submission.json)**. Select one Overmap inspection from the project's asset using [list_inspections](../../README.md#try-an-inspection) or the [REST walkthrough](https://overmap.ai/developers/). Save the submission UUID, project, asset and original form revision. If using MCP, page until `nextCursor` is null.
3. **[answers.json](sample/answers.json)**. Use the [published JSON export](https://overmap.ai/developers/#json-export) for that submission. If multiple published versions exist, review them and supply just the intended one. Keep its answer UUID. An empty or ambiguous selection stops the report.
4. **[mapping.json](sample/mapping.json)**. Create this file in your app. Record the expected OData context and a unique equipment tag from your own register. Check its Overmap project and asset IDs, then look up the visit time and pressure field IDs in the submitted form revision. Both systems must use numeric kPa and timestamps with an explicit UTC offset. Resolve stray spaces on equipment tags in the source data before matching. Verify the equipment tag stayed with the same physical device throughout the period.

### What stays in each system

An incomplete rejected submission can have a blank equipment tag. The report checks submission IDs, [review states](https://docs.getodk.org/central-api-submission-management/) and deletion timestamps first. It skips deleted or unapproved records before reading their tags. A blank or padded tag on an active approved record stops the comparison so a newer reading cannot disappear from the history.

The ODK photo name is a reference. Check it against the [submission's attachments](https://docs.getodk.org/central-api-submission-management/) before using it as evidence. The report never downloads photos. Keep Overmap evidence attached to the matching submission and published version. See [how to match inspection photos](https://overmap.ai/use-cases/contractor-inspections/).

This script compares two readings from local snapshots. It does not transfer records, keep changes in sync or run a hosted connector. Refresh the exports after edits. When installation history matters, keep a [separate component log](https://overmap.ai/developers/pump-inspections/).
