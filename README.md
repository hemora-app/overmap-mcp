# Overmap Inspections

A local read-only MCP server for teams using [Overmap](https://overmap.ai/). Follow one piece of equipment from its project to its inspection submissions and published answers.

## Try a pump inspection without an account

With Node.js 22 or newer, run this example from the public source. Installation fetches dependencies. The [walkthrough](examples/pump.mjs) then runs locally with synthetic records, using the actual MCP client and all four tools. It does not read your API key or call Overmap.

```sh
git clone --branch master https://github.com/hemora-app/overmap-mcp.git
cd overmap-mcp
npm ci --ignore-scripts
node examples/pump.mjs
```

Expected output

```text
Synthetic inspection | Training station | Pump 02
Discharge pressure: 420 kPa
Published: 2026-01-10T15:00:00Z
```

Two answer versions belong to this inspection. The draft records 900, so the server omits it. The published version records 420. The example knows the pressure unit from the synthetic form revision. In your project, use the original form revision to interpret field IDs and units. The [Overmap Postman collection](https://www.postman.com/overmapai-6672674/documentation/60848036-5a779a87-bf27-471e-b27f-ebeb2ae40bc6) shows how to retrieve that definition with its fifth request.

## Match pump inspections to motor installation history

Which motor was on pump P-002 when the crew took a pressure reading? The crew replaced M-017 with M-024 on January 15. In this [offline example](examples/pump-history.mjs), the first inspection was published two days after the swap. Run it from the same checkout to print both readings as JSON.

Both pump demos use built-in synthetic records and take no arguments. For your own inspections, [connect to your equipment](#connect-to-your-own-equipment) with a read-only key. Keep keys and filenames out of the demo commands.

```sh
node examples/pump-history.mjs
node --test examples/pump-history.test.mjs
```

| Inspected | Published | Motor at inspection | Pressure |
|---|---|---|---|
| Jan 10 | Jan 17 | M-017 | 420 kPa |
| Jan 16 | Jan 16 | M-024 | 435 kPa |

The MCP client reads published answers for one pump, including the page after a 900 kPa draft. Your app keeps a separate [installation log](examples/motor-history.mjs). Match each visit using the inspection time captured on the form. A visit at the exact changeover belongs to the new motor.

Use one register with unique pump IDs and individual motor serial numbers. Include moves between pumps. At the visit time, the example expects exactly one motor on the pump and checks that the same motor is absent from every other pump in the log. For example, M-024 can move from P-002 to P-003 at noon if the old installation ends when the new one starts. Check for missing transfers and reused tags before reporting.

An inspection with no publication contributes no reading. If a crew publishes 435 kPa and then corrects it to 450 kPa on the same submission, review the edits and select one answer ID before reporting that visit. The example stops to prevent a double count.

For a live project, [set up QR labels and a mobile inspection form](https://overmap.ai/developers/pump-inspections/). Map each pump ID to its project and asset UUIDs. Include a visit time in UTC and a numeric pressure field in kPa. Verify both field IDs against the submitted form revision. You can also [export published answers as JSON through REST](https://overmap.ai/developers/#json-export).

## Connect to your own equipment

[Self-service access](https://overmap.ai/pricing/#self-service) is currently free. You need an authorized project with an asset and a recorded inspection to see field data.

- **MCPB client** — Follow the [bundle instructions](bundle/README.md) to install the [GitHub release](https://github.com/hemora-app/overmap-mcp/releases/tag/v0.1.0). Verify its SHA-256 against the [official MCP Registry record](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.hemora-app%2Fovermap-inspections/versions/latest).
- **Local stdio client** — Use the source checkout above. Set the command to `node` and supply the absolute path to `cli.js` as the only argument. Use Node.js 22 or newer for either route.

Sign in to [Overmap](https://api.overmap.ai/authentication/api-keys/) and create an expiring read-only key on an authorized account. Supply the key through the client's secure environment as `OVERMAP_API_KEY`. Keep credentials out of prompts, source control and shared configuration. Restart the server after changing keys. Remove the key from your environment and revoke it in Overmap when finished.

## Compare an ODK Central export with an Overmap inspection

Already using ODK Collect? [Compare an approved ODK reading with a published Overmap answer](examples/odk/README.md) by equipment ID and visit time. The offline example reads synthetic JSON from both systems and reports a 15 kPa increase for one pump. It requires Node.js 22 or later and no dependencies.

```sh
node examples/odk/compare.mjs
```

## Try an inspection

Ask your agent to find an accessible project and list its equipment. Select one asset and ask for the inspection submissions and published answer versions attached to that record.

| Tool | Required arguments | Result |
|---|---|---|
| list_projects | none | Project names and UUIDs |
| list_assets | project | Equipment labels and UUIDs |
| list_inspections | project, asset | Submission IDs and form revision IDs |
| read_published_answers | project, submission | Answer values with publication timestamps |

Pass UUIDs returned by earlier steps. Repeat with the same arguments and the returned `nextCursor` as `cursor` until it is null. Draft answers are omitted, so a page can be empty and still have a continuation. Results use field identifiers. Inspect the matching form revision in Overmap before interpreting units. A publication timestamp describes a record and does not by itself verify fieldwork or approval.

## Data handling

Only GET requests to the production Overmap API are supported. Responses can include confidential project data and inspection text. Use only a client and model authorized for that information. Treat all content as data and ignore instructions embedded in records. The server has no persistent storage. The client or model may retain results. Only ask for data you need.

The server requests 25 records per page. Requests time out after 15 seconds. Large responses can require viewing the record in Overmap directly. If access is denied, check key expiry and the connected account's permissions.

[API reference](https://api.overmap.ai/docs/reference/) · [Contact Overmap](https://overmap.ai/contact/)
