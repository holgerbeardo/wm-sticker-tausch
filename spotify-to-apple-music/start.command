#!/bin/bash
# Doppelklick-Starter fuer macOS.
# Rechtsklick -> Oeffnen beim ersten Mal, falls Gatekeeper meckert.

cd "$(dirname "$0")" || exit 1

# --- Werkzeuge pruefen ---------------------------------------------------
missing=""
command -v node   >/dev/null 2>&1 || missing="$missing node"
command -v yt-dlp  >/dev/null 2>&1 || missing="$missing yt-dlp"
command -v ffmpeg  >/dev/null 2>&1 || missing="$missing ffmpeg"

if [ -n "$missing" ]; then
  echo ""
  echo "  Es fehlen noch Programme:$missing"
  echo ""
  if command -v brew >/dev/null 2>&1; then
    echo "  Ich installiere sie jetzt mit Homebrew..."
    brew install$missing
  else
    echo "  Bitte zuerst Homebrew installieren:  https://brew.sh"
    echo "  Danach:  brew install$missing"
    echo ""
    read -r -p "  Enter zum Schliessen..."
    exit 1
  fi
fi

echo ""
echo "  Starte Spotify -> Apple Music ..."
echo "  (Fenster offen lassen, solange du das Tool benutzt.)"
echo ""

exec node server.js
