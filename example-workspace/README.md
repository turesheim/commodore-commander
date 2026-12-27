# Commodore Commander examples

Open this folder as a workspace so Commander can find the build tasks and
launch configurations in `.theia`.

**[Play Ricochet!](ricohet/README.md)** A few Itema AS engineers started
this brick breaker for fun at a 2020 hackathon. Today it brings assembly,
sprites, screen editing and SIDScore together in one playable example.
Right-click [ricochet.asm](ricohet/ricochet.asm) and choose **Build and run
in emulator**. The game builds to `out/ricochet.prg`. After the title screen,
click **CAPTURE** in the emulator and press fire to play. Move the paddle
as the ball lands to add spin.

To debug a rebound, choose **Ricochet!** in **Run and Debug**, set a
breakpoint at `swept_brick` in [physics.asm](ricohet/library/physics.asm)
and press **F5**.

For a smaller project, try [a BASIC greeting](basic/greeting.bas) or
[the Kick Assembler examples](kickassembler/README.md).
