// SPDX-License-Identifier: EPL-2.0
package net.resheim.cc.kickass;

import java.io.IOException;
import kickass.plugins.interf.general.IEngine;
import kickass.plugins.interf.general.IValue;
import kickass.plugins.interf.macro.IMacro;
import kickass.plugins.interf.macro.MacroDefinition;

/** Emit complete VIC-II slots, including each frame's unused final byte. */
public final class CCSprite implements IMacro {
  private static final int SLOT_BYTES = 64;

  @Override
  public MacroDefinition getDefinition() {
    MacroDefinition definition = new MacroDefinition();
    definition.setName("CCSprite");
    return definition;
  }

  @Override
  public byte[] execute(IValue[] args, IEngine engine) {
    if (args.length < 1 || args.length > 3 || !args[0].hasStringRepresentation()
        || (args.length >= 2 && !args[1].hasIntRepresentation())
        || (args.length == 3 && !args[2].hasIntRepresentation())) {
      engine.error("Expected CCSprite(\"file.sprite\" [, firstFrame [, count]])");
      return new byte[0];
    }
    String filename = args[0].getString();
    try {
      var document = AssetDocument.read(engine.getFile(filename).toPath(), "commodore-commander.sprite");
      var frames = document.getAsJsonArray("frames");
      // Early single-frame documents only stored the top-level data field.
      boolean legacy = frames == null || frames.isEmpty();
      int size = legacy ? 1 : frames.size();
      int first = args.length >= 2 ? args[1].getInt() : 0;
      int count = args.length == 1 ? size : args.length == 2 ? 1 : args[2].getInt();
      if (first < 0 || first >= size || count < 1 || count > size - first) {
        throw new IllegalArgumentException("expected a non-empty frame range within 0.." + (size - 1));
      }
      byte[] bytes = new byte[Math.multiplyExact(count, SLOT_BYTES)];
      for (int i = first; i < first + count; i++) {
        var frame = legacy ? document : frames.get(i).getAsJsonObject();
        AssetDocument.copyHex(frame.get("data"), "frame " + i, bytes, (i - first) * SLOT_BYTES, SLOT_BYTES);
      }
      return bytes;
    } catch (IOException | RuntimeException e) {
      engine.error("Cannot assemble sprite " + filename + ": " + e.getMessage());
      return new byte[0];
    }
  }
}
