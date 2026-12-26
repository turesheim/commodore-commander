# Runtime Setup

Open **Help → Check Runtime Setup** or use the link on the welcome page.
The report checks the first workspace folder's defaults, the selected machine,
Java, bundled tool JARs and the selected VICE executable. It does not start a
machine. A successful report confirms executable loading and protocol support;
run a program to verify display, keyboard input and debugging. Build settings
and `launch.json` can override the defaults checked here.

## Current package coverage

| Package | In-product Machine display | External VICE window |
| --- | --- | --- |
| macOS Apple Silicon | Bundled patched VICE 3.10.0 | Configure a compatible VICE installation |
| Windows x64 | Bundled patched VICE 3.10.0 | Optional compatibility mode; configure stock VICE |
| Linux x64 | Bundled patched VICE 3.10.0; Ubuntu 24.04 build/test baseline | Optional compatibility mode; configure stock VICE |
| macOS Intel / other architectures | No nightly package currently provided | No release support claim yet |

1.0 requires patched VICE with display streaming on all supported platforms.
This table describes current packages, not a completed acceptance matrix.
Minimum OS versions and clean-host support still need release verification.
Machine profiles provide reference/configuration data; their presence in the
selector does not mean every model has passed packaged acceptance tests.

## Linux installation

Extract the Linux archive to a permanent location. From its directory, configure
the bundled Electron sandbox helper, then start the IDE as your normal user:

```sh
sudo chown root:root ./chrome-sandbox
sudo chmod 4755 ./chrome-sandbox
./commodore-commander
```

Repeat the helper setup after replacing the package. The installation filesystem
must permit setuid execution. `LINUX-SETUP.txt` beside the executable gives these
instructions before the IDE can open; Java and VICE setup follow below.

## Java

Install Java **21 or newer** for the complete tool workflow. Java is currently
an external prerequisite; the product bundles Kick Assembler and SIDScore 0.10.0
JARs, not a Java runtime.

In Settings, set `commodoreCommander.tools.javaRuntime` to the Java executable
(for example, an installation's `bin/java` or `bin/java.exe`), not its directory.
Spaces in an absolute path are supported; do not add shell quotes or arguments.
With this setting empty, SIDScore uses `JAVA_HOME/bin/java` when `JAVA_HOME` is
set, otherwise `java` on the application process's PATH. A desktop launch can
have a different environment from a terminal.

Kick Assembler build definitions may also specify `javaRuntime` and `javaArgs`;
`COMMODORE_COMMANDER_JAVA_RUNTIME` can override build defaults. See
[Build Configuration](build-configuration.md).

## VICE

On macOS Apple Silicon, Windows x64 and Linux x64, leave `commodoreCommander.VICE.runtimePath` empty to
discover the bundled patched runtime. For another installation, set it to a
runtime root with `bin` and `share/vice`, or a VICE distribution directory with
the emulators and machine data such as `C64`. The selected profile chooses its
emulator (`x64sc`, `x128`, `xvic`, etc.).

An explicitly configured invalid runtime path now fails visibly. Correct it or
clear it to restore automatic discovery; the product does not silently replace
your chosen installation with a bundled/system copy.

Stock VICE cannot send frames to the in-product Machine view. Set
`commodoreCommander.VICE.launchMode` to `external` to run/debug in its own
window. The standalone Machine power switch always requires a patched embedded
runtime; use F5/Ctrl+F5 with external launch mode for stock VICE.
Per-launch `viceResourcesPath`, `viceExecutable` and `viceLaunchMode` can override
these settings. See [Debugger User Guide](debugger-user-guide.md).

## Troubleshooting

- **Java needs attention:** install/select Java 21+, then rerun the check.
- **VICE resources not found:** select a complete installation for the chosen
  machine. An executable alone is insufficient.
- **Embedded protocol missing:** select patched VICE or use external launch mode
  for stock VICE. A version number alone does not prove embedded support.
- **Native executable cannot load:** reinstall a complete package/runtime for
  your OS/architecture; include the error and selected paths in a bug report.
- **Native device/error message:** inspect Output/VICE. Embedded errors no longer
  wait in a hidden SDL dialog; VICE can disable an unavailable sound device while
  continuing emulation. Correct the host audio setup and restart to retry sound.
- **Tools ready but Machine stays empty:** stop and restart the machine, inspect
  Output/VICE and report the selected profile/model and steps leading to the
  failure. The setup probe does not validate live frames or all ROM/model files.

## C64 Ultimate

You can run a local PRG on a network-connected C64 Ultimate without
installing Java or VICE. Use a trusted network. The Ultimate REST API uses
plain HTTP, including for the optional network password.

1. Open the command palette and run **C64 Ultimate: Add Device**. Supply a
   unique ID, a display name and the hostname or IP address without a URL
   scheme. A port is optional.
2. If required, run **C64 Ultimate: Set Network Password** and select the
   device. Theia uses its key store for that address. When the system key
   store is unavailable the password may last only for this session.
   Submit an empty password to forget it.
3. Run **C64 Ultimate: Test Connection**. This reads API and device
   information without resetting the computer. Check the address and REST
   service if unreachable, or the network password if access is denied.
4. Right-click a PRG in the Explorer, choose **Run on C64 Ultimate…** and
   select the device. **Reset and Run** replaces the running program.
   If the upload times out, check the hardware before retrying.

To edit or remove profiles, open user settings JSON and edit
`commodoreCommander.ultimate.devices`. For example:

```json
{
  "commodoreCommander.ultimate.devices": [
    { "id": "office", "name": "Office", "host": "c64u.local" }
  ]
}
```

Keep passwords out of settings. Clear a stored password before retiring
its address. These profiles do not change Active Machine or VICE debugging.
See [hardware launches](build-configuration.md#run-a-kickassembler-program-on-c64-ultimate) for KickAssembler. See [hardware playback](introduction_to_sidscore.md#hardware-playback) for SIDScore and SID files.
