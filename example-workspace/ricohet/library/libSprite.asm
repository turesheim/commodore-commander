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
.const MagnetHorizontalVelocity = $20
.const MagnetHorizontalMin      = $10
.const BallFlagPaddleMagnet     = %00000100
.const BallFlagMagnetSlowdown   = %00001000
/* Suppress magnet pull for 1 frame. */
.const BallFlagMagnetBounce     = %00010000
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

tempXa:
    .byte 0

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
    lda #0
    sta trailBall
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
    cmp #$00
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
    lda SpriteIndex
    beq magnetism_done          // Skip the paddle itself

    jsr get_flags
    sta tempXa
    lda tempXa
    and #BallFlagPaddleMagnet
    beq magnetism_done          // Magnet power-up not active

    lda tempXa
    and #%00000010
    beq apply_paddle_magnetism_active

    // Already resting, clear the magnet flag
    lda tempXa
    and #%11101011              // Clear magnet + bounce flags
    jsr store_flags
magnetism_done:
    rts

apply_paddle_magnetism_active:
    lda tempXa
    and #BallFlagMagnetBounce
    beq magnet_check_slowdown
    lda tempXa
    and #%11101111              // Clear magnet bounce flag
    jsr store_flags
    rts

magnet_check_slowdown:
    lda tempXa                    // Flags captured earlier
    and #BallFlagMagnetSlowdown
    bne magnet_slowdown_done

    lda #$00
    jsr store_xv                  // Halt horizontal motion immediately
    lda #$00
    jsr store_yv                  // Halt vertical motion immediately
    lda #$00
    jsr store_xa
    lda #$00
    jsr store_ya
    lda tempXa
    ora #BallFlagMagnetSlowdown
    sta tempXa
    lda tempXa
    jsr store_flags
    jmp magnet_prepare_alignment

magnet_slowdown_done:
    lda #$00
    jsr store_xa
    lda #$00
    jsr store_ya

magnet_prepare_alignment:

    // Determine the desired horizontal position (centered on the paddle)
    lda SpriteMem
    clc
    adc paddleCenterCurrent
    sec
    sbc #BallCenterOffset
    sta temp1                  // target X position
    lda temp1
    cmp #ScreenLeftEdge
    bcs magnet_target_check_right
    lda #ScreenLeftEdge
    sta temp1

magnet_target_check_right:
    lda temp1
    cmp #ScreenRightEdge
    bcc magnet_target_ready
    lda #ScreenRightEdge
    sta temp1

magnet_target_ready:
    jsr get_xl
    sta temp2                  // current X position
    lda temp2
    cmp #ScreenLeftEdge
    bcs magnet_current_check_right
    jsr left_edge
    lda #ScreenLeftEdge
    sta temp2

magnet_current_check_right:
    lda temp2
    cmp #ScreenRightEdge
    bcc magnet_current_ready
    jsr right_edge
    lda #ScreenRightEdge
    sta temp2

magnet_current_ready:
    lda temp1
    sec
    sbc temp2
    beq magnet_snap_to_center
    bcc magnet_pull_left

magnet_pull_right:
    cmp #2
    bcc magnet_snap_to_center
    jsr magnet_speed
    jmp magnet_store
magnet_pull_left:
    eor #$ff
    clc
    adc #1
    cmp #2
    bcc magnet_snap_to_center
    jsr magnet_speed
    eor #$ff
    clc
    adc #1
magnet_store:
    jsr store_xv
    jmp magnet_horizontal_done

// Limit the distance before scaling to avoid wrapping on a wide gap.
magnet_speed:
    cmp #4
    bcc !+
    lda #MagnetHorizontalVelocity
    rts
!:
    asl
    asl
    ora #MagnetHorizontalMin
    rts

magnet_snap_to_center:
    lda temp1
    jsr store_xl
    lda #$00
    sta fracX,x
    jsr store_xv

magnet_horizontal_done:
    jsr get_yl
    cmp #TopOfPaddle
    bcc apply_paddle_magnetism_done   // Still above the paddle

    lda temp1
    jsr store_xl
    lda #TopOfPaddle
    jsr store_yl
    lda #$00
    jsr store_xv
    lda #$00
    jsr store_yv
    jsr get_flags
    ora #%00000010
    and #%11100011              // Clear magnet/slowdown/bounce flags
    jsr store_flags
    FRAME_COLOR(3)

apply_paddle_magnetism_done:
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
    lda #$00
    jsr store_xa
    lda #$00
    jsr store_ya
    lda #$00
    jsr store_xv
    lda #$00
    jsr store_yv
    jsr get_flags
    and #%11100101              // Clear resting, slowdown, bounce flags
    ora #BallFlagPaddleMagnet   // Enable the magnet state
    jsr store_flags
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
        jmp bounce_on_brick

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
        lda drillHits
        beq bounce_on_brick
        dec drillHits
        jmp end_char

    bounce_on_brick:
        ldx SpriteIndex
        lda spriteOffsets,x
        tax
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
        jsr get_flags
        sta temp
        and #BallFlagPaddleMagnet
        beq bounce_on_brick_end
        lda temp
        ora #BallFlagMagnetBounce
        jsr store_flags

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

check_paddle_collision:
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
    clc
    adc #BallOffset
    sta temp1
    adc #BallWidth
    cmp SpriteMem
    bcc no_paddle_contact
    beq no_paddle_contact
    lda SpriteMem
    clc
    adc paddleWidthCurrent
    cmp temp1
    bcc no_paddle_contact
    beq no_paddle_contact
    lda temp2
    sta SpriteMem+xl,x
mark_paddle_contact:
    lda SpriteMem+f,x
    ora #1
    sta SpriteMem+f,x
    lda #0
    sta fracY,x
    sta fracX,x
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

/*
    Determine whether or not the fire button should be virtually pressed in
    order for the paddle to launch the ball.
*/
demo_input_should_fire:
    // We only care about this in demo mode
    lda mode
    cmp #MODE_INTRO
    bne demo_input_should_fire_end

    // We only care about the balls
    lda SpriteIndex
    beq demo_input_should_fire_end

    clc
    jsr get_flags               // Se if the resting on paddle bit is set
    and #%00000010
    beq demo_input_should_fire_end
    lda #$01
    sta bFireButtonPressed

    demo_input_should_fire_end:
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
    bne load_level
        // Start with Level #1 again
        lda #$01
        sta CurrentLevel
        // The loader resets sprite effects. Show the award on the new screen.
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
