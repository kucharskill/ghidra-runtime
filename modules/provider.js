const releases = "https://github.com/NationalSecurityAgency/ghidra/releases/";
const adoptium = "https://api.adoptium.net/v3/";
export const ghidraVersion = /^\d+\.\d+(?:\.\d+)?$/;
export const javaVersion = /^\d+(?:\.\d+){0,3}\+\d+$/;
const hash = /^[a-f0-9]{64}$/;

export async function request(url, { signal, fetcher = fetch }, timeout = 30000) {
  const timer = AbortSignal.timeout(timeout);
  const response = await fetcher(url, {
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
    headers: { "User-Agent": "ghidra-runtime" },
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw Error("HTTP " + response.status + " for " + url);
  }
  return response;
}

export function ghidraAsset(tag, pin, assets, body) {
  const version = /^Ghidra_(\d+\.\d+(?:\.\d+)?)_build$/.exec(tag)?.[1];
  if (!version || (pin && pin !== version)) throw Error("Unexpected Ghidra release tag");
  const matches = assets.filter(a => a.name.replace(/\d{8}\.zip$/, "") === "ghidra_" + version + "_PUBLIC_" &&
    /\d{8}\.zip$/.test(a.name));
  if (matches.length !== 1) throw Error("Expected one public Ghidra ZIP");
  const { name, digest } = matches[0];
  const sums = new Set(Array.from(body.matchAll(/SHA-256:\s*(?:<code>|[`])?([a-f0-9]{64})\b/gi),
    m => m[1].toLowerCase()));
  if (digest) {
    if (!/^sha256:[a-f0-9]{64}$/.test(digest)) throw Error("Invalid SHA-256 digest");
    sums.add(digest.slice(7));
  }
  if (sums.size !== 1) throw Error("Missing or inconsistent Ghidra SHA-256");
  return { version, sha256: [...sums][0], url: releases + "download/" + tag + "/" + name };
}

export async function ghidra(pin, options) {
  // GitHub's latest redirect excludes drafts and prereleases and does not
  // consume the anonymous REST API quota. Older pins need an explicit check.
  const page = await request(releases + "latest", options);
  const tag = page.url.split("/").at(-1);
  if (page.url !== releases + "tag/" + tag || !/^Ghidra_[\d.]+_build$/.test(tag))
    throw Error("Unexpected Ghidra release URL");
  if (pin && tag !== "Ghidra_" + pin + "_build") {
    await page.body.cancel();
    const api = "https://api.github.com/repos/NationalSecurityAgency/ghidra/releases/tags/";
    const data = await (await request(api + "Ghidra_" + pin + "_build", options)).json();
    if (data.draft !== false || data.prerelease !== false) throw Error("Expected stable Ghidra");
    return ghidraAsset(data.tag_name, pin, data.assets, data.body || "");
  }
  const body = await page.text();
  const html = await (await request(releases + "expanded_assets/" + tag, options)).text();
  const assets = [];
  for (const match of html.matchAll(/href="\/NationalSecurityAgency\/ghidra\/releases\/download\/([^/]+)\/([\w.]+\.zip)"/g)) {
    if (match[1] !== tag) continue;
    const label = 'aria-label="Copy to clipboard digest for ' + match[2] + '"';
    const digest = html.includes(label) && html.split(label)[1].split(">")[0].match(/value="([^"]+)"/)?.[1];
    assets.push({ name: match[2], digest });
  }
  return ghidraAsset(tag, pin, assets, body);
}

export async function temurin({ min, max }, pin, options) {
  const json = async path => (await request(adoptium + path, options)).json();
  const majors = pin ? [Number(pin.split(/[.+]/)[0])] :
    (await json("info/available_releases")).available_releases.sort((a, b) => b - a);
  for (const major of majors) {
    if (!Number.isInteger(major) || major < min || (max && major > max)) continue;
    const path = pin ? "version/" + encodeURIComponent(pin) : "feature_releases/" + major + "/ga";
    const records = await json("assets/" + path +
      "?architecture=x64&image_type=jdk&os=windows&vendor=eclipse&jvm_impl=hotspot&release_type=ga&page_size=1");
    if (Array.isArray(records) && !records.length) continue;
    const release = records[0];
    const version = release.version_data.openjdk_version;
    const binaries = release.binaries.filter(b => b.image_type === "jdk" && b.os === "windows" &&
      b.architecture === "x64" && b.jvm_impl === "hotspot" && b.heap_size === "normal");
    if (release.vendor !== "eclipse" || release.release_type !== "ga" || binaries.length !== 1 ||
        !javaVersion.test(version) || (pin && version !== pin) || Number(version.split(/[.+]/)[0]) !== major)
      throw Error("Expected a stable Windows x64 Temurin JDK");
    const { checksum, link, name } = binaries[0].package;
    const url = "https://github.com/adoptium/temurin" + major + "-binaries/releases/download/jdk-" +
      encodeURIComponent(version) + "/" + name;
    if (!/^OpenJDK\d+U-jdk_x64_windows_hotspot_[\d._]+\.zip$/.test(name) ||
        link !== url || !hash.test(checksum)) throw Error("Invalid Temurin ZIP or SHA-256");
    return { version, sha256: checksum, url };
  }
  throw Error("No compatible stable Temurin JDK found");
}
