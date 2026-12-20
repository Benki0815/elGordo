# El Gordo Live-Tracker 2026

Privater, selbstgehosteter Live-Tracker für die spanische **Lotería de Navidad (El Gordo)** mit automatischem Zeitplan, Fallback-Quellen und lautem Gewinn-Alarm („Radau“).

## Schnellstart (Docker)

```bash
docker compose up -d --build
```

Danach im Browser öffnen: **http://localhost:3130** (Port per `HOST_PORT` in `.env` anpassbar)

Auf dem Zielgerät einmal auf **„Sound aktivieren“** klicken (wegen der Browser-Autoplay-Sperre) und optional mit **„Test-Alarm“** oder **„Simulation: 2025er Ziehung“** vorab testen.

## Funktionen

- **Serverseitiges Live-Polling (ohne CORS-Probleme):**
  - **Primärquelle:** RTVE / Europa Press CDN (`primeros.js` + `pedrea.js`, 15 s Intervall, `ETag`-Caching) für alle 13 Hauptpreise + Pedrea inkl. exakter Gewinnkategorien.
  - **Automatischer Fallback:** El Mundo CDN (`navidad.json`) sowie ABC / Vocento REST-API als Reserve.
  - **Gegencheck:** Erkannte Treffer werden optional automatisch gegen ABC / Vocento abgeglichen.
  - **Führende Nullen:** 5-stellige Losnummern (z. B. `07849`) werden durchgängig exakt behandelt.
- **Polling-Steuerung & Zeitplan:**
  - Modus-Umschalter: **Auto (Scheduler)**, **Manuell AN**, **Manuell AUS** + **Jetzt prüfen**.
  - Standard-Zeitfenster: **22.12.2026, 08:45–15:00 CET (`Europe/Berlin`)**, direkt in der UI anpassbar und persistent in `data/config.json`.
- **Gewinn-Alarm („Radau“):**
  - Lauter Web-Audio-Fanfaren-/Sirenen-Alarm, blinkendes Gewinn-Banner, Konfetti und Tab-Titel-Alarm bei jedem neuen Treffer oder bei Erhöhung des Gewinns auf einem Los.
- **Vorab-Simulation (7 Gewinnstufen + 2025er Ziehung):**
  - **7 Gewinnstufen-Buttons:** Reintegro (20 €), Pedrea (100 €), 5. Preis (6.000 €), 4. Preis (20.000 €), 3. Preis (50.000 €), 2. Preis (125.000 €) und El Gordo (400.000 €) auf jedem gewünschten Test-Los (Standard: `07849`) mit stufenweise eskalierendem Sound, Banner-Stil und Konfetti.
  - **2025er Ziehung:** Prüft deine 10 Lose gegen die echten 2025er Ergebnisse (`32272` & `70693`).
  - **Simulation zurücksetzen:** Kehrt sauber zu den Live-2026-Daten zurück.

## Daten & Konfiguration

- `data/lose.json`: Deine 10 Lose (Einsatz 200 €, 10 × 20 € Décimo).
- `data/config.json`: Gespeicherter Polling-Modus und Scheduler (wird über das Volume `./data:/app/data` persistiert).

## Lokal ohne Docker starten & testen

```bash
npm test
npm start
```

## Hinweis

Die Live-Ergebnisse während der Ziehung sind vorläufig. Rechtsverbindlich für die Auszahlung ist ausschließlich die offizielle Gewinnliste der **SELAE**.
