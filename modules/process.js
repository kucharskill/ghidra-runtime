import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join, normalize } from "node:path";

export function describe(ghidraHome, javaHome, pair, profile) {
  return {
    ghidraVersion: pair.ghidra.version, ghidraHome,
    analyzeHeadless: join(ghidraHome, "support/analyzeHeadless.bat"),
    javaVersion: pair.jdk.version, javaHome, java: join(javaHome, "bin/java.exe"),
    javac: join(javaHome, "bin/javac.exe"), javaRequirements: pair.range,
    environment: { GHIDRA_INSTALL_DIR: ghidraHome, JAVA_HOME: javaHome },
    pathPrepend: join(javaHome, "bin"), profile,
  };
}

export function childEnvironment(info, source = process.env) {
  const env = {};
  let path = "";
  for (const [key, value] of Object.entries(source)) {
    if (/^path$/i.test(key)) path = value;
    else if (!/^(GHIDRA_RUNTIME_ARG_\d+|JAVA_HOME|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|GHIDRA_INSTALL_DIR|USERPROFILE|APPDATA|LOCALAPPDATA|HOME|XDG_\w+_HOME)$/i.test(key))
      env[key] = value;
  }
  return {
    ...env, ...info.environment, PATH: info.pathPrepend + ";" + path,
    USERPROFILE: info.profile, HOME: info.profile,
    APPDATA: join(info.profile, "Roaming"), LOCALAPPDATA: join(info.profile, "Local"),
  };
}

export function run(command, args, env, signal, capture = false) {
  signal?.throwIfAborted();
  const child = spawn(command, args, { env, windowsHide: true, shell: false,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
  return new Promise((resolve, reject) => {
    const stop = () => {
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      if (process.platform === "win32" && process.env.SystemRoot) {
        const taskkill = join(process.env.SystemRoot, "System32", "taskkill.exe");
        const result = spawnSync(taskkill, ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, stdio: "ignore", timeout: 10000 });
        if (result.status === 0) return;
      }
      child.kill(signal.reason === "SIGINT" ? "SIGINT" : "SIGTERM");
    };
    signal?.addEventListener("abort", stop, { once: true });
    let stdout = "", stderr = "", failure;
    child.stdout?.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr?.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", error => { failure = error; });
    child.once("close", (code, reason) => {
      signal?.removeEventListener("abort", stop);
      if (failure) reject(failure);
      else if (signal?.aborted) reject(signal.reason);
      else resolve({ code: code ?? (reason === "SIGINT" ? 130 : 143), stdout, stderr });
    });
  });
}

export async function headless(info, args, signal, diagnostic = false) {
  const env = childEnvironment(info);
  await Promise.all([env.APPDATA, env.LOCALAPPDATA].map(path => mkdir(path, { recursive: true })));
  // Read the distribution's VM options without LaunchSupport -save or cmd.exe.
  const text = await readFile(join(info.ghidraHome, "support/launch.properties"), "utf8");
  const vm = [];
  for (const line of text.split(/\r?\n/)) {
    const option = /^VMARGS(?:_WINDOWS)?=(.+)$/.exec(line);
    if (option) vm.push(option[1].trim());
  }
  const heap = diagnostic ? "2G" : env.GHIDRA_HEADLESS_MAXMEM || env.GHIDRA_MAXMEM || "2G";
  args.forEach((value, i) => { env["GHIDRA_RUNTIME_ARG_" + i] = ":" + value; });
  return run(info.java, [
    ...vm, "-Djava.awt.headless=true", "-Duser.home=" + info.profile, "-XX:-UsePerfData",
    "-Xmx" + heap, "-XX:ParallelGCThreads=2", "-XX:CICompilerCount=2",
    ...(diagnostic ? ["-XshowSettings:properties", "-Dstderr.encoding=UTF-8"] : []),
    "-cp", join(info.ghidraHome, "Ghidra/Framework/Utility/lib/Utility.jar"),
    fileURLToPath(new URL("./Headless.java", import.meta.url)), String(args.length),
  ], env, signal, diagnostic);
}

export async function probe(info, signal) {
  const timeout = AbortSignal.timeout(120000);
  const result = await headless(info, [], signal ? AbortSignal.any([signal, timeout]) : timeout, true);
  const settings = Object.fromEntries([...result.stderr.matchAll(/^\s*([\w.]+) = (.+)$/gm)]
    .map(([, key, value]) => [key, value.trim()]));
  if (normalize(settings["java.home"] || ".").toLowerCase() !== normalize(info.javaHome).toLowerCase() ||
      settings["java.runtime.version"] !== info.javaVersion || settings["os.arch"] !== "amd64" ||
      !settings["os.name"]?.startsWith("Windows") ||
      !/^Headless Analyzer Usage: analyzeHeadless/m.test(result.stdout) || ![0, 1].includes(result.code))
    throw Error("Ghidra/JDK startup check failed: " + (result.stderr + result.stdout).slice(-1500));
  return settings;
}
