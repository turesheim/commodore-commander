# Editing User Guide

This guide covers source editing for C64 BASIC V2 and Kick Assembler projects in Commodore
Commander. Character sets, screens, sprites, SIDScore, and debugging have their
own guides.

## Open A Source File

Open a Kick Assembler source file from the workspace. Commodore Commander
assigns the Kick Assembler language mode to recognized assembler files and
scans the workspace for symbols, imports, and bundled reference entries.

The workspace scan skips tool folders such as `.git`, `.metadata`, `.theia`,
`node_modules`, and `target` so lookup results stay focused on project source
files.

Use the Active Machine selector in the right toolbar when you want reference
features to follow a specific Commodore profile. This affects machine-specific
reference symbols such as C64 I/O addresses.

## Completion

Use **Ctrl+Space** to request completion. Completion also appears while typing
common Kick Assembler triggers such as `.`, `#`, quoted import paths, path
separators, and 6502 mnemonic operands.

The editor can suggest:

- Kick Assembler directives and preprocessor directives
- labels, constants, variables, namespaces, macros, functions, structs, enums,
  and segments found in the workspace
- include paths from the current directory and other workspace source files
- 6502 mnemonics
- addressing-mode snippets such as `#$00`, `$0000,x`, and `($00),y`

Mnemonic completions use the bundled 6502 reference. When available, the
completion detail includes mnemonic descriptions, affected flags, legal
addressing modes, example syntax, and opcode values.

## Asset macros

Type `CCBitmap`, `CCScreen`, `CCCharset`, `CCSprite` or `SIDScore` at the start of a
statement and accept the completion. The cursor moves inside the quotes.
Choose a folder or a matching file, or type `../` to go up one directory.
Paths are relative to the ASM file containing the call.

Hover over the macro for arguments and the required plugin name. Register
each plugin once in your main ASM file. Inside `.plugin ""`, press
**Ctrl+Space** to choose a bundled class.

```asm
.plugin "net.resheim.cc.kickass.CCSprite"
* = $2000
CCSprite("graphics/ship.sprite", 0)
```

**Cmd+Click** on macOS or **Ctrl+Click** on Windows and Linux opens a
quoted asset path in its editor. Computed paths cannot be followed this way.

## Reference Help

Hover over a known Kick Assembler directive, preprocessor directive, 6502
mnemonic, or machine reference symbol to see inline documentation. Mnemonic
hovers include opcode tables and diagrams when the bundled reference provides
them.

Hover over a decimal, `$` hexadecimal or `%` binary integer to see all three
forms. For example, `256 = $0100 = %0000000100000000`. Hexadecimal and binary
use the fewest whole bytes that fit. An attached unary minus stays explicit
(`-1 = -$01 = -%00000001`). The tooltip accepts magnitudes up to
`$FFFFFFFFFFFFFFFF` with at most 20 decimal, 16 hexadecimal or 64 binary
digits, including leading zeros. It skips fractions and digit separators.

Use Cmd-click on macOS, Ctrl-click on Windows or Linux, or the editor context
menu's **Go to Definition** action to jump to a project declaration or bundled
reference entry.

Use **Find References** to list project uses of labels and symbols. Known 6502
mnemonics and machine reference symbols also report reference occurrences from
the current workspace scan.

Use workspace symbols when you need to jump by name across the project. The
symbol list includes labels, constants, variables, namespaces, macros,
functions, structs, enums, segments, and generated structural symbols.

## Rename

Use **Rename Symbol** on supported project symbols to update the current
workspace scan. Rename is intended for source symbols and intentionally avoids
rewriting text inside comments or string literals.

After a large rename, save the affected files and check the build output. The
rename engine is conservative, but assembler projects often use generated names,
string-based references, or macro conventions that deserve a build pass.

## Source Structure

The outline view shows labels, declarations, namespaces, macros, functions,
structs, enums, segments, and related structural symbols for the active source
file.

Folding groups namespaces, macros, functions, structs, enums, conditional
blocks, block comments, and runs of imports.

Document formatting normalizes indentation inside blocks and spacing around
common declarations while preserving source order and comments.

Quick fixes currently focus on structural source repairs, such as converting an
unquoted import path to canonical `#import "..."` form.

Semantic highlighting distinguishes source symbols, directives, mnemonics,
numbers, strings, comments, and known reference entries when the editor theme
uses semantic colors.

## Build Feedback While Editing

Saving a workspace `.asm` file triggers the Kick Assembler build service for the
active workspace build profile. Build output appears in the Kick Assembler
console, and compiler diagnostics are applied to the Problems view and source
editor.

The status bar shows the active build profile for the current Kick Assembler
source. Select it to choose another profile or create a new one. See
[Build Configuration](build-configuration.md) for workspace build files,
profiles, named programs, generated assets, and headless build use.

Use **F5** or **Ctrl+F5** from an active assembler source to create or reuse a
matching launch configuration and start the program through Theia's debug
session manager. See [Debugger User Guide](debugger-user-guide.md) for runtime
and breakpoint workflows.

## Run C64 BASIC V2

Open `example-workspace/basic/greeting.bas` or save this example as a UTF-8
file with the **.bas** extension.

```basic
10 REM C64 BASIC V2
20 PRINT "{CLR}{WHITE}HELLO FROM BASIC!"
30 POKE 53281,5
```

Type a keyword or press **Ctrl+Space** in BASIC code for suggestions and usage
examples. For example, type `pri` to choose `PRINT` or `PRINT#`. Completions
insert uppercase keywords and skip strings, DATA fields and REM comments.

Select the C64 emulator in the **Emulator** view, then click the editor's play button or choose
**Run C64 BASIC in Machine** in the command palette. Each run replaces the
standalone machine with a fresh C64 and runs a temporary PRG made from the
current editor text, including unsaved edits. Save separately to keep changes.
Stop any debug session first. Look for a white greeting on green. Change the
last 5 to 2 and run again for red. Use the power switch to stop, then Run to restart.

Use unique, increasing line numbers from 0 to 63999. Blank lines are ignored.
Keep each line within 80 characters including the number, counting a PETSCII
escape as one character. Use spaces, not tabs. The editor preserves case on
disk. Run folds ASCII letters to uppercase even inside strings, DATA and REM.
Use £, ↑, ← and π for the corresponding C64 symbols. The ^ key also means ↑.
In literal text use {CLR}, {HOME}, {UP}, {DOWN}, {LEFT}, {RIGHT}, {WHITE},
{BLACK}, {RED}, {GREEN}, {BLUE}, {YELLOW}, {RVS-ON}, {RVS-OFF} or {$HH}
for a hexadecimal PETSCII byte except $00 and $22. Use CHR$(34) for a quote.
Unsupported characters and line errors are reported before launch. The C64
interpreter reports BASIC syntax and runtime errors in the **Emulator** view.
