# Build Configuration

The Commodore Commander build path reads project configuration from the workspace root before
falling back to auto-detected root `.asm` files.

Discovery order:

1. `COMMODORE_COMMANDER_BUILD_CONFIG`
2. `commodore-commander.build.json`
3. `.commodore-commander.build.json`
4. `.commodore-commander/build.json`

Relative paths are resolved from the workspace root.

When a workspace has no build config yet, the Theia backend creates
`commodore-commander.build.json` the first time build or run data is queried. It
creates:

- a `debug` build profile with explicit default values
- one or more programs for standalone `.asm` roots that are not included by
  another source file
- per-program `runProgram` paths inferred from `.file [name="..."]` directives
  where possible

The build model deliberately uses separate concepts:

- **program**: a source entry point that can be assembled into an artifact.
  Standalone assembly files in the workspace are auto-detected even when they
  are not listed in the config. A program can declare a `machine` section for
  generated launch configurations; if it does not, the debug adapter uses
  the default C64 profile until Active Machine launch defaults are wired in.
- **profile**: reusable build settings such as output folders, symbols, debug
  dumps, toolchain paths, and custom assembler arguments.
- **run**: an optional named launch intent that selects a program, profile,
  machine, output PRG, and whether assembly is required before launching.

## Example

```json
{
  "javaRuntime": "/opt/jdk-21/bin/java",
  "kickAssemblerJar": "tools/KickAss.jar",
  "libraryRoots": ["library", "vendor/kickass"],
  "outputFolder": "out/debug",
  "runProgram": "out/debug/game.prg",
  "showMemory": true,
  "viceSymbols": true,
  "debugDump": true,
  "symbolFile": true,
  "assemblerArgs": ["-define", "LOCAL_BUILD"],
  "generatedAssets": ["generated"],
  "defaultProfile": "debug",
  "defaultProgram": "game",
  "defaultRun": "game-debug",
  "profiles": {
    "debug": {
      "outputFolder": "out/debug",
      "runProgram": "out/debug/game.prg",
      "debugDump": true,
      "symbolFile": true
    },
    "release": {
      "outputFolder": "out/release",
      "runProgram": "out/release/game.prg",
      "debugDump": false,
      "symbolFile": false,
      "assemblerArgs": ["-define", "RELEASE"]
    },
    "ci": {
      "javaArgs": ["-Xmx512m"],
      "assemblerArgs": ["-define", "CI"]
    }
  },
  "programs": [
    {
      "name": "game",
      "root": "src/game.asm",
      "profile": "debug",
      "machine": {
        "profile": "c64",
        "model": "c64c",
        "viceArgs": []
      },
      "outputFolder": "out/debug"
    },
    {
      "name": "loader",
      "root": "src/loader.asm",
      "machine": {
        "profile": "c128",
        "model": "c128dcr"
      },
      "generatedAssets": ["generated/loader"]
    },
    {
      "name": "sprite-test",
      "root": "experiments/sprite-test.asm"
    }
  ],
  "runs": [
    {
      "name": "game-debug",
      "program": "game",
      "profile": "debug",
      "runProgram": "out/debug/game.prg",
      "build": "ifStale"
    },
    {
      "name": "loader-only",
      "program": "loader",
      "profile": "release",
      "build": "always"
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
- `runProgram`: PRG file to launch for the selected program or run. If omitted,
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
- `defaultProfile`: profile used when a program does not name one.
- `defaultProgram`: preferred program name for UI selection.
- `defaultRun`: preferred named run for tools that choose a default.
- `profiles`: named build setting groups. Program settings override profile
  settings.
- `programs`: explicit root programs. Each object declares `root`, can declare
  `name`, `profile`, optional `machine`, and any build setting. When `machine`
  is omitted, generated launch entries currently rely on the debug adapter's
  default C64 profile.
- `sidScoreModules`: optional legacy array on a program. Source-local ASM
  declarations described below are preferred. Each entry names a `.sidscore`
  `source`, a unique Kick Assembler `namespace`, and a C64 `origin` (decimal,
  `$`-prefixed hex, or `0x`-prefixed hex). The score and its `IMPORT ... AS`
  subtunes trigger rebuilds when changed.
- `runs`: optional named launch entries. Each entry declares `program` and can
  override `profile`, `machine`, `runProgram`, and `build`.
- `build`: run policy for named runs. Use `ifStale`, `always`, or `never`.
- `excludeDirectories`: additional directory names skipped during fallback
  auto-root scanning.

## SIDScore modules in Kick Assembler

Declare each SIDScore module in the ASM source, and register the plugin once
in the root ASM file:

```asm
// @sidscore "../music/theme.sidscore" as Music at $3000
.plugin "net.resheim.cc.sidscore.kickass.SIDScoreArchive"

// In the host's startup code, select tune 1:
lda #1
jsr Music.init
// In the host IRQ, after saving A, X, and Y:
jsr Music.play

// When a game event occurs, queue the Zap effect from TUNE 2:
jsr Music.tune2.effect_Zap
```

The ASM declaration gives the score path relative to the declaring source
file, its label namespace, and its C64 origin. It must be unconditional, outside
`#if` blocks. It stays a legal Kick Assembler comment; the build runner reads it
before assembly. No `sidScoreModules` JSON
setting is needed. The build runner loads the bundled third-party plugin and
SIDScore exporter, which generate and assemble the module during the Kick
Assembler build. The origin sets the module's starting address; the host must leave
room there for the generated code and data. The exact source assembled is
written to `out/debug/generated/sidscore/Music.asm` in this example, and debug
information points to it. No separate generation command or `#import` is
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

The workspace Active Machine setting uses the same machine shape as program and
run overrides:

```json
{
  "commodoreCommander.activeMachine": {
    "profile": "c64",
    "model": "c64",
    "viceArgs": []
  }
}
```

In `commodore-commander.build.json`, omit `machine` to use that Active Machine
setting. Add a `machine` section only when a program or run must launch on a
specific machine:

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
- `COMMODORE_COMMANDER_BUILD_CONFIG`

User or workspace preferences can point Commodore Commander at local external
tools without changing shared project files:

- `commodoreCommander.tools.javaRuntime`: Java command or path for Kick
  Assembler and SIDScore. `COMMODORE_COMMANDER_JAVA_RUNTIME` still takes
  precedence.
- `commodoreCommander.VICE.launchMode`: VICE launch surface. It defaults to
  `patchedView`, the embedded Theia view intended for patched VICE runtimes
  with frame/input transport. The patched runtime baseline is VICE 3.10.0 from
  SourceForge tag `tags/v3.10/vice`. Use `externalWindow` for a stock external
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
node packages/theia-extension/lib/node/kick-assembler-headless-build.js . --profile ci
```

Useful options:

- `--list-programs`
- `--program game`
- `--profile ci`
- `--changed path/to/file.asm`
- `--config path/to/build.json`
- `--dry-run`

The root package also exposes:

```sh
npm run kickass:build -- --profile ci
```

## Theia UI

Theia follows the usual VS Code-style workflow:

- the status bar shows `Profile: <profile>` for Kick Assembler editors
- clicking that item opens a quick-pick profile selector
- the selector can create a new profile, which is immediately persisted as the
  active workspace profile
- save-triggered builds are requested for changed Kick Assembler files and
  routed through the workspace build planner
- Kick Assembler build tasks are provided to Theia's task system, so launch
  configurations can use them as `preLaunchTask` entries
- Theia's native Start Debugging and Start Without Debugging commands create or
  use `commodore-vice` launch configurations
- from an active assembler source, F5/Ctrl+F5 can offer to create or append a
  matching `.theia/launch.json` entry and then start that entry
- generated launch entries include a Kick Assembler `preLaunchTask`, and
  existing entries get the same task in memory when launched from an active
  assembler source unless they already define their own `preLaunchTask`
- generated launch entries use the selected program's machine section when
  present; otherwise the debug adapter falls back to the default C64 profile
- the right toolbar exposes Commodore machine selection for reference filtering
  and machine-profile UI; it is not a direct selected-machine launcher

## Run a KickAssembler program on C64 Ultimate

First add a device in [Runtime Setup](runtime-setup.md#c64-ultimate).
Right-click an assembly source in Explorer and choose **Build and Run on
C64 Ultimate…** for a one-off run. Choose the destination and confirm
the reset. Commander builds the resolved program with the active profile.

For repeat runs, add an entry to the `configurations` array in
`.theia/launch.json`. Use the device ID from user settings and the PRG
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
rewrites the selected PRG. A failed task, missing file or unchanged output
stops the upload. Select a VICE launch configuration for F5 debugging.
