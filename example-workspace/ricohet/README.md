# Ricochet!

In 2020, a few engineers at Itema AS built this C64 game for fun during a
hackathon. It grew into a Commodore Commander showcase that you can play,
debug and change.

Steer the paddle to keep the ball in play and clear seven screens of bricks.
Hit near the centre for a straight rebound or near an edge for an angled
shot. Move the paddle at impact to add spin. Press fire as the ball lands
for a stronger bounce. Some bricks widen the paddle, attract the ball or
release an extra ball. You lose a life when the last ball falls.

Open the parent **example-workspace** folder in Commodore Commander. The
build tasks and launches live in that folder’s `.theia` directory.

## Run the demo

1. Open [ricochet.asm](ricochet.asm). In **Run and Debug**, choose **Ricochet!**. Press **Ctrl+F5** to run or **F5** to debug. Both build first.
2. Let the bitmap title run for about five seconds. Three animated balls
   and an automatic paddle take over. You can leave this running hands-free.
3. Click **CAPTURE** in the Emulator view, then left-click to start.
   Move the mouse horizontally to steer. Left-click to launch a resting ball
   or hold the button for a stronger bounce. Press **Esc** to release the mouse.

The launch emulates a Commodore 1351 mouse on port 1. On a C64, connect a
1351 in proportional mode or a paddle to port 1. Start with the left mouse
button or the paddle button to select that controller for the game.

Choose **Itema title screen in VICE** to study the same bitmap in isolation.
[koala.asm](koala.asm) is a short example of loading a Koala image, selecting
the VIC-II bitmap mode and copying colour RAM.

## Walk through a frame

- Set a breakpoint on the first instruction of `finish_intro_sequence` in
  [ricochet.asm](ricochet.asm). Start with **F5**. Step through the switch from
  bitmap mode to the custom character set.
- Continue to a breakpoint in `demo_input`. Open **View → C64 Visual Debugger**
  and inspect the screen at `$0400`, the character set at `$2800` and the
  sprite pointers at `$07F8`. Compare the moving balls with the frames in
  [ball.sprite](graphics/ball.sprite).
- Follow `irq_1` to see how `Score.play` advances the music and effects
  together. Open [library/audio.asm](library/audio.asm) to trace the named
  effects back to the score declared at the top of [ricochet.asm](ricochet.asm).
- Break at `swept_brick` in [library/physics.asm](library/physics.asm) to
  see which edge of the ball entered a brick. The ball keeps fractional
  movement in sixteenths of a pixel and can move up to seven pixels per
  axis per frame. The next interrupt publishes the resolved coordinates
  before the raster reaches the playfield.
- To inspect gameplay, break at `start_game` and watch `CurrentLevel`,
  `BrickCount` and `wHudScore` while playing.

## Change the artwork

Save the screen, character set or sprite, then rebuild and relaunch.
The `CCScreen`, `CCCharset` and `CCSprite` macros read the saved files directly.

| Editor document | Build input | Where to see the result |
| --- | --- | --- |
| [intro.screen](graphics/intro.screen) | Saved screen | Automatic demo after the title |
| [level-1.screen](graphics/level-1.screen) | Saved screen | First playable level |
| [itema.charset](graphics/itema.charset) | Saved character set | Shared glyphs across all screens |
| [paddle.sprite](graphics/paddle.sprite) and [paddle-wide.sprite](graphics/paddle-wide.sprite) | First frame | Normal and wide paddle |
| [logo-swoosh.sprite](graphics/logo-swoosh.sprite) and [logo-ball.sprite](graphics/logo-ball.sprite) | First frame | Two layers of the logo |
| [ball.sprite](graphics/ball.sprite) | All frames | Twelve multicolour animation frames |

The game doubles the paddle width in hardware and overlays the two logo
layers. Edit the first frame of each static sprite. The sprite layout
and frame selection live in [library/sprites.asm](library/sprites.asm).

All seven levels use the same workflow. Choose a screen from [level 2](graphics/level-2.screen), [level 3](graphics/level-3.screen), [level 4](graphics/level-4.screen), [level 5](graphics/level-5.screen), [level 6](graphics/level-6.screen) or [level 7](graphics/level-7.screen)
and save your edits. The ball’s starting position
is set separately in each `level_data` call in [ricochet.asm](ricochet.asm).

For a first change, recolour a few cells in the intro and save.
Changing colours leaves the collision codes intact. Keep screens at 40 × 25
and retain all twelve ball frames. All eight screens link to the shared character set.
Save a glyph change to refresh the open screen previews.

## Change the sound

Open [the shared score](Ricochet.sidscore) to preview the
title, serve, game over, high score and gameplay tunes (1–5). Tunes 6–12
preview the individual effects. Rebuild the game to hear your edits in play.
