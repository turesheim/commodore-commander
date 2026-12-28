/*
    Ricochet!

    Copyright (c) 2020-2025 Itema AS

    Written by:
    - Øystein Steimler, ofs@itema.no
    - Torkild U. Resheim, tur@itema.no
*/

.plugin "net.resheim.cc.kickass.CCBitmap"
.plugin "net.resheim.cc.kickass.CCScreen"
.plugin "net.resheim.cc.kickass.CCPack"
.plugin "net.resheim.cc.kickass.CCCharset"
.plugin "net.resheim.cc.kickass.CCSprite"
.plugin "net.resheim.cc.sidscore.kickass.SIDScoreArchive"
SIDScore("Ricochet.sidscore", "Score", $3000)

// Keep code directly after the generated module.
.label codeStart = *

/*******************************************************************************
 BASIC UPSTART CODE
*******************************************************************************/
*=$0801 "Basic Upstart"
BasicUpstart2(initialize)

#import "library/libDefines.asm"
#import "library/font.asm"
#import "library/sprites.asm"

/*******************************************************************************
 GRAPHICS
*******************************************************************************/
* = * "Ball frame number pointer table"
BallFramePtr:
.for (var f = 0; f < 12; f++)
    .word (ballSpriteStart + f*64) / 64

.label physicsStart = *
* = codeStart "Main program"
/*******************************************************************************
 GAMEPLAY CONSTANTS
*******************************************************************************/
.const DemoBallCount = 3
.const DemoScreenFrames = 20 * 50 // PAL raster interrupts per intro or level
.const DemoSpriteMask = (1 << (DemoBallCount + 1)) - 1 // Balls and paddle

.const MODE_GAME  = $00     // Actually play the game
.const MODE_INTRO = $01     // Show intro screen and demo mode
.const MODE_END   = $02     // Game has just ended
.const MODE_INTRO_IMAGE = $03 // Show Koala image before the intro screen

.const MODE_SERVE = $04     // Opening fanfare before the first ball

.const MODE_TALLY = $05
.const MODE_RESULT = $06
.const MODE_NAME = $07
.const MODE_CONFIRMED = $08
.const NoPlace = $ff
.const GuideFrames = 10 * 50
.const GuidePage = 1
.const ScoresPage = 2
.const BoardFrames = 8 * 50

.const MUSIC_TITLE = 1
.const MUSIC_SERVE = 2
.const MUSIC_GAME_OVER = 3
.const MUSIC_HIGH_SCORE = 4
.const MUSIC_GAME = 5

// One pass of each cue at 50 Hz (beats * 60 seconds * 50 frames / BPM).
.const SERVE_FRAMES = 4 * 60 * 50 / 150
.const GAME_OVER_FRAMES = 16 * 60 * 50 / 100

/*
$DD00 bit 0–1:

00 → Bank 3: $C000–$FFFF
01 → Bank 2: $8000–$BFFF
10 → Bank 1: $4000–$7FFF
11 → Bank 0: $0000–$3FFF

bank_base    = $8000
screen_index = (TITLE_SCREEN_ADDR - bank_base) / $0400
char_index   = (TITLE_BITMAP_ADDR - bank_base) / $0800

	$d018 = (screen_index << 4) | (char_index << 1)
	      = (3 << 4) | (4 << 1)
	      = $30 | $08
	      = $38
	*/
.const TITLE_BITMAP_ADDR   = $a000
.const TITLE_SCREEN_ADDR   = $8c00
.const TITLE_DURATION      = 250 // 5 seconds at 50Hz IRQ
.const TITLE_BANK_VALUE    = $01 // CI2PRA bank bits for VIC bank 2 ($8000-$bfff)
.const TITLE_VMCSB_VALUE   = $38 // Screen at $8c00 (screen index 3), bitmap at $a000 (bitmap index 4) in bank 2
.const TITLE_SCROLY_VALUE  = $3b // Bitmap mode, 25 rows, no v-scroll
.const TITLE_SCROLX_VALUE  = $18 // Multicolor bitmap, 40 cols, no h-scroll
.const TITLE_COLOR_SIZE    = 1000
.const TITLE_COLOR_PAGES   = 4                     // Koala color RAM is 1000 bytes
.const TITLE_COLOR_REMAINDER = TITLE_COLOR_SIZE - (TITLE_COLOR_PAGES-1)*$100

 // When launching the ball from the paddle
.const LAUNCH_VELOCITY = $60

// The number of frames to show timed text. The IRQ updates at 50Hz
.const TEXT_TIMER = 150

// Visible rectangle within the 24x21 sprite, in VIC-II pixels.
.const BallOffset = 6
.const BallTop = 5
.const BallWidth = 12
.const BallHeight = 10
.const BallCenterOffset = BallOffset + ( BallWidth / 2 )
// Both paddle sprites have their first opaque pixels on row 18.
.const SparkleDuration = 32
.const PaddleSpriteY = $e0
.const TopOfPaddle = PaddleSpriteY + 18 - BallTop - BallHeight
.const PaddleWidthNormal       = 32
.const PaddleWidthWide         = PaddleWidthNormal + 16
.const PaddleCenterNormal      = PaddleWidthNormal / 2
.const PaddleCenterWide        = PaddleWidthWide / 2
.const PaddleReachLeftNormal   = PaddleCenterNormal + ( BallWidth / 2 )
.const PaddleReachRightNormal  = PaddleCenterNormal + ( BallWidth / 2 )
.const PaddleReachLeftWide     = PaddleCenterWide + ( BallWidth / 2 )
.const PaddleReachRightWide    = PaddleCenterWide + ( BallWidth / 2 )
// The angle to use when alternating in intro
.const PaddleAngleDemo  = 8
// The number of lives to start with (BCD)
.const NumberOfLives = 6
// See at the bottom of the file for the actual levels loaded
.const NumberOfLevels = 10
.const PackedLevel = $0c00
.const LevelBuffer = $1400
.const LevelBytes = 2003

.const PaddleFire = %00000100  // Port 1, paddle X
.const MouseFire  = %00010000  // Port 1, 1351 left button

// Horizontal limits for the normal and wide paddles.
.const PaddleLeftBounds = 26
.const PaddleRightBoundsNormal = 230 - PaddleWidthNormal
.const PaddleRightBoundsWide   = 230 - PaddleWidthWide

get_ready_text:
    .text "get ready"
    .byte $ff

high_score_text:
    .text "top score"
    .byte $ff

game_over_text:
    .text "game over"
    .byte $ff

well_done_text:
    .text "well done"
    .byte $ff

.const EASY = 0
.const NORMAL = 1
.const HARD = 2

.const LEVEL_PENDING_NONE          = $00
.const LEVEL_PENDING_SHOW_MESSAGE  = $01
.const LEVEL_PENDING_ADVANCE       = $02

/*******************************************************************************
 IMPORTS
*******************************************************************************/
#import "library/audio.asm"
#import "library/libSprite.asm"
#import "library/dynamite.asm"
#import "library/sparkle.asm"
#import "library/trail.asm"
#import "library/libInput.asm"
#import "library/libScreen.asm"
#import "library/difficulty.asm"
#import "library/results.asm"
#import "library/leaderboard.asm"


/*******************************************************************************
 GAMEPLAY VARIABLES
*******************************************************************************/
mode:
    .byte $00

bFireButtonPressed:
    .byte %00000000

controlButton:
    .byte PaddleFire
previousMouseX:
    .byte 0

BallCount:
    .byte DemoBallCount

BrickCount:                 // The number of bricks left at this level
    .byte 0

LevelCompletePending:       // Indicates a level completion delay is active
    .byte 0

CurrentLevel:
    .byte 0

StartingXPosition:
    .byte 0

StartingYPosition:
    .byte 0

introImageTimer:
    .byte 0

demoPage: .byte 0               // Zero while the balls are moving
demoFramesLeft:
    .word 0
nextDemoLevel:
    .byte 1

titleScreenBinaryVicBankBackup:
    .byte 0
titleScreenBinaryVmcsbBackup:
    .byte 0
titleScreenBinaryScrolxBackup:
    .byte 0
titleScreenBinaryScrolyBackup:
    .byte 0
titleScreenBinaryCi2ddraBackup:
    .byte 0
/*******************************************************************************
 INITIALIZE THE THINGS
*******************************************************************************/
initialize:
    jsr prepare_disk_music

    lda #MODE_INTRO_IMAGE        // Start by showing the Koala intro image
    sta mode

    jsr KERNAL_CLRSCR           // Clear screen

    lda #$00                    // Set the background color for the game area
    sta BGCOL0
    lda #$00                    // Set the background color for the border
    sta EXTCOL

    lda #DemoSpriteMask
    sta SPENA

    lda #%11111110              // Multicolour balls and explosions
    sta SPMC
    lda #$01                    // Color light gray
    sta SPMC0                   // Set shared multicolor #1
    lda #$0b                    // Color dark gray
    sta SPMC1                   // Set shared multicolor #2

    lda #$00                    // Disable xpand-y
    sta MSIGX                   // Start all sprites in the playfield
    sta SPRYEXP

    lda #%00000001              // Expand horizontally for wider paddle
    sta SPRXEXP

    lda #$00                    // Set sprite/background priority
    sta SPBGPR

    lda #$00
    sta SPSPCL                  // Init sprite collision
    sta SPBGCL                  // Init sprite collision

    lda #$01                    // Set sprite #0 - the paddle individual color
    sta SP0COL
    lda #$0c                    // Set sprite #1 - ball individual color (medium gray)
    sta SP0COL+1
    lda #$05                    // Set sprite #2 - ball individual color
    sta SP0COL+2
    lda #$06                    // Set sprite #3 -ball individual color
    sta SP0COL+3

    jsr paddle_disable_wide_silent // Ensure the paddle uses the default geometry

    lda #$03
    asl
    tay
    lda BallFramePtr,y
    sta SPRITE0PTR+1            // Sprite #1 - ball #1
    sta SPRITE0PTR+2            // Sprite #2 - ball #2
    sta SPRITE0PTR+3            // Sprite #3 - ball #3

	/*
	    Set character set pointer to our custom set, turn off
	    multicolor for characters

        The character set pointer is three bits (1-3) in $d018, indicating which $0800 (2048)
        block is used.

        $d018:  %----XXX-

        To calculate: character set vector / $800 rotated/shifted left one bit

        $d018 needs the bits masked, some of them are set at startup (default $1000 -> block 2 -> %----010-)

	*/
    .var charSlotBits = charset / $0800 << 1

	lda VMCSB
    and #%11110001              // Mask the three charset location bits (1-3)
    ora #charSlotBits           // Set chars location to 5 * $0800 = $2800 for displaying the custom font
    sta VMCSB                   // Bits 1-3 ($0400 + 512 .bytes * low nibble value) of $D018 sets char location
                                // $400 + $200*$0E = $3800
    lda SCROLX                  // Turn off multicolor for characters
    and #%11101111              // by clearing bit #4 of $D016
    sta SCROLX

    jsr start_intro_sequence    // Show Koala screen before intro

    jsr init_irq                // Initialize the IRQ
    jmp loop                    // Go go the endless main loop

/*******************************************************************************
 MAIN LOOP
*******************************************************************************/
loop:
jmp loop

/*******************************************************************************
 INTRO SEQUENCE
*******************************************************************************/
start_intro_sequence:
    sei                         // Avoid KERNAL IRQs while setting up the picture
    lda #TITLE_DURATION
    sta introImageTimer

    lda #MUSIC_TITLE
    jsr Score.init

    lda CI2PRA
    sta titleScreenBinaryVicBankBackup
    lda VMCSB
    sta titleScreenBinaryVmcsbBackup
    lda SCROLX
    sta titleScreenBinaryScrolxBackup
    lda SCROLY
    and #$7f                    // Bit 7 reads the live raster but writes the IRQ line high bit
    sta titleScreenBinaryScrolyBackup
    lda CI2DDRA
    sta titleScreenBinaryCi2ddraBackup

    lda #$00
    sta SPENA                   // Hide sprites while showing the picture

    lda titleScreenBinaryCi2ddraBackup
    ora #%00000011              // Ensure CIA2 port A low bits are outputs for VIC bank select
    sta CI2DDRA

    lda titleScreenBinaryVicBankBackup
    and #%11111100
    ora #TITLE_BANK_VALUE
    sta CI2PRA

    lda #TITLE_SCROLY_VALUE
    sta SCROLY

    lda #TITLE_SCROLX_VALUE
    sta SCROLX

    lda #TITLE_VMCSB_VALUE
    sta VMCSB

    lda titleScreenBinaryBackgroundColor
    sta EXTCOL
    sta BGCOL0
    lda #$01                    // Default
    sta BGCOL1
    lda #$02                    // Default
    sta BGCOL2

    jsr intro_copy_koala_colors

    lda #MODE_INTRO_IMAGE
    sta mode
rts

intro_image_tick:
    lda introImageTimer
    beq intro_image_done
    dec introImageTimer
    bne intro_image_return

intro_image_done:
    jsr finish_intro_sequence
intro_image_return:
rts

finish_intro_sequence:
    ldx #1
    stx nextDemoLevel
    dex
    stx CurrentLevel
    jsr load_level_screen

    lda titleScreenBinaryVicBankBackup
    sta CI2PRA
    lda titleScreenBinaryVmcsbBackup
    sta VMCSB
    lda titleScreenBinaryCi2ddraBackup
    sta CI2DDRA
    lda titleScreenBinaryScrolxBackup
    sta SCROLX
    lda titleScreenBinaryScrolyBackup
    sta SCROLY

    lda #$00
    sta BGCOL0
    sta EXTCOL

    lda #MODE_INTRO
    sta mode

reset_demo_screen:
    jsr paddle_disable_wide_silent
    lda #<DemoScreenFrames
    sta demoFramesLeft
    lda #>DemoScreenFrames
    sta demoFramesLeft+1
    lda CurrentLevel
    beq !intro+
    jsr reset_level_ball
    jmp !publish+
!intro:
    jsr draw_selector
    lda #DemoBallCount
    sta BallCount
    jsr reset_sprite_data
    lda #DemoSpriteMask
    sta SPENA
!publish:
    // Select port 1 before the first SID potentiometer conversion.
    lda #$7f
    sta CIAPRA
    jsr publish_ball_positions

    jsr gameUpdateHighScore
    jsr gameUpdateScore
demo_screen_ready:
    rts

// Animated intro -> power-up guide -> level demo -> high scores.
advance_demo_screen:
    lda #0
    sta SPENA
    lda demoPage
    beq !show+
    ldx #0
    stx demoPage
    cmp #GuidePage
    beq !level+
    lda #MUSIC_TITLE
    jsr Score.init
    ldx #0                      // Return from high scores to screen zero
    jmp !load+
!show:
    lda CurrentLevel
    bne !scores+
    lda #GuidePage
    sta demoPage
    lda #<GuideFrames
    sta demoFramesLeft
    lda #>GuideFrames
    sta demoFramesLeft+1
    jsr load_power_guide
guide_ready:
    jsr gameUpdateHighScore
    jmp gameUpdateScore
!scores:
    lda #ScoresPage
    sta demoPage
    lda #NoPlace
    sta entryRank
    lda #<BoardFrames
    sta demoFramesLeft
    lda #>BoardFrames
    sta demoFramesLeft+1
    jsr draw_board
    result_line(20, 7, demoPrompt, 12, 3)
    lda #MUSIC_HIGH_SCORE
    jsr Score.init
board_ready:
    rts
!level:
    ldx nextDemoLevel
    inc nextDemoLevel
    cpx #NumberOfLevels
    bne !load+
    lda #1
    sta nextDemoLevel
!load:
    stx CurrentLevel
    jsr load_level_screen
    jmp reset_demo_screen

intro_copy_koala_colors:
    ldx #$00
intro_copy_koala_colors_loop:
    .for (var i=0; i<TITLE_COLOR_PAGES; i++) {
        lda titleScreenBinaryColors + i*$100, x
        sta COLORRAM + i*$100, x
    }
    inx
    bne intro_copy_koala_colors_loop
rts

/*
    Initialie the variables so that they are correct for starting a new game
*/
initialize_game_variables:
    jsr paddle_disable_wide_silent
    lda #$01
    sta BallCount               // We start with only one ball
    lda #%00000011              // Disable the balls we are not using
    sta SPENA
    jsr reset_sprite_data
    lda #LEVEL_PENDING_NONE
    sta LevelCompletePending
    jsr gameResetExtraLifeThreshold
rts

start_game:
    lda #MODE_SERVE
    sta mode
    lda #0
    sta demoPage
    sta gravityPhase
    sta wHudLives+1
    sta wHudScore+2
    sta wHudScore
    sta wHudScore+1
    jsr initialize_game_variables

    // Load the first level
    lda #$01
    sta CurrentLevel
    lda #NumberOfLives
    sta wHudLives

    jsr load_level
    // This IRQ also ticks the text timer, before the first play call.
    set_text_timer(SERVE_FRAMES + 1)
    lda #MUSIC_SERVE
    jmp Score.init

/*******************************************************************************
 DEMO INPUT

 - Determine which ball is lowest (having the highest YL value)
 - Use that ball's x-position to determine paddle position
 - Alternate off-centre hits, allowing for the paddle width and side walls.
*******************************************************************************/
demo_input:
    lda CurrentLevel
    ora demoPage
    beq !intro+
    jsr demo_difficulty
    bcc !fire+
    stx difficulty
    lda #0                      // Let the first fire press select the controller
    beq start_with_controller
!intro:
    jsr select_difficulty
!fire:
    // The button that starts the game selects the controller until game over.
    lda CIAPRB
    eor #$ff
    and #(MouseFire | PaddleFire)
    beq demo_input_continue
    and #MouseFire
    bne start_with_controller
    lda #PaddleFire
start_with_controller:
    sta controlButton
    lda SIDPOTX
    and #$7e
    sta previousMouseX
    jmp start_game

demo_input_continue:
    lda demoFramesLeft
    ora demoFramesLeft+1
    bne !count+
    jsr advance_demo_screen
!count:
    lda demoFramesLeft
    bne !+
    dec demoFramesLeft+1
!:
    dec demoFramesLeft
    lda demoPage
    beq !+
    rts
!:

    // Track the lowest ball. Prefer the higher sprite number on a tie.
    ldy #spritelen
    ldx BallCount
    .for (var ball = 2; ball <= MaxBallCount; ball++) {
        cpx #ball
        bcc !tracked+
        lda SpriteMem + ball*spritelen + yl
        cmp SpriteMem + yl,y
        bcc !+
        ldy #ball*spritelen
    !:
    }
!tracked:
demo_aim_paddle:
    // Find the paddle X for a centre hit, then aim eight pixels to
    // either side. Clamping the wrong side can give a vertical return
    // indefinitely, especially after picking up the wide paddle.
    lda SpriteMem + xl,y
    clc
    adc #BallCenterOffset
    sec
    sbc paddleCenterCurrent
    cmp #PaddleLeftBounds+PaddleAngleDemo
    bcc !right+
    clc
    adc #PaddleAngleDemo
    cmp paddleRightBoundCurrent
    bcc !choose+
    bne !left+
!choose:
    ldx demoInputToggle
    beq !apply+
!left:
    sec
    sbc #2*PaddleAngleDemo
    jmp handle_paddle_bounds
!right:
    clc
    adc #PaddleAngleDemo
!apply:
    jmp handle_paddle_bounds

decide_on_input:
    // Reset the fire button flag
    lda #%00000000
    sta bFireButtonPressed

    lda mode
    cmp #MODE_INTRO
    bne paddle_input
    jmp demo_input

/*******************************************************************************
 PLAYER/PADDLE INPUT
*******************************************************************************/
paddle_input:
    lda controlButton
    bne !chosen+
    lda CIAPRB
    eor #$ff
    and #(MouseFire | PaddleFire)
    beq read_controller
    sta controlButton
!chosen:
    lda CIAPRB
    and controlButton
    bne read_controller
    lda #1
    sta bFireButtonPressed

read_controller:
    lda SIDPOTX
    ldx controlButton
    cpx #PaddleFire
    bne mouse_input               // Keyboard starts default to the 1351
    eor #$ff                    // Paddles report an absolute, reversed position
absolute_paddle_position:
    // Keep the same dial angle centred after the paddle grows.
    ldx paddleCenterCurrent
    cpx #PaddleCenterNormal
    beq handle_paddle_bounds
    sec
    sbc #PaddleCenterWide-PaddleCenterNormal
    bcs handle_paddle_bounds
    lda #PaddleLeftBounds
    bne handle_paddle_bounds

mouse_input:
    // The 1351 reports a wrapping six-bit counter in POTX bits 1..6.
    // Ignore bit 0 before subtraction so noise cannot move a stationary paddle.
    and #$7e
    tax
    sec
    sbc previousMouseX
    stx previousMouseX
    and #$7e
    eor #$40                    // Bias the signed delta (-32..31) by 32
    lsr
    clc
    adc SpriteMem
    sec
    sbc #32
    bcs handle_paddle_bounds
    lda #PaddleLeftBounds       // Underflow at the left edge

    // Update paddle position unless it will end up outside the playing area
    handle_paddle_bounds:
    clc
    cmp #PaddleLeftBounds       // Compare with the minimum value
    bcs piNotLess               // If carry is set (number >= minValue), branch to piNotLess
    lda #PaddleLeftBounds       // If carry is clear (number < minValue), load the minimum value into the accumulator
    piNotLess:
    clc
    // Now check if the number is greater than the maximum value
    cmp paddleRightBoundCurrent // Compare with the maximum value
    bcc piNotGreater            // If carry is clear (number < maxValue), branch to piNotGreater
    lda paddleRightBoundCurrent // If carry is set (number >= maxValue), load the maximum value into the accumulator
    piNotGreater:
    sta SpriteMem               // Store the paddle x-position
rts

/*******************************************************************************
 INITIALIZE INTERRUPTS
*******************************************************************************/
init_irq:
    sei
    lda #<irq_1
    ldx #>irq_1
    sta IRQRAMVECTOR
    stx IRQRAMVECTOR+1          // Set interrupt addr
    lda #$7f
    sta CIAICR                  // Timer A off on cia1/kb
    sta CI2ICR                  // Timer A off on cia2
    lda #$81
    sta IRQMSK                  // Raster interrupts on
    /*
    lda #$1b                    // Screen ctrl: default
    sta SCROLY
    */
    lda #$01
    sta RASTER                  // Interrupt at line 1

    lda CIAICR                  // Clrflg (cia1)
    lda CI2ICR                  // Clrflg (cia2)
    asl VICIRQ                  // Clr interrupt flag (just in case)
    cli
    rts

/*******************************************************************************
 HANDLE INPUT AND SPRITE MOVEMENT DURING INTERRUPT
*******************************************************************************/
// Screen copies take several frames. The KERNAL saves A/X/Y. Preserve the
// copy counter too, since SIDScore uses $fb-$fc as temporary storage.
irq_loading:
    asl VICIRQ
    lda MEMCP_CNTVECT
    pha
    lda MEMCP_CNTVECT+1
    pha
loading_music_tick:
    jsr Score.play
    lda diskBusy
    beq !+
    inc diskPulse
    lda diskPulse
    lsr
    lsr
    and #7
    tax
    lda diskColors,x
    sta EXTCOL
!:
    pla
    sta MEMCP_CNTVECT+1
    pla
    sta MEMCP_CNTVECT
    jmp IRQROMEXIT

irq_1:
    // Clear the raster interrupt flag in order to make sure that a new
    // interrupt is not allowed to start while processing the current.
    asl VICIRQ

    lda mode
    cmp #MODE_TALLY
    bcc music_tick
    jsr result_tick
    jmp IRQROMEXIT

music_tick:
    jsr Score.play              // Advance music and queued effects once per frame
    lda mode
    cmp #MODE_INTRO_IMAGE
    bne irq_audio_done
    jsr intro_image_tick
    jmp IRQROMEXIT

irq_audio_done:
    lda demoPage
    bne !input+
    jsr publish_ball_positions
    jsr publish_blasts
    jsr publish_hud_sparkles
!input:
    lda SpriteMem
    sta previousPaddleX
    jsr decide_on_input         // Decide whether or not to do the paddle or demo input

    lda demoPage
    beq !+
    jmp IRQROMEXIT
!:
    jsr measure_paddle_motion
    lda LevelCompletePending
    cmp #LEVEL_PENDING_SHOW_MESSAGE
    bne check_text_timer
    lda textTimer
    ora textTimer+1
    bne check_text_timer
    jsr paddle_disable_wide     // End a width bonus before the next level cue
    LIBSCREEN_TIMED_TEXT(well_done_text)
    lda #LEVEL_PENDING_ADVANCE
    sta LevelCompletePending

check_text_timer:
    lda textTimer
    ora textTimer+1
    beq start_loop              // Jump if there is not a timer running (textTimer == 0)
    lda textTimer
    bne !+
    dec textTimer+1
!:
    dec textTimer
    lda textTimer
    ora textTimer+1
    beq timed_text_expired
    jsr timed_text_update_colors
    jmp start_loop

timed_text_expired:
    jsr clear_timed_text        // Replace the text with the original background

    lda mode
    cmp #MODE_SERVE
    bne check_level_advance
    lda #MODE_GAME
    sta mode
    lda #MUSIC_GAME
    jsr Score.init
    jmp start_loop

check_level_advance:
    lda LevelCompletePending
    cmp #LEVEL_PENDING_ADVANCE
    bne check_mode_end
    lda mode
    cmp #MODE_GAME
    bne skip_level_advance
    lda #LEVEL_PENDING_NONE
    sta LevelCompletePending
    jsr advance_level
    jmp start_loop

skip_level_advance:
    lda #LEVEL_PENDING_NONE
    sta LevelCompletePending
    jmp check_mode_end

check_mode_end:
    // The end game mode will show a timed text, allow the paddle to be moved
    // but will not animate the balls
    lda mode
    cmp #MODE_END
    bne start_loop

    jsr begin_tally
    jmp IRQROMEXIT

    start_loop:
    jsr prepare_gravity

    lda bFireButtonPressed
    beq paddle_default_color
    lda #$03                // Cyan is a pretty color
    bne paddle_color_apply
paddle_default_color:
    lda #$01                // Paddle default color
paddle_color_apply:
    sta SP0COL

    // Move the paddle even when a timed message freezes the balls.
    lda SpriteMem
    sta SP0X
    lda SpriteMem+yl
    sta SP0Y
    jsr publish_sparkles
    jsr publish_trail
    lda #1
    sta SpriteIndex
animation_loop:
    lda #0
    sta spriteRemoved
    lda textTimer
    ora textTimer+1
    beq normal_motion
    jsr animate_ball
    jmp next_sprite

    normal_motion:
        jsr apply_paddle_magnetism
        jsr follow_paddle       // in case the ball has been captured
        ldx SpriteIndex
        lda spriteOffsets,x
        tax
        lda SpriteMem+xl,x
        sta prevX,x
        lda SpriteMem+yl,x
        sta prevY,x
        jsr move_vertically
        lda spriteRemoved
        beq normal_motion_continue
        cmp #2
        beq animation_loop
        lda BallCount
        sta SpriteIndex
        jmp next_sprite

    normal_motion_continue:
        jsr move_horizontally
        jsr check_brick_collision
        jsr check_paddle_collision
        jsr animate_ball
        lda mode
        cmp #MODE_INTRO
        bne next_sprite
        jsr resolve_demo_move

    next_sprite:
        lda SpriteIndex
        cmp BallCount
        beq done
        inc SpriteIndex
        jmp animation_loop

    done:
        // Gameplay resolves pairs after all balls have moved.
        lda mode
        cmp #MODE_INTRO
        beq !+
        lda textTimer
        ora textTimer+1
        bne !+
        jsr check_ball_collisions
    !:
    jsr blast_tick
    jsr pulse_pickups
irq_animation_end:
        // IRQ entry already acknowledged this frame. Keep any tick pending after a level change.
        jmp IRQROMEXIT          // set flag and end

/*******************************************************************************
 LOAD DATA
*******************************************************************************/

// Each screen supplies 1000 codes and 1000 colours. Keep the original
// colour high bits and append the game-specific level data separately.
.macro level_data(screenStart, bricks, startX, startY) {
    .if (* - screenStart != 2000) .error "Expected a 40 x 25 screen"
    .byte bricks, startX, startY
}

// Keep both intro screens resident. The guide has no playable level data.
guide_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/power-ups.screen", "both", $80)
    level_data(!raw-, 0, 0, 0)
}
guide_end:

* = * "Level Data - Intro"
level0_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/intro.screen", "both", $80)
    level_data(!raw-, 5, 116, 103)
}
level0_end:
.if (* > TITLE_SCREEN_ADDR) .error "Intro screens overlap title screen"
.if (LevelBuffer + LevelBytes > $1c00) .error "Level buffer overlaps graphics"

// VIC bank zero, directly after the BASIC stub and below the disk buffer.
*=$0840 "Dynamite explosions"
explosionStart:
    CCSprite("graphics/explosion.sprite")
.if (* - explosionStart != 8 * 64) .error "Expected eight explosion frames"
* = * "Paddle sparkles"
sparkleStart:
    CCSprite("graphics/sparkle.sprite")
.if (* - sparkleStart != 7 * 64) .error "Expected seven sparkle frames"
.if (* > PackedLevel) .error "Effect sprites overlap disk buffer"

/*******************************************************************************
 INTRO KOALA DATA
*******************************************************************************/

* = TITLE_BITMAP_ADDR "Title Koala bitmap"
titleScreenBinaryBitmap:
    CCBitmap("title.bitmap", "bitmap")

* = TITLE_SCREEN_ADDR "Title Koala screen"
titleScreenBinaryScreen:
    CCBitmap("title.bitmap", "screen")

*=$1c00 "Title Koala colours"
titleScreenBinaryColors:
    CCBitmap("title.bitmap", "colors")
titleScreenBinaryBackgroundColor:
    CCBitmap("title.bitmap", "background")

// The space above the sprite tables ends at the VIC-II character set.
* = physicsStart "Ball physics"
#import "library/physics.asm"
.if (* > $2740) .error "Ball physics overlaps trail sprites"

* = $2740 "Power shot trail"
trailStart:
    CCSprite("graphics/trail.sprite")
.if (* - trailStart != 3 * 64) .error "Expected three trail sprites"

// The first directory entry boots the game. Each level loads at the same address.
.disk [filename="ricochet.d64", name="RICOCHET!", id="cc 2a"] {
    [name="RICOCHET", type="prg", segments="Default"],
    [name="LEVEL1", type="prg", segments="Level1"],
    [name="LEVEL2", type="prg", segments="Level2"],
    [name="LEVEL3", type="prg", segments="Level3"],
    [name="LEVEL4", type="prg", segments="Level4"],
    [name="LEVEL5", type="prg", segments="Level5"],
    [name="LEVEL6", type="prg", segments="Level6"],
    [name="LEVEL7", type="prg", segments="Level7"],
    [name="LEVEL8", type="prg", segments="Level8"],
    [name="LEVEL9", type="prg", segments="Level9"],
    [name="LEVEL10", type="prg", segments="Level10"]
}

.segment Level1 [start=PackedLevel]
level1_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/breakout.screen")
    level_data(!raw-, 55, 116, 79)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level2 [start=PackedLevel]
level2_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/dig-dug.screen")
    level_data(!raw-, 69, 116, 79)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level3 [start=PackedLevel]
level3_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/flowers.screen")
    level_data(!raw-, 48, 116, 87)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level4 [start=PackedLevel]
level4_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/pac-man.screen")
    level_data(!raw-, 101, 116, 79)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level5 [start=PackedLevel]
level5_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/three-balls.screen")
    level_data(!raw-, 55, 116, 79)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level6 [start=PackedLevel]
level6_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/invaders.screen", "both", $80)
    level_data(!raw-, 84, 20, 71)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level7 [start=PackedLevel]
level7_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/ladybug.screen")
    level_data(!raw-, 81, 20, 87)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level8 [start=PackedLevel]
level8_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/block-drop.screen")
    level_data(!raw-, 56, 20, 71)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level9 [start=PackedLevel]
level9_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/sky-girders.screen")
    level_data(!raw-, 50, 20, 71)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"

.segment Level10 [start=PackedLevel]
level10_chars:
.modify CCPack() {
!raw:
    CCScreen("graphics/star-swarm.screen")
    level_data(!raw-, 84, 20, 71)
}
.if (* >= LevelBuffer) .error "Packed screen exceeds the disk buffer"
