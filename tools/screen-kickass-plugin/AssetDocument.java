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

final class AssetDocument {
  private AssetDocument() {}

  static JsonObject read(Path path, String format) throws IOException {
    JsonObject document;
    try (JsonReader reader = new JsonReader(Files.newBufferedReader(path))) {
      reader.setStrictness(Strictness.STRICT);
      document = JsonParser.parseReader(reader).getAsJsonObject();
      if (reader.peek() != JsonToken.END_DOCUMENT) {
        throw new IllegalArgumentException("unexpected content after document");
      }
    }
    if (!document.has("format") || !format.equals(document.get("format").getAsString())) {
      throw new IllegalArgumentException("expected " + format + " version 1");
    }
    number(document, "version", 1, 1);
    return document;
  }

  static int number(JsonObject object, String field, int min, int max) {
    JsonElement value = object.get(field);
    if (value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isNumber()) {
      int n = value.getAsBigDecimal().intValueExact();
      if (n >= min && n <= max) return n;
    }
    throw new IllegalArgumentException("expected " + field + " in " + min + ".." + max);
  }
}
