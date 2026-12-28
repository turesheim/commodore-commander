// The score owns the SID voices, priorities and envelopes. Preserve the
// collision handler's registers and ignore simulated hits in the title demo.
.macro game_effect(trigger) {
    php
    pha
    lda mode
    cmp #MODE_GAME
    bne !+
    txa
    pha
    tya
    pha
    jsr trigger
    pla
    tay
    pla
    tax
!:
    pla
    plp
    rts
}

sfx_play_launch:        game_effect(Score.tune6.effect_Launch)
sfx_play_paddle_hit:    game_effect(Score.tune6.effect_PaddleHit)
sfx_play_paddle_power:  game_effect(Score.tune7.effect_PaddlePower)
sfx_play_brick_score:   game_effect(Score.tune7.effect_BrickScore)
sfx_play_ball_lost:     game_effect(Score.tune8.effect_BallLost)
sfx_play_paddle_shrink: game_effect(Score.tune8.effect_PaddleShrink)
sfx_play_level_start:   game_effect(Score.tune9.effect_LevelStart)
sfx_play_paddle_grow:   game_effect(Score.tune9.effect_PaddleGrow)
sfx_play_extra_life:    game_effect(Score.tune10.effect_ExtraLife)
sfx_play_magnet:        game_effect(Score.tune11.effect_Magnet)
sfx_play_extra_ball:    game_effect(Score.tune12.effect_ExtraBall)
sfx_play_explosion:     game_effect(Score.tune13.effect_Explosion)
