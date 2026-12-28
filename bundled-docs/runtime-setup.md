# Runtime Setup

Open **Help → Check Runtime Setup** or use the link on the welcome page.
The report checks the first workspace folder's defaults, the selected machine,
Java, bundled tool JARs and the selected VICE executable. It does not start a
machine. A successful report confirms executable loading and protocol support;
run a program to verify display, keyboard input and debugging. Build settings
and `launch.json` can override the defaults checked here.

## Current package coverage

| Package | Embedded VICE display | External VICE window |
| --- | --- | --- |
| macOS Apple Silicon | Bundled patched VICE 3.10.0 | Configure a compatible VICE installation |
| Windows x64 | Bundled patched VICE 3.10.0 | Optional compatibility mode; configure stock VICE |
| Linux x64 | Bundled patched VICE 3.10.0; Ubuntu 24.04 build/test baseline | Optional compatibility mode; configure stock VICE |
| macOS Intel / other architectures | No nightly package currently provided | No release support claim yet |

The 1.0 release requires patched VICE display and input on each supported
platform. The current builds target the three architectures above. Windows
Server 2022 and Ubuntu 24.04 are build environments. Minimum desktop OS
versions and clean installations still need verification. There are no
native packages for Windows ARM64, Linux ARM64, Intel Macs or 32-bit systems.

### Machine profiles

The package test starts the following profiles with their default arguments
and checks for visible frames from the bundled emulator. C16 and Plus/4 share
an executable and use different model arguments.

| Active Machine | Executable | Resource directory |
| --- | --- | --- |
| C64 | `x64sc` | `C64` |
| C128 | `x128` | `C128` |
| VIC-20 | `xvic` | `VIC20` |
| Plus/4 | `xplus4` | `PLUS4` |
| C16 | `xplus4` | `PLUS4` |
| PET | `xpet` | `PET` |
| CBM-II | `xcbm2` | `CBM-II` |
| CBM 5x0 | `xcbm5x0` | `CBM-II` |
| C64DTV | `x64dtv` | `C64DTV` |

On Windows the executable names end in `.exe`. The packaged IDE also tests
C64 BASIC input and power cycling. Display startup alone leaves keyboard
input on other profiles, model variants, debugging and physical audio
unverified.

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

If `COMMODORE_COMMANDER_JAVA_RUNTIME` selects a different executable for Kick
Assembler, **Check Runtime Setup** shows a separate Java check for builds.
Correct or unset that variable and restart the IDE if the build check fails.
The report checks defaults. Individual build tasks and profiles can specify
`javaRuntime` and `javaArgs`. See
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

Stock VICE cannot send frames to the **Emulator** view. Set
`commodoreCommander.VICE.launchMode` to `external` to run/debug in its own
window. The **Emulator** power switch always requires a patched embedded
runtime. Use F5/Ctrl+F5 with external launch mode for stock VICE.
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

You can run a local PRG or D64 on a network-connected C64 Ultimate without
installing Java or VICE. Use a trusted network. The Ultimate REST API uses
plain HTTP, including for the optional network password.

On the C64U, press **Commodore + RESTORE** to open the menu. Connect
Ethernet and open **Wired Network Setup**, or open **Wi-Fi Network Setup**
and choose **Select AP from list** to join the same network as this
computer. Use the **Active IP address** shown there. If it reads
`0.0.0.0`, check the connection and DHCP, then reopen the menu.
See the [C64 Ultimate user guide, Getting Online](https://downloads.commodore.net/documentation/C64U/c64cu-user-guide-1.2.pdf#page=147).

1. Choose **Run → C64 Ultimate → Add Device**. You can also open a
   PRG or D64, or right-click the file in Explorer and choose **Run on C64 Ultimate**. If no device is
   configured, the same dialog opens automatically.
2. Enter a name, hostname or IP address, and optional network password.
   The suggested device ID is used in launch configurations. If a launch
   requests an unknown ID, setup opens with that ID already filled in.
3. Click **Test Connection** to see the firmware and API information.
   Testing does not save changes or reset the machine. Check the address
   and REST service if unreachable, or the password if access is denied.
4. Click **Add Device** to save the profile. A pending launch continues
   to a separate confirmation. **Reset and Run** replaces the running
   program. If an upload times out, check the hardware before retrying.

For disk launches, enable one drive as device 8. Confirming replaces its
current image with a read-only mount and runs the first closed PRG in the
disk directory. Save any pending disk changes first. The disk stays mounted
for later file loads. If the program upload fails after mounting, the new
disk may already be in drive 8.

Use **Run → C64 Ultimate** to edit, test or remove devices. The editor
keeps the device ID stable. A single device is selected automatically.
With several devices, choose one when launching or specify its ID in the
launch configuration.

Theia stores passwords separately by address in its key store. If the
system key store is unavailable the password may last only for this
session. Leave the password field blank to keep the password for the
entered address. To clear it, use **Set Network Password** and submit
an empty password. Clear it before retiring an address.
See [hardware launches](build-configuration.md#run-a-kickassembler-program-on-c64-ultimate) for KickAssembler. See [hardware playback](introduction_to_sidscore.md#hardware-playback) for SIDScore and SID files.

### Live video and audio

Use the **Emulator** view to watch a program already running on the C64
Ultimate. Monitoring leaves the program running. It can redirect another
receiver and disables debug streaming, so check that the device is free.

1. Stop any VICE debug session and turn off the embedded emulator. In the
   machine selector, choose the saved device under **C64 Ultimate**.
2. Choose **Start monitoring**. The picture appears directly below the
   controls. Use the physical C64 keyboard for input. The virtual keyboard,
   mouse capture and VICE menu apply to emulation only.
3. Click **Mute** or **Unmute** before or during playback. This changes the
   sound on this computer. Both streams stay active so video timing continues.
4. Click **Stop monitoring** to release the streams. Switching machines
   also ends monitoring. After a connection failure, check the device and
   restart monitoring explicitly.

The selector chooses what to display. It leaves the workspace machine
profile and the destination of a [hardware launch](build-configuration.md#run-a-kickassembler-program-on-c64-ultimate)
unchanged. Check the device name when confirming a launch.

The bottom bar shows displayed frames per second (FPS) in both modes. For
hardware it also counts dropped frames and audio underruns. A dropped frame
can mean an incomplete picture or a newer frame replacing an unread one.
An underrun means the audio queue ran dry. Watch for counters that keep
increasing during playback. Some frames can drop while audio starts.

| Symptom | What to check |
| --- | --- |
| Device missing or unavailable in the selector | Save it with **Add Device** and check that VICE is off. |
| **Test Connection** succeeds but no picture appears | The test checks HTTP. Streaming also needs an IPv4 route and inbound UDP from the device on ports 11000 (video) and 11001 (audio). Check the firewall and network isolation. |
| Monitor already active or port busy | Stop monitoring in other windows and close any other receiver using those ports. One Commander backend supports one monitor at a time. |
| Picture freezes or sound breaks up | Try wired Ethernet and check whether the counters continue to rise. The receiver stops after about three seconds without complete video, audio or a reader. |
| Stop fails or the app exits unexpectedly | Check the streams on the device before reconnecting. Closing a local socket alone cannot stop the transmitter. |

PAL video and stereo audio reception were tested on C64 Ultimate firmware
1.2.1. NTSC operation, end-to-end latency and audio/video synchronization
still need hardware validation.

### Device view and machine controls

Choose **Run → C64 Ultimate → Show Devices**. Each device shows its host
and the last program it accepted in this session. **Refresh** checks connectivity
and reads firmware information without interrupting the machine. After one
minute or a failed request, refresh again to enable machine controls. The
view keeps the last known firmware visible while offline.

- **Pause** stops the CPU. Hardware timers can keep running. **Resume**
  releases the CPU.
- **Reset** restarts the C64 with the current cartridge. **Reboot** reloads
  the configured cartridge before resetting. Both discard the running program.
- **Run last program** sends the current contents of the last accepted local
  file. It does not rebuild the program. If the file was moved or deleted,
  build again or select another PRG or D64.
- **Run cartridge** starts a local C64 CRT image and resets the machine.
  You can also right-click a CRT in Explorer and choose **Run cartridge
  on C64 Ultimate…**. Commander accepts images up to 16 MiB. The hardware
  determines which cartridge types work. Use **Reboot** to restore the
  configured cartridge.

Check the destination before confirming. A successful request means the
device accepted the command. Commander does not monitor CPU execution.
An unsupported endpoint disables that control for the session until a
refresh detects changed firmware or API version. If the connection drops,
check the device before trying again. Refresh never repeats a command.

### Drives and storage

Open **Run → C64 Ultimate → Show Devices** and expand **Drives and storage**
under the intended machine. **Check drives** reads drives A and B using
the Ultimate REST service. Select an enabled drive by its letter and IEC
bus number. If a drive is disabled, enable it on the Ultimate and refresh.

- **Mount local D64** sends a disk image from this computer directly to
  the selected drive. It does not make a permanent copy in device storage.
- **Browse device** lists the root of the Ultimate file system. Open a
  directory to load its contents. Use **Up** to return to its parent.
  **Mount** beside a D64 uses the file at the displayed device path.
- **Eject** removes the mounted disk. Before ejecting or replacing a disk,
  check the current image in the confirmation prompt. Save any pending
  changes first. If someone changes the disk during confirmation, refresh
  the drives and try again.

Commander mounts D64 files **read-only**. Disk writes from the C64 will
report write protection. Use a compatible drive and a complete 35-, 40-
or 42-track D64 with or without error bytes. Other formats can be stored
on the device but cannot be mounted here.

Browsing, uploading and checking remote images require the Ultimate FTP
server on port 21. FTP uses the saved network password and sends passwords
and data unencrypted. Only use it on a trusted network. A successful REST
connection test does not check FTP.

To copy a build output, browse to a writable device directory, choose
**Upload local file** and select a nonempty file up to 16 MiB. Check both
paths before confirming. Replacing an existing file requires **Overwrite**.
The progress bar shows the transfer. Cancel before the final rename to
leave the destination unchanged. Commander verifies the temporary file's
size before renaming it. Uploading never mounts a disk automatically.

If a transfer fails, check the FTP service, password, free space and write
protection. Refresh the folder before retrying. A lost connection can leave
a temporary `.part` file or a `.bak` copy of the original. Check the final
file and keep the backup until you have verified the replacement.

### Inspect C64 Ultimate memory

Open **Run → C64 Ultimate → Show Devices** and expand **Memory** under
the machine you want to inspect. Enter a hexadecimal address such as
`$0400` or `0x0400`, or a decimal address such as `1024`. Choose 1–4096
bytes without crossing `$FFFF`, then click **Read memory**.

To use an assembly label, choose **Choose build (.dbg)…** and select
the KickAssembler debug dump that matches the program on the machine.
The default location is `out/<program>.dbg`. Enable `debugDump` and rebuild
if the file is missing. Enter the label exactly as written, including case.
The view shows the resolved range, selected dump and label source when
available. If several labels match, use the address for the intended segment.
Commander cannot verify which build is running on the hardware.

**Refresh memory** reads the selected range again and highlights changes
since the previous successful read. Hover over a highlighted byte to see
its address and both values. Changing the input, selecting another build
or moving the label to a different address starts a new comparison.
A failed or incomplete read clears the hex display.

Reads use the [Ultimate REST API](https://1541u-documentation.readthedocs.io/en/master/api/api_calls.html)
and the current cartridge bus mapping. ROM, I/O and cartridge banking can
change what appears at an address. Reading I/O registers may have side
effects. Commander sends no pause, resume or write commands from this
view. A running program can change memory between bytes, so a multi-byte
value may be captured mid-update. Use **Pause** explicitly if needed and
remember that timers can still run.
