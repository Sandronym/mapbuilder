#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_HOME="${ANDROID_HOME:-/home/dev/opt/android-sdk}"
BUILD_TOOLS="$ANDROID_HOME/build-tools/36.0.0"
PLATFORM_JAR="$ANDROID_HOME/platforms/android-37.1/android.jar"
AAPT2="${AAPT2:-/home/dev/.local/bin/aapt2}"
D8="$BUILD_TOOLS/d8"
APKSIGNER="$BUILD_TOOLS/apksigner"

if [ -x "$BUILD_TOOLS/zipalign" ] && "$BUILD_TOOLS/zipalign" 2>&1 | grep -q "Zip alignment"; then
  ZIPALIGN=("$BUILD_TOOLS/zipalign")
else
  ZIPALIGN=(qemu-x86_64 -L /usr/x86_64-linux-gnu "$BUILD_TOOLS/zipalign")
fi

VERSION="$(node -p "JSON.parse(require('fs').readFileSync('$ROOT_DIR/package.json','utf8')).version")"
BUILD_DIR="$ROOT_DIR/android/build"
DIST_DIR="$ROOT_DIR/dist"
KEYSTORE="${MAPBUILDER_KEYSTORE:-$HOME/.android/mapbuilder-release.jks}"
KEY_ALIAS="${MAPBUILDER_KEY_ALIAS:-mapbuilder}"
KEY_PASS="${MAPBUILDER_KEY_PASS:-mapbuilder-release-2026}"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/res-flat" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$BUILD_DIR/assets" "$DIST_DIR"

echo "==> 1. Bundling web assets (public/ + shared/ + icon.svg)"
cp -r "$ROOT_DIR/public" "$BUILD_DIR/assets/public"
cp -r "$ROOT_DIR/shared" "$BUILD_DIR/assets/shared"
cp "$ROOT_DIR/assets/icon.svg" "$BUILD_DIR/assets/icon.svg"

echo "==> 2. Compiling Android resources (aapt2)"
"$AAPT2" compile --dir "$ROOT_DIR/android/res" -o "$BUILD_DIR/res-flat/resources.zip"

echo "==> 3. Linking resources & assets (aapt2 link)"
"$AAPT2" link \
  -I "$PLATFORM_JAR" \
  --manifest "$ROOT_DIR/android/AndroidManifest.xml" \
  -A "$BUILD_DIR/assets" \
  --java "$BUILD_DIR/gen" \
  -o "$BUILD_DIR/app-unaligned.apk" \
  "$BUILD_DIR/res-flat/resources.zip"

echo "==> 4. Compiling Java sources (javac --release 17)"
find "$ROOT_DIR/android/src" "$BUILD_DIR/gen" -name "*.java" > "$BUILD_DIR/java-files.txt"
javac --release 17 -classpath "$PLATFORM_JAR" -d "$BUILD_DIR/classes" @"$BUILD_DIR/java-files.txt"

echo "==> 5. Converting bytecode to DEX (d8)"
find "$BUILD_DIR/classes" -name "*.class" > "$BUILD_DIR/class-files.txt"
xargs -a "$BUILD_DIR/class-files.txt" "$D8" --min-api 26 --lib "$PLATFORM_JAR" --output "$BUILD_DIR/dex"

echo "==> 6. Adding classes.dex to APK"
(cd "$BUILD_DIR/dex" && zip -q -u "$BUILD_DIR/app-unaligned.apk" classes.dex)

echo "==> 7. Aligning APK (zipalign -p 4)"
"${ZIPALIGN[@]}" -f -p 4 "$BUILD_DIR/app-unaligned.apk" "$BUILD_DIR/app-aligned.apk"

echo "==> 8. Ensuring persistent release signing keystore"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=MapBuilder, OU=Studio, O=Sandronym, L=DE, C=DE" >/dev/null 2>&1
fi

OUT_APK="$DIST_DIR/MapBuilder-v${VERSION}.apk"
echo "==> 9. Signing APK (apksigner)"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --out "$OUT_APK" \
  "$BUILD_DIR/app-aligned.apk"

echo "==> 10. Verifying signed APK"
"$APKSIGNER" verify --print-certs "$OUT_APK"
"$AAPT2" dump badging "$OUT_APK" | grep -E "package:|sdkVersion:|targetSdkVersion:|application-label:"
ls -lh "$OUT_APK"
sha256sum "$OUT_APK"
