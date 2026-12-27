#importonce

// Consume raw BCD points in groups of two on Easy. Hard awards two
// points per group. Never feed adjusted points back into extra lives.
pointsLeft: .word 0
pointsSpent: .byte 2,1,1
pointsEarned: .byte 1,1,2
tallyBatch: .byte 0
newHighScore: .byte 0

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
    lda #$c0                    // Keep the two sidebar logo sprites
    sta SPENA
    lda #0
    sta $d418                   // Stop Gravity after its last beat
    sta newHighScore
    sta BallCount
    ldx #23
!clear:
    lda #32
    .for (var row = 1; row <= 23; row++) {
        sta SCREENRAM+40*row+1,x
    }
    dex
    bpl !clear-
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
    result_line(9, 16, SCREENRAM+40*HUDRow+HUDScoreColumn0, 4, 15)
    lda wHudScore
    sta pointsLeft
    lda wHudScore+1
    sta pointsLeft+1
    // Batch larger totals to keep the count-up to a few seconds.
    lsr
    clc
    adc #1
    sta tallyBatch
    lda #0
    sta wHudScore
    sta wHudScore+1
    sta wHudScore+2
    jmp draw_tally
modifierOffsets: .byte 0,14,28

result_tick:
    lda mode
    cmp #MODE_TALLY
    beq count_points
    lda newHighScore
    beq !hold+
    jsr Score.play
!hold:
    lda textTimer
    bne !+
    dec textTimer+1
!:
    dec textTimer
    lda textTimer
    ora textTimer+1
    beq !intro+
    rts
!intro:
    jmp start_intro_sequence

count_points:
    ldx difficulty
    ldy tallyBatch
    sed
!point:
    sec
    lda pointsLeft
    sbc pointsSpent,x
    pha
    lda pointsLeft+1
    sbc #0
    bcc !finished+
    sta pointsLeft+1
    pla
    sta pointsLeft
    clc
    lda wHudScore
    adc pointsEarned,x
    sta wHudScore
    lda wHudScore+1
    adc #0
    sta wHudScore+1
    bcc !next+
    inc wHudScore+2
!next:
    dey
    bne !point-
    cld
draw_tally:
    jsr gameUpdateScore
    result_line(15, 16, SCREENRAM+40*HUDRow+HUDScoreColumn0, 4, 1)
    lda wHudScore+2
    beq !+
    ora #$30
    sta SCREENRAM+40*15+15
    lda #1
    sta COLORRAM+40*15+15
!:
    rts
!finished:
    pla
    cld
    jsr draw_tally
    lda #MODE_RESULT
    sta mode
    set_text_timer(TEXT_TIMER)
    ldx #2
!compare:
    lda wHudScore,x
    cmp wHudHiScore,x
    bcc !done+
    bne !record+
    dex
    bpl !compare-
!done:
    rts
!record:
    ldx #2
!copy:
    lda wHudScore,x
    sta wHudHiScore,x
    dex
    bpl !copy-
    jsr gameUpdateHighScore
    result_line(19, 8, high_score_text, 9, 7)
    inc newHighScore
    set_text_timer(HIGH_SCORE_FRAMES)
    lda #MUSIC_HIGH_SCORE
    jmp Score.init
