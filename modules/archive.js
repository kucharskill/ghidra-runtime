import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, statfs } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { request } from "./provider.js";

export async function download(file, descriptor, options) {
  const response = await request(descriptor.url, options, 3600000);
  const { signal } = options;
  const hash = createHash("sha256");
  await pipeline(response.body, async function* (chunks) {
    for await (const chunk of chunks) {
      hash.update(chunk);
      yield chunk;
    }
  }, createWriteStream(file, { flags: "wx" }), { signal });
  if (hash.digest("hex") !== descriptor.sha256) throw Error("Runtime ZIP SHA-256 mismatch");
}

export function safePath(path) {
  return path.split("/").every(part =>
    part && !/[ .]$|[\\<>:"|?*\x00-\x1f]/.test(part) &&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part)
  );
}

export async function extract(file, app, directory, signal) {
  const zip = await yauzl.openPromise(file, { strictFileNames: true });
  const prefix = directory + "/";
  const seen = new Set();
  const files = [];
  try {
    const { bavail, bsize } = await statfs(app, { bigint: true });
    let remaining = bavail * bsize;
    for await (const entry of zip.eachEntry()) {
      signal?.throwIfAborted();
      const name = entry.fileName;
      const folder = name.endsWith("/");
      const type = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (!name.startsWith(prefix) || (type && type !== (folder ? 0x4000 : 0x8000)) ||
          (entry.externalFileAttributes & 0x400) || entry.isEncrypted())
        throw Error("Unexpected ZIP entry: " + name);
      if (name === prefix) continue;
      const path = name.slice(prefix.length).replace(/\/$/, "");
      if (!safePath(path) || seen.has(path.toUpperCase()))
        throw Error("Unsafe or duplicate ZIP path: " + path);
      seen.add(path.toUpperCase());
      const destination = join(app, path);
      await mkdir(folder ? destination : dirname(destination), { recursive: true });
      if (folder) continue;
      remaining -= BigInt(entry.uncompressedSize);
      if (remaining < 0n) throw Error("Insufficient space for runtime");
      const stream = await zip.openReadStreamPromise(entry);
      await pipeline(stream, createWriteStream(destination, { flags: "wx" }), { signal });
      files.push([path, entry.uncompressedSize]);
    }
    return files;
  } finally {
    zip.close();
  }
}
