import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { childEnvironment, headless, probe } from "../modules/process.js";
import { archive, cwd, env, npxRun, tmp } from "./consumer.mjs";
import { checkArchive } from "./package-files.mjs";

assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");
console.log(checkArchive(process.cwd(), archive));
const foreign = join(cwd, "foreign JDK");
mkdirSync(join(foreign, "bin"), { recursive: true });
writeFileSync(join(foreign, "bin/java.exe"), "invalid");
const cache = join(tmp, "packed cache");
const path = Object.keys(env).find(k => k.toLowerCase() === "path");
env[path] = join(foreign, "bin") + ";" + env[path];
Object.assign(env, { GHIDRA_RUNTIME_CACHE: cache, JAVA_HOME: foreign, USERPROFILE: cwd,
  APPDATA: join(cwd, "Roaming"), LOCALAPPDATA: join(cwd, "Local"), HOME: cwd,
  JDK_JAVA_OPTIONS: "-XX:InvalidOptionForTheTest" });
const infoRun = () => {
  const result = npxRun("info", "--json");
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(result.stderr.length, 0, result.stderr.toString());
  return JSON.parse(result.stdout);
};
const info = infoRun();
for (const key of ["javaHome", "ghidraHome", "java", "javac", "analyzeHeadless", "profile"]) {
  assert.ok(isAbsolute(info[key]) && info[key].startsWith(cache) && existsSync(info[key]), info[key]);
}
assert.equal(info.environment.JAVA_HOME, info.javaHome);
assert.equal(info.environment.GHIDRA_INSTALL_DIR, info.ghidraHome);
assert.equal(info.pathPrepend, join(info.javaHome, "bin"));
const state = join(cache, "win32-x64/runtime.json");
const initial = readFileSync(state);
assert.deepEqual(infoRun(), info);
assert.deepEqual(readFileSync(state), initial);
env.GHIDRA_RUNTIME_OFFLINE = "true";
const pref = join(info.profile, "Roaming/ghidra", "ghidra_" + info.ghidraVersion + "_PUBLIC", "java_home.save");
mkdirSync(resolve(pref, ".."), { recursive: true });
writeFileSync(pref, foreign);
assert.deepEqual(infoRun(), info);
const version = npxRun("analyzeHeadless", "--version");
assert.equal(version.status, 0);
assert.equal(version.stdout.toString().trim(), info.ghidraVersion);
const help = npxRun("analyzeHeadless", "--help");
assert.match(help.stdout.toString(), /^Headless Analyzer Usage: analyzeHeadless/);
assert.equal(help.stderr.length, 0, help.stderr.toString());
assert.equal(help.status, 1);
assert.equal(readFileSync(pref, "utf8"), foreign);

process.env.JAVA_HOME = foreign;
process.env.PATH = env[path];
process.env.JDK_JAVA_OPTIONS = env.JDK_JAVA_OPTIONS;
const observed = await probe(info);
assert.equal(observed["user.home"], info.profile);
assert.equal(process.env.JAVA_HOME, foreign);
console.log("Ghidra", info.ghidraVersion, "JVM", observed["java.runtime.version"],
  observed["os.arch"], observed["java.home"], "usage exit", help.status);

// Exercise the Java argument boundary with a synthetic entry point only.
const source = join(cwd, "Ghidra.java");
writeFileSync(source, `package ghidra;
public class Ghidra {
  public static void main(String[] args) throws Exception {
    for (String value : args) {
      System.out.write(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
      System.out.write(0);
    }
    System.out.flush();
    System.exit(37);
  }
}`);
const cp = join(cwd, "Ghidra/Framework/Utility/lib/Utility.jar");
mkdirSync(cp, { recursive: true });
mkdirSync(join(cwd, "support"));
writeFileSync(join(cwd, "support/launch.properties"), "");
const compiler = spawnSync(info.javac, ["-J-XX:-UsePerfData", "-J-Duser.home=" + info.profile,
  "-d", cp, source], { cwd, env: childEnvironment(info, env), windowsHide: true });
assert.equal(compiler.status, 0, compiler.stderr.toString());
const args = ["", "Łódź 世界 😄", "a & b", "%PATH%!", 'a "quote"', "a b\\", "@file", "--help"];
const echo = await headless({ ...info, ghidraHome: cwd }, args, undefined, true);
assert.equal(echo.code, 37, echo.stderr);
assert.deepEqual(echo.stdout.split("\0"), ["ghidra.app.util.headless.AnalyzeHeadless", ...args, ""]);
console.log("Verified private JVM, offline reuse, saved preference, Unicode and literal arguments.");
