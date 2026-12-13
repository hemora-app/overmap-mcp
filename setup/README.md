# Preview an inspection setup

This experimental, source-only MCP server prepares up to ten point assets in **one project**, plus a new **organization-wide form** and its first revision. The form has one section with up to twelve number, text or boolean fields. There are no tools to update or delete existing records, publish answers, configure relationships or change access.

**Write status** — As of December 12, 2026 the [published schema](https://api.overmap.ai/docs/openapi.json) lacks required relationship fields. The server refuses to send credentials or create records while those declarations are missing. The write sequence passed simulated responses and an isolated API test with synthetic data. It has not been tested against a live workspace. Keep testing isolated even after the contract is available. The released reader, registry bundle and package have no setup tools.

## Try it offline

From the root of a source checkout with Node.js 22 or later, install the locked dependencies, then review the synthetic example.

```sh
npm ci --ignore-scripts
node setup/cli.mjs setup/sample.json --review
```

Review mode prints the exact normalized plan and SHA-256 digest locally. It never contacts the API. The server supplies submission timestamps when sending requests. To inspect the same plan through MCP, use `node` and absolute paths to `setup/cli.mjs` and your plan followed by `--stdio`. Without separate local approval, only `preview_setup` is available.

## Prepare a test plan

1. Copy [the example](sample.json) outside the checkout. Never put an API key in this file. Use a disposable, authorized organization and project. Enter the existing organization, project, asset type and initial status UUIDs. Confirm the status belongs to the type and has type code 1.
2. Use fresh, distinct UUIDs for each asset, the form, revision, section and fields. Generate them locally with `node -p "crypto.randomUUID()"`. Retain the same file and identities for reconciliation. Never use the example IDs in an actual workspace.
3. Choose unique asset labels, valid point coordinates, a new form name and a unique uppercase abbreviation. Include measurement units in labels. Check that technicians should be able to see this form across the organization.
4. Run the review command on the private file. Check all scope IDs, coordinates and labels. Only connect an authorized client. The preview shares the plan, including locations, with the client and potentially its model.

## Enable a reviewed plan after validating the public API

This entry point targets only `https://api.overmap.ai/`. No development host override is supported. Review approval is a local operator action. Never delegate it to the model. Keep the plan file, credential manager and MCP client settings outside the agent's writable scope. Use a short-lived key on a dedicated account with minimal access. Read the [API key guide](https://api.overmap.ai/docs/guides/authentication/#api-keys) first.

Set these only in the client's private environment for this process and restart the server.

| Setting | Local value |
| --- | --- |
| `OVERMAP_SETUP_PROJECT` | Exact project UUID from the reviewed plan |
| `OVERMAP_SETUP_APPROVED_SHA256` | Digest from the operator's local review |
| `OVERMAP_SETUP_KEY` | Separate expiring write key from a secret store |

The reader's key is never used. Run `preview_setup` and check the plan again. The `enabled` field means local approval is configured. It does not guarantee API compatibility or permission. Require client confirmation before `apply_setup`, which accepts only the reviewed digest. Remove the approval and revoke the temporary key when finished.

The server checks the anonymous schema, project ownership, asset type, status and existing identities before creation. It uses POST on `/assets/bulk/`, `/forms/` and `/form-revisions/` only for missing records, then verifies the saved data independently with GET. It will not add a revision to a pre-existing form.

**Recovery** — These writes are separate operations. Use one process and one operator per plan. After an error, inspect saved UUIDs in Overmap before restarting. An identical plan can reuse exact matches, including assets whose POST response was lost. Changed records, ambiguous matches, extra revisions or a form without a matching revision require manual reconciliation. Do not generate new IDs to evade a conflict. The tool cannot roll back changes or guarantee isolation from another writer.
