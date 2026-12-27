#importonce

#import "libMath.asm"

// Packed BCD, with an extra digit for doubled final scores.
wHudScore:      .byte 0,0,0
wHudHiScore:    .byte 0,0,0
wHudLives:      .word 0
wHudBricks:     .word 0
wHudDebug:     .word 0
// Award an extra life for each 50 points
wHudNextExtraLife: .word 50

.const HUDScoreIncrease = 1
.const HUDExtraLifeStep = $0050

// Keep the raw four-digit score from rolling over before the tally.
gameIncreaseScore:
    lda wHudScore
    cmp #$99
    bne !add+
    lda wHudScore+1
    cmp #$99
    beq !done+
!add:
    sed
    LIBMATH_ADD16BIT_AVA(wHudScore, HUDScoreIncrease, wHudScore)
    cld
!done:
    rts

gameResetExtraLifeThreshold:
    sed
    lda wHudScore
    clc
    adc #<HUDExtraLifeStep
    sta wHudNextExtraLife
    lda wHudScore+1
    adc #>HUDExtraLifeStep
    sta wHudNextExtraLife+1
    cld
rts

gameCheckExtraLife:
    cld
    lda wHudScore+1
    cmp wHudNextExtraLife+1
    bcc gceNoLife
    bne gceGrantLife
    lda wHudScore
    cmp wHudNextExtraLife
    bcc gceNoLife
gceGrantLife:
    sed
    LIBMATH_ADD16BIT_AVA(wHudNextExtraLife, HUDExtraLifeStep, wHudNextExtraLife)
    cld
    sec
    rts
gceNoLife:
    clc
    rts

gameDecreaseLives:
    sed // Set decimal mode
    LIBMATH_SUB16BIT_AVA(wHudLives, 1, wHudLives)
    cld // Clear decimal mode
    rts

gameIncreaseLives:
    sed // Set decimal mode
    LIBMATH_ADD16BIT_AVA(wHudLives, 1, wHudLives)
    cld // Clear decimal mode
    rts
