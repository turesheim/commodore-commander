// SPDX-License-Identifier: EPL-2.0
package net.resheim.cc.kickass;

import java.io.IOException;
import java.util.Arrays;
import kickass.plugins.interf.general.IEngine;
import kickass.plugins.interf.general.IValue;
import kickass.plugins.interf.macro.IMacro;
import kickass.plugins.interf.macro.MacroDefinition;

public final class CCBitmap implements IMacro {
  @Override
  public MacroDefinition getDefinition() {
    MacroDefinition definition = new MacroDefinition();
    definition.setName("CCBitmap");
    return definition;
  }

  @Override
  public byte[] execute(IValue[] args, IEngine engine) {
    if (args.length < 1 || args.length > 2 || !args[0].hasStringRepresentation()
        || (args.length == 2 && !args[1].hasStringRepresentation())) {
      engine.error("Expected CCBitmap(\"file.bitmap\" [, part])");
      return new byte[0];
    }
    String file = args[0].getString();
    try {
      var doc = AssetDocument.read(engine.getFile(file).toPath(), "commodore-commander.bitmap");
      AssetDocument.number(doc, "loadAddress", 0, 65535);
      byte[] data = new byte[10001];
      AssetDocument.copyHex(doc.get("data"), "bitmap data", data, 0, data.length);
      return switch (args.length == 1 ? "all" : args[1].getString()) {
        case "all" -> data;
        case "bitmap" -> Arrays.copyOfRange(data, 0, 8000);
        case "screen" -> Arrays.copyOfRange(data, 8000, 9000);
        case "colors" -> Arrays.copyOfRange(data, 9000, 10000);
        case "background" -> Arrays.copyOfRange(data, 10000, 10001);
        default -> throw new IllegalArgumentException("expected all, bitmap, screen, colors or background");
      };
    } catch (IOException | RuntimeException e) {
      engine.error("Cannot assemble bitmap " + file + ": " + e.getMessage());
      return new byte[0];
    }
  }
}
