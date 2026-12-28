/*
    Sprite handling library

    Copyright (c) 2020-2025 Itema AS

    Written by:
    - Øystein Steimler, ofs@itema.no
    - Torkild U. Resheim, tur@itema.no
*/

#importonce
.const ScreenTopEdge    = 47
.const ScreenBottomEdge = 243
.const ScreenRightEdge  = 213
.const ScreenLeftEdge   = 20

#import "libSpriteData.asm"
#import "libScreen.asm"
#import "libMath.asm"
#import "libGame.asm"

SetTable:
    .byte %00000001
    .byte %00000010
    .byte %00000100
    .byte %00001000
    .byte %00010000
    .byte %00100000
    .byte %01000000
    .byte %10000000

ClearTable:
    .byte %11111110
    .byte %11111101
    .byte %11111011
    .byte %11110111
    .byte %11101111
    .byte %11011111
    .byte %10111111
    .byte %01111111

BallSpriteMask:
    .byte %00000001
    .byte %00000010
    .byte %00000100
    .byte %00001000

/*
    Screen memory lookup tables. Each corresponds to the address of the first
    colum in each row.
*/
ScreenMemLowByte:
    .byte $00,$28,$50,$78,$a0,$c8,$f0,$18
    .byte $40,$68,$90,$b8,$e0,$08,$30,$58
    .byte $80,$A8,$D0,$f8,$20,$48,$70,$98
    .byte $c0
ScreenMemHighByte:
    .byte $04,$04,$04,$04,$04,$04,$04,$05
    .byte $05,$05,$05,$05,$05,$06,$06,$06
    .byte $06,$06,$06,$06,$07,$07,$07,$07
    .byte $07

.const Gravity          = 2
.const VelocityLoss     = 4     // Speed lost on a wall or paddle bounce
.const MaxBallCount     = 3     // The maximum number of balls in the playing area
.const VelocityGainFromHit = 16 // Extra velocity gained from hitting the ball
.const ExtraBallStartX  = ScreenLeftEdge + BallOffset
.const ExtraBallStartY  = ScreenTopEdge + BallOffset
.const ExtraBallStartXV = $20
.const ExtraBallStartYV = $00
.const MagnetPull = 3*16       // Initial sideways pull in sixteenths
.const BallFlagPaddleMagnet = %00000100
/*
    Adjust these values for the sensitivity when detecting whether or not the
    balls have collided. Smaller value means balls will practically overlap.
*/
.const BallCollisionThresholdX = BallWidth  // Max horizontal distance for collision
.const BallCollisionThresholdY = BallHeight  // Max vertical distance for collision

.const PaddleStateWide         = %00000001

paddleStateFlags:
    .byte %00000000
paddleWidthCurrent:
    .byte PaddleWidthNormal
paddleRightBoundCurrent:
    .byte PaddleRightBoundsNormal
paddleReachLeftCurrent:
    .byte PaddleReachLeftNormal
paddleReachRightCurrent:
    .byte PaddleReachRightNormal
paddleCenterCurrent:
    .byte PaddleCenterNormal

paddle_update_geometry:
    // Keep the collision box and the VIC sprite centred on the same pixel.
    lda SpriteMem
    clc
    adc paddleCenterCurrent
    pha
    lda paddleStateFlags
    and #PaddleStateWide
    bne paddle_apply_wide

paddle_apply_normal:
    lda #PaddleWidthNormal
    sta paddleWidthCurrent
    lda #PaddleRightBoundsNormal
    sta paddleRightBoundCurrent
    lda #PaddleReachLeftNormal
    sta paddleReachLeftCurrent
    lda #PaddleReachRightNormal
    sta paddleReachRightCurrent
    lda #PaddleCenterNormal
    sta paddleCenterCurrent
    lda #paddleSpriteData/64
    sta SPRITE0PTR
    jmp paddle_recentre

paddle_apply_wide:
    lda #PaddleWidthWide
    sta paddleWidthCurrent
    lda #PaddleRightBoundsWide
    sta paddleRightBoundCurrent
    lda #PaddleReachLeftWide
    sta paddleReachLeftCurrent
    lda #PaddleReachRightWide
    sta paddleReachRightCurrent
    lda #PaddleCenterWide
    sta paddleCenterCurrent
    lda #widePaddleSpriteData/64
    sta SPRITE0PTR
paddle_recentre:
    pla
    sec
    sbc paddleCenterCurrent
    jsr handle_paddle_bounds
    sta SP0X
    rts

paddle_enable_wide:
    lda #7                      // Gold
    jsr start_sparkles
    lda paddleStateFlags
    and #PaddleStateWide
    bne paddle_enable_wide_no_change
    jsr paddle_enable_wide_silent
    jsr sfx_play_paddle_grow
    rts

paddle_enable_wide_no_change:
    jsr paddle_update_geometry
    rts

paddle_enable_wide_silent:
    lda paddleStateFlags
    ora #PaddleStateWide
    sta paddleStateFlags
    jsr paddle_update_geometry
    rts

paddle_disable_wide:
    lda paddleStateFlags
    and #PaddleStateWide
    beq paddle_disable_wide_no_change
    jsr paddle_disable_wide_silent
    jsr sfx_play_paddle_shrink
    rts

paddle_disable_wide_no_change:
    jsr paddle_update_geometry
    rts

paddle_disable_wide_silent:
    lda paddleStateFlags
    and #%11111110
    sta paddleStateFlags
    jsr paddle_update_geometry
    rts

.const BrickCollisionAxisVertical   = %00000001
.const BrickCollisionAxisHorizontal = %00000010

fire:
    .byte $0

/*
    A helper "variable" we will need on occasion
*/
temp:
    .byte %00000000
temp1:
    .byte %00000000
temp2:
    .byte %00000000

// Use the spare half of SpriteMem for the three balls' motion history.
// X is the sprite record offset (8, 16 or 24). Reset clears both halves.
.const motionBase = MaxBallCount * spritelen
.label fracX = SpriteMem + motionBase
.label fracY = fracX + 1
.label prevX = fracX + 2
.label prevY = fracX + 3
.if ((2*MaxBallCount + 1)*spritelen > SpriteDataSize) .error "Ball motion records exceed SpriteMem"

/*
    Indicates which axis the latest brick collision touched.
*/
brickCollisionAxis:
    .byte %00000000

/*
	Used to determine whether or not to place the bat to the left or
	to the right of the ball when in input mode.
*/
demoInputToggle:
    .byte 1

ballCollisionOffset:
    .byte $00
ballCollisionOtherOffset:
    .byte $00
/*
    Indicates that the current sprite was removed during processing so the
    rest of the per-frame pipeline can be skipped.
*/
spriteRemoved:
    .byte $00

animate_ball:
    jsr get_frame               // Load the current animation frame into A
    sta temp                    // Keep current frame in temp

    jsr get_xv                  // Get horizontal velocity
    sta temp1                   // Preserve value for later
    cmp #$00
    bmi rotate_left             // Negative velocity rotates left

    // Velocity is zero or positive -- rotate right
    jsr shift_right             // step = velocity >> 4
    clc
    ror                         // Divide by two again -> velocity >> 5
    sta temp2
    lda temp
    clc
    adc temp2
    jmp continue_animation

    rotate_left:
        lda temp1
        eor #$ff                // step = abs(velocity)
        clc
        ror                     // Divide by two again -> velocity >> 5
        adc #$01
        jsr shift_right
        sta temp2
        lda temp
        sec
        sbc temp2

    continue_animation:
    bmi wrap_negative           // Handle values < 0 by adding 12 until positive
wrap_positive:
    cmp #$0c
    bcc frame_wrapped
    sec
    sbc #$0c
    jmp wrap_positive

wrap_negative:
    clc
    adc #$0c
    bmi wrap_negative
    jmp wrap_positive

frame_wrapped:
    jsr store_frame             // Store updated frame within [0,11]
    asl                         // Multiply by two to index word table
    tay
    lda SpriteIndex
    tax                         // Put the sprite number in X
    lda BallFramePtr,y          // Load sprite pointer value
    sta $07f8,x

rts

set_msb:
    ldx SpriteIndex
    lda $d010
    ora SetTable,x
    sta $d010
rts

clear_msb:
    ldx SpriteIndex
    lda $d010
    and ClearTable,x
    sta $d010
rts

////////////////////////////////////////////////////////////////////////////////

// A is a signed velocity in sixteenths. At the seven-pixel cap the
// largest possible sum is 112 + 15 = 127, even with a full remainder.
.macro integrate(position, fraction) {
    jsr scale_travel
    clc
    adc fraction,x
    tay
    and #$0f
    sta fraction,x
    tya
    eor #$80
    jsr shift_right
    adc SpriteMem + position,x
    sec
    sbc #8
    sta SpriteMem + position,x
}

// Saturate signed addition before the velocity setter clamps the magnitude.
.macro saturate_velocity() {
    bvc !done+
    bmi !positive+
    lda #$80
    bne !done+
!positive:
    lda #$7f
!done:
}

move_horizontally:
    jsr get_xv
    clc
    adc SpriteMem + xa,x
    saturate_velocity()
    jsr store_xv
    integrate(xl, fracX)
    cmp #ScreenLeftEdge
    bcs !+
    jmp left_edge
!:
    cmp #ScreenRightEdge
    bcc !+
    jmp right_edge
!:
    rts

move_vertically:
    jsr get_flags
    and #2
    beq !+
    lda #TopOfPaddle
    sta SpriteMem + yl,x
    rts
!:
    lda SpriteMem + yv,x
    clc
    adc SpriteMem + ya,x
    saturate_velocity()
    clc
    adc frameGravity
    saturate_velocity()
    jsr store_yv
    integrate(yl, fracY)
    cmp #ScreenTopEdge
    bcs !+
    lda #ScreenTopEdge
    sta SpriteMem + yl,x
    lda #0
    sta fracY,x
    jsr reverse_vertical_velocity
    sec
    sbc #VelocityLoss
    bpl !store+
    lda #0
!store:
    jmp store_yv
!:
    cmp #ScreenBottomEdge
    bcc !+
    jmp ball_lost
!:
    rts

/*
    Initialize sprite data – positions, velocity and accelleration.
    Balls that are not to be shown are placed at 0,0 to keep them out of
    the way.
*/
reset_sprite_data:
    php
    sei
    jsr reset_trails
    lda #3
    sta demoReturns
    ldx #0
@lp:
    lda BackupMem,x
    sta SpriteMem,x
    inx
    cpx #SpriteDataSize
    bne @lp
    lda BallCount
    clc
    adc #$01
    tay
    tya
    asl
    asl
    asl
    tax
    lda #$00
@zero:
    sta SpriteMem,x
    inx
    cpx #SpriteDataSize
    bne @zero
    plp
rts

ball_lost:
    jsr trail_ball_lost
    lda mode
    cmp #MODE_INTRO
    bne lost_in_game
    // A lone level ball returns to its normal drop point.
    lda BallCount
    cmp #1
    bne !+
    jsr reset_level_ball
    lda #1
    sta spriteRemoved
    rts
!:
    // Re-serve just the missed ball without interrupting the others.
    ldx SpriteIndex
    lda spriteOffsets,x
    tax
    lda #0
    sta fracX,x
    sta fracY,x
    lda BackupMem+xl,x
    sta prevX,x
    lda BackupMem+yl,x
    sta prevY,x
    ldy #spritelen
!:
    lda BackupMem,x
    sta SpriteMem,x
    inx
    dey
    bne !-
    rts

lost_in_game:
    jsr sfx_play_ball_lost

    lda #1
    sta spriteRemoved

    lda BallCount
    cmp #$02
    bcc ball_lost_primary
    jmp ball_lost_extra

ball_lost_primary:
    lda mode
    cmp #MODE_GAME
    beq !+
    jmp reset_sprite_data
!:
    jsr gameDecreaseLives
    jsr gameUpdateLives

    lda wHudLives
    ora wHudLives+1
    // We're not done yet, so continue the game
    beq !+
    jmp reset_game_not_finished
!:

    jsr reset_blasts
    lda #MODE_END
    sta mode
    LIBSCREEN_TIMED_TEXT(game_over_text)
    set_text_timer(GAME_OVER_FRAMES)
    lda #MUSIC_GAME_OVER
    jsr Score.init
reset_game_not_finished:
    jsr reset_level_ball
    // Cue the player before the next launch, unless the game just ended
    lda wHudLives
    ora wHudLives+1
    beq @skip_ready_text
    LIBSCREEN_TIMED_TEXT(get_ready_text)
@skip_ready_text:
rts

ball_lost_extra_highest:
    lda temp
    tax
    lda SPENA
    and ClearTable,x
    sta SPENA

    lda temp
    sta SpriteIndex
    jsr clear_msb
    jsr clear_sprite_slot

    dec BallCount
    lda BallCount
    sta SpriteIndex
    lda #$01
    sta spriteRemoved
rts

ball_lost_extra:
    lda SpriteIndex
    sta temp                    // Keep the index that triggered the loss

    lda BallCount
    sta temp1                   // Highest active ball index
    cmp temp
    beq ball_lost_extra_highest

    // Move the complete record, including flags, animation and subpixels.
    ldx temp1
    lda spriteOffsets,x
    tay
    ldx temp
    lda spriteOffsets,x
    tax
    .for (var i=0; i<spritelen; i++) {
        lda SpriteMem+i,y
        sta SpriteMem+i,x
    }
    lda fracX,y
    sta fracX,x
    lda fracY,y
    sta fracY,x

    // Move the MSB state from the highest ball into the new slot
    lda temp1
    tax
    lda MSIGX
    and SetTable,x
    beq ball_lost_extra_clear_dest_msb

    lda temp
    tax
    lda MSIGX
    ora SetTable,x
    sta MSIGX
    jmp ball_lost_extra_msb_done

ball_lost_extra_clear_dest_msb:
    lda temp
    tax
    lda MSIGX
    and ClearTable,x
    sta MSIGX

ball_lost_extra_msb_done:
    // Disable and clear the former highest ball slot
    lda temp1
    tax
    lda SPENA
    and ClearTable,x
    sta SPENA

    lda temp1
    sta SpriteIndex
    jsr clear_msb
    jsr clear_sprite_slot

    lda temp
    sta SpriteIndex

    dec BallCount
    lda #$02                    // Process the replacement in this same frame
    sta spriteRemoved
rts

clear_sprite_slot:
    ldx SpriteIndex
    lda spriteOffsets,x
    tax
    clc
    adc #spritelen
    sta temp2

    lda #$00

clear_sprite_slot_loop:
    sta SpriteMem,x
    inx
    cpx temp2
    bne clear_sprite_slot_loop
rts

apply_paddle_magnetism:
    jsr get_flags
    and #BallFlagPaddleMagnet | 2
    cmp #BallFlagPaddleMagnet
    bne !done+                  // A caught ball follows the paddle instead.

    // Accelerate toward the moving paddle as the ball falls. Both paddle
    // widths keep the target inside the playfield. Compare unsigned X
    // positions first, since the gap can exceed 127 pixels.
    lda SpriteMem
    clc
    adc paddleCenterCurrent
    sec
    sbc #BallCenterOffset
    sta temp1
    sec
    sbc SpriteMem+xl,x
    bcc !left+
    jsr magnet_speed
    jmp store_xv
!left:
    eor #$ff
    clc
    adc #1
    jsr magnet_speed
    eor #$ff
    clc
    adc #1
    jmp store_xv
!done:
    rts

// Follow at up to 3–6.5 pixels per frame. Within reach, close half
// the remaining gap to avoid oscillating across the paddle centre.
magnet_speed:
    cmp #2
    bcs !pull+
    lda temp1
    sta SpriteMem+xl,x
    lda #0
    sta fracX,x
    rts
!pull:
    sta temp2
    lda SpriteMem+yv,x
    bpl !falling+
    lda #0                      // Keep the base pull during recoil
!falling:
    lsr
    clc
    adc #MagnetPull
    ldy temp2
    cpy #13                     // 13 * 8 is the maximum pull
    bcs !done+
    sta temp1
    tya
    asl
    asl
    asl
    cmp temp1
    bcc !done+
    lda temp1
!done:
    rts

/*
    When the current ball is motionless, place it on top of the paddle and
    align the horizontal position with the paddle.
*/
follow_paddle:
    lda SpriteIndex
    beq follow_paddle_end       // Ignore the paddle

    jsr get_flags               // Se if the resting on paddle bit is set
    and #%00000010
    beq follow_paddle_end       // If not we don't follow the paddle

    // Center the ball based on the current paddle width
    lda SpriteMem               // Paddle X position
    clc
    adc paddleCenterCurrent
    sec
    sbc #BallCenterOffset
    jsr store_xl

    follow_paddle_end:
rts

reverse_vertical_velocity:
    jsr get_yv
    eor #$ff
    clc
    adc #$01
    jsr store_yv
rts

reverse_horizontal_velocity:
    jsr get_xv
    eor #$ff
    clc
    adc #$01
    jsr store_xv
rts

/*
    Determine whether or not the current sprite is at the right edge of the
    screen.
*/
right_edge:
    lda #ScreenRightEdge
    jsr store_xl
    lda #0
    sta fracX,x
    jsr get_xv
    cmp #0
    bmi !done+
    sec
    sbc #VelocityLoss
    bpl !+
    lda #0
!:
    eor #$ff
    clc
    adc #1
    jmp store_xv

left_edge:
    lda #ScreenLeftEdge
    jsr store_xl
    lda #0
    sta fracX,x
    jsr get_xv
    cmp #0
    bpl !done+
    jsr reverse_horizontal_velocity
    sec
    sbc #VelocityLoss
    bpl !+
    lda #0
!:
    jmp store_xv
!done:
    rts

// Convert velocity magnitude to pixels and leave carry clear for addition.
shift_right:
    lsr
    lsr
    lsr
    lsr
    clc
    rts

/*******************************************************************************
 BRICK COLLISION HANDLING
*******************************************************************************/
check_brick_collision:
    jsr swept_brick
    cmp #$80
    bcs character_hit
    rts

activate_paddle_magnet:
    lda #3                      // Cyan
    jsr start_sparkles
    jsr sfx_play_magnet
    jsr get_flags
    lda #0
    sta SpriteMem+xa,x
    sta SpriteMem+xv,x
    sta SpriteMem+yv,x
    sta fracX,x
    sta fracY,x
    lda #1                      // Extra downward acceleration alongside gravity
    sta SpriteMem+ya,x
    lda #BallFlagPaddleMagnet
    sta SpriteMem+f,x
    rts

    clear_brick:
        lda #$20                // Clear using space
        sta (ZeroPage_PtrLo),y
        iny
        sta (ZeroPage_PtrLo),y
        jsr brick_updates
    rts

    extra_ball_brick:
        jsr clear_brick
        jsr spawn_extra_ball
        jmp bounce_on_brick

    dynamite_brick:
        jsr ignite_dynamite
        jmp bounce_on_brick

    // Power-up: Expand the paddle
    expand_paddle_brick:
        jsr clear_brick
        jsr paddle_enable_wide
        jmp bounce_on_brick

    // Power-up: Magnetize the ball to the paddle
    paddle_magnet_brick:
        jsr clear_brick
        jsr activate_paddle_magnet
        jmp end_char

    // Both bonuses are shared by every ball until the next screen.
    drillHits: .byte 0
    doubleHits: .byte 0

    drill_brick:
        jsr clear_brick
        lda #3
        sta drillHits
        jmp bonus_cue
    double_brick:
        jsr clear_brick
        lda #8
        sta doubleHits
        lda #SparkleDuration
        sta scoreSparkleTicks
    bonus_cue:
        jsr sfx_play_paddle_power
        jmp bounce_on_brick

    /*
        The character under the sprite has the PETSCII code 128 or higher which
        means it is a game piece. So we detect exactly which and act
        accordingly.
    */
    character_hit:
        cmp #$e0
        bcc breakable_brick
        // Magnetic balls pass through permanent walls and speed pads.
        pha
        jsr get_flags
        and #BallFlagPaddleMagnet
        tax
        pla
        cpx #0
        beq !+
        rts
!:
        cmp #$f0                // simply bounce if a wall/hard brick
        bcs bounce_on_brick     // If A ≥ 240 → bounce

        // Power-up that adds speed to the left
        cmp #$e0
        bne !+
        jmp speed_left
!:

        // Power-up that adds speed to the right
        cmp #$e1
        bne !+
        jmp speed_right
!:

        // Power-up that adds speed downwards
        cmp #$e2
        bne speed_down_skip
        jmp speed_down
    speed_down_skip:

        // Power-up that adds speed upwards
        cmp #$e3
        bne !+
        jmp speed_up
!:

    breakable_brick:
        // Both character halves represent the same power-up.
        and #$fe
        cmp #$82
        beq extra_ball_brick
        cmp #$84
        beq dynamite_brick
        cmp #$86
        beq expand_paddle_brick
        cmp #$8a
        beq paddle_magnet_brick
        cmp #$8c
        beq drill_brick
        cmp #$8e
        beq double_brick

        // Power-ups have their own cues. Ordinary bricks only click
        // when the point didn't already earn an extra life.
        jsr clear_brick
        bcs !skip+
        jsr sfx_play_brick_score
!skip:
        // Magnetic hits do not spend the shared drill charges.
        jsr get_flags
        and #BallFlagPaddleMagnet
        bne magnet_recoil
        lda drillHits
        beq reflect_brick
        dec drillHits
        jmp end_char

    magnet_recoil:
        // Keep the position inside the broken brick. At normal gravity
        // -12/16 followed by +3/16 per tick lifts the ball about one pixel.
        lda SpriteMem+yv,x
        bmi !done+
        lda #-12
        sta SpriteMem+yv,x
!done:
        jmp end_char

    bounce_on_brick:
        jsr get_flags
        and #BallFlagPaddleMagnet
        bne magnet_recoil
    reflect_brick:
        lda brickCollisionAxis
        and #BrickCollisionAxisVertical
        beq !+
        lda faceY
        sta SpriteMem+yl,x
        lda #0
        sta fracY,x
        jsr reverse_vertical_velocity
!:
        lda brickCollisionAxis
        and #BrickCollisionAxisHorizontal
        beq bounce_on_brick_end
        lda faceX
        sta SpriteMem+xl,x
        lda #0
        sta fracX,x
        jsr reverse_horizontal_velocity
    bounce_on_brick_end:
        jmp end_char

    // Apply speed pads once on entry, saturating before the signed clamp.
    speed_left:
        lda #$f0
        bne speed_x
    speed_right:
        lda #$10
    speed_x:
        ldx SpriteIndex
        ldy spriteOffsets,x
        clc
        adc SpriteMem+xv,y
        saturate_velocity()
        jmp store_xv
    speed_up:
        lda #$e0
        bne speed_y
    speed_down:
        lda #$10
    speed_y:
        ldx SpriteIndex
        ldy spriteOffsets,x
        clc
        adc SpriteMem+yv,y
        saturate_velocity()
        jmp store_yv

    end_char:
        lda #$00
        sta brickCollisionAxis
    // We're done with checking bricks, now do all the post check updates
rts

spawn_extra_ball:
    txa
    pha
    tya
    pha

    lda BallCount
    cmp #MaxBallCount
    bcs spawn_extra_ball_restore

    inc BallCount
    lda BallCount
    tax

    lda SPENA
    ora BallSpriteMask,x
    sta SPENA

    lda SpriteIndex
    pha
    lda BallCount
    sta SpriteIndex

    ldx SpriteIndex
    lda spriteOffsets,x
    tax
    lda #0
    sta fracX,x
    sta fracY,x
    // Separate launch lanes when two extra balls spawn on the same tick.
    lda #ExtraBallStartX
    ldy BallCount
    cpy #3
    bne !+
    lda #ExtraBallStartX+BallWidth
!:
    jsr store_xl
    lda #ExtraBallStartY
    jsr store_yl
    lda #$00
    jsr store_xa
    lda #$00
    jsr store_ya
    lda #ExtraBallStartXV
    jsr store_xv
    lda #ExtraBallStartYV
    jsr store_yv
    lda #$00
    jsr store_flags
    lda #$00
    jsr store_frame

    pla
    sta SpriteIndex
    jsr sfx_play_extra_ball

spawn_extra_ball_restore:
    pla
    tay
    pla
    tax
rts

// Rebound angles must use the same paddle position as the hit test.
contactPaddleX: .byte 0
paddleSumLo: .byte 0
paddleSumHi: .byte 0

// Carry set when the ball at temp2 overlaps the paddle at A.
paddle_overlap:
    sta contactPaddleX
    // Extend just the catch area on Easy and Normal. Keep the visible
    // centre for spin, rebound angles and magnetic capture.
    lda mode
    bne !exact+
    lda difficulty
    cmp #HARD
    beq !exact+
    lda temp2
    clc
    adc #BallOffset-2
    sta temp1
    adc #BallWidth+4
    jmp !test+
!exact:
    lda temp2
    clc
    adc #BallOffset
    sta temp1
    adc #BallWidth
!test:
    cmp contactPaddleX
    bcc !miss+
    beq !miss+
    lda contactPaddleX
    clc
    adc paddleWidthCurrent
    cmp temp1
    bne !done+
!miss:
    clc
!done:
    rts

// If the paddle has already moved past the ball, sample both at the
// instant the ball crossed the surface. Weight the two paddle positions
// by the vertical distances on either side of contact. At most seven
// additions and eight division steps, even for a full dial sweep.
moving_paddle_contact:
    lda paddleSpin               // Zero for a stationary paddle and demos
    beq !miss+
    lda SpriteMem+yl,x
    cmp #TopOfPaddle
    beq !miss+                   // Already tested the end of the tick
    sta temp1
    sec
    sbc prevY,x
    sta temp                     // Total vertical travel, 1..7 pixels
    lda #0
    sta paddleSumHi
    ldy prevY,x
!sum:
    cpy #TopOfPaddle
    bcs !previous+
    clc
    adc SpriteMem
    jmp !carry+
!previous:
    clc
    adc previousPaddleX
!carry:
    bcc !next+
    inc paddleSumHi
!next:
    iny
    cpy temp1
    bne !sum-
    sta paddleSumLo
    lda paddleSumHi
    ldy #8
!divide:
    asl paddleSumLo
    rol
    cmp temp
    bcc !skip+
    sbc temp
    inc paddleSumLo
!skip:
    dey
    bne !divide-
    lda paddleSumLo
    jmp paddle_overlap
!miss:
    clc
    rts

check_paddle_collision:
    lda SpriteMem
    sta contactPaddleX
    jsr get_flags
    and #$fe
    sta SpriteMem+f,x
    and #2
    bne mark_paddle_contact
    // Only catch a ball crossing the top from above. Moving the paddle
    // underneath a missed ball must not pull it back into play.
    lda SpriteMem+yl,x
    cmp #TopOfPaddle
    bcc no_paddle_contact
    lda prevY,x
    cmp #TopOfPaddle+1
    bcs no_paddle_contact
    lda SpriteMem+yv,x
    bmi no_paddle_contact
    jsr paddle_impact_x
    sta temp2
    lda SpriteMem
    jsr paddle_overlap
    bcs !caught+
    jsr moving_paddle_contact
    bcc no_paddle_contact
!caught:
    lda temp2
    sta SpriteMem+xl,x
mark_paddle_contact:
    lda SpriteMem+f,x
    ora #1
    sta SpriteMem+f,x
    lda #0
    sta fracY,x
    sta fracX,x
    lda SpriteMem+f,x
    and #BallFlagPaddleMagnet | 2
    cmp #BallFlagPaddleMagnet
    bne !bounce+
    // Catch only on an actual crossing. Keep the magnet until launch_ball
    // releases the resting ball, or the ball record is reset on loss.
    lda #0
    sta SpriteMem+xv,x
    sta SpriteMem+yv,x
    sta SpriteMem+ya,x
    lda #TopOfPaddle
    sta SpriteMem+yl,x
    lda #BallFlagPaddleMagnet | 3
    sta SpriteMem+f,x
    jmp follow_paddle
!bounce:
    jmp bounce_off_paddle
no_paddle_contact:
    rts

// Publish all positions before the raster reaches the playfield.
// VIC registers retain the last safe positions throughout this tick.
publish_ball_positions:
    .for (var ball = 1; ball <= MaxBallCount; ball++) {
        lda SpriteMem + ball*spritelen + yl
        sta SP0Y + 2*ball
        lda SpriteMem + ball*spritelen + xl
        sta SP0X + 2*ball
    }
    rts

// Carry clear for differences -(limit-1)..(limit-1). The playfield
// spans less than 256-limit pixels on either axis.
.macro axis_distance(axis, limit) {
    lda SpriteMem + axis,x
    sec
    sbc SpriteMem + axis,y
    clc
    adc #(limit-1)
    cmp #(2*limit-1)
}

.macro swap_velocity(component) {
    lda SpriteMem + component,x
    pha
    lda SpriteMem + component,y
    sta SpriteMem + component,x
    pla
    sta SpriteMem + component,y
}

// Check against accepted moves and balls still waiting their turn.
// This keeps the moving ball's previous spot free for rollback.
resolve_demo_move:
    ldx SpriteIndex
    lda spriteOffsets,x
    tax
    stx ballCollisionOffset
    ldy BallCount
    cpy #2
    bcc !done+
    lda spriteOffsets,y
    tay
demo_test_ball:
    tya
    cmp ballCollisionOffset
    beq demo_next_ball
    lda SpriteMem+f,x
    ora SpriteMem+f,y
    and #BallFlagPaddleMagnet
    bne demo_next_ball
    axis_distance(xl, BallCollisionThresholdX)
    bcs demo_next_ball
    axis_distance(yl, BallCollisionThresholdY)
    bcc demo_bounce
demo_next_ball:
    tya
    sec
    sbc #spritelen
    tay
    bne demo_test_ball
!done:
    rts

demo_bounce:
    sty ballCollisionOtherOffset
    lda SpriteIndex
    asl
    tay
    lda SP0X,y
    sta SpriteMem + xl,x
    lda SP0Y,y
    sta SpriteMem + yl,x
    ldy ballCollisionOtherOffset

    // Exchange velocity only along the axis that closed the gap.
    axis_distance(xl, BallCollisionThresholdX)
    bcs !+
    swap_velocity(yv)
    rts
!:
    swap_velocity(xv)
    rts

// The intro and level demos power every third moving return. Decide per
// contact so a second ball on this frame never inherits simulated fire.
demoReturns: .byte 3
demo_input_should_fire:
    lda mode
    cmp #MODE_INTRO
    bne !done+
    jsr get_flags
    and #2
    bne !fire+
    lda #0
    sta bFireButtonPressed
    lda SpriteMem+yv,x
    cmp #VelocityLoss+1
    bcc !done+
    dec demoReturns
    bne !done+
    lda #3
    sta demoReturns
!fire:
    lda #1
    sta bFireButtonPressed
!done:
    rts

bounce_off_paddle:
    jsr demo_input_should_fire
    lda #TopOfPaddle            // Clamp captured balls to the paddle top before handling input
    jsr store_yl

    lda bFireButtonPressed
    cmp #%00000000
    beq bounce_off_paddle_cont
    // Launch the ball
    jsr launch_ball

    bounce_off_paddle_cont:

    /*
        Stop the ball if the velocity is too low. This is used to make it rest
        on top of the paddle so that it can be be launched.
    */
    jsr get_yv
    cmp #VelocityLoss+1         // Settle once the rebound has no upward speed
    bcs bounce                  // We still have movement

    lda #$00
    jsr store_yv
    jsr store_xv
    jsr store_ya
    jsr store_xa

    jsr get_flags               // Set the resting on paddle flag
    sta temp
    and #%00000010
    bne bounce_flag_already_set
    jsr sfx_play_paddle_hit
bounce_flag_already_set:
    lda temp
    ora #%00000010
    jsr store_flags
    FRAME_COLOR(3)              // Use the pretty color to indicate the state
    jmp bounce_end              // No bounce for you

    bounce:
        FRAME_COLOR(0)
        jsr reverse_vertical_velocity
        clc
        adc #VelocityLoss
        bmi !+
        lda #0
!:
        jsr store_yv
        jsr paddle_rebound
        lda demoInputToggle
        eor #$01
        sta demoInputToggle

        // The paddle button is pressed, so we're going to negate the effect
        // of the velocity loss when the ball hits the bat
        lda bFireButtonPressed
        cmp #%00000000
        beq bounce_play_normal

        // Add some extra velocity to the ball
        jsr get_yv          // Change the direction of the velocity
        sec
        sbc #VelocityGainFromHit
        saturate_velocity()
        jsr store_yv
        jmp bounce_end

    bounce_play_normal:
        jsr sfx_play_paddle_hit

    bounce_end:
rts

launch_ball:
    clc
    jsr get_flags               // Se if the resting on paddle bit is set
    and #%00000010
    bne launch_resting_ball
    jsr get_yv
    cmp #VelocityLoss+1
    bcc end_launch_ball
    jsr start_trail
    jmp sfx_play_paddle_power

launch_resting_ball:

    lda #$0
    jsr store_flags

    lda #LAUNCH_VELOCITY        // Give the ball a decent downwward velovity, note
    jsr store_yv                // that this will immediately switch to upward
                                // movement in the code labeled "bounce". Which is
                                // why this value is positive instead of negative.

    jsr sfx_play_launch

    end_launch_ball:
rts

#import "level-loader.asm"

// Gameplay and automatic level previews share the same serve.
reset_level_ball:
    lda #1
    sta BallCount
    lda #%00000011
    sta SPENA
    jsr reset_sprite_data
    lda StartingXPosition
    sta SpriteMem+spritelen+xl
    lda StartingYPosition
    sta SpriteMem+spritelen+yl
    rts

advance_level:
    // Move forward to next level
    inc CurrentLevel
    lda CurrentLevel
    cmp #NumberOfLevels+1
    bne !load+
    lda #1
    sta CurrentLevel
!load:
    // Load first so the new screen keeps the extra-life sparkles.
    lda difficulty
    cmp #HARD
    beq load_level
    jsr load_level
    jmp award_extra_life
load_level:
    ldx CurrentLevel
    jsr load_level_screen
    jsr gameUpdateScore
    jsr gameUpdateHighScore
    jsr gameUpdateLives
    jsr reset_level_ball
    LIBSCREEN_TIMED_TEXT(get_ready_text)
    jsr sfx_play_level_start
rts

/*
    All the stuff that happens after a brick is removed:
    - Update score with one point
    - Add an extra life if another 50 points has been reached
    - Load next level if done with all the bricks
*/
brick_updates:
    lda mode
    cmp #MODE_GAME
    beq !+
    rts
!:
    dec BrickCount
    //jsr calculate_brick_count
    // We have scored one more point
    jsr gameIncreaseScore
    lda doubleHits
    beq !single+
    dec doubleHits
    jsr gameIncreaseScore
!single:
    jsr gameUpdateScore
    //jsr gameUpdateBricks        // XXX: For debugging
    lda BrickCount
    // Advance level if we have hit all the bricks
    bne end_brick_updates
    lda LevelCompletePending
    bne end_brick_updates
    lda #LEVEL_PENDING_SHOW_MESSAGE
    sta LevelCompletePending
end_brick_updates:
    jsr gameCheckExtraLife
    bcs award_extra_life
    rts

award_extra_life:
    jsr gameIncreaseLives
    jsr gameUpdateLives
    jsr sfx_play_extra_life
    lda #SparkleDuration
    sta livesSparkleTicks
    sec                         // Signal the award to the normal brick handler
    rts

// A and X hold pixel offsets. Leave the row pointer and Y ready for clear_brick.
get_brick_at_xy:
    clc
    adc ZeroPage10
    // Two character cells per brick, 12 bricks per row.
    cmp #12*16
    bcs !+
    lsr
    lsr
    lsr
    and #$fe
    tay
    txa
    clc
    adc ZeroPage11
    cmp #24*8
    bcs !+
    lsr
    lsr
    lsr
    tax
    lda ScreenMemLowByte,x
    sta ZeroPage_PtrLo
    lda ScreenMemHighByte,x
    sta ZeroPage_PtrHi
    lda (ZeroPage_PtrLo),y
    rts
!:
    lda #0
    rts
