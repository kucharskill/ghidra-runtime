#!/usr/bin/env node
import pkg from "./package.json" with { type: "json" };
import { ensureRuntime, settings } from "./modules/runtime.js";
import { headless } from "./modules/process.js";

const usage = "Usage: ghidra-runtime <command>\n\n" +
  "  --version                Print wrapper version\n" +
  "  --help                   Show this help\n" +
  "  info --json              Install or locate Ghidra and Temurin\n" +
  "  analyzeHeadless --version  Print Ghidra version\n" +
  "  analyzeHeadless [args...]  Run headless (no arguments for native usage)";

const controller = new AbortController();
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => controller.abort(name));
const { signal } = controller;

async function main([command, ...args]) {
  if (!command || command === "--help" || command === "-h") return console.log(usage);
  if (command === "--version" || command === "-v") return console.log(pkg.version);
  if (command !== "analyzeHeadless" && !(command === "info" && args.length === 1 && args[0] === "--json"))
    throw Error(usage);
  const info = await ensureRuntime({ ...settings(), signal });
  if (command === "info") return console.log(JSON.stringify(info));
  if (args.length === 1 && args[0] === "--version") return console.log(info.ghidraVersion);
  process.exitCode = (await headless(info, args, signal)).code;
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  if (!signal.aborted) console.error(error.message);
  process.exitCode = signal.aborted ? { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }[signal.reason] : 1;
}
