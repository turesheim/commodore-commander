#importonce

#import "libMath.asm"

wHudScore:      .word 0
newHighScore:   .byte 0
wHudHiScore:    .word 0
wHudLives:      .word 0
wHudBricks:     .word 0
wHudDebug:     .word 0
// Award an extra life for each 50 points
wHudNextExtraLife: .word 50

.const HUDScoreIncrease = 1
.const HUDExtraLifeStep = $0050

/*
    Swich the CPU decimal mode and increase the score.
*/
gameIncreaseScore:
    sed // Set decimal mode
    LIBMATH_ADD16BIT_AVA(wHudScore, HUDScoreIncrease, wHudScore)
    cld // Clear decimal mode

    // A tie does not earn the record fanfare.
    lda wHudScore+1
    cmp wHudHiScore+1
    bcc gHCNotHi
    bne record_score
    lda wHudScore
    cmp wHudHiScore
    bcc gHCNotHi
    beq gHCNotHi
record_score:
    lda #1
    sta newHighScore
    lda wHudScore
    sta wHudHiScore
    lda wHudScore+1
    sta wHudHiScore+1
gHCNotHi:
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
