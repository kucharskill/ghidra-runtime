# Ghidra Runtime

Run Ghidra's headless analyzer on Windows x64 with a private Eclipse Temurin JDK.
With x64 Node.js 22.18 or later and npm, check the Ghidra version by running

```powershell
npx -y --prefer-online ghidra-runtime@latest analyzeHeadless --version
```

The first run downloads and verifies Ghidra and a compatible JDK, then prints
the Ghidra version on one line, for example `12.2`. Ghidra 12.2 requires a
64-bit JDK version 25 or later. You can leave your system Java settings unchanged.

## Commands

- `npx -y --prefer-online ghidra-runtime@latest --version` prints the wrapper
  version without downloading Ghidra or Java.
- `npx -y --prefer-online ghidra-runtime@latest analyzeHeadless --help` prints
  Ghidra's usage instructions. Ghidra 12.2 returns exit code 1 for this command.
- `npx -y --prefer-online ghidra-runtime@latest info --json` prints one JSON
  object with `ghidraVersion`, `javaVersion` and absolute paths to both installations.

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
By default, the first `analyzeHeadless` or `info --json` invocation installs
the latest stable Ghidra and the latest compatible Temurin JDK. The next
check runs on the first such invocation at least 24 hours after the previous
attempt, even if that attempt failed. Verified updates take effect on the
same invocation. If an update fails, the wrapper uses the last working pair.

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
