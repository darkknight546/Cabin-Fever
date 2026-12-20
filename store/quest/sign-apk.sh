#!/usr/bin/env bash
# Signs the unsigned Quest app that the "Build Quest app (unsigned)" workflow attaches to its draft
# GitHub release, with the release key that never goes to GitHub.
#
#   store/quest/sign-apk.sh <unsigned.apk> <signed.apk> <keystore>
#
# The password comes from KEYSTORE_PASSWORD, or else from the "Store password:" line of the
# KEEP-THIS-SAFE.txt file next to the keystore. Needs apksigner and zipalign: the Android SDK's
# build-tools, or on Ubuntu `apt-get install apksigner zipalign`.
set -euo pipefail
[ $# -eq 3 ] || { sed -n '5p' "$0"; exit 2; }
in=$1 out=$2 ks=$3
here=$(cd "$(dirname "$0")" && pwd)

pw=${KEYSTORE_PASSWORD:-}
if [ -z "$pw" ] && [ -f "$(dirname "$ks")/KEEP-THIS-SAFE.txt" ]; then
  pw=$(sed -n 's/^Store password: *//p' "$(dirname "$ks")/KEEP-THIS-SAFE.txt" | head -1)
fi
[ -n "$pw" ] || { echo "No keystore password: set KEYSTORE_PASSWORD." >&2; exit 1; }

# Bubblewrap already aligned it (native code on 4 KB pages); signing keeps that.
zipalign -c -p 4 "$in"

# All three schemes, so every checker accepts it, whatever Android version it assumes.
KSPW=$pw apksigner sign --ks "$ks" --ks-key-alias cabinfever --ks-pass env:KSPW --key-pass env:KSPW \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out "$out" "$in"
rm -f "$out.idsig"
zipalign -c -p 4 "$out"

# The certificate must be the one assetlinks.json names, or the app won't open in VR.
# (--min-sdk-version 18 makes it check the older schemes too, not just the one Android 9+ reads.)
report=$(apksigner verify --verbose --print-certs --min-sdk-version 18 "$out" 2>/dev/null)
grep -E "^Verified using v[123]|certificate DN" <<<"$report"
got=$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' <<<"$report" | tr 'a-f' 'A-F')
want=$(node -p 'require(process.argv[1]).fingerprints[0].value.replace(/:/g, "")' "$here/twa-manifest.json")
if [ "$got" != "$want" ]; then
  echo "Signed with the wrong key: $got, but twa-manifest.json and assetlinks.json expect $want." >&2
  rm -f "$out"
  exit 1
fi
echo "Signed with the release key: $out"
