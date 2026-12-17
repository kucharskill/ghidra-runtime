import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { run } from "../modules/process.js";

test("preserves argv, working directory, environment, streams and status", () => {
  const tmp = resolve(".tmp");
  mkdirSync(tmp, { recursive: true });
  const cwd = mkdtempSync(join(tmp, "Łódź ą "));
  const url = pathToFileURL(resolve("modules/process.js")).href;
  const args = ["", " spaced ", 'a"b', "測試", "Łódź", "a & b", "-?", "-h", "--help", "a b\\"];
  writeFileSync(join(cwd, "child.mjs"), `
    import { readFileSync } from "node:fs";
    console.log(JSON.stringify([process.argv.slice(2), process.cwd(), process.env.TEST_ARG]));
    process.stderr.write(readFileSync(0));
    process.exitCode = 37;
  `);
  const wrapper = `
    import { run } from ${JSON.stringify(url)};
    process.exitCode = (await run(process.execPath, ["child.mjs", ...process.argv.slice(1)],
      process.env, new AbortController().signal)).code;
  `;
  const input = Buffer.from([255, 0, 10, 13, 1]);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", wrapper, "--", ...args],
    { input, cwd, windowsHide: true, env: { ...process.env, TEST_ARG: "ą" } });
  assert.equal(result.status, 37, result.stderr.toString());
  assert.deepEqual(JSON.parse(result.stdout), [args, cwd, "ą"]);
  assert.deepEqual(result.stderr, input);
});

test("cancel the child and wait for its exit", async () => {
  const controller = new AbortController();
  const result = run(process.execPath, ["-e", "setInterval(() => {}, 1000)"], process.env, controller.signal);
  controller.abort("SIGINT");
  await assert.rejects(result, reason => reason === "SIGINT");
});
