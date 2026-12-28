#importonce

// The most recent powered return owns the four spare sprites. Sample the
// actual path so spin, wall rebounds and difficulty all affect the trail.
trailBall: .byte 0
trailCount: .byte 0
trailXY: .fill 8, 0
trailFrames: .byte trailStart/64, trailStart/64+1, trailStart/64+2, trailStart/64+2
trailColours: .byte 7,8,8,2
trailMasks: .byte 0,$10,$30,$70,$f0

start_trail:
    lda SpriteIndex
    sta trailBall
    lda #0
    sta trailCount
    rts

trail_ball_lost:
    lda trailBall
    cmp SpriteIndex
    beq stop_trail
    // Gameplay moves the highest remaining ball into the vacated slot.
    cmp BallCount
    bne !done+
    lda mode
    cmp #MODE_INTRO
    beq !done+
    lda SpriteIndex
    sta trailBall
!done:
    rts
stop_trail:
    lda #0
    sta trailBall
    rts

publish_trail:
    ldx trailBall
    beq !done-
    lda spriteOffsets,x
    tax
    lda SpriteMem+yv,x
    bpl stop_trail
    lda SpriteMem+yl,x
    cmp #TopOfPaddle-64
    bcc stop_trail
    // Retract one segment per eight pixels over the final 24 pixels.
    sbc #TopOfPaddle-64
    lsr
    lsr
    lsr
    tay
    iny
    cpy trailCount
    bcc !limit+
    ldy trailCount
!limit:
    lda SPENA
    and #$f0
    bne !sample+               // Keep tracking during explosions and glints.
    cpy #0
    beq !sample+
    lda #$fe
    sta SPMC
    lda trailMasks,y
    ora SPENA
    sta SPENA
    dey
!draw:
    lda trailFrames,y
    sta SPRITE0PTR+4,y
    lda trailColours,y
    sta SP0COL+4,y
    tya
    asl
    tax
    lda trailXY,x
    sta SP0X+8,x
    lda trailXY+1,x
    sta SP0Y+8,x
    dey
    bpl !draw-
    ldx trailBall
    lda spriteOffsets,x
    tax
!sample:
    .for (var i=5; i>=0; i--) {
        lda trailXY+i
        sta trailXY+i+2
    }
    lda SpriteMem+xl,x
    sta trailXY
    lda SpriteMem+yl,x
    sta trailXY+1
    lda trailCount
    cmp #4
    bcs !done+
    inc trailCount
!done:
    rts
