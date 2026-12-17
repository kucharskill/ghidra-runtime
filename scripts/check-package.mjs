import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { archive, cwd, env, npxRun } from "./consumer.mjs";
import { checkArchive, packageFiles } from "./package-files.mjs";

const output = execFileSync(process.execPath, [
  process.env.npm_execpath, "pack", "--json", "--ignore-scripts", "--pack-destination", cwd,
], { env, encoding: "utf8" });
const [pack] = Object.values(JSON.parse(output));
assert.equal(pack.name, "ghidra-runtime");
assert.equal(pack.version, pkg.version);
assert.deepEqual(pack.files.map((file) => file.path).sort(), packageFiles());
const path = join(cwd, pack.filename);
assert.equal(checkArchive(process.cwd(), path), pack.integrity);
copyFileSync(path, archive);
const result = npxRun("--version");
assert.equal(result.status, 0, result.stderr.toString());
assert.equal(result.stdout.toString().trim(), pkg.version);
assert.equal(result.stderr.length, 0);
const help = npxRun("--help");
assert.equal(help.status, 0);
assert.match(help.stdout.toString(), /^Usage: ghidra-runtime/);
assert.equal(help.stderr.length, 0);
const invalid = npxRun("unknown");
assert.equal(invalid.status, 1);
assert.match(invalid.stderr.toString(), /Usage: ghidra-runtime/);
assert.equal(invalid.stdout.length, 0);
console.log(archive, pack.integrity, packageFiles());
