// C64 Ultimate monitor timing fixture. One horizontal pulse and SID noise
// burst per 50 PAL frames. Space or the 12-minute timeout returns to BASIC.
BasicUpstart2(start)

start:
    sei
    lda #0
    sta $d011             // Blank the display and use the border colour.
    sta $d020
    ldx #24
clear:
    sta $d400,x
    dex
    bpl clear
    lda #8
    sta $d418
    lda #$38
    sta $d401
    lda #$f0
    sta $d406
    lda #$7f              // Select the keyboard row containing Space.
    sta $dc00
    ldx #50
loop:
    bit $d011
    bpl loop              // Wait for raster >= 256, then the next frame.
next:
    bit $d011
    bmi next
    lda $dc01
    and #$10
    beq done
    dex
    bne loop
    ldx #50
    lda #128
raster:
    cmp $d012
    bne raster
    lda #1
    sta $d020
    lda #$81
    sta $d404
    lda #176
endBand:
    cmp $d012
    bne endBand
    lda #0
    sta $d020
    lda #$80
    sta $d404
    dec remaining
    bne loop
    dec batches
    bne loop
done:
    lda #0
    sta $d418
    jmp $fce2
remaining: .byte 208
batches: .byte 3
