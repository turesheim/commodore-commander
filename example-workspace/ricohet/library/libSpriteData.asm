/*
    Sprite data library
    Copyright (c) 2020-2025 Itema AS

    Written by:
    - Øystein Steimler, ofs@itema.no
    - Torkild U. Resheim, tur@itema.no
*/

#importonce

SpriteIndex:
    .byte $00

Static:
    .byte $00

.macro EmitSpriteTable() {
/*
          +------------------------------------ X-location least significant bits
          |
          |    +-------------------------- Y-location least significant bits
          |    |
          |    |    +---------------- X-velocity (signed integer)
          |    |    |    +----------- Y-velocity (signed integer)
          |    |    |    |    +------ X-acceleration (signed integer)
          |    |    |    |    |    +- Y-acceleration (signed integer)
          |    |    |    |    |    |    +- Various flags
          |    |    |    |    |    |    |  0 - collision with paddle
          |    |    |    |    |    |    |  1 - resting on top of paddle
          |    |    |    |    |    |    |    +- Animation frame number
          |    |    |    |    |    |    |    |
          xl   yl   xv   yv   xa   ya   f    frame
*/
/*
    XXX: There is a bug when dealing with the ball position after loading a level
    it will initially start at the position here, then moved to the level specific
    starting position. The problem is that when the level specific position is
    at the same position, the score is counted and the brick is removed – as it
    should be. In order to deal with this we move default position to above the
    bricks.
*/
    .byte $73, PaddleSpriteY, $00, $00, $00, $00, $00, $00 // The player
    // Start each demo ball in the middle of an equal-width lane.
    .var laneWidth = floor((ScreenRightEdge - ScreenLeftEdge) / DemoBallCount)
    .for (var i = 0; i < DemoBallCount; i++) {
        .byte ScreenLeftEdge + floor(laneWidth / 2) + i * laneWidth, ScreenTopEdge
        .fill 6, 0
    }
    .fill 8 * (7 - DemoBallCount), 0
}


SpriteMem:
    EmitSpriteTable()
// Make a copy of SpriteMem which we will use to restor all positions when
// restarting the game or going into demo mode.
BackupMem:
    EmitSpriteTable()

.const SpriteDataSize = 64  // Data structure size
.const  xl = 0              // Y-location LSB
.const  yl = 1              // Y-location LSB
.const  xv = 2              // X-velocity
.const  yv = 3              // Y-velocity
.const  xa = 4              // X-acceleration
.const  ya = 5              // Y-acceleration
.const  f  = 6              // Flags
.const  frame = 7           // Current animation frame
.const spritelen = 8        // The total number of bytes in the structure

.const MaxHorizontalVelocity = $70
.const MaxVerticalVelocity   = $70

// Index the eight-byte records in constant time, regardless of ball count.
// Preserve flags (especially carry), A on stores, and Y for VIC register access.
spriteOffsets:
    .fill SpriteDataSize / spritelen, i * spritelen

.macro load_sprite_field(field) {
    php
    ldx SpriteIndex
    lda spriteOffsets,x
    tax
    lda SpriteMem + field,x
    plp
    rts
}

.macro store_sprite_field(field) {
    php
    ldx SpriteIndex
    .if (field == xv || field == yv) {
        // Sprites 1–3 are balls. The paddle is positioned directly.
        cpx #1
        bcc !+
        cpx #DemoBallCount+1
        bcs !+
        cmp #0                  // Clamp routines test the sign of A
        .if (field == xv) {
            jsr clamp_horizontal_velocity
        } else {
            jsr clamp_vertical_velocity
        }
    !:
    }
    pha
    lda spriteOffsets,x
    tax
    pla
    sta SpriteMem + field,x
    plp
    rts
}

get_flags:   load_sprite_field(f)
get_frame:   load_sprite_field(frame)
get_xl:      load_sprite_field(xl)
get_yl:      load_sprite_field(yl)
get_xa:      load_sprite_field(xa)
get_ya:      load_sprite_field(ya)
get_xv:      load_sprite_field(xv)
get_yv:      load_sprite_field(yv)

store_flags: store_sprite_field(f)
store_frame: store_sprite_field(frame)
store_xl:    store_sprite_field(xl)
store_yl:    store_sprite_field(yl)
store_xa:    store_sprite_field(xa)
store_ya:    store_sprite_field(ya)
store_xv:    store_sprite_field(xv)
store_yv:    store_sprite_field(yv)

clamp_horizontal_velocity:
    bmi clamp_h_neg
    cmp #MaxHorizontalVelocity+1
    bcc clamp_h_done
    lda #MaxHorizontalVelocity
    rts

clamp_h_neg:
    pha
    eor #$ff
    clc
    adc #$01
    cmp #MaxHorizontalVelocity+1
    bcc clamp_h_keep
    pla
    lda #MaxHorizontalVelocity
    eor #$ff
    clc
    adc #$01
    rts

clamp_h_keep:
    pla
clamp_h_done:
    rts

clamp_vertical_velocity:
    bmi clamp_v_neg
    cmp #MaxVerticalVelocity+1
    bcc clamp_v_done
    lda #MaxVerticalVelocity
    rts

clamp_v_neg:
    pha
    eor #$ff
    clc
    adc #$01
    cmp #MaxVerticalVelocity+1
    bcc clamp_v_keep
    pla
    lda #MaxVerticalVelocity
    eor #$ff
    clc
    adc #$01
    //FRAME_COLOR(5)
    rts

clamp_v_keep:
    pla
clamp_v_done:
    rts
