# Spotify → Apple Music

Ein einfaches Tool, das eine exportierte **Spotify-Playlist (CSV)** einliest,
die Songs von **YouTube** herunterlädt, sie sauber mit **Titel, Interpret,
Album, Tracknummer und Cover** taggt, einheitlich benennt und in einen Ordner
legt – fertig zum Import in **Apple Music** und zur Synchronisation aufs iPhone.

Die Bedienoberfläche läuft im **Browser**. Ein winziger lokaler Helfer (Node.js)
erledigt im Hintergrund den Download – das ist die einzige stabile Variante,
weil ein Browser aus Sicherheitsgründen selbst keine YouTube-Downloads machen kann.

---

## Einmalige Einrichtung (Mac)

Du brauchst drei kostenlose Standard-Programme. Am einfachsten über
[Homebrew](https://brew.sh):

```bash
# Homebrew (falls noch nicht vorhanden):
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Die drei Werkzeuge:
brew install node yt-dlp ffmpeg
```

> Tipp: Das Start-Skript `start.command` installiert fehlende Werkzeuge
> automatisch, falls Homebrew vorhanden ist.

---

## Benutzen

### 1. Playlist aus Spotify exportieren
1. Öffne **[exportify.net](https://exportify.net)** und melde dich mit Spotify an.
2. Wähle deine Playlist → **Export** → es wird eine `.csv` heruntergeladen.

### 2. Tool starten
- **Doppelklick auf `start.command`** (Mac), oder im Terminal:
  ```bash
  cd spotify-to-apple-music
  node server.js
  ```
- Der Browser öffnet sich automatisch unter `http://127.0.0.1:4545`.

### 3. Herunterladen
1. CSV in das Feld ziehen → du siehst alle Songs.
2. Ordnernamen und Format (MP3/M4A) prüfen.
3. **„Download starten"** – der Fortschritt wird pro Song live angezeigt.

### 4. In Apple Music importieren & aufs iPhone
1. **Music**-App öffnen.
2. Menü **Ablage → Zur Mediathek hinzufügen…** → den erzeugten Ordner wählen
   (Standard: `~/Music/SpotifyImport/<Playlist>`).
3. iPhone anschließen → in Music unter deinem Gerät die Musik synchronisieren.

---

## Was das Tool macht

- **Dateibenennung:** einheitlich `Interpret - Titel.mp3`
- **Ordner:** ein Unterordner pro Playlist
- **Tags:** Titel, Interpret, Album, Album-Interpret, Jahr, Track-/Disc-Nummer
- **Cover:** wird direkt aus Spotify geladen und in die Datei eingebettet
- **Robust:** bereits vorhandene Dateien werden übersprungen (Wiederaufnahme),
  fehlgeschlagene Songs werden einzeln gemeldet und stoppen den Rest nicht,
  ein automatischer Wiederholungsversuch bei Netzwerkproblemen.

---

## Optionen (optional)

Über Umgebungsvariablen beim Start:

```bash
PORT=5000        node server.js   # anderer Port
CONCURRENCY=3    node server.js   # mehr Songs parallel (Standard 2)
```

---

## Hinweise

- Lade nur Musik herunter, zu der du berechtigt bist (Privatgebrauch,
  eigene Inhalte, gemeinfreie Werke). Beachte die Nutzungsbedingungen der
  jeweiligen Plattform.
- Die zugeordnete YouTube-Quelle wird automatisch anhand von „Interpret + Titel"
  gesucht. In seltenen Fällen kann eine falsche Version erwischt werden –
  dann den betreffenden Song einfach manuell ersetzen.
```
