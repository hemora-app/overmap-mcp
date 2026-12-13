"""Build the MCPB deterministically from locked dependencies and check its digest."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import zipfile

root = Path(__file__).resolve().parents[1]
bundle = root / "bundle"
out = root / "dist"
out.mkdir(exist_ok=True)
manifest = json.loads((bundle / "manifest.json").read_text())
registry = json.loads((root / "server.json").read_text())
version = registry["version"]
assert manifest["version"] == version
assert manifest["user_config"]["api_key"]["sensitive"]
assert manifest["server"]["mcp_config"]["env"] == {"OVERMAP_API_KEY": "${user_config.api_key}"}
filename = f"overmap-inspections-{version}.mcpb"
path = out / filename
with TemporaryDirectory() as temp:
    tmp = Path(temp)
    subprocess.run([
        bundle / "node_modules/.bin/esbuild", "cli.js", "--bundle",
        "--platform=node", "--format=esm", "--target=node22",
        "--banner:js=import {createRequire} from 'node:module'; const require = createRequire(import.meta.url);",
        f"--outfile={tmp / 'index.mjs'}", f"--metafile={tmp / 'meta.json'}"
    ], cwd=root, check=True)
    inputs = json.loads((tmp / 'meta.json').read_text())['inputs']
    deps = set()
    for source in inputs:
        if source in {"cli.js", "server.js"}:
            continue
        parts = Path(source).parts
        assert parts[0] == "node_modules" and parts.count("node_modules") == 1 and ".." not in parts
        deps.add("/".join(parts[1:3] if parts[1].startswith("@") else parts[1:2]))
    files = {
        "manifest.json": bundle / "manifest.json",
        "server/index.mjs": tmp / "index.mjs",
        "LICENSE": root / "LICENSE",
        # Keep installed usage notes stable when the repository landing page changes.
        "README.md": bundle / "USAGE.md",
    }
    for dep in deps:
        files[f"licenses/{dep}/LICENSE"] = root / "node_modules" / dep / "LICENSE"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_STORED) as archive:
        for name, file in sorted(files.items()):
            data = file.read_bytes()
            assert str(root).encode() not in data
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        archive.extractall(tmp)
    subprocess.run(["node", "bundle/smoke.mjs", tmp / manifest["server"]["entry_point"]], cwd=root, check=True)

sha = hashlib.sha256(path.read_bytes()).hexdigest()
print(sha, filename)
(out / "SHA256SUMS").write_text(f"{sha}  {filename}\n")
registry["packages"] = [{
    "registryType": "mcpb",
    "identifier": f"{registry['repository']['url']}/releases/download/v{version}/{filename}",
    "fileSha256": sha,
    "transport": {"type": "stdio"}
}]
targets = (root / "server.json", bundle / "server.json")
if sys.argv[1:] == ["--update-metadata"]:
    for target in targets:
        target.write_text(json.dumps(registry, indent=2) + "\n")
else:
    for target in targets:
        if json.loads(target.read_text()) != registry:
            sys.exit(f"Rebuilt bundle differs from {target.relative_to(root)}.")
