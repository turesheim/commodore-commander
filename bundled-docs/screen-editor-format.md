# Screen Editor Format

Commodore Commander screens are saved as `.screen` JSON files. The format is
intended for PETSCII-style screen artwork and stores the screen codes, color
RAM values, global VIC-II colors, and the character set needed to render the
screen.

## Structure

```json
{
  "format": "commodore-commander.screen",
  "version": 1,
  "metadata": {
    "machine": "c64"
  },
  "geometry": {
    "columns": 40,
    "rows": 25,
    "characterWidth": 8,
    "characterHeight": 8,
    "characterOrder": "screen-code"
  },
  "colorMode": "hires",
  "colors": {
    "border": 14,
    "background": 6,
    "foreground": 1,
    "multicolor1": 14,
    "multicolor2": 2
  },
  "characterSet": {
    "name": "C64 Lowercase Uppercase",
    "glyphs": [
      "0000000000000000"
    ]
  },
  "target": {
    "screenAddress": 1024,
    "colorAddress": 55296,
    "characterDataAddress": 8192
  },
  "cells": [
    {
      "character": 32,
      "color": 1
    }
  ]
}
```

The editor derives the screen name from the `.screen` filename. Legacy or
hand-written files with `metadata.name` still load, but the field is not
written when saving.

## Screen Data

`geometry.columns` and `geometry.rows` describe the visible screen grid. New C64
screens default to 40 columns by 25 rows, but the format supports 1-160 columns
and 1-100 rows for tooling and non-standard layouts.

`cells` is always normalized to `columns * rows` entries. Each cell has:

- `character`: a C64 screen code from 0-255.
- `color`: a color RAM nibble from 0-15.

The editor renders cells in row-major order.

## Drawing tools

Pick a glyph in **Characters** and a colour from the 16 swatches. The preview
shows how they look together. Right-click or Alt-click a screen cell to sample
its character and colour. **Colors** controls the global screen colours,
**Glyph** edits the character set and **VICE** contains memory transfers.

Choose **Char + color**, **Char only** or **Color only** to control which
parts of a cell the drawing tools change. Fill and Replace also use this
setting to decide which cells match the one you click. For example, choose
**Color only** and **Replace**, then click a red cell to recolour every red
cell without changing any character codes.

| Tool | Action |
| --- | --- |
| Pencil | Drag to paint a continuous stroke. |
| Text | Click to position the cursor without painting, then type. |
| Eraser | Drag to replace characters with spaces, keeping each cell’s colour. |
| Line | Drag between two endpoints. |
| Rectangle / Filled rectangle | Drag between opposite corners to draw an outline or a solid block. |
| Flood fill | Fill connected matching cells. Diagonal neighbours do not connect. |
| Replace | Change all matches on the screen, even if separated. |

Release to commit the preview as one edit, or press **Escape** to cancel.
Grid and zoom affect the view only.

## Editing a rectangle

Choose **Select area** and drag across the cells, or hold **Shift** while
dragging to start a new selection. The thin flashing outline includes both
corner cells. It stays steady during a drag or when reduced motion is enabled.

- To duplicate a selection, press **Cmd+C** then **Cmd+V** on macOS or
  **Ctrl+C** then **Ctrl+V** on Windows and Linux. Drag inside the outline
  to position the copy. Moving the copy reveals the cells underneath.
- You can also paste into another screen. The block starts at the cursor
  and shifts inward near an edge to fit. It uses the destination character
  set and keeps the copied character codes and colours.
- To recolour the selection, pick a palette colour and click **Colorize**.
  This preserves every character code.
- To move it, drag inside the outline. The preview snaps to cells and stays
  within the grid. Releasing replaces the destination cells, including any
  spaces in the selection. Vacated cells become spaces.
- Press **Escape** during a drag to cancel it. Press **Escape** again or
  choose **End selection** to resume painting.

**Undo** and **Redo** work independently in each open screen. Each move or
colour change is one edit. Use **Cmd+Z** and **Cmd+Shift+Z** on macOS, or
**Ctrl+Z** and **Ctrl+Y** on Windows and Linux. Saving keeps the history
until the editor closes.

## Character Sets

`characterSet.glyphs` embeds a full 256-character, screen-code ordered character
set. Each glyph uses the same 16-digit hexadecimal row format as `.charset`
files: 8 bytes per character, bit 7 leftmost.

The screen editor can start from the bundled blank, C64 upper/graphics, C64
lower/upper, or PET lower/upper character sets. It can also replace the
embedded character set with an existing `.charset` file.

The embedded character set is editable from the screen editor. Pixel edits,
flips, shifts, clears, and inversions update `characterSet.glyphs` directly, so
screen artwork and custom glyphs stay in the same `.screen` file.

Choose **Link .charset** to share glyphs across screens. The screen stores a
relative reference such as `"characterSet": { "source": "../fonts/game.charset" }`.
The screen keeps its own palette and color mode. Saving the font refreshes
open previews. **Edit font** opens the shared source. **Embed copy** detaches
the screen for independent editing. **Use .charset** imports a one-time copy.

If a linked file moves, use **Link .charset** to select it again. The screen
retains its reference even when the preview cannot load. Include the shared
font in assembly with `CCCharset` when the program needs the glyph bytes.

## Machine Targets

The `target` block stores the editor's intended runtime placement:

- `screenAddress`: CPU-visible screen RAM address for screen-code transfers.
- `colorAddress`: color RAM address for color-code transfers.
- `characterDataAddress`: CPU-visible character-set byte address.

The editor defaults to `$0400` screen RAM, `$d800` color RAM, and `$2000`
character data. Target fields accept numeric addresses; VICE transfers also
accept labels that resolve in the active debug session.

## VICE Round-trip

The screen editor can read from and write to the active stopped
`commodore-vice` debug session through DAP `readMemory` and `writeMemory`.

- Screen + color scope transfers screen codes and color RAM.
- Screen RAM and Color RAM scopes transfer those byte ranges independently.
- Character set scope transfers the embedded 2048-byte character set.
- VIC colors scope transfers `$d020-$d023` for border, background, and
  multicolor registers.
- All screen data transfers screen codes, color RAM, character set bytes, and
  VIC colors.

## Import

`.seq` imports are interpreted as PETSCII control streams. Printable PETSCII
bytes are converted to screen-code cells from the top-left cell forward. The
importer also applies C64 text color controls, reverse on/off controls, clear
screen, home, return, cursor movement, and the C64 upper/graphics versus
lower/upper character-set controls.

The imported stream replaces the screen contents. Missing trailing cells are
padded with screen code 32.

## Color Modes

`hires` interprets each character row byte as eight one-bit pixels. A set bit
uses the cell color; a cleared bit uses the global background color.

`multicolor` interprets each row byte as four two-bit pixels:

```text
00 background
01 multicolor1
10 multicolor2
11 cell color
```

The color mode affects rendering and exports that consume the embedded glyphs.
The screen-code and color RAM byte exports are unchanged.

## Conversion

The editor can export:

- `.seq` PETSCII control streams with clear-screen, character-set, color, and
  reverse controls.
- `.scr` screen-code bytes in row-major order.
- `.col` color RAM bytes in row-major order.
- KickAssembler `.asm` with separate character-code and color-code labels.

For standard C64 screens, `.scr` and `.col` exports are 1000 bytes each.

## Use a screen in Kick Assembler

Save the screen and register the bundled plugin once in your main ASM file.
Place the macro where the bytes should appear in memory.

```asm
.plugin "net.resheim.cc.kickass.CCScreen"
* = $4000
picture:
    CCScreen("graphics/title.screen")
```

A 40 × 25 screen emits 1000 screen codes followed by 1000 color bytes in
row-major order. Each block has one byte per cell. The plugin leaves the
character set, VIC registers and memory placement to the program.

To place the blocks at separate addresses, use `CCScreen("title.screen", "codes")`
and `CCScreen("title.screen", "colors")`. An optional third argument sets
high bits in the color bytes, for example `CCScreen("title.screen", "both", $80)`.

Use a literal path relative to the ASM file containing the call. Commander
tracks these paths for automatic builds. For computed paths, list the graphics
directory in the build task's `generatedAssets`.

### Pack a screen

Use the bundled `CCPack` modifier to compress a contiguous block during
assembly. It accepts screen data, arbitrary bytes, or a combination of both.

```asm
.plugin "net.resheim.cc.kickass.CCScreen"
.plugin "net.resheim.cc.kickass.CCPack"
* = $2000
packedScreen:
.modify CCPack() {
    CCScreen("graphics/title.screen")
}
```

Decode the stream before displaying it. Read one control byte at a time.

- `$00` ends the stream.
- `$01–$7F` copies that many literal bytes from the stream.
- `$80–$FF` copies `(control & $7F) + 3` bytes from previously decoded
  data. The next byte gives the backward distance (1–255 bytes).
  Copy forwards, one byte at a time, so matches can overlap.

The stream contains no load address or dimensions. Reserve space for the
original data separately and check the decoded length. Incompressible data
can grow by one control byte per 127 literal bytes plus the terminator.
