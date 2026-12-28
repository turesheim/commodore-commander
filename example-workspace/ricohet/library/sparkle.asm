#importonce

// Two 16-frame sweeps, with each glint rising one pixel per tick.
sparkleTicks: .byte 0
sparkleColour: .byte 0
scoreSparkleTicks: .byte 0
livesSparkleTicks: .byte 0
sparkleX: .byte -8,0,8,16, -6,6,18,30
// Centre sprite slots 4–7 on digits 2–5 in both six-digit displays.
.function score_glint_x(column, slot) {
    .return VIS_SCREEN_LEFT + 8*(column+1+slot) + 4 - 12
}
scoreGlintX:
    .fill 4, <score_glint_x(HUDScoreStart, i)
sparklePhase: .byte 0,8,4,12
// Indexed by the remaining ticks modulo 16, counting down.
sparkleFrame: .byte 6,6,6,5,5,4,4,3,3,2,2,1,1,0,0,0
glintY: .byte 0
glintColour: .byte 0

start_sparkles:
    sta sparkleColour
    lda #SparkleDuration
    sta sparkleTicks
    rts

// The HUD is beyond X=255. Only sprites 4-7 need the high X bit, and only for
// frames when Dynamite leaves them free. Pause the paddle effect meanwhile.
publish_hud_sparkles:
    lda scoreSparkleTicks
    ora livesSparkleTicks
    beq !done+
    lda SPENA
    and #$f0
    bne !done+
    lda MSIGX
    ora #$f0
    sta MSIGX
    ldx #3
!star:
    txa
    asl
    tay
    lda scoreSparkleTicks
    beq !life+
    lda livesSparkleTicks
    beq !score+
    // Both awards on screen: alternate slots so each gets two glints.
    txa
    and #1
    bne !life+
!score:
    lda scoreGlintX,x
    sta SP0X+8,y
    lda #VIS_SCREEN_TOP+8*HUDRow+8-10-15
    sta glintY
    lda #7
    sta glintColour
    lda scoreSparkleTicks
    bne !draw+
!life:
    tya
    asl
    clc
    adc #<(VIS_SCREEN_LEFT+8*HUDLivesStart+14-12)
    sta SP0X+8,y
    lda #VIS_SCREEN_TOP+8*(HUDRow+4)+8-10-15
    sta glintY
    lda #13
    sta glintColour
    lda livesSparkleTicks
!draw:
    jsr draw_glint
    dex
    bpl !star-
    lda scoreSparkleTicks
    beq !+
    dec scoreSparkleTicks
!:
    lda livesSparkleTicks
    beq enable_sparkles
    dec livesSparkleTicks
    jmp enable_sparkles
!done:
    rts

// Publish paddle glints after sampling the controller for this frame.
publish_sparkles:
    lda sparkleTicks
    beq !done+
    lda SPENA
    and #$f0
    bne !done+
    lda #PaddleSpriteY+18-10-17
    sta glintY
    lda sparkleColour
    sta glintColour
    ldx #3
!star:
    txa
    asl
    tay
    lda paddleStateFlags
    and #PaddleStateWide
    beq !normal+
    lda sparkleX+4,x
    jmp !position+
!normal:
    lda sparkleX,x
!position:
    clc
    adc SpriteMem
    sta SP0X+8,y
    lda sparkleTicks
    jsr draw_glint
    dex
    bpl !star-
    dec sparkleTicks
enable_sparkles:
    lda #$0e                     // Hires stars, multicolour balls
    sta SPMC
    lda SPENA
    ora #$f0
    sta SPENA
!done:
    rts

// A = remaining ticks, X = sprite slot relative to 4, Y = twice X.
draw_glint:
    sec
    sbc #1
    clc
    adc sparklePhase,x
    and #15
    pha
    clc
    adc glintY
    sta SP0Y+8,y
    pla
    tay
    lda sparkleFrame,y
    clc
    adc #sparkleStart/64
    sta SPRITE0PTR+4,x
    cmp #sparkleStart/64+3
    beq !white+
    lda glintColour
    bne !colour+
!white:
    lda #1
!colour:
    sta SP0COL+4,x
    rts
