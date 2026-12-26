# Program/Profile/Run

The Theia build model uses three separate concepts:

- **Program** = an assembly entry point that can produce a runnable artifact.
- **Profile** = the build settings used to assemble one or more programs.
- **Run** = an optional launch intent for starting a program.

The old build target/variant vocabulary is intentionally not supported.

## Program

_What can be assembled._

A program is a source root such as `src/game.asm`, `src/loader.asm`, or
`experiments/sprite-test.asm`. Programs may be declared in
`.theia/tasks.json`, but the workspace planner also auto-detects
standalone `.asm` files that are not included by another source file.
Automatic build/editor discovery shares default directory exclusions, including
`dist`, `out` and `src-gen`; explicit imports and configured roots remain valid
inside those folders. Build planning applies additional configured path/name
filters. See [language architecture](language-support-architecture.md).

A program can define:

- source root
- output folder
- `runProgram` path
- generated asset roots
- default build profile

## Profile

_How a program is assembled._

A profile contains reusable build settings such as:

- Java and KickAss runtime paths
- library roots
- output folder
- debug and symbol switches
- custom assembler arguments
- generated asset roots

Common profiles are `debug`, `release`, and `ci`. Program settings override
profile settings.

## Run

_How a program is launched._

A launch entry in `.theia/launch.json` specifies the PRG and target machine.
Its optional `preLaunchTask` references a task label. Starting an active
assembler source uses a matching VICE entry or a temporary configuration.
Without a pre-launch task the IDE builds the owning program directly.

## Active Machine

_Which Commodore machine is active in the workspace._

The Active Machine is intentionally separate from build programs and runs. It
drives reference lookup filtering and is exposed through the right toolbar. The
old direct selected-machine launcher has been removed; VICE process startup now
belongs to Theia launch configurations and the debug adapter.

A VICE launch entry can override the active machine with `machine`.

Machine sections use this shape:

```json
{
  "profile": "c64",
  "model": "c64c",
  "viceArgs": []
}
```

## C64 Ultimate hardware launch

Theia lists `commodore-ultimate` launch configurations alongside VICE.
The command bridge handles Run Without Debugging directly, before DAP
session startup. The device ID resolves in user settings independently
of Active Machine. A missing ID opens the device dialog with that ID
fixed so saving can resume the original launch. Cancelling setup stops
the launch. The separate reset confirmation is still required. The
selected PRG must match one workspace program.
A configured foreground task or a single build through the KickAssembler
service must succeed and change the PRG's file metadata before upload.
See [hardware launch setup](../bundled-docs/build-configuration.md#run-a-kickassembler-program-on-c64-ultimate).
