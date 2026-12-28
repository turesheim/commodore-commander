#importonce

difficulty: .byte NORMAL
selectorHeld: .byte 0
numberHeld: .byte 0
gravityPhase: .byte 0
frameGravity: .byte Gravity

// Port 1 shares CIA1 with the keyboard. Compare to the isolated port
// so a paddle button cannot masquerade as the horizontal cursor key.
select_difficulty:
    lda #$ff
    sta CIAPRA
    lda CIAPRB
    tay
    and #1
    beq !forward+                // 1351 right button
    lda #$fe
    sta CIAPRA
    tya
    eor CIAPRB
    and #$84                     // Cursor down or right
    beq !keys+
    lda #$fd
    sta CIAPRA
    tya
    eor CIAPRB
    and #$80                     // Left shift
    bne !back+
    lda #$bf
    sta CIAPRA
    tya
    eor CIAPRB
    and #$10                     // Right shift
    beq !forward+
!back:
    ldx difficulty
    dex
    bpl !cycle+
    ldx #HARD
    bne !cycle+
!forward:
    ldx difficulty
    inx
    cpx #3
    bcc !cycle+
    ldx #EASY
!cycle:
    lda selectorHeld
    bne !restore+
    inc selectorHeld
    bne !select+
!keys:
    lda #0
    sta selectorHeld
    jsr read_difficulty_key
    bcc !restore+
!select:
    stx difficulty
    jsr draw_selector
!restore:
    lda #$7f
    sta CIAPRA
    rts

// Carry set and X = difficulty on a fresh press. A key held across
// the intro-to-demo transition should not start a game.
read_difficulty_key:
    lda #$7f
    sta CIAPRA
    ldx #EASY
    lda CIAPRB
    and #1
    beq !pressed+
    inx
    lda CIAPRB
    and #8
    beq !pressed+
    inx
    lda #$fd
    sta CIAPRA
    lda CIAPRB
    and #1
    beq !pressed+
    lda #0
    sta numberHeld
    clc
    rts
!pressed:
    inx
    cpx numberHeld
    stx numberHeld
    beq !held+
    dex
    sec
    rts
!held:
    clc
    rts

// With all keyboard columns high, PB0 is the mouse button, not key 1.
demo_difficulty:
    lda #$ff
    sta CIAPRA
    lda CIAPRB
    and #1
    beq !ignore+
    jsr read_difficulty_key
    jmp !restore+
!ignore:
    clc
!restore:
    lda #$7f
    sta CIAPRA
    rts

draw_selector:
    .for (var i = 0; i < 3; i++) {
        .var cell = 40*(12+i)+8
        lda #7
        sta COLORRAM+cell
        lda #32
        ldx difficulty
        cpx #i
        bne !+
        lda #$3e
    !:
        sta SCREENRAM+cell
    }
    rts

// Scale the time step, not the stored velocity. This also scales gravity
// so a slower ball can still reach the same bricks after a rebound.
prepare_gravity:
    lda #Gravity
    ldx mode
    bne !store+
    ldx difficulty
    cpx #NORMAL
    bne !fixed+
    ldx CurrentLevel
    cpx #4
    bcs !store+
    // Over ten ticks apply 17, 18 or 19 units of gravity on levels 1–3.
    lda gravityPhase
    clc
    adc gravityReduction,x
    cmp #10
    bcc !full+
    sbc #10
    sta gravityPhase
    lda #Gravity-1
    bne !store+
!full:
    sta gravityPhase
    lda #Gravity
    bne !store+
!fixed:
    lda gravityPhase
    eor #1
    sta gravityPhase
    cpx #HARD                  // Carry adds one on Hard
    adc #1                     // Easy alternates 2/1, Hard alternates 3/2
!store:
    sta frameGravity
    rts

gravityReduction: .byte 0,3,2,1

// Signed displacement in sixteenths. Retain the swept collision limit.
scale_travel:
    ldy mode
    bne !done+
    ldy difficulty
    cpy #NORMAL
    bne !scale+
    ldy CurrentLevel
    beq !done+
    cpy #4
    bcs !done+
!scale:
    cmp #0
    bpl !positive+
    eor #$ff
    clc
    adc #1
    jsr !positive+
    eor #$ff
    clc
    adc #1
!done:
    rts
!positive:
    ldy difficulty
    cpy #NORMAL
    bne !fixed+
    // Round to the nearest sixteenth, symmetrically in both directions.
    // The velocity clamp bounds the index. Keep division out of the IRQ.
    tay
    lda CurrentLevel
    cmp #2
    beq !second+
    bcs !third+
    lda travel85,y
    rts
!second:
    lda travel90,y
    rts
!third:
    lda travel95,y
    rts
!fixed:
    sta travelMagnitude
    lsr
    lsr
    cpy #HARD
    beq !faster+
    sta travelQuarter
    lda travelMagnitude
    sec
    sbc travelQuarter
    rts
!faster:
    clc
    adc travelMagnitude
    cmp #MaxHorizontalVelocity+1
    bcc !+
    lda #MaxHorizontalVelocity
!:
    rts
travelMagnitude: .byte 0
travelQuarter: .byte 0

.const TravelSteps = max(MaxHorizontalVelocity, MaxVerticalVelocity) + 1
travel85: .fill TravelSteps, floor((i*17+10)/20)
travel90: .fill TravelSteps, floor((i*18+10)/20)
travel95: .fill TravelSteps, floor((i*19+10)/20)
