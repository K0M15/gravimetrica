# Gravimetrica

Rundenbasiertes Sternkarten-Strategiespiel für den Browser (TypeScript + Three.js).
Regeln und Entscheidungen: siehe `docs/DESIGN.md`.

## Online spielen

**https://k0m15.github.io/gravimetrica/** – läuft direkt im Browser, am PC, Tablet und Smartphone.
Auf dem Smartphone lässt sich das Spiel über das Browser-Menü als App installieren und läuft dann auch offline.
Jeder Push auf `main` testet, baut und veröffentlicht die Seite automatisch (`.github/workflows/pages.yml`).

## Loslegen

```
npm install
npm test        # Tests für Engine, KI und Erweiterungen
npm run dev     # Entwicklungsserver nur auf diesem Rechner
npm run dev:lan # Entwicklungsserver, im Heimnetz erreichbar
npm run serve   # fertige Version bauen und im Heimnetz bereitstellen (Port 4173)
```

Bei `dev:lan` und `serve` zeigt die Konsole die Netzwerkadresse an (z. B. `http://192.168.1.20:4173`).
Andere Geräte im selben WLAN öffnen diese Adresse. Beim ersten Start fragt die Windows-Firewall
eventuell nach, ob Node.js im privaten Netzwerk erlaubt sein soll: mit „Zulassen" bestätigen.
Spielstände liegen im localStorage des jeweiligen Browsers, also pro Gerät.

## Aufbau

- `src/engine` – Spielregeln ohne DOM: Kartengenerator, Produktion, Bewegung, Kampf, Rückzug, Priorität, Statistik
- `src/ai` – Computergegner: Angriffs-, Kolonisierungs- und Rückzugsentscheidungen nach Eigenschaften
- `src/engine/extensions.ts` – optionale Erweiterungen (Versorgung, Allianzen, Ereignisse, Heimatstern wählen, Wurmlöcher, Truppenverlegung)
- `src/ui` – Oberfläche: Three.js-Sternkarte, Sternsteuerung, Dialoge, Spielablauf mit Hotseat
- `src/storage` – Spielstände und Konfiguration im localStorage
- `test` – Vitest-Tests

## Bedienung

- Klick auf einen Stern: Sternsteuerung rechts (eigene Sterne: Flotten, Route, Garnison, Priorität).
- Doppelklick zoomt hinein, Rechtsklick zeigt die ganze Karte, Mausrad zoomt, Ziehen verschiebt.
- „Hoher Kontrast" im Menü zeigt Sternnamen und Links heller und kräftiger, für Bildschirme mit wenig Helligkeit.
  Die Einstellung gilt pro Gerät; anfangs folgt sie der Kontrasteinstellung des Betriebssystems.
- „Los!" beendet den Zug. Bei mehreren Menschen erscheint vor jedem Zug ein Wechselbildschirm.
- Das Spiel speichert automatisch und macht beim nächsten Öffnen dort weiter.

### Smartphone und Tablet

- Tippen wählt einen Stern, Doppeltippen zoomt hinein, zwei Finger zoomen und verschieben,
  Zwei-Finger-Tipp oder ⤢ zeigt die ganze Karte. Langes Drücken auf einen Stern zeigt eine Kurzinfo,
  langes Drücken auf einen Knopf seine Erklärung.
- Ist ein eigener Stern gewählt, springt Tippen auf einen Nachbarstern zu dessen Flottenzeile; nochmal tippen wählt ihn.
- Smartphone (Hochformat): Menü über ☰, Sternsteuerung als Blatt von unten: fährt beim Antippen
  eines Sterns hoch, Tippen neben die Sterne schließt es (Griff ziehen oder antippen ändert die Höhe), „Los!" unten rechts.
  Tablet/Querformat: schmale Symbolleiste links, Sternsteuerung rechts.
- Die Zurück-Taste schließt Dialoge, Menü und Blatt.
- Installierbar als App („Zum Home-Bildschirm"), läuft dann offline. Dafür muss das Spiel über **https** (oder
  `localhost`) ausgeliefert werden; über die Heimnetz-Adresse (`http://192.168…`) lässt es sich spielen,
  aber nicht installieren.

Details: `docs/MOBILE.md`.
