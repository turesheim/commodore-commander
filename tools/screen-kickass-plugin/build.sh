#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
root="$(cd ../.. && pwd)"
gson="${GSON_JAR:-$HOME/.m2/repository/com/google/code/gson/gson/2.13.2/gson-2.13.2.jar}"
if [[ ! -f "$gson" ]]; then
  echo "Install Gson with mvn dependency:get -Dartifact=com.google.code.gson:gson:2.13.2 or set GSON_JAR" >&2
  exit 1
fi
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
javac --release 17 -cp "$root/resources/KickAss.jar:$gson" -d "$out" AssetDocument.java CCScreen.java CCCharset.java CCSprite.java CCBitmap.java CCPack.java
(cd "$out" && jar xf "$gson" com/google/gson/)
mkdir -p "$out/META-INF"
cp LICENSE-gson.txt "$out/META-INF/"
jar --create --date=2026-01-01T00:00:00Z --file "$root/packages/theia-extension/assets/kickassembler/cc-screen.jar" -C "$out" .
