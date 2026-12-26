*=$2800 "Custom character set"
charset:
.var fontData = LoadBinary("../graphics/itema.64c")
.if (fontData.getSize() != 2048) .error "Export 256 glyphs with .64C"
.fill fontData.getSize(), fontData.get(i)
