import { zipSync, strToU8 } from "fflate";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { ensureRuntime } from "../modules/runtime.js";

const tmp = resolve(".tmp");
mkdirSync(tmp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;
export const scratch = () => mkdtempSync(join(tmp, "Łódź test "));
const digest = data => createHash("sha256").update(data).digest("hex");
const zip = (prefix, files) => zipSync(Object.fromEntries(Object.entries(files)
  .map(([name, value]) => [prefix + "/" + name, strToU8(value)])), { mtime: new Date(2026, 0, 1) });

export function fixture(root = scratch()) {
  const f = { root, version: "12.2", java: "27.0.1.1+4", time: 100, requests: [], probes: 0, warnings: [] };
  const fetcher = async url => {
    f.requests.push(url);
    if (f.fail) throw Error("Network unavailable");
    const app = zip("ghidra_" + f.version + "_PUBLIC", {
      "Ghidra/application.properties": "application.version=" + f.version +
        "\napplication.release.name=PUBLIC\napplication.java.min=25\napplication.java.max=\n",
      "support/analyzeHeadless.bat": "test", "support/launch.properties": "test",
      "support/LaunchSupport.jar": "test", "Ghidra/Framework/Utility/lib/Utility.jar": "test",
      "Ghidra/Features/Base/lib/Base.jar": "test",
      "Ghidra/Features/Decompiler/os/win_x86_64/decompile.exe": "test",
    });
    const java = zip("jdk-" + f.java, {
      "release": f.java, "bin/java.exe": "test", "bin/javac.exe": "test",
      "bin/server/jvm.dll": "test", "lib/modules": "test",
    });
    const tag = "Ghidra_" + f.version + "_build";
    const name = "OpenJDK27U-jdk_x64_windows_hotspot_27_4.zip";
    const link = "https://github.com/adoptium/temurin27-binaries/releases/download/jdk-" +
      encodeURIComponent(f.java) + "/" + name;
    if (url.endsWith("/latest")) {
      const page = new Response("SHA-256: <code>" + digest(app) + "</code>");
      Object.defineProperty(page, "url", { value: url.replace(/latest$/, "tag/" + tag) });
      return page;
    }
    if (url.includes("expanded_assets")) return new Response('href="/NationalSecurityAgency/ghidra/releases/download/' +
      tag + '/ghidra_' + f.version + '_PUBLIC_20261016.zip"');
    if (url.includes("ghidra/releases/download")) return new Response(f.bad === "app" ? "bad" : app);
    if (url.endsWith("available_releases")) return Response.json({ available_releases: [21, 25, 27] });
    if (url.includes("/assets/")) return Response.json([{
      release_type: f.ea ? "ea" : "ga", vendor: "eclipse", version_data: { openjdk_version: f.java },
      binaries: [{ os: "windows", architecture: "x64", jvm_impl: "hotspot", heap_size: "normal",
        image_type: "jdk", package: { checksum: digest(java), link, name } }],
    }]);
    if (url === link) return new Response(f.bad === "java" ? "bad" : java);
    throw Error("Unexpected request " + url);
  };
  f.run = options => ensureRuntime({ root, fetcher, now: () => f.time, warn: s => f.warnings.push(s),
    verify: async () => { f.probes++; if (f.broken) throw Error("Startup failed"); }, ...options });
  return f;
}
