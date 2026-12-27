# Build Configuration

Open a standalone Kick Assembler source and press **F5** to build and debug
or **Ctrl+F5** to build and run. Commander discovers source roots, follows
imports and writes the PRG and debug files to `out/`. Neither action requires
a settings file. Opening a project or building it leaves project settings alone.

## Custom builds

Add a task to `.theia/tasks.json` when the program needs custom arguments,
library paths or output locations. The editor, build commands and headless
builder read the same tasks. Comments and trailing commas are allowed.
Other task types are ignored by the Kick Assembler planner.

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "type": "commodore-kickassembler-build",
      "task": "build",
      "label": "Build game",
      "programName": "game",
      "entryFile": "src/main.asm",
      "libraryRoots": ["library", "vendor"],
      "outputFolder": "bin",
      "group": "build"
    }
  ]
}
```

Use a unique task label and one task per program name. Paths are relative
to the workspace. A leading `${workspaceFolder}` is also accepted.
`entryFile` defaults to `<programName>.asm`. The source filename determines
the default output name, so the example produces `bin/main.prg`.

For shared settings, add a workspace task with a `profileName` and omit
`programName` and `entryFile`. The built-in profile is `debug`. Select a
profile for this session in the status bar, or choose **Create new profile**
to append a workspace task. Set `"group": { "kind": "build", "isDefault": true }`
on the workspace task to choose a persistent default. A program can pin a
`profileName` and override individual settings.

## Launching a build

For a reusable emulator launch, add the following to `.theia/launch.json`.
The task label must match exactly. When launching from source without a
`preLaunchTask`, Commander builds the owning program directly.

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Debug game",
      "type": "commodore-vice",
      "request": "launch",
      "preLaunchTask": "Build game",
      "program": "${workspaceFolder}/bin/main.prg",
      "debugInfo": "${workspaceFolder}/bin/main.dbg",
      "sourceRoot": "${workspaceFolder}",
      "stopOnEntry": true
    }
  ]
}
```

## Settings

- `javaRuntime`: Java command or path. Defaults to `JAVA_HOME/bin/java` when
  `JAVA_HOME` is set, otherwise `java`.
- `javaArgs`: JVM arguments placed before the Kick Assembler launcher.
- `kickAssemblerJar`: KickAss jar path. The Theia product supplies the bundled
  jar by default.
- `libraryRoots`: one or more KickAss `-libdir` roots. These also participate in
  include resolution for build planning.
- `outputFolder`: output directory for `-odir`.
- `runProgram`: PRG or D64 to launch, relative to the workspace root. For a disk build,
  set this and the launch configuration’s `program` to the same disk image
  (for example `out/game.d64` and `${workspaceFolder}/out/game.d64`). If omitted,
  the Run action looks for the program output name under the output folder and
  also honors Kick Assembler `.file [name="..."]` directives when creating
  default programs.
- `workingDirectory`: process working directory. Defaults to the root source
  file directory.
- `showMemory`, `debug`, `viceSymbols`, `debugDump`, `symbolFile`: boolean
  switches for `-showmem`, `-debug`, `-vicesymbols`, `-debugdump`, and
  `-symbolfile`.
- `symbolFileFolder`: optional `-symbolfiledir` path.
- `assemblerArgs`: extra KickAss arguments appended after the generated
  arguments so project-specific options can override defaults where KickAss
  permits it.
- `generatedAssets`: file or directory roots that should trigger rebuilds but
  should not be auto-detected as independent root programs.
- `sidScoreModules`: optional array on a program task. Source-local ASM
  declarations described below are preferred. Each entry names a `.sidscore`
  `source`, a unique Kick Assembler `namespace`, and a C64 `origin` (decimal,
  `$`-prefixed hex, or `0x`-prefixed hex). The score and its `IMPORT ... AS`
  subtunes trigger rebuilds when changed.

## Inspecting assembled memory

After a successful build, choose **Memory map** in the Kick Assembler console.
Select a program and segment to see its blocks across the 64 KiB address space.
Hover over a colored range or select a row to highlight it. The assembler uses
the names you give blocks in your source, for example `*=$2000 "Sprites"`.

The total counts each covered address once within the selected segment.
Gaps between blocks may still contain PRG padding, system data or runtime
buffers. The map cannot tell you which addresses are safe to overwrite.
Choose **Build output** to return to the log. The map requires `showMemory`,
which is enabled by default.

## SIDScore modules in Kick Assembler

Register the plugin once in the root ASM file, then call `SIDScore` for each module.

```asm
.plugin "net.resheim.cc.sidscore.kickass.SIDScoreArchive"
SIDScore("../music/theme.sidscore", "Music", $3000)

// In the host's startup code, select tune 1:
lda #1
jsr Music.init
// In the host IRQ, after saving A, X, and Y:
jsr Music.play

// When a game event occurs, queue the Zap effect from TUNE 2:
jsr Music.tune2.effect_Zap
```

Write the macro on a single line outside `#if` blocks. Use a quoted path
relative to the ASM file containing the call, a quoted label namespace and
a literal C64 address in decimal or `$`-prefixed hex. Commander reads the
arguments before assembly and tracks changes to the score and its imports.
The older `// @sidscore` syntax and `sidScoreModules` task settings also
work. Declare each module only once.

Leave room at the chosen address for the generated code and data.
The plugin writes `generated/sidscore/Music.asm` under the program's output
directory and points the debugger to that file. No separate generation command or `#import` is
needed. External Kick Assembler invocations must supply the plugin and
SIDScore jars on the Java classpath and the module JVM properties described in
the plugin README in the source repository.

The module supports inline `TUNE` blocks and `IMPORT "file.sidscore" AS N`,
up to 254 tunes per module.
For a multi-tune score, pass the tune number in A to `Music.init`; invalid
numbers select tune 1. `Music.play` advances the selected tune and any queued
effects once per PAL/NTSC video frame according to the score's `SYSTEM`.
`Music.tuneN.effect_Name` queues a named effect. An effect-only tune starts its
effects when selected with `init`, and an effect from another tune can be
triggered while music continues. The host owns IRQ installation and must save
A, X, and Y around calls made from an IRQ. The module uses SID registers
`$d400-$d418` and temporarily uses zero-page `$fb-$fc`; keep them reserved
during calls. Generated code and data must fit the chosen C64 memory range.
Concurrent effects from different tunes should use different fixed `VOICE`
numbers; if they write the same SID voice, the later tune wins. Global SID
filter and volume changes persist until another write replaces them. Effects
longer than 4096 frames currently fail module export with a named error.
The module export has not yet been playback-tested in VICE.

## Machine Sections

Set the default machine in workspace preferences.

```json
{
  "commodoreCommander.activeMachine": {
    "profile": "c64",
    "model": "c64",
    "viceArgs": []
  }
}
```

A VICE configuration in `.theia/launch.json` can override the active machine
with a `machine` object containing the following fields.

- `profile`: Commodore machine profile id, such as `c64`, `c128`, `vic20`,
  `plus4`, `c16`, `pet`, `cbm2`, `cbm5x0`, or `c64dtv`.
- `model`: optional VICE `-model` value for that profile. Examples include
  `c64c`, `c128dcr`, `vic20ntsc`, `plus4ntsc`, `c16`, `8032`, `610`, `510`,
  and `v2ntsc`.
- `viceArgs`: optional extra VICE command-line arguments appended after the
  selected profile/model arguments.

CI can override the toolchain without editing the project file:

- `COMMODORE_COMMANDER_KICKASS_JAR`
- `COMMODORE_COMMANDER_JAVA_RUNTIME`
- `COMMODORE_COMMANDER_BUILD_PROFILE`

User or workspace preferences can point Commodore Commander at local external
tools without changing shared project files:

- `commodoreCommander.tools.javaRuntime`: Java command or path for Kick
  Assembler and SIDScore. `COMMODORE_COMMANDER_JAVA_RUNTIME` still takes
  precedence.
- `commodoreCommander.VICE.launchMode`: VICE launch surface. It defaults to
  `embedded`, the embedded Theia view intended for patched VICE runtimes
  with frame/input transport. The patched runtime baseline is VICE 3.10.0 from
  SourceForge tag `tags/v3.10/vice`. Use `external` for a stock external
  VICE process and native VICE window.
- `commodoreCommander.VICE.runtimePath`: VICE runtime or installation root
  containing `share/vice`. Leave it empty to use bundled VICE when available,
  then standard system locations. When the root also contains `bin`, Commodore
  Commander selects the emulator for the active machine profile, such as
  `x64sc`, `x128`, or `xvic`.

Launch configurations can still override one debug launch with `viceExecutable`
and `viceResourcesPath`, but the normal Settings override is the runtime path
because VICE is a suite of machine-specific emulators.

Local product builds use the patched VICE runtime staged by
`npm run vice:assets`. CI lanes that intentionally use an external VICE process
can set `COMMODORE_COMMANDER_SKIP_VICE_ASSETS=1` during the Theia build.

## Headless Build

After building the TypeScript packages, use the same planner and command
renderer outside Theia:

```sh
node packages/theia-extension/lib/node/kick-assembler-headless-build.js . --profile debug
```

Useful options:

- `--list-programs`
- `--program game`
- `--profile debug`
- `--changed path/to/file.asm`
- `--config path/to/tasks.json`
- `--dry-run`

The root package also exposes:

```sh
npm run kickass:build -- --profile debug
```

## Run a KickAssembler program on C64 Ultimate

First add a device in [Runtime Setup](runtime-setup.md#c64-ultimate).
Right-click an assembly source in Explorer and choose **Build and Run on
C64 Ultimate…** for a one-off run. Choose the destination and confirm
the reset. Commander builds the resolved program with the active profile.

For repeat runs, add an entry to the `configurations` array in
`.theia/launch.json`. Use the device ID shown in **Edit Device** and the output
path matching the program's `runProgram` in the active build profile.

```json
{
  "name": "Game on office C64",
  "type": "commodore-ultimate",
  "request": "launch",
  "device": "office",
  "program": "${workspaceFolder}/out/Game.prg"
}
```

Select this entry in Run and Debug and use **Run Without Debugging**
(Ctrl+F5). An optional `preLaunchTask` runs instead of the automatic
KickAssembler build. Use a foreground task that exits successfully and
rewrites the selected PRG or D64. A failed task, missing file or unchanged output
stops the upload. Select a VICE launch configuration for F5 debugging.

To see the output in Commander, [start monitoring](runtime-setup.md#live-video-and-audio)
the same device. The launch uses the configured device ID even when
another machine is visible in the **Emulator** view.
