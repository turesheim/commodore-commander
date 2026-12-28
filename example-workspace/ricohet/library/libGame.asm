#importonce

#import "libMath.asm"

// Six decimal digits in little-endian packed BCD.
wHudScore:      .byte 0,0,0
wHudLives:      .word 0
wHudBricks:     .word 0
wHudDebug:     .word 0
// Award an extra life for each 50 points
wHudNextExtraLife: .byte $50,0,0

.const HUDExtraLifeStep = $0050

gameIncreaseScore:
    sed
    LIBMATH_ADD16BIT_AVA(wHudScore, 1, wHudScore)
    lda wHudScore+2
    adc #0
    sta wHudScore+2
    cld
    bcc !done+
    lda #$99
    sta wHudScore
    sta wHudScore+1
    sta wHudScore+2
!done:
    rts

gameResetExtraLifeThreshold:
    lda #HUDExtraLifeStep
    sta wHudNextExtraLife
    lda #0
    sta wHudNextExtraLife+1
    sta wHudNextExtraLife+2
    rts

gameCheckExtraLife:
    .for (var i=2; i>=0; i--) {
        lda wHudScore+i
        cmp wHudNextExtraLife+i
        bcc !none+
        bne !grant+
    }
!grant:
    sed
    LIBMATH_ADD16BIT_AVA(wHudNextExtraLife, HUDExtraLifeStep, wHudNextExtraLife)
    lda wHudNextExtraLife+2
    adc #0
    cld
    bcc !store+
    lda #$ff                    // No reachable threshold beyond 999,950
!store:
    sta wHudNextExtraLife+2
    sec
!none:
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
