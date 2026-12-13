# Install Overmap Inspections

Use the release's MCPB file with an MCPB-compatible client and Node.js 22 or newer. The bundle contains the server and its runtime dependencies. It does not require an npm account.

1. Download the matching `.mcpb` and `SHA256SUMS` from [Releases](https://github.com/hemora-app/overmap-mcp/releases). Compare the file's SHA-256 hash with the value in [bundle/server.json](server.json) at that release tag. The ZIP is checksum-verified and has no embedded signing certificate.
2. [Sign in to Overmap or sign up](https://api.overmap.ai/accounts/login/). Choose your organization. In the profile menu, open **Settings → Account → API keys → Create**. Name the key, turn on **Read-only** and choose an expiration before selecting **Create**. Copy the key while it is visible. See [API key permissions and revocation](https://api.overmap.ai/docs/guides/authentication/#api-keys).
3. Open the bundle in a trusted client. Enter the key alone at its protected prompt. Keep keys out of chat. Only use a model authorized to receive the selected project data.
4. Ask the client to list accessible projects, find one asset, show its form submissions and read published answers. Confirm the project before requesting asset data. The [tool guide](../README.md) describes pagination, scope and response limits.

The sign-in link inside the original 0.1.0 archive points to an authenticated API endpoint. If it returns 401, use the sign-in page in step 2. The [offline pump example](../README.md#try-a-pump-inspection-without-an-account) runs from source without a key. The installed server requires one.

## Verify from source

Check out the matching tag, then run these commands at the repository root with Node.js 22 or newer and Python 3.10 or newer.

```sh
npm ci --ignore-scripts
npm ci --prefix bundle --ignore-scripts
npm test
python3 bundle/build.py
```

The build bundles the locked Node dependencies, includes their licenses, uses fixed ZIP metadata, starts the unpacked server without credentials and checks the digest against the committed release descriptor. A successful check outputs the same SHA-256 as the release. No account data is needed.

## Release maintainers

The release includes [USAGE.md](USAGE.md) as its internal README. Review that file with each version. The repository homepage can change independently of the published checksum.

For a new version, update the package, CLI server version, lockfile, root server metadata and bundle manifest. Generate new metadata with `python3 bundle/build.py --update-metadata` and review the changes. Commit both `server.json` and `bundle/server.json` together. They describe the same MCPB file for source readers and registry clients. Only submit after CI and the public release download match the expected SHA-256.
