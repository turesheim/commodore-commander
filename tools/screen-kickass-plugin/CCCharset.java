// SPDX-License-Identifier: EPL-2.0
package net.resheim.cc.kickass;

import java.io.IOException;
import java.util.HexFormat;
import kickass.plugins.interf.general.IEngine;
import kickass.plugins.interf.general.IValue;
import kickass.plugins.interf.macro.IMacro;
import kickass.plugins.interf.macro.MacroDefinition;

/** Emit eight bytes per glyph in screen-code order, without a load address. */
public final class CCCharset implements IMacro {
  private static final int GLYPHS = 256;
  private static final int ROWS = 8;

  @Override
  public MacroDefinition getDefinition() {
    MacroDefinition definition = new MacroDefinition();
    definition.setName("CCCharset");
    return definition;
  }

  @Override
  public byte[] execute(IValue[] args, IEngine engine) {
    if ((args.length != 1 && args.length != 3) || !args[0].hasStringRepresentation()
        || (args.length == 3 && (!args[1].hasIntRepresentation() || !args[2].hasIntRepresentation()))) {
      engine.error("Expected CCCharset(\"file.charset\" [, firstGlyph, count])");
      return new byte[0];
    }
    String filename = args[0].getString();
    int first = args.length == 3 ? args[1].getInt() : 0;
    int count = args.length == 3 ? args[2].getInt() : GLYPHS;
    try {
      if (first < 0 || first >= GLYPHS || count < 1 || count > GLYPHS - first) {
        throw new IllegalArgumentException("expected a non-empty glyph range within 0..255");
      }
      var document = AssetDocument.read(engine.getFile(filename).toPath(), "commodore-commander.charset");
      var data = document.get("glyphs");
      if (data == null || !data.isJsonArray() || data.getAsJsonArray().size() != GLYPHS) {
        throw new IllegalArgumentException("expected 256 glyphs");
      }
      var glyphs = data.getAsJsonArray();
      byte[] bytes = new byte[count * ROWS];
      for (int i = first; i < first + count; i++) {
        var glyph = glyphs.get(i);
        if (!glyph.isJsonPrimitive() || !glyph.getAsJsonPrimitive().isString()
            || glyph.getAsString().length() != ROWS * 2) {
          throw new IllegalArgumentException("expected 16 hex digits for glyph " + i);
        }
        try {
          byte[] rows = HexFormat.of().parseHex(glyph.getAsString());
          System.arraycopy(rows, 0, bytes, (i - first) * ROWS, ROWS);
        } catch (IllegalArgumentException e) {
          throw new IllegalArgumentException("invalid hex digits for glyph " + i, e);
        }
      }
      return bytes;
    } catch (IOException | RuntimeException e) {
      engine.error("Cannot assemble character set " + filename + ": " + e.getMessage());
      return new byte[0];
    }
  }
}
