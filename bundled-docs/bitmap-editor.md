# Bitmap Editor

Use **File → New → New Bitmap** or run **Import Koala Picture** from the
command palette. The importer reads a 10003-byte Koala picture and creates a
separate editable `.bitmap` file. **Export .KOA** restores the original
two-byte load address.

The canvas is 160 × 200 pixels, displayed double width. Each 4 × 8 cell has
three local colors and shares the background with every other cell.

1. Shift-click a pixel to pick its cell and color slot without painting.
2. Select a slot, then click a palette swatch to recolor every pixel using
   that slot in the cell. The background slot changes the entire picture.
3. Drag to paint with the selected slot. As you cross cells the slot uses
   each cell’s own color. **Undo** reverses a stroke or palette change.
4. Save the file and rebuild the program.

## Kick Assembler

```asm
.plugin "net.resheim.cc.kickass.CCBitmap"
* = $2000
CCBitmap("art/title.bitmap", "bitmap")
* = $0400
CCBitmap("art/title.bitmap", "screen")
```

The optional second argument selects `bitmap` (8000 bytes), `screen`
(1000 bytes), `colors` (1000 bytes) or `background` (one byte). Omitting it
emits all four blocks in that order without a load address. The program
sets the VIC-II registers and copies colors to color RAM.

Version 1 JSON uses the format identifier `commodore-commander.bitmap`,
a numeric `loadAddress` for Koala export and a hexadecimal `data` string
containing the four blocks. Unused upper bits in color RAM are preserved.
