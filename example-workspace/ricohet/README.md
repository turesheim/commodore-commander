# Ricochet!

In 2020, a few engineers at Itema AS built this C64 game for fun during a
hackathon. It grew into a Commodore Commander showcase that you can play,
debug and change.

Steer the paddle to keep the ball in play and clear ten screens of bricks.
Hit near the centre for a straight rebound or near an edge for an angled
shot. Move the paddle at impact to add spin. Press fire as the ball lands
for a stronger bounce. Some bricks widen the paddle, attract the ball or
release an extra ball. You lose a life when the last ball falls.

Gold sparkles mark a wide paddle. It grows eight pixels on each side,
shifting inward if a wall is in the way. Cyan sparkles mark a magnet hit.
The magnet pulls the ball toward your paddle. It breaks bricks and collects
power-ups with a slight bounce, passing through speed pads and other balls.
Keep the paddle under it to catch it, then press fire to launch it again.
The score sparkles gold when you collect **×2**. The lives counter sparkles
green when you earn an extra life. Both counters can sparkle together.
Sparkles pause while Dynamite uses sprites 4–7.

Power-ups and directional speed pads pulse every 240 ms on PAL.
Each colour lasts 60 ms.
The whole brick brightens from dark green, dark blue, dark grey or brown
through light green, light blue, light grey or orange to white. It fades
back through the same middle colour.

Hit **Dynamite** (screen codes `$84/$85`) in the centre of Three Balls to
blow up breakable bricks within two brick positions. The blast spreads to
four neighbours, four diagonals and four outer tips. Each brick scores once.
Walls and speed pads survive. A bonus destroyed by the blast scores points
without activating its effect. Keep playing while the explosions run.

Hit **Drill** to pass through
the next three ordinary bricks without bouncing. Hit the **×2** brick
to double the points for the next eight bricks. All balls share both bonuses.
You can combine them, and both reset when the next level loads.

Open the parent **example-workspace** folder in Commodore Commander. The
build tasks and launches live in that folder’s `.theia` directory.

## Run the demo

After the title image, the automatic paddle plays the three-ball intro for
20 seconds. A ten-second [power-up guide](graphics/power-ups.screen) pairs
each power-up and speed pad with its symbol. The next level plays for
20 seconds, starting with one ball at the
normal drop point. The top ten scores appear for eight seconds before the
intro returns. The title music continues through the leaderboard and
back into the intro. The sequence wraps after level ten.

Press fire on any of these screens to start a game. During the guide, level
demo or leaderboard, press **1**, **2** or **3** to start on Easy, Normal
or Hard.

1. Open [ricochet.asm](ricochet.asm). In **Run and Debug**, choose **Ricochet!**. Press **Ctrl+F5** to run or **F5** to debug. Both build first.
2. Let the bitmap title run for about five seconds. Three animated balls
   and an automatic paddle take over. You can leave this running hands-free.
3. Click **CAPTURE** in the Emulator view, then left-click to start.
   Move the mouse horizontally to steer. Left-click to launch a resting ball
   or hold the button for a stronger bounce. Press **Esc** to release the mouse.

The launch emulates a Commodore 1351 mouse on port 1. On a C64, connect a
1351 in proportional mode or a paddle to port 1. Start with the left mouse
button or the paddle button to select that controller for the game.

## Difficulty and scoring

On the intro screen, use the cursor keys or press **1**, **2** or **3**.
On a C64 keyboard, hold **Shift** with a cursor key to move up or left.
The right button on a 1351 mouse cycles through the choices. Press fire
to start. The selection carries over between games.

During an automatic level demo, press **1**, **2** or **3** to start on level
one immediately at the corresponding difficulty. Mouse steering is available
right away. The first mouse or paddle button press selects the controller
for the rest of the game.

| Key | Difficulty | Ball speed | Final score |
| --- | --- | --- | --- |
| 1 | Easy | 75% | Half, rounded down |
| 2 | Normal (default) | 85%, 90%, 95%, then 100% from level 4 | Unchanged |
| 3 | Hard | 125%, capped at seven pixels per axis per frame | Double |

On Easy and Normal, the paddle catches balls up to two pixels beyond each
edge. You earn an extra life for every level you clear, including level 10.
All three difficulties award an extra life every 50 points during play.

After the last life, *Gravity* plays once. The playfield then shows the raw
score, difficulty modifier and a counter that starts at zero. Only the final
total can set a high score. Both the running score and the final result stop
at **999,999**, even when a bonus or Hard mode would take them higher.

## High scores

The leaderboard starts with ten tributes to C64 programmers and musicians
at 50 points each. Beat 50 points to earn a place on a fresh board.

If your adjusted score makes the top ten, enter **1–10 characters** on the
highlighted row. The high-score tune starts only when you enter your
name and loops while you type. Confirming your name stops the music and sparkles.
You can use letters, digits, spaces and periods. A name
must contain at least one non-space character. Use **DEL** to erase the last
character and **Return** to confirm. Earlier entries win ties. Zero scores
do not qualify.

The leaderboard stays in C64 RAM across games and level loads. Reloading
the game restores the starter entries.

### Who’s on the board?

We kept the board to ten names so it’s easy to read. The list of people we’d love to
celebrate is much longer. Plenty of other C64 programmers and musicians
deserved a spot, too. These picks are a matter of personal taste, and
everyone starts on 50 points because the order doesn’t imply a ranking.

We open with the two people behind the code and music of the C64 version
of *Arkanoid*, a fitting tribute for a game about a paddle, a ball and a
wall of bricks.

| Entry | Name | Why they’re here |
| --- | --- | --- |
| DAVID C. | David Collier | Programmed the C64 conversion of [Arkanoid](https://www.lemon64.com/game/arkanoid). |
| MARTIN G. | Martin Galway | Wrote the SID music for *Arkanoid*. |
| STAVROS F. | Stavros Fasoulas | Programmed [Sanxion](https://www.lemon64.com/game/sanxion), with its simultaneous overhead and side views. |
| ROB H. | Rob Hubbard | Composed the loading music for *Sanxion* and the soundtrack to [Monty on the Run](https://www.lemon64.com/game/monty-on-the-run). |
| MANFRED T. | Manfred Trenz | Programmed the side-scrolling shooter [Katakis](https://www.c64-wiki.com/wiki/Katakis). |
| CHRIS H. | Chris Hülsbeck | Wrote music for *Katakis* and [The Great Giana Sisters](https://www.lemon64.com/game/great-giana-sisters). |
| JOHN T. | John Twiddy | Programmed the isometric adventure [Last Ninja 2](https://www.lemon64.com/game/last-ninja-2). |
| MATT G. | Matt Gray | Composed the soundtrack to *Last Ninja 2*. |
| ANDREW B. | Andrew Braybrook | Created both [Uridium](https://www.lemon64.com/game/uridium) and [Paradroid](https://www.lemon64.com/game/paradroid). |
| MARTIN W. | Martin Walker | Composed the music for [Armalyte](https://www.c64-wiki.com/wiki/Armalyte). |

## Run from disk

The build creates `out/ricochet.d64`. Keep it mounted as device 8.
The first PRG contains the game and intro. The separate PRG in the output
folder needs the same disk for level changes.

- **Emulator** — right-click the main ASM file and choose **Build and run in emulator**.
  The launch uses VICE virtual device traps for fast loading. F5 also uses the disk.
  If VICE stops at the ROM entry point, press F5 again to continue.
- **C64 Ultimate** — enable a drive as device 8, then right-click the main ASM
  file and choose **Build and Run on C64 Ultimate…**. Confirm the read-only
  mount and reset. Save changes to the current disk before replacing it.
- **Manual** — mount the D64 on drive 8, type `LOAD"*",8,1`, then `RUN`.
  If a level cannot load, check the disk and press fire to retry.

The border pulses while the drive loads a level. The intro and power-up
guide stay compressed in RAM so both can appear without disk access.

To keep music playing during 1541 seeks, the game copies the compatible
C64 KERNAL into the 8 KiB of RAM under ROM at `$E000–$FFFF` during startup.
Only disk loads use this copy. During serial waits the raster interrupt can
play music. When sending commands, the loader checks whether the drive is
ready before allowing a music tick. If the drive fails to take the clock line
low when switching to TALK, the loader releases the bus and retries once.
A second timeout shows the drive 8 retry prompt.
Unrecognised ROMs and virtual drives that need ROM traps use the standard
loader, so music may pause on those configurations.

Kick Assembler packs each screen and its three gameplay bytes with
`.modify CCPack()`. The ten level files occupy 28 disk blocks instead of 80.
[The loader](library/level-loader.asm) reads one packed level at `$0C00`
and expands it at `$1400–$1BD2` into 1,000 screen codes, 1,000 colours,
the brick count and two ball coordinates. Both buffers are reused for
every level. Edit the original screens and rebuild to repack the disk.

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
| [power-ups.screen](graphics/power-ups.screen) | Saved screen | Power-up guide before each level demo |
| [breakout.screen](graphics/breakout.screen) | Saved screen | First playable level |
| [itema.charset](graphics/itema.charset) | Saved character set | Shared glyphs across all screens |
| [paddle.sprite](graphics/paddle.sprite) and [paddle-wide.sprite](graphics/paddle-wide.sprite) | First frame | Normal and wide paddle |
| [sparkle.sprite](graphics/sparkle.sprite) | Seven frames | Paddle, score and lives sparkles |
| [explosion.sprite](graphics/explosion.sprite) | Eight frames | Dynamite blasts on sprites 4–7 |
| [ball.sprite](graphics/ball.sprite) | All frames | Twelve multicolour animation frames |

The Itema logo uses a 9 × 3 character block in the sidebar on every screen.
Its orange dot occupies a cell of its own. Edit the logo in the character set
at `$E8–$EF`, `$F2–$F5`, `$40–$44` and `$50–$54`.

The game doubles the paddle width in hardware. The sprite layout
and frame selection live in [library/sprites.asm](library/sprites.asm).

All ten levels use the same workflow. Choose [Breakout](graphics/breakout.screen),
[Dig Dug](graphics/dig-dug.screen), [Flowers](graphics/flowers.screen),
[Pac-Man](graphics/pac-man.screen), [Three Balls](graphics/three-balls.screen),
[Invaders](graphics/invaders.screen), [Ladybug](graphics/ladybug.screen),
[Block Drop](graphics/block-drop.screen), [Sky Girders](graphics/sky-girders.screen)
or [Star Swarm](graphics/star-swarm.screen)
and save your edits. The ball’s starting position
is set separately in each `level_data` call in [ricochet.asm](ricochet.asm).

For a first change, recolour a few cells in the intro and save.
Changing colours leaves the collision codes intact. Keep screens at 40 × 25
and retain all twelve ball frames. All twelve screens link to the shared character set.
Save a glyph change to refresh the open screen previews.

## Change the sound

Open [the shared score](Ricochet.sidscore) to preview the
title, serve, game over, high score and gameplay tunes (1–5). Tunes 6–13
preview the individual effects. Tune 13 is the Dynamite explosion. Each
destroyed brick gets a burst on voice 3. Simultaneous explosions sound
40 ms apart on PAL while the two music voices continue.
Rebuild the game to hear your edits in play.
