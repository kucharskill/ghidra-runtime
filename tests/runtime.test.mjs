import assert from "node:assert/strict";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { writeFile, readFile, mkdir } from "node:fs/promises";
import { zipSync } from "fflate";
import { fixture, scratch } from "./fixture.mjs";
import { requirements, settings } from "../modules/runtime.js";
import { ghidraAsset, ghidra, temurin } from "../modules/provider.js";
import { extract, safePath } from "../modules/archive.js";

const day = 86400000;

test("first use, no traffic before 24h, JDK-only upgrade, pin and offline", async () => {
  const f = fixture();
  const first = await f.run();
  assert.equal(f.requests.length, 6);
  assert.equal(f.probes, 1);
  f.requests = [];
  f.time += day - 1;
  f.java = "27.0.2+5";
  assert.deepEqual(await f.run(), first);
  assert.deepEqual(await f.run({ pin: "12.2" }), first);
  assert.deepEqual(f.requests, []);
  f.time++;
  const second = await f.run();
  assert.equal(second.javaVersion, f.java);
  assert.equal(first.ghidraHome, second.ghidraHome);
  assert.notEqual(first.javaHome, second.javaHome);
  assert.equal(first.profile, second.profile);
  assert.equal(f.requests.filter(url => url.endsWith(".zip")).length, 1);
  assert.equal(f.probes, 2);
  f.requests = [];
  assert.deepEqual(await f.run({ pin: "12.2", jdkPin: first.javaVersion }), first);
  assert.deepEqual(await f.run(), second);
  f.time += day;
  assert.deepEqual(await f.run({ offline: true }), second);
  await assert.rejects(f.run({ offline: true, pin: "12.3" }), /offline/);
  assert.deepEqual(f.requests, []);
});

test("cold network failure and failed refresh both obey 24 hours", async () => {
  const f = fixture();
  f.fail = true;
  await assert.rejects(f.run(), /Network/);
  f.time += day - 1;
  await assert.rejects(f.run(), /24-hour/);
  assert.equal(f.requests.length, 1);
  f.time++;
  f.fail = false;
  const first = await f.run();
  f.fail = true;
  f.requests = [];
  f.time += day;
  assert.deepEqual(await f.run(), first);
  f.time += day - 1;
  assert.deepEqual(await f.run(), first);
  assert.equal(f.requests.length, 1);
  assert.equal(f.warnings.length, 1);
});

test("both archive checksums, early access and startup failure preserve the active pair", async () => {
  const f = fixture();
  const first = await f.run();
  f.version = "12.2.1";
  f.java = "27.0.2+5";
  for (const bad of ["app", "java", "ea", "probe"]) {
    f.time += day;
    f.bad = bad;
    f.ea = bad === "ea";
    f.broken = bad === "probe";
    assert.deepEqual(await f.run(), first);
    assert.deepEqual(await f.run({ offline: true }), first);
    assert.equal(JSON.parse(await readFile(join(f.root, "runtime.json"))).pairs.length, 1);
    assert.match(f.warnings.at(-1), f.ea ? /stable/ : f.broken ? /Startup/ : /SHA-256/);
  }
});

test("detect same-length damage and repair only that archive without metadata", async () => {
  const f = fixture();
  const first = await f.run();
  f.requests = [];
  await writeFile(first.java, "oops");
  await assert.rejects(f.run({ offline: true }), /offline/);
  const fixed = await f.run();
  assert.equal(fixed.ghidraHome, first.ghidraHome);
  assert.notEqual(fixed.javaHome, first.javaHome);
  assert.equal(f.requests.length, 1);
  assert.match(f.requests[0], /OpenJDK/);
});

test("concurrent processes share one installation", async () => {
  const root = scratch();
  const worker = "import {fixture} from './tests/fixture.mjs';const f=fixture(process.argv[1]);" +
    "console.log(JSON.stringify([await f.run(),f.requests.length]));";
  const results = await Promise.all([1, 2, 3].map(async () =>
    JSON.parse((await promisify(execFile)(process.execPath, ["--input-type=module", "-e", worker, root],
      { windowsHide: true })).stdout)));
  assert.deepEqual(results.map(r => r[1]).sort(), [0, 0, 6]);
  for (const [result] of results) assert.deepEqual(result, results[0][0]);
});

test("safe archive names, case collisions and traversal", async () => {
  for (const path of ["../bad", "a\\b", "/root", "file:stream", "aux.txt", "a./b", "LPT1", "x//y"])
    assert.equal(safePath(path), false);
  for (const names of [["app/../outside"], ["bad/file"], ["app/test", "app/Test"], ["app/NUL"]]) {
    const dir = scratch();
    const file = join(dir, "test.zip");
    await mkdir(join(dir, "out"));
    await writeFile(file, zipSync(Object.fromEntries(names.map(name => [name, new Uint8Array([1])]))));
    await assert.rejects(extract(file, join(dir, "out"), "app"));
  }
});

test("selectors, release tags, Java bounds and digest conflicts", async () => {
  const config = env => settings({ LOCALAPPDATA: scratch(), ...env }, "win32", "x64");
  assert.throws(() => config({ GHIDRA_RUNTIME_VERSION: "../12.2" }));
  assert.throws(() => config({ GHIDRA_RUNTIME_JDK: "27-ea" }));
  assert.throws(() => config({ GHIDRA_RUNTIME_OFFLINE: "no" }));
  assert.throws(() => settings({}, "linux", "x64"));
  assert.throws(() => requirements("application.version=12.2", "12.2"));
  assert.throws(() => ghidraAsset("Ghidra_12.3_beta", "", [], ""));
  assert.throws(() => ghidraAsset("Ghidra_12.2_build", "", [
    { name: "ghidra_12.2_PUBLIC_20261016.zip", digest: "sha256:" + "a".repeat(64) },
  ], "SHA-256: " + "b".repeat(64)), /inconsistent/);
  await assert.rejects(temurin({ min: 25, max: 26 }, "27+1", {}), /compatible/);
  await assert.rejects(ghidra("12.1", { fetcher: async url => {
    if (!url.endsWith("latest")) return Response.json({ prerelease: true, draft: false });
    const page = new Response("");
    Object.defineProperty(page, "url", { value: url.replace("latest", "tag/Ghidra_12.2_build") });
    return page;
  } }), /stable/);
});
