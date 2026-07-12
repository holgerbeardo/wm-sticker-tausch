#!/usr/bin/env node
"use strict";

/*
 * Spotify -> Apple Music
 * --------------------------------------------------------------------------
 * Lokaler Helfer: Die Bedienoberflaeche laeuft im Browser (localhost),
 * die eigentliche Arbeit (YouTube-Download + Tagging) erledigen die
 * Standard-Werkzeuge yt-dlp und ffmpeg auf diesem Rechner.
 *
 * Reines Node.js, KEINE npm-Abhaengigkeiten -> maximal stabil und einfach.
 */

const http = require("http");
const https = require("https");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn, spawnSync } = require("child_process");

const PORT = Number(process.env.PORT || 4545);
const PUBLIC_DIR = path.join(__dirname, "public");
const DEFAULT_OUTPUT = path.join(os.homedir(), "Music", "SpotifyImport");

// Wie viele Songs gleichzeitig heruntergeladen werden. 2-3 ist am stabilsten.
const CONCURRENCY = Number(process.env.CONCURRENCY || 2);

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

function which(bin) {
  const res = spawnSync(process.platform === "win32" ? "where" : "which", [bin], {
    encoding: "utf8",
  });
  return res.status === 0 ? res.stdout.split(/\r?\n/)[0].trim() : null;
}

function toolVersions() {
  const ytdlp = which("yt-dlp");
  const ffmpeg = which("ffmpeg");
  const ver = (bin, args) => {
    if (!bin) return null;
    const r = spawnSync(bin, args, { encoding: "utf8" });
    return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
  };
  return {
    ytdlp: { path: ytdlp, version: ver(ytdlp, ["--version"]) },
    ffmpeg: { path: ffmpeg, version: ver(ffmpeg, ["-version"]) },
  };
}

// Dateinamen faellig fuer alle Betriebssysteme entschaerfen.
function sanitize(name) {
  return String(name || "")
    .replace(/[\/\\:*?"<>|]/g, "-") // ungueltige Zeichen
    .replace(/\s+/g, " ")
    .replace(/\.+$/, "")            // keine Punkte am Ende
    .trim()
    .slice(0, 120) || "Unbenannt";
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

// Cover-Bild von der Spotify-CDN laden.
function downloadImage(url, dest) {
  return new Promise((resolve, reject) => {
    if (!url) return reject(new Error("keine Cover-URL"));
    const req = https.get(url, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("Cover HTTP " + res.statusCode));
      }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on("finish", () => out.close(() => resolve(dest)));
      out.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(20000, () => req.destroy(new Error("Cover Timeout")));
  });
}

// ---------------------------------------------------------------------------
// Download eines einzelnen Songs
// ---------------------------------------------------------------------------

function runProc(bin, args, onLine) {
  return new Promise((resolve) => {
    const p = spawn(bin, args);
    let stderr = "";
    const feed = (buf) => {
      const text = buf.toString();
      stderr += text;
      if (onLine) text.split(/\r?\n/).forEach((l) => l && onLine(l));
    };
    p.stdout.on("data", feed);
    p.stderr.on("data", feed);
    p.on("error", (err) => resolve({ code: -1, stderr: String(err) }));
    p.on("close", (code) => resolve({ code, stderr }));
  });
}

const FORMAT = { mp3: { ext: "mp3", codec: "libmp3lame" }, m4a: { ext: "m4a", codec: "aac" } };

async function processTrack(track, opts, tmpDir, tools, report) {
  const fmt = FORMAT[opts.format] || FORMAT.mp3;
  const artist = track.artist || "Unbekannt";
  const title = track.title || "Unbekannt";

  // Dateiname nach Vorlage: "Interpret - Titel"
  const base = sanitize(`${artist} - ${title}`);
  const finalPath = path.join(opts.outDir, `${base}.${fmt.ext}`);

  // Resume: bereits vorhandene Dateien ueberspringen.
  if (fs.existsSync(finalPath) && !opts.overwrite) {
    report({ status: "skipped", message: "bereits vorhanden" });
    return { ok: true, skipped: true, file: finalPath };
  }

  const query = `${artist} ${title}`.replace(/"/g, "");
  const rawTmpl = path.join(tmpDir, `${base}.%(ext)s`);

  // 1) Bestes Audio von YouTube holen (yt-dlp findet das passende Video selbst).
  const ytArgs = [
    `ytsearch1:${query}`,
    "--no-playlist",
    "--no-warnings",
    "-x",
    "--audio-format", fmt.ext,
    "--audio-quality", "0",
    "-o", rawTmpl,
    "--no-part",
  ];

  report({ status: "searching", message: `suche & lade: ${query}` });

  let dl = await runProc(tools.ytdlp.path, ytArgs, (l) => {
    const m = l.match(/\[download\]\s+([\d.]+)%/);
    if (m) report({ status: "downloading", progress: Number(m[1]) });
  });

  // Ein Wiederholungsversuch bei Netzwerkzappeln -> Stabilitaet.
  if (dl.code !== 0) {
    report({ status: "retry", message: "erneuter Versuch" });
    dl = await runProc(tools.ytdlp.path, ytArgs);
  }

  if (dl.code !== 0) {
    return { ok: false, error: "Download fehlgeschlagen: " + lastLine(dl.stderr) };
  }

  const rawPath = path.join(tmpDir, `${base}.${fmt.ext}`);
  if (!fs.existsSync(rawPath)) {
    return { ok: false, error: "Datei nach Download nicht gefunden" };
  }

  // 2) Cover laden (optional, Fehler ist nicht fatal).
  let coverPath = null;
  if (track.cover) {
    try {
      coverPath = path.join(tmpDir, `${base}.jpg`);
      await downloadImage(track.cover, coverPath);
    } catch (_) {
      coverPath = null;
    }
  }

  // 3) Mit ffmpeg sauber taggen (unsere Spotify-Metadaten, nicht die von YouTube).
  report({ status: "tagging", message: "Metadaten & Cover einbetten" });
  const meta = [];
  const addMeta = (k, v) => { if (v != null && v !== "") meta.push("-metadata", `${k}=${v}`); };
  addMeta("title", title);
  addMeta("artist", artist);
  addMeta("album", track.album);
  addMeta("album_artist", track.albumArtist || artist);
  addMeta("date", (track.year || "").toString().slice(0, 4));
  if (track.trackNumber) addMeta("track", track.trackNumber + (track.trackTotal ? "/" + track.trackTotal : ""));
  if (track.discNumber) addMeta("disc", track.discNumber);

  // yt-dlp hat das Audio bereits ins Zielformat kodiert -> nur kopieren,
  // um Qualitaetsverlust durch doppeltes Umwandeln zu vermeiden.
  const ff = ["-y", "-i", rawPath];
  if (coverPath) ff.push("-i", coverPath);
  ff.push("-map", "0:a");
  if (coverPath) ff.push("-map", "1:0");
  ff.push("-c:a", "copy");
  if (coverPath) {
    ff.push("-c:v", "mjpeg", "-disposition:v", "attached_pic");
    if (fmt.ext === "mp3") ff.push("-id3v2_version", "3");
  } else if (fmt.ext === "mp3") {
    ff.push("-id3v2_version", "3");
  }
  ff.push(...meta, finalPath);

  const tag = await runProc(tools.ffmpeg.path, ff);
  if (tag.code !== 0) {
    return { ok: false, error: "Tagging fehlgeschlagen: " + lastLine(tag.stderr) };
  }

  // Aufraeumen
  try { fs.unlinkSync(rawPath); } catch (_) {}
  if (coverPath) { try { fs.unlinkSync(coverPath); } catch (_) {} }

  return { ok: true, file: finalPath };
}

function lastLine(s) {
  const lines = String(s || "").split(/\r?\n/).filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 200) : "unbekannter Fehler";
}

// ---------------------------------------------------------------------------
// Job-Verwaltung (im Speicher)
// ---------------------------------------------------------------------------

const jobs = new Map(); // id -> { tracks, opts, clients:Set, done, cancelled, results }

async function runJob(job) {
  const tools = toolVersions();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "s2am-"));
  ensureDir(job.opts.outDir);

  const send = (idx, patch) => {
    job.results[idx] = { ...job.results[idx], ...patch };
    broadcast(job, { type: "track", index: idx, data: job.results[idx] });
  };

  let cursor = 0;
  let active = 0;
  let completed = 0;

  await new Promise((resolveAll) => {
    const pump = () => {
      if (job.cancelled) { if (active === 0) resolveAll(); return; }
      while (active < CONCURRENCY && cursor < job.tracks.length) {
        const idx = cursor++;
        active++;
        send(idx, { status: "queued" });
        processTrack(job.tracks[idx], job.opts, tmpDir, tools, (p) => send(idx, p))
          .then((res) => {
            if (res.skipped) send(idx, { status: "skipped" });
            else if (res.ok) send(idx, { status: "done", file: res.file });
            else send(idx, { status: "error", message: res.error });
          })
          .catch((err) => send(idx, { status: "error", message: String(err) }))
          .finally(() => {
            active--;
            completed++;
            broadcast(job, { type: "overall", completed, total: job.tracks.length });
            if (completed === job.tracks.length || (job.cancelled && active === 0)) resolveAll();
            else pump();
          });
      }
    };
    if (job.tracks.length === 0) resolveAll();
    else pump();
  });

  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}

  job.done = true;
  const ok = job.results.filter((r) => r && (r.status === "done" || r.status === "skipped")).length;
  const failed = job.results.filter((r) => r && r.status === "error").length;
  broadcast(job, { type: "complete", ok, failed, outDir: job.opts.outDir, cancelled: job.cancelled });
}

function broadcast(job, obj) {
  const line = `data: ${JSON.stringify(obj)}\n\n`;
  for (const res of job.clients) {
    try { res.write(line); } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// HTTP-Server
// ---------------------------------------------------------------------------

function serveStatic(req, res) {
  let rel = decodeURIComponent(req.url.split("?")[0]);
  if (rel === "/") rel = "/index.html";
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath)) {
    res.writeHead(404); return res.end("Not found");
  }
  const ext = path.extname(filePath).toLowerCase();
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 20e6) req.destroy(); });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = req.url.split("?")[0];

  try {
    if (req.method === "GET" && url === "/api/check") {
      const t = toolVersions();
      return json(res, 200, {
        ok: !!(t.ytdlp.path && t.ffmpeg.path),
        tools: t,
        defaultOutput: DEFAULT_OUTPUT,
      });
    }

    if (req.method === "POST" && url === "/api/jobs") {
      const body = await readBody(req);
      const tracks = Array.isArray(body.tracks) ? body.tracks : [];
      if (!tracks.length) return json(res, 400, { error: "keine Songs" });
      const t = toolVersions();
      if (!t.ytdlp.path || !t.ffmpeg.path) {
        return json(res, 400, { error: "yt-dlp oder ffmpeg fehlt. Bitte zuerst installieren (siehe README)." });
      }
      const playlist = sanitize(body.playlist || "Playlist");
      const outRoot = body.outputDir && body.outputDir.trim() ? body.outputDir.trim() : DEFAULT_OUTPUT;
      const opts = {
        format: body.format === "m4a" ? "m4a" : "mp3",
        overwrite: !!body.overwrite,
        outDir: path.join(outRoot, playlist),
      };
      const id = crypto.randomBytes(6).toString("hex");
      const job = { id, tracks, opts, clients: new Set(), done: false, cancelled: false, results: tracks.map(() => ({ status: "waiting" })) };
      jobs.set(id, job);
      runJob(job); // im Hintergrund
      return json(res, 200, { id, outDir: opts.outDir, total: tracks.length });
    }

    if (req.method === "GET" && url.startsWith("/api/jobs/") && url.endsWith("/events")) {
      const id = url.split("/")[3];
      const job = jobs.get(id);
      if (!job) { res.writeHead(404); return res.end(); }
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify({ type: "hello", total: job.tracks.length })}\n\n`);
      // aktuellen Stand nachliefern
      job.results.forEach((r, i) => res.write(`data: ${JSON.stringify({ type: "track", index: i, data: r })}\n\n`));
      job.clients.add(res);
      req.on("close", () => job.clients.delete(res));
      return;
    }

    if (req.method === "POST" && url.startsWith("/api/jobs/") && url.endsWith("/cancel")) {
      const id = url.split("/")[3];
      const job = jobs.get(id);
      if (job) job.cancelled = true;
      return json(res, 200, { ok: true });
    }

    if (req.method === "GET") return serveStatic(req, res);

    res.writeHead(404); res.end("Not found");
  } catch (err) {
    json(res, 500, { error: String(err && err.message || err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const url = `http://127.0.0.1:${PORT}`;
  const t = toolVersions();
  console.log("\n  Spotify -> Apple Music laeuft.");
  console.log("  Oeffne im Browser:  " + url + "\n");
  if (!t.ytdlp.path) console.log("  ! yt-dlp fehlt  -> brew install yt-dlp");
  if (!t.ffmpeg.path) console.log("  ! ffmpeg fehlt  -> brew install ffmpeg");
  console.log("");
  // Browser automatisch oeffnen (best effort). Fehler dabei duerfen den
  // Server niemals abstuerzen lassen -> error-Event abfangen.
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  try {
    const child = spawn(opener, [url], { shell: process.platform === "win32", detached: true, stdio: "ignore" });
    child.on("error", () => {}); // z.B. xdg-open nicht vorhanden -> ignorieren
    child.unref();
  } catch (_) {}
});
