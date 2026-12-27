// SPDX-License-Identifier: EPL-2.0
package net.resheim.cc.kickass;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.Strictness;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import kickass.plugins.interf.general.IEngine;
import kickass.plugins.interf.general.IValue;
import kickass.plugins.interf.macro.IMacro;
import kickass.plugins.interf.macro.MacroDefinition;

/** Emit a native Commander screen at the current assembly address. */
public final class CCScreen implements IMacro {
  @Override
  public MacroDefinition getDefinition() {
    MacroDefinition definition = new MacroDefinition();
    definition.setName("CCScreen");
    return definition;
  }

  @Override
  public byte[] execute(IValue[] args, IEngine engine) {
    if (args.length < 1 || args.length > 3 || !args[0].hasStringRepresentation()
        || (args.length > 1 && !args[1].hasStringRepresentation())
        || (args.length == 3 && !args[2].hasIntRepresentation())) {
      engine.error("Expected CCScreen(\"file.screen\" [, \"both\" | \"codes\" | \"colors\" [, colorMask]])");
      return new byte[0];
    }
    String filename = args[0].getString();
    String part = args.length > 1 ? args[1].getString() : "both";
    int mask = args.length == 3 ? args[2].getInt() : 0;
    try {
      if (!part.equals("both") && !part.equals("codes") && !part.equals("colors")) {
        throw new IllegalArgumentException("expected both, codes or colors");
      }
      if ((mask & ~0xf0) != 0 || (args.length == 3 && part.equals("codes"))) {
        throw new IllegalArgumentException("color mask may only set the upper four bits of color bytes");
      }
      return readScreen(engine.getFile(filename).toPath(), part, mask);
    } catch (IOException | RuntimeException e) {
      engine.error("Cannot assemble screen " + filename + ": " + e.getMessage());
      return new byte[0];
    }
  }

  private static byte[] readScreen(Path path, String part, int mask) throws IOException {
    JsonObject screen;
    try (JsonReader reader = new JsonReader(Files.newBufferedReader(path))) {
      reader.setStrictness(Strictness.STRICT);
      screen = JsonParser.parseReader(reader).getAsJsonObject();
      if (reader.peek() != JsonToken.END_DOCUMENT) {
        throw new IllegalArgumentException("unexpected content after screen");
      }
    }
    if (!screen.has("format") || !"commodore-commander.screen".equals(screen.get("format").getAsString())) {
      throw new IllegalArgumentException("expected commodore-commander.screen version 1");
    }
    number(screen, "version", 1, 1);
    if (!screen.has("geometry") || !screen.has("cells")) {
      throw new IllegalArgumentException("missing geometry or cells");
    }
    JsonObject geometry = screen.getAsJsonObject("geometry");
    int size = number(geometry, "columns", 1, 160) * number(geometry, "rows", 1, 100);
    var cells = screen.getAsJsonArray("cells");
    if (cells.size() != size) {
      throw new IllegalArgumentException("expected " + size + " cells, found " + cells.size());
    }
    boolean codes = !part.equals("colors");
    boolean colors = !part.equals("codes");
    byte[] bytes = new byte[codes && colors ? size * 2 : size];
    for (int i = 0; i < size; i++) {
      JsonObject cell = cells.get(i).getAsJsonObject();
      if (codes) bytes[i] = (byte) number(cell, "character", 0, 255);
      if (colors) bytes[(codes ? size : 0) + i] = (byte) (number(cell, "color", 0, 15) | mask);
    }
    return bytes;
  }

  private static int number(JsonObject object, String field, int min, int max) {
    JsonElement value = object.get(field);
    if (value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber()) {
      int n = value.getAsBigDecimal().intValueExact();
      if (n >= min && n <= max) return n;
    }
    throw new IllegalArgumentException("expected " + field + " in " + min + ".." + max);
  }
}
