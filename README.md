# Ghidra Runtime

Run Ghidra's headless analyzer on Windows x64 with a private Eclipse Temurin JDK.
Use x64 Node.js 22.18 or later with npm. To install the runtime and print its paths, run

```powershell
npx -y --prefer-online ghidra-runtime@latest info --json
```

The first run downloads and verifies two ZIP files. Expect one JSON object with
`ghidraVersion`, `javaVersion`, and absolute paths to both installations.
For example, Ghidra 12.2 accepts JDK 25 or later.

## Commands

```powershell
npx -y --prefer-online ghidra-runtime@latest --version
npx -y --prefer-online ghidra-runtime@latest analyzeHeadless --version
npx -y --prefer-online ghidra-runtime@latest analyzeHeadless --help
```

The first command prints the wrapper version. The second prints the Ghidra version.
The third prints native usage. Ghidra 12.2 exits with status 1 when it prints usage.
Pass other [headless arguments](https://ghidra.re/ghidra_docs/api/ghidra/app/util/headless/AnalyzeHeadless.html)
after `analyzeHeadless`. The process inherits your working directory and standard streams.

For another application, use the `environment.GHIDRA_INSTALL_DIR` and
`environment.JAVA_HOME` values from `info --json` and prepend `pathPrepend` to
its PATH. The `analyzeHeadless` field points to the original batch file.
The wrapper starts Java directly and keeps its own persistent Ghidra profile.
It ignores inherited Java option variables. Use `GHIDRA_HEADLESS_MAXMEM` to
change the default 2G heap limit.

## Downloads and offline use

The default cache is `%LOCALAPPDATA%\ghidra-runtime\win32-x64`.
On first use and after 24 hours, the wrapper checks for stable Ghidra and
compatible Windows x64 Temurin releases. A failed check also starts the
24-hour interval. If an update fails, the last working pair remains available.

| Environment variable | Value |
| --- | --- |
| `GHIDRA_RUNTIME_CACHE` | Absolute base directory without semicolons |
| `GHIDRA_RUNTIME_VERSION` | Exact Ghidra version, such as `12.2` |
| `GHIDRA_RUNTIME_JDK` | Exact Temurin build, such as `27.0.1.1+4` |
| `GHIDRA_RUNTIME_OFFLINE` | `true` to require an installed pair and skip runtime downloads |

Set both versions to keep a fixed pair. For a disconnected machine, install
the wrapper locally and populate its cache before going offline. npm may
need network access to resolve `@latest`.

The wrapper uses the [MIT license](LICENSE). The separate downloads retain
the licenses and notices supplied by [Ghidra](https://github.com/NationalSecurityAgency/ghidra/releases)
and [Eclipse Temurin](https://adoptium.net/temurin/).
