import { randomBytes, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { lock } from "./cache-lock.js";
import { download, extract, safePath } from "./archive.js";
import { ghidra, ghidraVersion, javaVersion, temurin } from "./provider.js";
import { probe, describe } from "./process.js";

const day = 86400000;
const id = () => randomBytes(8).toString("hex");
const remove = path => rm(path, { force: true, recursive: true, maxRetries: 5 });
const required = {
  ghidra: ["Ghidra/application.properties", "support/analyzeHeadless.bat", "support/launch.properties",
    "support/LaunchSupport.jar", "Ghidra/Framework/Utility/lib/Utility.jar", "Ghidra/Features/Base/lib/Base.jar",
    "Ghidra/Features/Decompiler/os/win_x86_64/decompile.exe"],
  jdk: ["release", "bin/java.exe", "bin/javac.exe", "bin/server/jvm.dll", "lib/modules"],
};

export function settings(env = process.env, platform = process.platform, arch = process.arch) {
  if (platform !== "win32" || arch !== "x64") throw Error("Ghidra Runtime requires Windows x64 and x64 Node.js");
  const cache = env.GHIDRA_RUNTIME_CACHE || (env.LOCALAPPDATA && join(env.LOCALAPPDATA, "ghidra-runtime"));
  const pin = env.GHIDRA_RUNTIME_VERSION || "";
  const jdkPin = env.GHIDRA_RUNTIME_JDK || "";
  const mode = env.GHIDRA_RUNTIME_OFFLINE || "false";
  if (!cache || !isAbsolute(cache) || cache.includes(";") ||
      (process.platform === "win32" && !/^(?:[A-Za-z]:|[\\/]{2})/.test(cache)))
    throw Error("Expected an absolute cache path without semicolons");
  if (pin && !ghidraVersion.test(pin)) throw Error("Invalid GHIDRA_RUNTIME_VERSION");
  if (jdkPin && !javaVersion.test(jdkPin)) throw Error("Invalid GHIDRA_RUNTIME_JDK");
  if (!["true", "false"].includes(mode)) throw Error("Invalid GHIDRA_RUNTIME_OFFLINE");
  return { root: join(cache, "win32-x64"), pin, jdkPin, offline: mode === "true" };
}

async function json(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function save(path, data) {
  const temp = path + "." + id();
  try {
    await writeFile(temp, JSON.stringify(data), { flag: "wx" });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export function requirements(text, version) {
  const props = Object.fromEntries(text.split(/\r?\n/).map(line => line.split("=")));
  const min = Number(props["application.java.min"]);
  const max = Number(props["application.java.max"]) || null;
  if (props["application.version"] !== version || props["application.release.name"] !== "PUBLIC" ||
      !Number.isInteger(min) || min < 1 || !/^\d*$/.test(props["application.java.max"]) ||
      (max && max < min)) throw Error("Invalid Ghidra release or Java requirements");
  return { min, max };
}

async function digest(file, signal) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk);
  return hash.digest("hex");
}

const directory = (kind, version) => kind === "jdk" ? "jdk-" + version : "ghidra_" + version + "_PUBLIC";
const location = (root, kind, item) => join(root, item.id, directory(kind, item.version));

async function valid(root, kind, item, signal) {
  if (!/^[a-f0-9]{16}$/.test(item?.id) || !(kind === "jdk" ? javaVersion : ghidraVersion).test(item.version))
    return false;
  const dir = join(root, item.id);
  const app = location(root, kind, item);
  try {
    if (!(await lstat(dir)).isDirectory() || !(await lstat(app)).isDirectory()) return false;
    const manifest = await json(join(dir, "manifest.json"));
    if (!manifest || manifest.sha256 !== item.sha256 || !Array.isArray(manifest.files)) return false;
    const entries = new Map(manifest.files);
    for (const name of required[kind]) if (!entries.get(name)) return false;
    for (const [file] of manifest.files) {
      if (!safePath(file)) return false;
      for (let i = file.indexOf("/"); i >= 0; i = file.indexOf("/", i + 1))
        entries.set(file.slice(0, i), null);
    }
    const checks = [...entries];
    for (let i = 0; i < checks.length; i += 64) {
      signal?.throwIfAborted();
      const results = await Promise.all(checks.slice(i, i + 64).map(async ([name, size]) => {
        const stat = await lstat(join(app, name));
        return size === null ? stat.isDirectory() : stat.isFile() && stat.size === size;
      }));
      if (results.includes(false)) return false;
    }
    for (const file of required[kind])
      if (await digest(join(app, file), signal) !== manifest.hashes[file]) return false;
    return true;
  } catch (error) {
    signal?.throwIfAborted();
    if (["ENOENT", "ENOTDIR"].includes(error.code) || error instanceof TypeError) return false;
    throw error;
  }
}

async function install(kind, descriptor, options) {
  const { root, signal } = options;
  const scratch = await mkdtemp(join(tmpdir(), "ghidra-runtime-"));
  const file = join(scratch, "download.zip");
  const item = { id: id(), version: descriptor.version, sha256: descriptor.sha256 };
  try {
    await download(file, descriptor, options);
    const stage = await mkdtemp(join(root, ".install-"));
    try {
      const name = directory(kind, item.version);
      const app = join(stage, name);
      await mkdir(app);
      const files = await extract(file, app, name, signal);
      const hashes = {};
      for (const path of required[kind]) hashes[path] = await digest(join(app, path), signal);
      await save(join(stage, "manifest.json"), { sha256: item.sha256, files, hashes });
      signal?.throwIfAborted();
      await rename(stage, join(root, item.id));
      return item;
    } finally {
      await remove(stage);
    }
  } finally {
    await remove(scratch);
  }
}

export async function ensureRuntime(options) {
  const { root, signal, offline, now = Date.now, pin = "", jdkPin = "", verify = probe } = options;
  await mkdir(root, { recursive: true });
  const unlock = await lock(root, signal);
  try {
    signal?.throwIfAborted();
    const pointer = join(root, "runtime.json");
    const state = await json(pointer) ?? { pairs: [], attempts: {} };
    const key = (pin || "latest") + "_" + (jdkPin || "latest");
    const attempt = state.attempts[key];
    const time = now();
    const recent = Number.isFinite(attempt?.time) && time - attempt.time < day;
    const inspected = new Map();
    const check = (kind, item) => {
      if (!inspected.has(item.id)) inspected.set(item.id, valid(root, kind, item, signal));
      return inspected.get(item.id);
    };
    const info = pair => describe(location(root, "ghidra", pair.ghidra), location(root, "jdk", pair.jdk),
      pair, join(root, "profile"));
    // A pin must never change the active pair for another selector.
    const preferred = p => p.ghidra.id === attempt?.app && p.jdk.id === attempt?.jdk;
    const pairs = [...state.pairs].sort((a, b) => Number(preferred(b)) - Number(preferred(a)));
    let cached;
    for (const pair of pairs) {
      if ((pin && pin !== pair.ghidra.version) || (jdkPin && jdkPin !== pair.jdk.version)) continue;
      if (await check("ghidra", pair.ghidra) && await check("jdk", pair.jdk)) {
        cached = pair;
        break;
      }
    }
    if (offline || (recent && (cached || attempt.failed || !attempt.app)) || (cached && pin && jdkPin)) {
      if (cached) return info(cached);
      throw Error(offline ? "No valid offline installation. Run online first." :
        "No valid cached pair. Retry after the 24-hour check interval.");
    }

    // Record a failed attempt even if installation or startup never finishes.
    state.attempts[key] = { time: recent ? attempt.time : time, failed: true,
      app: cached?.ghidra.id, jdk: cached?.jdk.id };
    await save(pointer, state);
    const created = [];
    // Share discovery across selectors, including a pinned Ghidra with a
    // floating JDK. Keep the last descriptor for local corruption repair.
    async function metadata(key, query) {
      state.metadata ??= {};
      const record = state.metadata[key];
      if (record && time - record.time < day) {
        if (!record.value) throw Error("Previous release lookup failed. Retry after 24 hours.");
        return record.value;
      }
      state.metadata[key] = { time };
      await save(pointer, state);
      const value = await query();
      state.metadata[key].value = value;
      await save(pointer, state);
      return value;
    }
    async function component(kind, version, discover) {
      let descriptor;
      if (!version) descriptor = await discover();
      for (const pair of state.pairs) {
        const item = pair[kind];
        if (item.version === (version || descriptor.version) &&
            (version || item.sha256 === descriptor.sha256) && await check(kind, item)) return item;
      }
      const item = await install(kind, descriptor ?? await discover(), options);
      created.push(item.id);
      if (!await check(kind, item)) throw Error("Incomplete " + kind + " installation");
      return item;
    }
    try {
      const app = await component("ghidra", pin, () =>
        metadata("ghidra-" + pin, () => ghidra(pin, options)));
      const props = join(location(root, "ghidra", app), "Ghidra/application.properties");
      const range = requirements(await readFile(props, "utf8"), app.version);
      const jdk = await component("jdk", jdkPin, () =>
        metadata(["jdk", range.min, range.max, jdkPin].join("-"), () => temurin(range, jdkPin, options)));
      const major = Number(jdk.version.split(/[.+]/)[0]);
      if (major < range.min || (range.max && major > range.max)) throw Error("Incompatible JDK");
      const pair = { ghidra: app, jdk, range };
      const result = info(pair);
      const same = p => p.ghidra.id === app.id && p.jdk.id === jdk.id;
      if (!state.pairs.some(same)) await verify(result, signal);
      signal?.throwIfAborted();
      state.pairs = [pair, ...state.pairs.filter(p => !same(p))];
      Object.assign(state.attempts[key], { app: app.id, jdk: jdk.id, failed: false });
      await save(pointer, state);
      return result;
    } catch (error) {
      for (const folder of created) await remove(join(root, folder));
      signal?.throwIfAborted();
      if (!cached) throw error;
      (options.warn ?? console.error)("Update failed. Using cached Ghidra and JDK. " + error.message);
      return info(cached);
    }
  } finally {
    await unlock();
  }
}
