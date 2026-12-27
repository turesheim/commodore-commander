// SPDX-License-Identifier: EPL-2.0
package net.resheim.cc.kickass;

import java.io.ByteArrayOutputStream;
import java.util.List;
import kickass.plugins.interf.general.IEngine;
import kickass.plugins.interf.general.IMemoryBlock;
import kickass.plugins.interf.general.IValue;
import kickass.plugins.interf.modifier.IModifier;
import kickass.plugins.interf.modifier.ModifierDefinition;

/** A byte-oriented LZ stream with a one-byte lookback distance for 6502 decoders. */
public final class CCPack implements IModifier {
  @Override
  public ModifierDefinition getDefinition() {
    ModifierDefinition definition = new ModifierDefinition();
    definition.setName("CCPack");
    return definition;
  }

  @Override
  public byte[] execute(List<IMemoryBlock> blocks, IValue[] args, IEngine engine) {
    if (blocks.size() != 1 || args.length != 0) {
      engine.error("Expected .modify CCPack() with one contiguous data block");
      return new byte[0];
    }
    byte[] data = blocks.get(0).getBytes();
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    int pending = 0;
    for (int i = 0; i < data.length;) {
      int best = 0, distance = 0;
      int limit = Math.min(130, data.length - i);
      for (int d = 1; d <= Math.min(255, i); d++) {
        int length = 0;
        while (length < limit && data[i + length] == data[i + length - d]) length++;
        if (length > best) {
          best = length;
          distance = d;
          if (best == limit) break;
        }
      }
      if (best < 3) {
        i++;
        if (i - pending < 127) continue;
      }
      if (i > pending) {
        out.write(i - pending);
        out.write(data, pending, i - pending);
      }
      if (best >= 3) {
        out.write(0x80 | (best - 3));
        out.write(distance);
        i += best;
      }
      pending = i;
    }
    if (pending < data.length) {
      out.write(data.length - pending);
      out.write(data, pending, data.length - pending);
    }
    out.write(0);
    return out.toByteArray();
  }
}
