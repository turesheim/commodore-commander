/*
     24px                                                     343px
     ←------------------------------------------------------------→
┌────────────────────────────────────────────────────────────────────────┐ 0
│                                 Border                                 │ |
│   ┌──────────────────────────────────────────────────────────────┐     │ 23px
│   │                                                              │     │
│   │   **** COMMODORE 64 BASIC V2 ****                            │     │
│   │   64K RAM SYSTEM  38911 BASIC BYTES FREE                     │     │
│   │   READY.                                                     │     │
│   │                                                              │     │
│   │                                                              │     │
│   │                                                              │     │
│   │                                                              │     │
│   │                                                              │     │
│   └──────────────────────────────────────────────────────────────┘     │ 230
│                                                                        │ |
└────────────────────────────────────────────────────────────────────────┘ 255px
0---23px                                                           344---511px

*/

#importonce
#import "libDefines.asm"
#import "libGame.asm"

wScreenRAMRowStart: // SCREENRAM + 40*0, 40*1, 40*2, 40*3, 40*4 ... 40*24
    .word SCREENRAM,     SCREENRAM+40,  SCREENRAM+80,  SCREENRAM+120, SCREENRAM+160
    .word SCREENRAM+200, SCREENRAM+240, SCREENRAM+280, SCREENRAM+320, SCREENRAM+360
    .word SCREENRAM+400, SCREENRAM+440, SCREENRAM+480, SCREENRAM+520, SCREENRAM+560
    .word SCREENRAM+600, SCREENRAM+640, SCREENRAM+680, SCREENRAM+720, SCREENRAM+760
    .word SCREENRAM+800, SCREENRAM+840, SCREENRAM+880, SCREENRAM+920, SCREENRAM+960

wColorRAMRowStart: // COLORRAM + 40*0, 40*1, 40*2, 40*3, 40*4 ... 40*24
    .word COLORRAM,     COLORRAM+40,  COLORRAM+80,  COLORRAM+120, COLORRAM+160
    .word COLORRAM+200, COLORRAM+240, COLORRAM+280, COLORRAM+320, COLORRAM+360
    .word COLORRAM+400, COLORRAM+440, COLORRAM+480, COLORRAM+520, COLORRAM+560
    .word COLORRAM+600, COLORRAM+640, COLORRAM+680, COLORRAM+720, COLORRAM+760
    .word COLORRAM+800, COLORRAM+840, COLORRAM+880, COLORRAM+920, COLORRAM+960

.const HUDScoreColumn0              = 35
.const HUDScoreColumn1              = 36
.const HUDScoreColumn2              = 37
.const HUDScoreColumn3              = 38
.const HUDRow                       = 5
.const TIMED_TEXT_START             = SCREENRAM + (40*12) + 8
.const TIMED_TEXT_COLOR_START       = COLORRAM + (40*12) + 8
.const TIMED_TEXT_WIDTH             = 9
.const TIMED_TEXT_PATTERN_COUNT     = 16

.const MEMCP_SRCVECT = $f7
.const MEMCP_DSTVECT = MEMCP_SRCVECT + 2
.const MEMCP_CNTVECT = MEMCP_DSTVECT + 2
.macro MEMCOPY(src, dst)
{
// NB! The vector for index indirect addressing is little-endian

    lda #<src                   // Store src address to src vector in zero-page
    sta MEMCP_SRCVECT
    lda #>src
    sta MEMCP_SRCVECT + 1

    lda #<dst                   // Store dst address to dst vector in zero-page
    sta MEMCP_DSTVECT           // The vector for index indirect addressing is
    lda #>dst                   // little-endian
    sta MEMCP_DSTVECT + 1

    ldx #$00
    ldy #$00
memcp_loop:
    lda (MEMCP_SRCVECT),y
    cmp #$ff
    beq memcp_out
    sta (MEMCP_DSTVECT),y
    iny
    cpy #$00                    // If Y has wrapped, go to next page
    beq memcp_nextpage
    jmp memcp_loop
memcp_nextpage:
    inc MEMCP_SRCVECT + 1
    inc MEMCP_DSTVECT + 1
    jmp memcp_loop
memcp_out:
}

begin_loading:
    // During disk I/O and screen expansion, keep music running without advancing gameplay.
    lda #<irq_loading
    sta IRQRAMVECTOR
    lda #>irq_loading
    sta IRQRAMVECTOR+1
    cli
    rts

// Copy the unpacked screen at $fe/$ff, then restore the gameplay interrupt.
load_screen:
    // Start with the characters
    lda #$00
    sta MEMCP_DSTVECT
    lda $fe
    sta MEMCP_SRCVECT
    lda #$04
    sta MEMCP_DSTVECT+1
    lda $ff
    sta MEMCP_SRCVECT+1
    lda #$00
    sta MEMCP_CNTVECT           // Initialize low byte of counter
    sta MEMCP_CNTVECT+1         // Initialize high byte of counter

    jsr copy_loop

    // copy_loop has advanced the source by three pages. Skip the
    // remaining 232 character bytes to reach the colour data.
    clc
    lda MEMCP_SRCVECT
    adc #$e8
    sta MEMCP_SRCVECT
    bcc !+
    inc MEMCP_SRCVECT+1
!:
    // Set the destination to colour memory at $d800
    lda #$00
    sta MEMCP_DSTVECT
    lda #$d8
    sta MEMCP_DSTVECT+1
    lda #$00
    sta MEMCP_CNTVECT           // Initialize low byte of counter
    sta MEMCP_CNTVECT+1         // Initialize high byte of counter

    jsr copy_loop

    iny
    lda (MEMCP_SRCVECT),y       // The last byte is the number of bricks in the level (not always correct)
    sta BrickCount
    iny
    lda (MEMCP_SRCVECT),y
    sta StartingXPosition
    iny
    lda (MEMCP_SRCVECT),y
    sta StartingYPosition
    jsr calculate_brick_count
    lda #0
    sta pickupRow
    sta pickupPhase
    sei
    lda #<irq_1
    sta IRQRAMVECTOR
    lda #>irq_1
    sta IRQRAMVECTOR+1
rts

copy_loop:
    ldy MEMCP_CNTVECT           // Load low byte of counter into Y

    lda (MEMCP_SRCVECT),Y       // Load byte from source address + Y into A
    sta (MEMCP_DSTVECT),Y       // Store byte from A at target address + Y

    inc MEMCP_CNTVECT           // Increment low byte of counter
    bne check_counter
    inc MEMCP_CNTVECT+1         // If low byte overflowed, increment high byte

check_counter:
    lda MEMCP_CNTVECT
    cmp #$e8                    // Check if low byte of counter has reached 0xe8
    bne continue_loop

    lda MEMCP_CNTVECT+1
    cmp #$03                    // Check if high byte of counter has reached 0x03
    bne continue_loop

    rts                         // 1000 bytes copied

continue_loop:
    iny  // Increment Y
    bne copy_loop
    inc MEMCP_SRCVECT+1         // If Y overflowed, increment high byte of source address
    inc MEMCP_DSTVECT+1         // If Y overflowed, increment high byte of target address
    jmp copy_loop               // Jump back to the start of the loop


// Count the left half of each breakable brick across the whole playfield.
calculate_brick_count:
    lda #0
    sta BrickCount
    ldx #23
!row:
    lda ScreenMemLowByte,x
    sta MEMCP_SRCVECT
    lda ScreenMemHighByte,x
    sta MEMCP_SRCVECT+1
    ldy #22
!brick:
    lda (MEMCP_SRCVECT),y
    cmp #$80
    bcc !skip+
    cmp #$e0
    bcs !skip+
    inc BrickCount
!skip:
    dey
    dey
    bne !brick-
    dex
    bne !row-
    rts

// 23 playfield rows plus one wrap slot. At 8 slots per frame,
// each colour lasts 3 PAL frames (60 ms), for a 12-frame cycle.
pickupRow:   .byte 0
pickupPhase: .byte 0
// Authored C64 colour -> offset in pickupSteps.
pickupRamp: .byte 8,8,12,4,4,0,4,12,12,12,12,8,8,0,4,8
pickupSteps:
    .byte  5,13,1,13  // Green
    .byte  6,14,1,14  // Blue
    .byte 11,15,1,15  // Grey
    .byte  9, 8,1, 8  // Brown / orange

pulse_pickups:
    lda CurrentLevel
    beq !done+
    lda textTimer               // Leave temporary messages and their colours alone
    ora textTimer+1
    bne !done+
    .for (var slot = 1; slot < 8; slot++) {
        jsr pulse_row
    }
    // Fall through for the final slot.
pulse_row:
    inc pickupRow
    ldx pickupRow
    cpx #24
    bcc !row+
    lda #0
    sta pickupRow
    inc pickupPhase
    lda pickupPhase
    and #3
    sta pickupPhase
!done:
    rts
!row:
    lda ScreenMemLowByte,x
    sta MEMCP_SRCVECT
    sta MEMCP_DSTVECT
    clc
    adc #<(LevelBuffer+1000-SCREENRAM)
    sta ZeroPage_PtrLo
    lda ScreenMemHighByte,x
    sta MEMCP_SRCVECT+1
    adc #>(LevelBuffer+1000-SCREENRAM)
    sta ZeroPage_PtrHi
    lda ScreenMemHighByte,x
    clc
    adc #>(COLORRAM-SCREENRAM)
    sta MEMCP_DSTVECT+1
    ldy #22
!brick:
    lda (MEMCP_SRCVECT),y
    cmp #$82
    bcc !next+
    cmp #$e0                    // Directional speed pads ($e0-$e3)
    bcc !pickup+
    cmp #$e4
    bcs !next+
    bcc !flash+
!pickup:
    and #$fe
    cmp #$82                    // Extra ball
    beq !flash+
    cmp #$86                    // Wide paddle
    beq !flash+
    cmp #$8a                    // Magnet
    beq !flash+
    cmp #$8c                    // Drill
    beq !flash+
    cmp #$8e                    // Double score
    bne !next+
!flash:
    lda (ZeroPage_PtrLo),y
    and #$0f
    tax
    lda pickupRamp,x
    ora pickupPhase
    tax
    lda pickupSteps,x
    sta (MEMCP_DSTVECT),y       // Both cells share the same colour
    iny
    sta (MEMCP_DSTVECT),y
    dey
!next:
    dey
    dey
    bne !brick-
    rts

// A five-digit result uses the separator column for the leading 1.
.macro draw_score(value, row) {
    lda value+2
    bne !digit+
    lda #10
!digit:
    ora #$30
    sta SCREENRAM+40*row+HUDScoreColumn0-1
    .for (var i = 0; i < 2; i++) {
        lda value+1-i
        lsr
        lsr
        lsr
        lsr
        ora #$30
        sta SCREENRAM+40*row+HUDScoreColumn0+i*2
        lda value+1-i
        and #$0f
        ora #$30
        sta SCREENRAM+40*row+HUDScoreColumn1+i*2
    }
}

gameUpdateScore:
    draw_score(wHudScore, HUDRow)
    rts

gameUpdateHighScore:
    draw_score(wHudHiScore, HUDRow+2)
    rts

gameUpdateLives:
    // -------- 1st digit --------
    lda wHudLives+1
    and #%00001111
    ora #$30
    sta ZeroPage9
    LIBSCREEN_SETCHARACTER_S_VVA(HUDScoreColumn1, HUDRow+4, ZeroPage9)
    // -------- 2nd digit --------
    lda wHudLives
    and #%11110000
    lsr
    lsr
    lsr
    lsr
    ora #$30
    sta ZeroPage9
    LIBSCREEN_SETCHARACTER_S_VVA(HUDScoreColumn2, HUDRow+4, ZeroPage9)
    // -------- 3rd digit --------
    lda wHudLives
    and #%00001111
    ora #$30
    sta ZeroPage9
    LIBSCREEN_SETCHARACTER_S_VVA(HUDScoreColumn3, HUDRow+4, ZeroPage9)
    rts

gameUpdateBricks:
    LIBMATH_8BITTOBCD_AA(BrickCount,wHudBricks)
    // -------- 1st digit --------
    lda wHudBricks+1
    and #%00001111
    ora #$30
    sta ZeroPage9
    LIBSCREEN_SETCHARACTER_S_VVA(HUDScoreColumn1, 0, ZeroPage9)
    // -------- 2nd digit --------
    lda wHudBricks
    and #%11110000
    lsr
    lsr
    lsr
    lsr
    ora #$30
    sta ZeroPage9
    LIBSCREEN_SETCHARACTER_S_VVA(HUDScoreColumn2, 0, ZeroPage9)
    // -------- 3rd digit --------
    lda wHudBricks
    and #%00001111
    ora #$30
    sta ZeroPage9
    LIBSCREEN_SETCHARACTER_S_VVA(HUDScoreColumn3, 0, ZeroPage9)
    rts

.macro LIBSCREEN_SETCHARACTER_S_VVA(bXPos, bYPos, bChar)
{
    lda #bXPos
    sta ZeroPage4
    lda #bYPos
    sta ZeroPage2
    lda bChar
    sta ZeroPage3
    jsr libScreenSetCharacter
}

libScreenSetCharacter:
    lda ZeroPage2               // load y position as index into list
    asl                         // X2 as table is in words
    tay                         // Copy A to Y
    lda wScreenRAMRowStart,Y    // load low address byte
    sta ZeroPage9
    lda wScreenRAMRowStart+1,Y  // load high address byte
    sta ZeroPage10
    ldy ZeroPage4               // load x position into Y register
    lda ZeroPage3
    sta (ZeroPage9),Y
    rts

/*******************************************************************************
 TIMED TEXT DISPLAY
*******************************************************************************/

textTimer:                 // Countdown timer for the temp text
    .word 0
textColorPhase:            // Phase counter for the pulsing colour effect
    .byte $00
getReadyBackupChars:        // The original characters under the temp text
    .fill 25, $00
getReadyBackupColors:       // The original colours under the temp text
    .fill 25, $00

.macro set_text_timer(frames) {
    lda #<frames
    sta textTimer
    lda #>frames
    sta textTimer+1
}

.macro LIBSCREEN_TIMED_TEXT(text){
    set_text_timer(TEXT_TIMER)
    lda #$00
    sta textColorPhase
    ldx #$17
    jsr save_loop
    MEMCOPY(text, SCREENRAM + (40*12) + 8)
    jsr timed_text_apply_color
}

/*
    Save the characters and the colours for the area under the temporarily
    displayed text. Only the actual game area is covered, excluding the frame
    (23 characters).
*/
save_loop:
    lda SCREENRAM + (40*12) + 1,x
    sta getReadyBackupChars,x
    lda COLORRAM + (40*12) + 1,x
    sta getReadyBackupColors,x
    dex
    bpl save_loop
    rts

clear_timed_text:
    ldx #$17

restore_loop:
    lda getReadyBackupChars,x
    sta SCREENRAM + (40*12) + 1,x
    lda getReadyBackupColors,x
    sta COLORRAM + (40*12) + 1,x
    dex
    bpl restore_loop
    lda #$00
    sta textColorPhase
    rts

timed_text_update_colors:
    lda textColorPhase
    clc
    adc #$01
    cmp #TIMED_TEXT_PATTERN_COUNT
    bcc timed_text_store_phase
    lda #$00
timed_text_store_phase:
    sta textColorPhase
timed_text_apply_color:
    lda textColorPhase
    tay
    lda timedTextPhaseOffsets,y
    tay
    ldx #$00
timed_text_color_loop:
    lda timedTextColorPatterns,y
    sta TIMED_TEXT_COLOR_START,x
    iny
    inx
    cpx #TIMED_TEXT_WIDTH
    bcc timed_text_color_loop
    rts

timedTextPhaseOffsets:
    .byte $00,$09,$12,$1b,$24,$2d,$36,$3f,$48,$51,$5a,$63,$6c,$75,$7e,$87

timedTextColorPatterns:
    // phase 0
    .byte $01,$0d,$0b,$0f,$0b,$0d,$01,$03,$0b
    // phase 1
    .byte $0d,$0b,$0f,$0b,$0d,$01,$03,$0b,$07
    // phase 2
    .byte $0b,$0f,$0b,$0d,$01,$03,$0b,$07,$0b
    // phase 3
    .byte $0f,$0b,$0d,$01,$03,$0b,$07,$0b,$03
    // phase 4
    .byte $0b,$0d,$01,$03,$0b,$07,$0b,$03,$01
    // phase 5
    .byte $0d,$01,$03,$0b,$07,$0b,$03,$01,$0d
    // phase 6
    .byte $01,$03,$0b,$07,$0b,$03,$01,$0d,$0b
    // phase 7
    .byte $03,$0b,$07,$0b,$03,$01,$0d,$0b,$0f
    // phase 8
    .byte $0b,$07,$0b,$03,$01,$0d,$0b,$0f,$01
    // phase 9
    .byte $07,$0b,$03,$01,$0d,$0b,$0f,$01,$0d
    // phase 10
    .byte $0b,$03,$01,$0d,$0b,$0f,$01,$0d,$0b
    // phase 11
    .byte $03,$01,$0d,$0b,$0f,$01,$0d,$0b,$0f
    // phase 12
    .byte $01,$0d,$0b,$0f,$01,$0d,$0b,$0f,$0b
    // phase 13
    .byte $0d,$0b,$0f,$01,$0d,$0b,$0f,$0b,$0d
    // phase 14
    .byte $0b,$0f,$01,$0d,$0b,$0f,$0b,$0d,$01
    // phase 15
    .byte $0f,$01,$0d,$0b,$0f,$0b,$0d,$01,$03

.macro FRAME_COLOR(color)
{
    lda #color
    sta $d020
}
