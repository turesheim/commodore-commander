#importonce

// One history per ball. Zero means inactive, otherwise one plus the
// number of previous positions. Match the eight-byte SpriteMem stride.
trailCount: .fill MaxBallCount, 0
trailXY: .fill MaxBallCount*spritelen, 0
trailFrames: .byte trailStart/64, trailStart/64+1, trailStart/64+2, trailStart/64+2
trailColours: .byte 7,8,8,2
trailMasks: .byte 0,$10,$30,$70,$f0
trailSlots: .byte 0
trailDepth: .byte 0
trailIndex: .byte 0

reset_trails:
    lda #0
    .for (var i=0; i<MaxBallCount; i++) sta trailCount+i
    rts

start_trail:
    ldx SpriteIndex
    lda #1
    sta trailCount-1,x
    rts

trail_ball_lost:
    ldx SpriteIndex
    lda #0
    sta trailCount-1,x
    // Only gameplay compacts the highest ball into the vacated slot.
    lda mode
    cmp #MODE_INTRO
    beq !done+
    ldy BallCount
    lda trailCount-1,y
    beq !done+
    sta trailCount-1,x
    lda #0
    sta trailCount-1,y
    lda spriteOffsets,y
    tay
    lda spriteOffsets,x
    tax
    .for (var i=0; i<8; i++) {
        lda trailXY-spritelen+i,y
        sta trailXY-spritelen+i,x
    }
!done:
    rts

publish_trail:
    lda trailCount
    ora trailCount+1
    ora trailCount+2
    beq !done-
    ldx #MaxBallCount
!check:
    lda trailCount-1,x
    beq !next+
    ldy spriteOffsets,x
    lda SpriteMem+yv,y
    bpl !stop+
    lda SpriteMem+yl,y
    cmp #TopOfPaddle-64
    bcc !stop+
    // Retract one segment per eight pixels over the final 24 pixels.
    sbc #TopOfPaddle-64
    lsr
    lsr
    lsr
    clc
    adc #2
    cmp trailCount-1,x
    bcs !next+
    bcc !set+
!stop:
    lda #0
!set:
    sta trailCount-1,x
!next:
    dex
    bne !check-
    lda SPENA
    and #$f0
    bne sample_trails          // Keep tracking during explosions and glints.
    sta trailSlots
    sta trailDepth
    // Give every active ball a flame before allocating flares and embers.
!layer:
    ldx #1
!ball:
    lda trailDepth
    clc
    adc #1
    cmp trailCount-1,x
    bcs !next+
    stx trailIndex
    ldx trailSlots
    ldy trailDepth
    lda trailFrames,y
    sta SPRITE0PTR+4,x
    lda trailColours,y
    sta SP0COL+4,x
    txa
    asl
    tay
    ldx trailIndex
    lda trailDepth
    asl
    adc spriteOffsets,x
    tax
    lda trailXY-spritelen,x
    sta SP0X+8,y
    lda trailXY-spritelen+1,x
    sta SP0Y+8,y
    ldx trailIndex
    inc trailSlots
    lda trailSlots
    cmp #4
    beq !enable+
!next:
    inx
    cpx #MaxBallCount+1
    bne !ball-
    inc trailDepth
    lda trailDepth
    cmp #4
    bne !layer-
!enable:
    ldx trailSlots
    beq sample_trails
    lda #$fe
    sta SPMC
    lda trailMasks,x
    ora SPENA
    sta SPENA

sample_trails:
    ldy #MaxBallCount
!sample:
    lda trailCount-1,y
    beq !next+
    cmp #5
    bcs !full+
    adc #1
    sta trailCount-1,y
!full:
    ldx spriteOffsets,y
    .for (var i=5; i>=0; i--) {
        lda trailXY-spritelen+i,x
        sta trailXY-spritelen+i+2,x
    }
    lda SpriteMem+xl,x
    sta trailXY-spritelen,x
    lda SpriteMem+yl,x
    sta trailXY-spritelen+1,x
!next:
    dey
    bne !sample-
    rts
