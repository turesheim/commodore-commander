# Introduction to SIDScore

Early electronic synthesizers emerged in the 1960s as large, modular systems associated with pioneers like Robert Moog. These instruments were based on subtractive synthesis: oscillators generated harmonically rich waveforms (e.g., sawtooth or square), which were then shaped using filters and amplifiers. A critical innovation was the envelope generator, which allowed a sound to evolve over time rather than simply switching on and off.

Following discussions with the engineer and composer Vladimir Ussachevsky, the head of the Columbia-Princeton Electronic Music Center, in 1965, Moog developed a new envelope module whose functions were described in f T1 (attack time), T2 (initial decay time), ESUS (sustain level), and T3 (final decay time). These were later simplified to the modern ADSR form (attack time, decay time, sustain level, release time) by ARP.[1]

![ADSR envelope parameter diagram](ADSR_parameter.svg)

At the core of this control model is the ADSR envelope:

* Attack: time for the sound to reach peak amplitude
* Decay: time to fall to a sustain level
* Sustain: steady-state level while a key is held
* Release: fade-out after the key is released

This envelope concept became a standard abstraction for shaping amplitude, filter cutoff, or pitch, and remains fundamental in modern synthesis.

By the early 1980s, these principles were condensed into integrated circuits. The most influential of these was the MOS Technology 6581 SID (Sound Interface Device), designed by Bob Yannes. Released with the Commodore 64 in 1982, the SID was effectively a synthesizer on a chip. It combined digital control with analog output stages, giving it both programmability and a distinctive sonic character  ￼.

Technically, the SID implemented three independent voices, each with:

* A programmable oscillator (triangle, sawtooth, pulse, noise)
* A dedicated ADSR envelope generator
* Modulation features such as ring modulation and oscillator sync
* A shared multimode analog filter

These features made it far more expressive than competing sound chips, which typically produced only simple tones￼. In effect, it was closer to a compact synthesizer than a mere sound generator.

The widespread influence of the SID was largely a consequence of the commercial success of the Commodore 64, which became the best-selling home computer of its era. Because every unit shipped with the same sound hardware, a large ecosystem of composers and programmers emerged. Unlike traditional musicians, these individuals often worked directly with low-level registers, tightly coupling composition and sound design.

Constraints—particularly the limitation of three simultaneous voices—led to distinctive techniques such as rapid arpeggiation to simulate chords, dynamic waveform switching, and creative abuse of hardware quirks. These practices defined the aesthetic of early game music and later the demoscene  ￼.

The SID’s impact extends beyond its original context. It helped establish several enduring patterns:

* Treating sound chips as programmable instruments rather than fixed-function devices
* Integrating synthesis concepts (oscillators, filters, envelopes) into consumer hardware
* Inspiring later digital and hybrid synthesizers, including those developed by Yannes at Ensoniq

Its sonic fingerprint—characterized by sharp envelopes, resonant filters, and digitally controlled analog irregularities—remains recognizable. Modern genres such as chiptune, synthwave, and certain forms of electronic dance music explicitly reference or emulate SID-like textures.

In summary, early synthesizers introduced the core abstractions of electronic sound design, particularly the ADSR envelope. The SID chip operationalized these ideas in mass-market hardware, making synthesis accessible at scale. Its combination of technical capability, distribution, and creative constraint positioned it as a formative influence on both video game music and contemporary electronic music practices.

## Switching instruments in a voice

If the score defines `INSTR comet`, type `comet` in a voice body to select it.
This has the same effect as `INSTR=comet`. The name must match exactly,
including case. An unknown instrument name is an error.

```sidscore
TEMPO 120
INSTR lead WAVE=SAW ADSR=2,3,8,5
INSTR comet WAVE=TRI ADSR=0,4,10,4
VOICE 1 lead: C4 comet D4 lead E4
```

Here the middle note uses `comet`. Switching takes no time and affects only
that voice. The selection stays active until the next switch.

## Reusing a phrase

Declare a named pattern in the tune that uses it. Type `@` to complete a name,
hover to inspect the phrase, or press **F12** to go to its definition.
The Outline lists patterns alongside effects.

```sidscore
TEMPO 120
INSTR lead WAVE=TRI ADSR=0,4,10,4
PATTERN echo { C8 R8 }
PATTERN answer { @echo D4 }
VOICE 1 lead: O4 (@answer)x2 O5 @echo
```

Each call behaves like writing the body at that point. The phrase inherits the
voice's octave, instrument and timing settings. Changes it makes persist after
the call. The example repeats the answer twice and plays the echo an octave
higher. Names are case-sensitive and local to the default tune or one `TUNE`
block. Forward references work. Recursive calls are errors.

## Exporting a score

Right-click a single `.sidscore` file in Explorer and choose **Export SIDScore**
to export it without opening it. For an open score, choose **Export...** on the editor tab bar
or **File → Export SIDScore**. You can also search for **Export SIDScore**
in the Command Palette.

- **ASM** and **PRG** export the complete score, including declared subtunes.
- **ASM Include** writes a relocatable KickAssembler module such as
  `Music.module.asm`. Import it at a free address using
  `#import "Music.module.asm"`. Load A with the one-based tune number
  and call `jsr Score.init`. Call `jsr Score.play` once per video frame from
  your own IRQ. Reserve zero-page `$fb–$fc` during calls. Trigger an effect
  using its tune number and name. For example, an effect called `Chime`
  in tune 2 has the entry point `jsr Score.tune2.effect_Chime`.
- **SID (PSID)** exports all tunes and starts on the selected subtune.
- **WAV** exports the subtune selected in the SIDScore panel
  or the score’s default subtune if the panel is showing another file.

Export uses the current editor text, including unsaved edits. It writes beside
the source file using the same base name, replacing any existing output of
that format. For example, exporting `Music.sidscore` as WAV writes
`Music.wav`.

## Marking a passage on the C64

Run the exported PRG and press **Space** when you hear something you want
to report. Playback continues. The newest mark appears at the top left of
the list. Press **DEL** to clear the list.

Report the tune key and time together. For example, `TUNE 2  00:36.12`
means 36.12 seconds into tune 2. The clock restarts on each loop.
Photograph the list before resetting the machine.

## Hardware playback

[Configure a C64 Ultimate](runtime-setup.md#c64-ultimate) on a trusted LAN.
Save the current program on the C64 before confirming a hardware launch.

- For a score, select a starting tune and choose **Export and Run on C64 Ultimate…**
  in the editor export menu or the Explorer context menu. Confirm the
  destination. The export replaces the adjacent PRG, includes unsaved editor
  changes and keeps the other tunes available. A failed export stops the upload.
- For a local `.sid` file, right-click it in Explorer and select **Play on
  C64 Ultimate…**. For a multi-song file, keep the default song or choose
  a song number. Confirm to interrupt the running program.

To hear the device through Commander, [start monitoring](runtime-setup.md#live-video-and-audio)
in the **Emulator** view. Stop local score playback first to avoid hearing
both players. The waveform and spectrogram show the local SIDScore renderer
in the window that started playback. They cannot display individual voices
from the hardware’s stereo mix. Use **Mute** when listening directly to
the C64 Ultimate.

To check hardware playback, export a score with two tunes. Start on tune 2,
switch to tune 1 on the device and press Space to check the timing marker.
Try the same file as a SID export to check the default and explicit song choices.

## Testing sound effects over music

Open a `.sidscore` file and select **Soundboard** in the SIDScore panel.
You can also run **Open SIDScore Soundboard** from the command palette.

Choose a tune and click **Play tune**. Trigger individual effect pads
to hear them over the music. The voice indicators show which SID voices
the effects temporarily control. Use **Stop all SFX** to release them while
the music continues, or choose **SFX only** to audition effects in silence.

An **ANY** pad first uses a voice the tune leaves unused. If music uses only
voices 1 and 2, the first effect takes voice 3. A simultaneous second effect can
borrow a music voice until it finishes. Numbered targets stay on their assigned
voices. While a pad is active, its label shows the actual voice.

The pads are grouped by the tune that defines them. With focus inside the
soundboard, keys **1** through **9** trigger the corresponding pads. Hover over
a pad for its duration, priority and retrigger rule. The arrow beside it opens
the definition. After editing the score, start playback again to reload the pads.
