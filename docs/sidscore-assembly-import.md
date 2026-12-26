# SIDScore modules in Kick Assembler

Commodore Commander embeds a `.sidscore` file in a Kick Assembler program
through two small components. SIDScore generates relocatable assembly via
`SIDScoreModuleExporter.generate(Path, String)`. The third-party
`SIDScoreArchive` plugin supplies that assembly as an `IAutoIncludeFile` during
the host program's ordinary Kick Assembler invocation. Kick Assembler itself
is unchanged. This uses its documented [Java plugin and auto-include API](https://www.theweb.dk/KickAssembler/webhelp/content/ch17s05s06.html).

Register the plugin once at the top of the root ASM file. Call `SIDScore`
with the relative score path, the label namespace and the C64 load address.

```asm
.plugin "net.resheim.cc.sidscore.kickass.SIDScoreArchive"
SIDScore("../music/theme.sidscore", "Music", $3000)

// In initialization, select tune 1:
lda #1
jsr Music.init

// In the host's video-frame IRQ, after saving A, X, and Y:
jsr Music.play

// On a game event, queue an effect defined in TUNE 2:
jsr Music.tune2.effect_Zap
```

Write each call on its own line in the root ASM file or an unconditional
import. The path is relative to the file containing the call. Use quoted
literal strings and a decimal or `$`-hex address. Each module needs its own
namespace and origin. Commander rejects calls inside `#if` blocks.

Commander reads the calls before assembly to track dependencies and supply
the plugin with module settings. The plugin auto-includes each module so
Kick Assembler can resolve its labels. The macro checks all three arguments
against the build plan and emits no extra bytes. Older `// @sidscore`
declarations and `sidScoreModules` task settings still work. Declare each
module only once.

The build runner launches Kick Assembler with the KickAss, SIDScore, and plugin
jars on the Java classpath, passing each discovered module through JVM
properties. The plugin writes the exact source it returns to Kick Assembler
under the program's output directory, at `generated/sidscore/Music.asm` in
this example. The `.dbg` source path points to that file. Editing the
`.sidscore` source or an imported subtune marks the owning program for rebuild.
External builds can
use the same plugin contract described in
[`tools/sidscore-kickass-plugin/README.md`](../tools/sidscore-kickass-plugin/README.md).

The module has no BASIC stub, fixed address, or IRQ installer. The plugin sets
its program counter from the configured origin. The host owns memory layout,
IRQ installation, and timing. A multi-tune module accepts tune number 1..N in
A at `Music.init` and advances the selected tune at `Music.play`; an invalid
number selects tune 1. Inline `TUNE` blocks and `IMPORT ... AS` sources both
become available, up to 254 tunes per module. A named
`Music.tuneN.effect_Name` entry point queues an
effect, and `Music.play` advances effects from other tunes along with the
selected music. Selecting an effect-only tune starts its effects immediately.
Call `play` once per video frame for the score's `SYSTEM` setting; preserve A,
X, and Y around an IRQ call. The module uses SID `$d400-$d418` and zero-page
`$fb-$fc` during calls.

SIDScore 0.10.0 shares effect voice ownership across all tunes. Fixed-voice and
`VOICE ANY` effects use common priority/retrigger rules. Music continues its
timeline under an effect; its current SID voice state is restored when the
effect completes. Effect timelines longer than 4096 frames fail export with a
named error; all generated code and data must fit the chosen C64 memory range.

The previous SIDScore `--asm` and `--sid` exports remain standalone output
formats. They include fixed addresses and a BASIC stub, which makes them
unsuitable as general imported modules. Kick Assembler's
[`LoadSid`](https://theweb.dk/KickAssembler/webhelp/content/ch12s03.html) can
still import their bytes when the program can honor those fixed addresses.

Integration checks assemble a representative three-voice score at `$3000`
and `$4000` and verify that calls relocate. Multi-tune tests assemble inline
and imported effect-only tunes and check named effect triggers. The plugin
test verifies resolved JSR targets, generated source and debug path, and
failure for missing or invalid score files. Playback with a host IRQ in VICE
remains to be tested.
Kick Assembler's `.sym` output omits labels from auto-included plugin sources;
its `.vs` and `.dbg` outputs contain the module labels.
