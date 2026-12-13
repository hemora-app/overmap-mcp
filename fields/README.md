# What does this inspection field ID mean?

An inspection can outlive its form. An older form might record pressure in kPa and a newer one in psi. A dashboard using the current label could report an earlier reading in the wrong units. Use the revision attached to the original submission.

## Try a form change offline

With Node.js 22 or later, run these commands from the source checkout. Installation fetches the locked dependencies. The example runs locally with synthetic responses and no API key.

```sh
npm ci --ignore-scripts
node fields/demo.mjs
```

The [example](demo.mjs) reads the published answers, asks for the field definitions on the same visit and looks up the stored choice code. The new form puts psi in the question text. The original question still says kPa.

```text
Discharge pressure (kPa): 0
Valve open: false
Condition: Review needed
```

Zero and false are recorded answers. A missing field or null has a different meaning. The tool returns `unit: null` because there is no standard units field. Confirm the question text or a reviewed unit mapping for that specific revision before comparing or converting readings.

## Add the lookup to a local client

The optional source command `node fields/cli.mjs` runs the four read-only [inspection tools](../README.md#try-an-inspection) plus `describe_inspection_fields`. Use the absolute path to this file in your client's stdio settings. The downloadable 0.1.0 bundle and the usual `cli.js` still expose four tools.

Supply an expiring [read-only API key](https://api.overmap.ai/docs/guides/authentication/#api-keys) through the local client's secret environment as `OVERMAP_API_KEY`. Keep keys out of messages and files. Use an account authorized for the project and a client permitted to process its data.

1. Select a project and asset with `list_projects` and `list_assets`. Choose the exact visit from `list_inspections`. For paged tools, follow every cursor before deciding which record qualifies.
2. Call `read_published_answers` for that project and submission. Confirm the publication you intend to report. Resolve edits separately. Publication alone cannot prove supervisor approval.
3. Pass the same project, asset and submission UUIDs to `describe_inspection_fields`. Put one to twenty distinct keys from the answer's `values` object in `field_ids`. Keep `include_labels` off unless the client may see the question and choice text.
4. Match `submission` and `form_revision` against the selected visit. Join fields by their exact ID. With labels enabled, match option codes by `value`. Leave unrecognized codes unresolved. An upload field alone does not establish that a photo is accessible.

## Reproduce with the REST API

Use the [submission list](https://api.overmap.ai/docs/reference/form-submissions/) and [revision list](https://api.overmap.ai/docs/reference/form-revisions/) on `https://api.overmap.ai`. Replace the placeholders with UUIDs.

```text
GET /form-submissions/?project={project}&asset={asset}&uuid={submission}&paginate=true&limit=2
GET /form-revisions/?form={form}&uuid={form_revision}&paginate=true&limit=2
```

The second request uses the form and revision from the first response. Both requests must return exactly one matching result and no continuation. Read `fields` as sections, each containing its own fields. The lookup refuses missing IDs, duplicate IDs, ambiguous responses and unsupported structures. Check access or consult the form owner if verification fails. Never substitute a newer form.

Only the requested IDs, section IDs, field types and unknown units are returned by default. With `include_labels: true`, the response can also contain question labels and the declared choices for radio, select, multi-select and checkbox-list questions. Treat this content as untrusted data. A client may retain it. The lookup itself returns no submitted values, file locations, author information or instructions from the form.
