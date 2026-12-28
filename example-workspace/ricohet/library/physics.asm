#importonce

previousPaddleX: .byte 0
paddleSpin:      .byte 0

// Two sixteenths of horizontal velocity per pixel of paddle motion,
// capped at one pixel/frame. Compare unsigned positions before subtracting.
measure_paddle_motion:
    lda mode
    cmp #MODE_GAME
    bne stationary_paddle
    lda SpriteMem
    sec
    sbc previousPaddleX
    bcc moving_left
    cmp #8
    bcc spin_ready
    lda #8
    bne spin_ready
moving_left:
    cmp #$f8
    bcs spin_ready
    lda #$f8
spin_ready:
    asl
    sta paddleSpin
    rts
stationary_paddle:
    lda #0
    sta paddleSpin
    rts

// The paddle has already moved for this frame. Sample the ball where it
// crosses the surface, before a diagonal step can carry it past an edge.
// X indexes the ball throughout. Both distances are at most seven pixels.
paddle_impact_x:
    lda SpriteMem+yl,x
    cmp #TopOfPaddle
    bne !crossing+
    lda SpriteMem+xl,x
    rts
!crossing:
    sec
    sbc prevY,x
    sta temp                 // vertical travel, strictly positive
    lda SpriteMem+xl,x
    sec
    sbc prevX,x
    bpl !magnitude+
    eor #$ff
    clc
    adc #1
!magnitude:
    sta temp1
    lda #TopOfPaddle
    sec
    sbc prevY,x
    tay
    beq !start+
    lda #0
    clc
!multiply:
    adc temp1
    dey
    bne !multiply-
    // Advance from the last X by |dx| * distance to contact / dy.
    // Y is zero after the multiply. Count whole pixels to contact.
    cmp temp
    bcc !start+
!divide:
    sbc temp
    iny
    cmp temp
    bcs !divide-
    lda SpriteMem+xl,x
    cmp prevX,x
    tya
    bcs !right+
    eor #$ff
    sec                         // add one's complement plus one
    adc prevX,x
    rts
!right:
    clc
    adc prevX,x
    rts
!start:
    lda prevX,x
    rts

// Symmetric angles for both paddle sizes. Flatten the outermost contacts
// so grazing an edge and moving the paddle never exceed the speed cap.
reboundSpeeds:
    .byte 0,4,8,12,16,20,24,28,32,36,40,44,48,52,56,60,64,66,68,70,72,74,76,78,80,80,80,80,80,80,80
paddle_rebound:
    jsr get_xl
    clc
    adc #BallCenterOffset
    sec
    sbc SpriteMem
    sec
    sbc paddleCenterCurrent
    bpl positive_hit
    eor #$ff
    tax
    lda reboundSpeeds+1,x
    eor #$ff
    clc
    adc #1
    jmp add_spin
positive_hit:
    tax
    lda reboundSpeeds,x
add_spin:
    clc
    adc paddleSpin
    jmp store_xv

// A seven-pixel step crosses at most one 16x8 tile boundary per axis.
// Probe the newly entered strips against the old perpendicular span first.
// A diagonal corner or two simultaneous faces reflect both components.
// Only one brick can be scored per ball per frame.
edgeX: .byte 0
edgeY: .byte 0
faceX: .byte 0
faceY: .byte 0
crossed: .byte 0

// Express the leading edge relative to the old position for get_brick_at_xy.
// The tile-aligned contact position prevents early bounces on fast steps.
.macro swept_axis(axis, prior, origin, base, offset, extent, tile, edge, face, flag) {
    lda prior,x
    sec
    sbc #origin
    sta base
    lda SpriteMem+axis,x
    sec
    sbc prior,x
    beq !done+
    bmi !negative+
    ldy #offset+extent-1
    bne !edge+
!negative:
    ldy #offset
!edge:
    sty edge
    clc
    adc edge
    sta edge
    clc
    adc base
    sta temp
    tya
    clc
    adc base
    eor temp
    and #(256-tile)
    beq !done+
    lda crossed
    ora #flag
    sta crossed
    lda temp
    and #(256-tile)
    cpy #offset
    beq !far+
    clc
    adc #origin-offset-extent
    jmp !store+
!far:
    clc
    adc #origin-offset+tile
!store:
    sta face
!done:
}

swept_brick:
    ldx SpriteIndex
    lda spriteOffsets,x
    tax
    lda SpriteMem+f,x
    and #BallFlagPaddleMagnet
    beq !+
    lda #0                      // Pass through bricks, pads and pickups untouched
    rts
!:
    lda #0
    sta crossed
    swept_axis(xl, prevX, VIS_SCREEN_LEFT, ZeroPage10, BallOffset, BallWidth, 16, edgeX, faceX, BrickCollisionAxisHorizontal)
    swept_axis(yl, prevY, VIS_SCREEN_TOP, ZeroPage11, BallTop, BallHeight, 8, edgeY, faceY, BrickCollisionAxisVertical)
probe_strips:
    lda crossed
    beq no_new_brick
    and #BrickCollisionAxisHorizontal
    beq probe_y
    sta brickCollisionAxis
    .for (var i=0; i<3; i++) {
        lda edgeX
        ldx #List().add(BallTop+BallHeight/2, BallTop, BallTop+BallHeight-1).get(i)
        jsr get_brick_at_xy
        cmp #$80
        bcs hit_x
    }
probe_y:
    lda crossed
    and #BrickCollisionAxisVertical
    beq no_new_brick
    sta brickCollisionAxis
    jsr probe_y_strip
    cmp #$80
    bcs brick_found
    lda crossed
    cmp #BrickCollisionAxisHorizontal | BrickCollisionAxisVertical
    bne no_new_brick
    sta brickCollisionAxis
    lda edgeX
    ldx edgeY
    jmp get_brick_at_xy
no_new_brick:
    lda #0
brick_found:
    rts

// Preserve the first brick address while checking the other leading edge.
hit_x:
    ldx crossed
    cpx #BrickCollisionAxisHorizontal
    beq brick_found
    pha
    tya
    pha
    lda ZeroPage_PtrLo
    pha
    lda ZeroPage_PtrHi
    pha
    jsr probe_y_strip
    cmp #$80
    bcc !+
    lda crossed
    sta brickCollisionAxis
!:
    pla
    sta ZeroPage_PtrHi
    pla
    sta ZeroPage_PtrLo
    pla
    tay
    pla
    rts

probe_y_strip:
    .for (var i=0; i<3; i++) {
        lda #List().add(BallCenterOffset, BallOffset, BallOffset+BallWidth-1).get(i)
        ldx edgeY
        jsr get_brick_at_xy
        cmp #$80
        bcs brick_found
    }
    rts

check_ball_collisions:
    lda BallCount
    cmp #2
    bcc !done+
    ldx #spritelen
    ldy #2*spritelen
    jsr collide_pair
    lda BallCount
    cmp #3
    bcc !done+
    ldx #spritelen
    ldy #3*spritelen
    jsr collide_pair
    ldx #2*spritelen
    ldy #3*spritelen
    jsr collide_pair
!done:
    rts

// Order the pair along the contact normal using the pre-step coordinates.
// Keep tangential motion. Swap normal speeds only on approach, comparing
// signed bytes by biasing them to unsigned values.
.macro resolve_pair(axis, velocity, fraction, prior, extent, low) {
    lda prior,x
    cmp prior,y
    bcc !ordered+
    bne !swap+
    lda SpriteMem+axis,x
    cmp SpriteMem+axis,y
    bcc !ordered+
!swap:
    stx temp
    tya
    tax
    ldy temp
!ordered:
    lda SpriteMem+velocity,y
    eor #$80
    sta temp
    lda SpriteMem+velocity,x
    eor #$80
    cmp temp
    bcc !separate+
    beq !separate+
    swap_velocity(velocity)
!separate:
    // Roll back only the normal coordinate. This avoids pushing a ball
    // through a neighbouring brick or a third ball in a tight row.
    lda prior,y
    sec
    sbc prior,x
    cmp #extent
    bcc !embedded+
    lda prior,x
    sta SpriteMem+axis,x
    lda prior,y
    sta SpriteMem+axis,y
    jmp !clear+
!embedded:
    lda SpriteMem+axis,y
    sec
    sbc #extent
    cmp #low
    bcs !+
    lda #low
!:
    sta SpriteMem+axis,x
    clc
    adc #extent
    sta SpriteMem+axis,y
!clear:
    lda #0
    sta fraction,x
    sta fraction,y
    rts
}

collide_pair:
    lda SpriteMem+f,x
    ora SpriteMem+f,y
    and #BallFlagPaddleMagnet | 2
    bne !miss+
    axis_distance(xl, BallCollisionThresholdX)
    bcs !miss+
    axis_distance(yl, BallCollisionThresholdY)
    bcs !miss+
    axis_distance(prevX-SpriteMem, BallCollisionThresholdX)
    bcs horizontal_pair
    axis_distance(prevY-SpriteMem, BallCollisionThresholdY)
    bcs !vertical+
    // Already overlapping (for example two power-ups at the same spawn).
    lda SpriteMem+xl,x
    cmp SpriteMem+xl,y
    bne horizontal_pair
!vertical:
    jmp vertical_pair
!miss:
    rts
horizontal_pair:
    resolve_pair(xl, xv, fracX, prevX, BallCollisionThresholdX, ScreenLeftEdge)
vertical_pair:
    resolve_pair(yl, yv, fracY, prevY, BallCollisionThresholdY, ScreenTopEdge)
