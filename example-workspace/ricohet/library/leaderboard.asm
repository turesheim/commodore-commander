#importonce

.const NameLength = 10
.const EntrySize = 3 + NameLength
.const Places = 10
.const FirstRow = 7
.const NameColumn = 5
.const BoardScoreColumn = 16

// The HUD reads the first score directly. Keep the table in program RAM
// across disk loads and title screens. Scores are little-endian packed BCD.
// Seed the table once in the program image. A new game keeps earned places.
.macro starter_score(name) {
    .byte $50,$00,$00           // 50 points
    .text name
    .fill NameLength-name.size(),32
}

wHudHiScore:
scores:
    starter_score("david c.")
    starter_score("martin g.")
    starter_score("stavros f.")
    starter_score("rob h.")
    starter_score("manfred t.")
    starter_score("chris h.")
    starter_score("john t.")
    starter_score("matt g.")
    starter_score("andrew b.")
    starter_score("martin w.")
.if (* - scores != Places * EntrySize) .error "Invalid starter leaderboard size"
entryOffsets: .fill Places, i * EntrySize
entryRank: .byte NoPlace
entryOffset: .byte 0
nameSize: .byte 0
lastKey: .byte 0
boardTitle: .text "high scores"
boardLabels: .text "no name        score"
namePrompt: .text "enter your name"
returnPrompt: .text "return to confirm"
demoPrompt: .text "fire to play"

// Insert after existing ties. A zero never beats an empty slot.
rank_score:
    ldy #0
!place:
    ldx entryOffsets,y
    .for (var digit = 2; digit >= 0; digit--) {
        lda wHudScore+digit
        cmp scores+digit,x
        bcc !next+
        bne !insert+
    }
!next:
    iny
    cpy #Places
    bne !place-
    lda #NoPlace
    sta entryRank
    rts
!insert:
    sty entryRank
    stx entryOffset
    ldx #(Places-1)*EntrySize
!shift:
    cpx entryOffset
    beq !write+
    dex
    lda scores,x
    sta scores+EntrySize,x
    jmp !shift-
!write:
    .for (var digit = 0; digit < 3; digit++) {
        lda wHudScore+digit
        sta scores+digit,x
    }
    lda #32
    .for (var i = 0; i < NameLength; i++) {
        sta scores+3+i,x
    }
    jmp gameUpdateHighScore

// X is the zero-based rank. Point at the corresponding playfield row.
board_row:
    lda ScreenMemLowByte+FirstRow,x
    sta MEMCP_SRCVECT
    sta MEMCP_DSTVECT
    lda ScreenMemHighByte+FirstRow,x
    sta MEMCP_SRCVECT+1
    clc
    adc #>(COLORRAM-SCREENRAM)
    sta MEMCP_DSTVECT+1
    rts

draw_board:
    jsr clear_playfield
    result_line(3, 7, boardTitle, 11, 7)
    result_line(5, 2, boardLabels, 20, 3)
    ldx #0
!row:
    jsr board_row
    lda #15
    cpx entryRank
    bne !colour+
    lda #7
!colour:
    ldy #21
!paint:
    sta (MEMCP_DSTVECT),y
    dey
    cpy #1
    bne !paint-
    ldy #NameColumn-2
    txa
    clc
    adc #$31
    cpx #9
    bne !rank+
    lda #$30
!rank:
    sta (MEMCP_SRCVECT),y
    cpx #9
    bne !score+
    dey
    lda #$31
    sta (MEMCP_SRCVECT),y
!score:
    txa
    pha
    lda entryOffsets,x
    tax
    lda scores,x
    ora scores+1,x
    ora scores+2,x
    beq !empty+
    ldy #BoardScoreColumn-1
    .for (var digit = 2; digit >= 0; digit--) {
        iny
        lda scores+digit,x
        lsr
        lsr
        lsr
        lsr
        ora #$30
        sta (MEMCP_SRCVECT),y
        iny
        lda scores+digit,x
        and #15
        ora #$30
        sta (MEMCP_SRCVECT),y
    }
    ldy #NameColumn
!name:
    lda scores+3,x
    sta (MEMCP_SRCVECT),y
    inx
    iny
    cpy #NameColumn+NameLength
    bne !name-
!empty:
    pla
    tax
    inx
    cpx #Places
    beq !done+
    jmp !row-
!done:
    rts

begin_name:
    lda #MODE_NAME
    sta mode
    lda #0
    sta nameSize
    sta lastKey
    jsr draw_board
    result_line(19, 5, namePrompt, 15, 1)
    result_line(21, 4, returnPrompt, 17, 3)
    jsr draw_name
    // Match the HUD's white digits so the gold glints stay visible.
    // Confirmation redraws the full highlighted row in gold.
    ldx entryRank
    jsr board_row
    ldy #BoardScoreColumn+5
    lda #1
!digit:
    sta (MEMCP_DSTVECT),y
    dey
    cpy #BoardScoreColumn
    bcs !digit-
    // The board owns the screen until a valid name is confirmed.
    lda #0
    sta MSIGX
    sta SPENA
    lda #SparkleDuration
    sta namePhase
    lda #7
    sta glintColour
    lda entryRank
    asl
    asl
    asl
    clc
    // The white frames at phases 7 and 8 peak on digit rows 1 and 2.
    adc #VIS_SCREEN_TOP+FirstRow*8+1-10-7
    sta glintY
    .for (var i=0; i<4; i++) {
        lda #score_glint_x(BoardScoreColumn, i)
        sta SP0X+8+2*i
    }
    // Drawing the board can finish below the score's raster line.
    // Start on the next name_tick so the first frame is visible.
    lda #MUSIC_HIGH_SCORE
    jmp Score.init

// Repeat the gameplay sweep until the player confirms a valid name.
namePhase: .byte 0
name_sparkles:
    ldx #3
!star:
    txa
    asl
    tay
    lda namePhase
    jsr draw_glint
    dex
    bpl !star-
    dec namePhase
    bne !done+
    lda #SparkleDuration
    sta namePhase
!done:
    jmp enable_sparkles

// Scan CIA1 directly because the raster IRQ replaces the KERNAL keyboard
// scan. Ignore port 1 switches held low independently of the keyboard.
.const EraseKey = 27
.const EnterKey = 28
keyColumns: .byte $fe,$fd,$fb,$f7,$ef,$df,$bf,$7f
// Screen codes for A-Z, 0-9, space ($20) and period ($2e). Zero ignores a key.
nameKeys:
    .byte EraseKey,EnterKey,0,0,0,0,0,0
    .byte $33,23,1,$34,26,19,5,0
    .byte $35,18,4,$36,3,6,20,24
    .byte $37,25,7,$38,2,8,21,22
    .byte $39,9,10,$30,13,11,15,14
    .byte 0,16,12,0,$2e,0,0,0
    .fill 8,0
    .byte $31,0,0,$32,$20,0,17,0
portInputs: .byte 0
pressedBits: .byte 0
read_name_key:
    lda #$ff
    sta CIAPRA
    lda CIAPRB
    sta portInputs
    ldx #0
!column:
    lda keyColumns,x
    sta CIAPRA
    lda CIAPRB
    eor #$ff
    and portInputs
    beq !advance+
    sta pressedBits
    txa
    asl
    asl
    asl
    tay
!bit:
    lsr pressedBits
    bcc !next+
    lda nameKeys,y
    bne !restore+
!next:
    iny
    lda pressedBits
    bne !bit-
!advance:
    inx
    cpx #8
    bne !column-
    lda #0
!restore:
    ldx #$7f
    stx CIAPRA
    rts

name_tick:
    jsr name_sparkles
    jsr read_name_key
    cmp lastKey
    beq !done+
    sta lastKey
    cmp #0
    beq !done+
    ldy nameSize
    cmp #EnterKey
    beq !confirm+
    cmp #EraseKey
    beq !erase+
    cpy #NameLength
    beq !done+
    inc nameSize
    jmp !write+
!erase:
    cpy #0
    beq !done+
    dec nameSize
    dey
    lda #32
!write:
    pha
    tya
    clc
    adc entryOffset
    tax
    pla
    sta scores+3,x
    jmp draw_name
!confirm:
    ldx entryOffset
!skipSpaces:
    cpy #0
    beq !done+
    lda scores+3,x
    inx
    dey
    cmp #32
    beq !skipSpaces-
    lda #0
    sta SPENA
    sta $d418                   // Stop the high-score loop on confirmation
    lda #MODE_CONFIRMED
    sta mode
    set_text_timer(TEXT_TIMER)
    jsr draw_board
!done:
    rts

draw_name:
    ldx entryRank
    jsr board_row
    ldy #NameColumn-1
    lda #$3e
    sta (MEMCP_SRCVECT),y
    ldx entryOffset
    ldy #NameColumn
!cell:
    // A typed space is blank. Only unused positions get a dash.
    tya
    sec
    sbc #NameColumn
    cmp nameSize
    bcc !typed+
    lda #45
    bcs !draw+
!typed:
    lda scores+3,x
!draw:
    sta (MEMCP_SRCVECT),y
    inx
    iny
    cpy #NameColumn+NameLength
    bne !cell-
    rts
