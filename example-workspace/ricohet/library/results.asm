#importonce

// Compute the adjusted total once, then animate at most 100 PAL ticks.
finalScore: .byte 0,0,0
tallyStep: .byte 0,0,0
cueFrames: .word 0

resultsHeading: .text "score modifier"
rawLabel:       .text "score"
finalLabel:     .text "final"
modifiers:
    .text "easy      half"
    .text "normal      x1"
    .text "hard        x2"

.macro result_line(row, column, source, length, colour) {
    ldx #length-1
!copy:
    lda source,x
    sta SCREENRAM+40*row+column,x
    lda #colour
    sta COLORRAM+40*row+column,x
    dex
    bpl !copy-
}

begin_tally:
    lda #MODE_TALLY
    sta mode
    lda #0
    sta SPENA
    sta $d418                   // Stop Gravity after its last beat
    sta cueFrames
    sta cueFrames+1
    sta BallCount
    jsr clear_playfield
    jmp draw_results

clear_playfield:
    ldx #23
!clear:
    lda #32
    .for (var row = 1; row <= 23; row++) {
        sta SCREENRAM+40*row+1,x
    }
    dex
    bpl !clear-
    rts

draw_results:
    result_line(5, 6, resultsHeading, 14, 7)
    result_line(9, 6, rawLabel, 5, 15)
    result_line(15, 6, finalLabel, 5, 1)
    ldx difficulty
    lda modifierOffsets,x
    tay
    ldx #0
!modifier:
    lda modifiers,y
    sta SCREENRAM+40*12+6,x
    lda #3
    sta COLORRAM+40*12+6,x
    iny
    inx
    cpx #14
    bne !modifier-

    jsr gameUpdateScore
    result_line(9, 14, SCREENRAM+40*HUDRow+HUDScoreStart, 6, 15)
    jsr adjust_score
    // Dropping the low BCD byte divides by 100. Add one so that the
    // step is nonzero even for small scores.
    sed
    sec
    lda finalScore+1
    adc #0
    sta tallyStep
    lda finalScore+2
    adc #0
    sta tallyStep+1
    lda #0
    adc #0
    sta tallyStep+2
    cld
    lda #0
    sta wHudScore
    sta wHudScore+1
    sta wHudScore+2
    jmp draw_tally
modifierOffsets: .byte 0,14,28

result_tick:
    lda mode
    cmp #MODE_TALLY
    bne !cue+
    jmp count_points
!cue:
    lda cueFrames
    ora cueFrames+1
    beq !check+
    jsr Score.play
    lda cueFrames
    bne !+
    dec cueFrames+1
!:
    dec cueFrames
    lda cueFrames
    ora cueFrames+1
    bne !check+
    sta $d418
!check:
    lda mode
    cmp #MODE_NAME
    bne !hold+
    jmp name_tick
!hold:
    dec textTimer              // Both result holds are 150 frames
    bne !done+
    cmp #MODE_CONFIRMED
    beq !intro+
    lda entryRank
    cmp #NoPlace
    beq !intro+
    jmp begin_name
!intro:
    jmp start_intro_sequence
!done:
    rts

adjust_score:
    lda difficulty
    cmp #EASY
    beq !half+
    cmp #HARD
    beq !double+
    .for (var i=0; i<3; i++) {
        lda wHudScore+i
        sta finalScore+i
    }
    rts
!half:
    // Shift across all six digits. Each carried bit has weight five
    // in the next decimal digit instead of eight, so subtract three.
    clc
    ldx #2
!pair:
    lda wHudScore,x
    ror
    php
    bpl !low+
    sec
    sbc #$30
!low:
    sta finalScore,x
    and #8
    beq !next+
    lda finalScore,x
    sec
    sbc #3
    sta finalScore,x
!next:
    plp
    dex
    bpl !pair-
    rts
!double:
    sed
    clc
    .for (var i=0; i<3; i++) {
        lda wHudScore+i
        adc wHudScore+i
        sta finalScore+i
    }
    cld
    bcc !done+
    lda #$99
    sta finalScore
    sta finalScore+1
    sta finalScore+2
!done:
    rts

count_points:
    sed
    clc
    .for (var i=0; i<3; i++) {
        lda wHudScore+i
        adc tallyStep+i
        sta wHudScore+i
    }
    cld
    bcs !finished+             // Last step crossed 999,999
    .for (var i=2; i>=0; i--) {
        lda wHudScore+i
        cmp finalScore+i
        bcc draw_tally
        bne !finished+
    }
    jmp !finished+
draw_tally:
    jsr gameUpdateScore
    result_line(15, 14, SCREENRAM+40*HUDRow+HUDScoreStart, 6, 1)
    rts
!finished:
    .for (var i=0; i<3; i++) {
        lda finalScore+i
        sta wHudScore+i
    }
    jsr draw_tally
    lda #MODE_RESULT
    sta mode
    set_text_timer(TEXT_TIMER)
    jsr rank_score
    jsr gameUpdateHighScore
    lda entryRank
    bne !done+
    result_line(19, 8, high_score_text, 9, 7)
    lda #<HIGH_SCORE_FRAMES
    sta cueFrames
    lda #>HIGH_SCORE_FRAMES
    sta cueFrames+1
    lda #MUSIC_HIGH_SCORE
    jmp Score.init
!done:
    rts
