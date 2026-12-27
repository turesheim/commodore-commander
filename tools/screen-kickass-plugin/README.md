# CCScreen, CCCharset, CCSprite and CCBitmap for Kick Assembler

The IDE ships the compiled plugin in
`packages/theia-extension/assets/kickassembler/cc-screen.jar`. It works
independently of SIDScore. See the [screen editor guide](../../bundled-docs/screen-editor-format.md#use-a-screen-in-kick-assembler),
[character set guide](../../bundled-docs/character-set-format.md#use-a-character-set-in-kick-assembler)
[sprite guide](../../bundled-docs/sprite-editor-format.md#use-sprites-in-kick-assembler)
and [bitmap guide](../../bundled-docs/bitmap-editor.md) for the macro arguments.

To rebuild with JDK 21, install Gson once with
`mvn dependency:get -Dartifact=com.google.code.gson:gson:2.13.2` or set
`GSON_JAR` to the absolute path of that jar. Run `./build.sh`. The output
includes Gson and its Apache 2.0 license. Assembly requires no downloads.

For standalone assembly, put KickAss.jar and cc-screen.jar on the Java
classpath and run `kickass.KickAssembler`.
