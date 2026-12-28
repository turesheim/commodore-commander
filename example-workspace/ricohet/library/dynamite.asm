#importonce

// The packed level is dead after expansion. Reuse two pages for pending
// hits. At most 11 x 23 breakable bricks can be queued before a reload.
.label blastColumns = PackedLevel
.label blastRows = PackedLevel + 256
blastHead: .byte 0
blastTail: .byte 0
blastStep: .byte 0
blastFrame: .byte 0
blastMask: .byte 0
blastSounds: .byte 0
blastSlot: .byte 0
blastXY: .fill 8, 0
blastBits: .byte $10,$20,$40,$80
blastColors: .byte 7,7,8,8,2,2,9,11
// Centre, four neighbours, four diagonals, then the outer tips.
// X is measured in screen columns (two per brick), Y in character rows.
blastDX: .byte 0, -2,2,0,0, -2,2,-2,2, -4,4,0,0
blastDY: .byte 0, 0,0,-1,1, -1,-1,1,1, 0,0,-2,2

reset_blasts:
    lda #0
    sta trailBall
    sta blastHead
    sta blastTail
    sta blastStep
    sta blastFrame
    sta blastMask
    sta blastSounds
    sta sparkleTicks
    sta scoreSparkleTicks
    sta livesSparkleTicks
    lda SPENA
    and #$0f
    sta SPENA
    rts

// The collision probe leaves the row address and even character column.
// The 25 low bytes of the row addresses are all distinct.
ignite_dynamite:
    ldx #23
!find:
    lda ScreenMemLowByte,x
    cmp ZeroPage_PtrLo
    beq !found+
    dex
    bne !find-
    rts
!found:
    txa
    ldx blastTail
    sta blastRows,x
    tya
    sta blastColumns,x
    inc blastTail
    jmp clear_brick

// The spare gameplay voice can start one sound at a time. Space up to
// four attacks two ticks apart inside the eight-frame sprite animation.
blast_sound:
    and #1
    bne !idle+
    lda blastSounds
    beq !idle+
    dec blastSounds
    jmp sfx_play_explosion
!idle:
    rts

// Prepare at most four hits after ball motion. Recheck the live screen so
// overlapping blasts and balls can never collect the same brick twice.
blast_tick:
    lda blastFrame
    bne blast_sound
    ldx blastHead
    cpx blastTail
    beq !idle-
    lda textTimer
    ora textTimer+1
    bne !idle-
    lda #0
    sta blastMask
    sta blastSlot
!target:
    ldx blastHead
    ldy blastStep
    clc
    lda blastColumns,x
    adc blastDX,y
    cmp #2
    bcc !next+
    cmp #24
    bcs !next+
    pha
    lda blastRows,x
    clc
    adc blastDY,y
    tax
    pla
    tay
    cpx #1
    bcc !next+
    cpx #24
    bcs !next+
    lda blastStep
    beq !position+             // The direct hit already scored and bounced.
    lda ScreenMemLowByte,x
    sta ZeroPage_PtrLo
    lda ScreenMemHighByte,x
    sta ZeroPage_PtrHi
    lda (ZeroPage_PtrLo),y
    cmp #$80
    bcc !next+
    cmp #$e0                   // Leave speed pads and walls untouched.
    bcs !next+
!position:
    inc blastSounds
    txa
    ldx blastSlot
    asl
    asl
    asl
    clc
    adc #VIS_SCREEN_TOP+4-10
    sta blastXY+1,x
    tya
    asl
    asl
    asl
    clc
    adc #VIS_SCREEN_LEFT+8-12
    sta blastXY,x
    txa
    lsr
    tax
    lda blastBits,x
    ora blastMask
    sta blastMask
    lda blastStep
    beq !next+
    jsr clear_brick
!next:
    inc blastStep
    lda blastStep
    cmp #13
    beq !finish+
    and #3
    cmp #1
    beq !animate+
    inc blastSlot
    inc blastSlot
    jmp !target-
!finish:
    inc blastHead
    lda #0
    sta blastStep
!animate:
    lda blastMask
    beq !done+
    lda #8
    sta blastFrame
    jmp blast_sound
!done:
    rts

// Publish in the top border, after the ball coordinates. Sprites 4-7
// share the balls' white and dark grey, with a changing flame colour.
publish_blasts:
    // Return effect sprites from the HUD to playfield X coordinates.
    lda MSIGX
    and #$0f
    sta MSIGX
    lda SPENA
    and #$0f
    ldx blastFrame
    beq !enable+
    ora blastMask
    pha
    lda #8
    sec
    sbc blastFrame
    tax
    bne !animate+
    lda #$fe                    // Restore multicolour after paddle sparkles
    sta SPMC
    .for (var i=0; i<8; i++) {
        lda blastXY+i
        sta SP0X+8+i
    }
!animate:
    lda blastColors,x
    .for (var i=4; i<8; i++) sta SP0COL+i
    txa
    clc
    adc #explosionStart/64
    .for (var i=4; i<8; i++) sta SPRITE0PTR+i
    dec blastFrame
    pla
!enable:
    sta SPENA
    rts
