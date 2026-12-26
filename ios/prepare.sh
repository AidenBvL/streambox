#!/bin/bash
# Zet de schermen van de iPhone-app klaar in ios/web (mobile/ + gedeelde api.js uit tizen/)
set -e
cd "$(dirname "$0")/.."
rm -rf ios/web
mkdir -p ios/web
cp -R mobile/. ios/web/
cp tizen/js/api.js tizen/js/storage.js tizen/js/subs.js ios/web/js/
echo "ios/web klaar"
