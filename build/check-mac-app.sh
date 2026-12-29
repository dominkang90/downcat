#!/bin/bash
# 맥 dmg를 열어 응용 프로그램 폴더에 옮긴 뒤 실제로 켜 본다. 서명이 깨졌거나 창이 안 뜨면 실패한다.
# 사용: bash build/check-mac-app.sh dist/DownCat-x.y.z-mac-arm64.dmg
set -euo pipefail
mnt=$(mktemp -d); data=$(mktemp -d); app=/Applications/DownCat.app; log="$data/logs/main.log"
[ ! -e "$app" ] || { echo "이미 $app 이 있어 멈춤(덮어쓰지 않음)"; exit 1; }
hdiutil attach "$1" -nobrowse -readonly -mountpoint "$mnt" >/dev/null
ditto "$mnt/DownCat.app" "$app"
hdiutil detach "$mnt" -force >/dev/null

codesign --verify --deep --strict "$app"
echo "서명 정상"
name=$(osascript -l JavaScript -e "ObjC.import('Foundation'); ObjC.unwrap(\$.NSFileManager.defaultManager.displayNameAtPath('$app'))")
echo "Finder에 보이는 이름: $name"

open -n "$app" --env DOWNCAT_USER_DATA="$data"
for _ in $(seq 1 30); do
  sleep 2
  if grep -q '창 열림' "$log" 2>/dev/null && curl -fs --max-time 2 http://127.0.0.1:47653/ping; then
    echo; echo "켜짐"; sleep 5
    pgrep -f "$app/Contents/MacOS/DownCat" >/dev/null || { echo "켜진 뒤 꺼짐"; cat "$log"; exit 1; }
    pkill -f "$app/Contents/MacOS/DownCat"
    [ "$name" = "받냥이" ] || { echo "보이는 이름이 받냥이가 아님"; exit 1; }
    exit 0
  fi
done
echo "1분 안에 켜지지 않음"; cat "$log" 2>/dev/null || true
exit 1
