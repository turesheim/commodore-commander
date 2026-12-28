#importonce

// Two 16-frame sweeps. Each glint starts at a different point
// in the cycle, rising one pixel per tick from the visible paddle surface.
sparkleTicks: .byte 0
sparkleColour: .byte 0
sparkleX: .byte -8,0,8,16, -6,6,18,30
sparklePhase: .byte 0,8,4,12
// Indexed by the remaining ticks modulo 16, counting down.
sparkleFrame: .byte 6,6,6,5,5,4,4,3,3,2,2,1,1,0,0,0

start_sparkles:
    sta sparkleColour
    lda #32
    sta sparkleTicks
    rts

// publish_blasts has already claimed sprites 4-7 for this frame, or
// switched them off. Pause the twinkles until all four are available.
publish_sparkles:
    lda sparkleTicks
    beq !done+
    lda SPENA
    and #$f0
    bne !done+
    dec sparkleTicks
    lda #$0e                     // Hires stars, multicolour balls
    sta SPMC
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
    clc
    adc sparklePhase,x
    and #15
    pha
    clc
    adc #PaddleSpriteY+18-10-17
    sta SP0Y+8,y
    pla
    tay
    lda sparkleFrame,y
    clc
    adc #sparkleStart/64
    sta SPRITE0PTR+4,x
    cmp #sparkleStart/64+3
    beq !white+
    lda sparkleColour
    bne !colour+
!white:
    lda #1
!colour:
    sta SP0COL+4,x
    dex
    bpl !star-
    lda SPENA
    ora #$f0
    sta SPENA
!done:
    rts
