# Gravimetrica auf Smartphone und Tablet – Konzept

Stand: 21.12.2026. **Umgesetzt** (alle vier Phasen und Hotseat), siehe Abschnitt 13.

## 1. Ausgangslage (was heute im Code steht)

| Bereich | Heute | Problem auf Touch |
|---|---|---|
| Layout (`style.css`, `app.ts`) | Drei Spalten: Sidebar 200 px, Karte, Sternpanel 330 px. Ab 900 px schwebt das Panel rechts über der Karte. | Auf 360–430 px breiten Handys bleiben für die Karte ~150 px. Sidebar frisst Platz, nichts ist einklappbar. |
| Karte (`starmap.ts`) | `wheel` = Zoom, `pointerdown/move/up` = Verschieben/Auswahl, `dblclick` = hineinzoomen, `contextmenu` = ganze Karte. | Kein Pinch-Zoom (nur ein Pointer wird verfolgt), Doppeltipp zoomt zusätzlich die ganze Seite, Rechtsklick gibt es nicht. Langes Drücken öffnet auf iOS/Android das Kontextmenü bzw. markiert Text. |
| Auswahl (`pick`) | Nächster Stern im Umkreis von 40 px. | Für Finger ok, bei dichten Clustern aber mehrdeutig. |
| Hover/Tooltips | Viele Erklärungen nur im `title`-Attribut (Knöpfe A/R/C/CA, Eigenschaften in Optionen, Produktion, Sidebar-Knöpfe). | `title` wird auf Touch nie angezeigt. |
| Zahlenfelder (`numberField`) | `input type=number` + `−`/`+` Knöpfe mit `padding: 3px 7px`. | Trefferfläche ~26×24 px (Richtwert: mindestens 44×44 px). Für große Flotten (z. B. 250 Schiffe) ist Tippen mit ± mühsam, Tastatur verdeckt das Panel. |
| Hilfe-Text | „Klick · Doppelklick · Rechtsklick · Mausrad · Ziehen“. | Passt nicht zu Touch. |
| Dialoge (`modal.ts`) | Zentriert, `min-width: 340px`, `max-height: 90vh`, Fokus auf Primärknopf. | Auf 360-px-Geräten knapp; `90vh` ist bei mobiler Adressleiste zu hoch; Fokus kann die Bildschirmtastatur öffnen. |
| Speichern (`app.ts`, `storage.ts`) | Autosave nur bei `beforeunload`. Export als Datei-Download, Import per `<input type=file>`. | Mobile Browser feuern `beforeunload` oft nicht (Tab-Wechsel, App wird beendet) → Fortschritt geht verloren. |
| Tastatur | Es gibt keine eigenen Tastenkürzel; Tastatur wird nur für Zahlenfelder und Namen gebraucht. | Kein Ersatz nötig, aber Zahleneingabe muss ohne Tastatur gehen. |

## 2. Ziele

1. Jede Funktion ist ohne Maus, ohne Tastatur und ohne Hover erreichbar.
2. Karte bekommt auf dem Handy fast den ganzen Bildschirm.
3. Ein Zug (Stern wählen → Flotten verteilen → Los!) geht mit dem Daumen, ohne ständiges Scrollen.
4. Spielstand geht nie verloren, auch wenn der Browser im Hintergrund beendet wird.
5. Desktop-Bedienung bleibt exakt wie jetzt. Engine, KI und Spielregeln werden nicht angefasst – alles bleibt in `src/ui` (+ ein Aufruf in `app.ts` für Autosave).

## 3. Layout-Stufen (Responsive)

Drei Stufen per CSS-Media-Queries, zusätzlich `@media (pointer: coarse)` für Touch-Größen unabhängig von der Breite.

### Desktop (> 1100 px) – unverändert
Sidebar | Karte | Sternpanel.

### Tablet (700–1100 px)
- Sidebar wird zur **schmalen Icon-Leiste** (56 px) links; Antippen von „☰“ klappt sie als Overlay mit Beschriftung aus.
- Sternpanel bleibt rechts, aber als **einklappbares Seitenblatt** (Breite 360 px) über der Karte, schließt per × oder Wisch nach rechts.
- Im Hochformat verhält sich das Tablet wie ein Smartphone (siehe unten).

### Smartphone (< 700 px oder Hochformat-Tablet)
```
┌──────────────────────────────┐
│ ☰  Runde 12 · Spieler 2   ⌂  │  ← Kopfzeile (Caption + Menü + Heimatstern)
├──────────────────────────────┤
│                              │
│          Sternkarte          │  ← volle Fläche
│                              │
│                    [ Los! ]  │  ← schwebender Knopf unten rechts (FAB)
├──────────────────────────────┤
│ ▔▔▔  Stern 3f · 42 Schiffe   │  ← Bottom Sheet (eingeklappt: 1 Zeile)
└──────────────────────────────┘
```
- **Sidebar → Menü-Schublade** (von links, über `☰`): Neues Spiel, Neustart, Spielstände, Optionen, Statistik, Routen zurücksetzen, Garnisonen zurücksetzen, Aufgeben. Darunter das Ereignis-Log.
- **Heimatstern** als Icon in der Kopfzeile, **Los!** als großer schwebender Knopf – die zwei häufigsten Aktionen sind immer erreichbar.
- **Sternpanel → Bottom Sheet** mit drei Höhen:
  - *eingeklappt*: Sternname, Besitzer, Schiffe (eine Zeile),
  - *halb* (≈ 50 % Höhe): Flottenzeilen – Karte bleibt oben sichtbar, Nachbarsterne bleiben erkennbar,
  - *voll*: Garnison, Priorität, Fernziel usw.
  Ziehen am Griff oder Antippen der Kopfzeile wechselt die Stufe; Wisch nach unten schließt.
  Stand 21.12.2026: Jeder neu gewählte Stern fährt das Blatt auf *halb* hoch, Tippen auf eine leere Kartenstelle schließt es.
  Kopfzeile = Stern, Besitzer, Schiffe; darunter zuerst die einzeiligen Flottenzeilen, dann Produktion, Route und Garnison.
- Ereignis-Log: zusätzlich ein Badge am `☰`, wenn neue Kampf-/Eroberungsmeldungen da sind.
- `index.html`: `viewport-fit=cover` und `env(safe-area-inset-*)` für Notch und Home-Leiste; `100dvh` statt `100%`/`90vh`.

Technisch: Die heutigen Elemente (`nav.sidebar`, `.star-panel`) bleiben bestehen und werden nur per CSS anders angeordnet. Zusätzlich braucht es eine kleine Klasse `Sheet` (Griff, Höhenstufen, Wischgeste) und einen Menü-Knopf in der Caption.

## 4. Gesten auf der Sternkarte

`starmap.ts` bekommt eine Pointer-Verwaltung für mehrere Finger (`Map<pointerId, {x,y}>`), dazu `touch-action: none` auf dem Canvas, damit der Browser nicht selbst scrollt/zoomt.

| Geste | Wirkung | Maus-Gegenstück (bleibt) |
|---|---|---|
| Tippen | Stern wählen (nächster Stern im Radius) | Klick |
| Ein Finger ziehen | Karte verschieben | Ziehen |
| Zwei Finger spreizen/zusammenziehen | Zoom um den Mittelpunkt der Finger, gleichzeitig verschieben | Mausrad |
| Doppeltippen | Hineinzoomen an der Stelle | Doppelklick |
| Zwei-Finger-Tippen **oder** Knopf „⤢ Ganze Karte“ | Ganze Karte zeigen | Rechtsklick |
| Langes Drücken auf Stern (≈ 450 ms) | Info-Blase (Name, Besitzer, Schiffe, Produktion) ohne Auswahl zu wechseln – Ersatz für „mal schnell nachsehen“ | – |
| Schwung (Fling) nach dem Ziehen | sanftes Ausrollen | – |

Details:
- **Tipp-Toleranz**: Bewegung < 8 px (statt 4 px bei Maus) zählt als Tippen; Grenze nach `pointerType` unterscheiden.
- **Auswahlradius**: 40 px bei Maus, 48 px bei Touch. Liegen zwei Sterne fast gleich nah (Abstand < 30 %), kurze **Auswahlliste** („3f · 41 · 7a“) statt zu raten.
- Doppeltippen nicht über das native `dblclick` (verzögert auf manchen Browsern), sondern selbst: zweites Tippen innerhalb 300 ms und 25 px.
- `contextmenu` und Textauswahl auf dem Canvas unterdrücken (`user-select: none`, `-webkit-touch-callout: none`).
- Zoom-Grenzen (0,5–40) bleiben; Pinch nutzt dieselbe Mathe wie `wheel` (Weltpunkt unter dem Fingermittelpunkt festhalten).
- Kleine **Zoom-Knöpfe** (+ / − / ⤢) unten links als Rückfall für Einhand-Bedienung und Barrierefreiheit.
- Sternbeschriftungen: Mindestschrift 12 px auf Touch, Beschriftungen bei weit herausgezoomter Karte ausblenden, damit es nicht matscht.

### Flotten direkt auf der Karte (optional, Phase 3)
Wenn ein eigener Stern gewählt ist: Nachbarsterne leuchten auf. Tippen auf einen Nachbarn öffnet im Sheet direkt dessen Flottenzeile und setzt den Fokus dort. Das spart auf dem Handy das Suchen der Zeile nach Hex-Nummer.

## 5. Ersatz für Hover und Tastatur

### Tooltips (`title`)
- Neue Hilfsfunktion `hint(el, text)` in `dom.ts`: setzt weiterhin `title` (Desktop), und auf Touch zeigt **langes Drücken** eine kleine Blase mit dem Text.
- Wichtige Erklärungen nicht nur im Tooltip lassen:
  - Flotten-Schnellknöpfe bekommen auf Touch **Text statt Buchstaben**: „Alle“, „Rest“, „0“ statt A/R/C; „CA“ → „Alle leeren“.
  - Eigenschaften in Optionen/Neues Spiel: Hinweis als zweite, kleine graue Zeile unter dem Namen (wie bei den Erweiterungen bereits üblich).
  - Sidebar-Einträge: im Menü steht die Kurzbeschreibung unter dem Titel.
- Hilfe-Text in der Sidebar je nach Eingabeart: „Tippen: Stern wählen · Zwei Finger: zoomen · Doppeltippen: hineinzoomen · ⤢: ganze Karte“. Erkennung per `matchMedia('(pointer: coarse)')`, bei Gerät mit beidem beide Zeilen.

### Zahleneingabe ohne Tastatur
`numberField` bleibt eine Komponente, bekommt aber einen Touch-Modus:
- Knöpfe `−` / `+` mindestens 44×44 px, Eingabefeld 64 px breit, `inputmode="numeric"` (Zahlentastatur statt Volltastatur).
- **Gedrückt halten** auf ± wiederholt mit steigender Geschwindigkeit (1, dann 5er-, dann 10er-Schritte).
- **Wischen auf dem Feld** nach links/rechts ändert den Wert (Scrubbing), wie ein Drehregler.
- Bei Flottenzeilen zusätzlich Schnellwerte: `¼`, `½`, `Rest`, `Alle`, `0`. Damit lässt sich jeder typische Zug ohne Tastatur machen.
- Antippen der Zahl selbst öffnet weiterhin die Zahlentastatur (für exakte Werte). Das Sheet scrollt das Feld beim Öffnen der Tastatur in den sichtbaren Bereich (`visualViewport`-Resize beachten).

### Tastatur (Desktop) – Ausbau optional
Heute gibt es keine Kürzel. Wenn sie später kommen (z. B. Enter = Los!, Esc = Panel schließen, H = Heimatstern, F = ganze Karte), bekommt jede davon einen sichtbaren Knopf – das ist mit dem obigen Layout bereits abgedeckt.

## 6. Dialoge

- Unter 700 px: Dialoge als **Vollbild-Blatt** (von unten), Titel oben fixiert, Knöpfe unten fixiert (sticky Footer über der Home-Leiste), Inhalt scrollt dazwischen.
- `min-width: 340px` entfernen, stattdessen `width: min(560px, 100vw)`; `max-height: 100dvh`.
- `.grid2` in „Neues Spiel“ wird einspaltig (gibt es schon ab 900 px), Spieler-Slots als Karten untereinander, Farbwähler 44 px groß.
- Kein automatischer Fokus auf Textfelder auf Touch (öffnet sonst sofort die Tastatur); Fokus nur auf den Primärknopf.
- Schließen per Zurück-Taste (Android) / Wisch-Geste: beim Öffnen `history.pushState`, bei `popstate` den Dialog mit „Abbrechen“ schließen. Gilt genauso für Bottom Sheet und Menü.
- Kampfdialog: große Zahlen bleiben, Knöpfe „Angreifen/Rückzug“ in voller Breite untereinander.
- Hotseat-Übergabe-Bildschirm (`.handover`): funktioniert schon; nur Knopfgröße und Safe-Area anpassen.

## 7. Speichern auf Mobilgeräten

1. **Autosave zuverlässig machen** (wichtigster Punkt):
   - zusätzlich zu `beforeunload` auf `visibilitychange` (Zustand `hidden`) und `pagehide` speichern – das sind die Ereignisse, die mobile Browser beim App-Wechsel tatsächlich senden;
   - außerdem nach jedem „Los!“ / Rundenende automatisch speichern.
2. **Speicherplatz**: `localStorage` hat ~5 MB pro Seite. Im Spielstand-Dialog die Größe je Stand und den Gesamtverbrauch anzeigen; beim `QuotaExceededError` klare Meldung „Speicher voll – alte Stände löschen oder exportieren“.
3. **Safari/iOS**: Speicher kann nach 7 Tagen ohne Besuch gelöscht werden, wenn die Seite nicht als App installiert ist. Deshalb:
   - `navigator.storage.persist()` anfragen,
   - Hinweis im Spielstand-Dialog: „Für dauerhaftes Speichern zum Home-Bildschirm hinzufügen“,
   - Export als Sicherung prominent anbieten.
4. **Export/Import**: Download per `<a download>` funktioniert auf iOS nur eingeschränkt. Auf Touch zuerst `navigator.share({ files: [json] })` (Teilen-Menü: Dateien, Mail, Messenger), sonst wie bisher Download. Import über `<input type=file>` funktioniert auf iOS und Android schon.
5. Spielstand-Liste: Zeilen untereinander statt nebeneinander (Name oben, Datum und Knöpfe darunter), Löschen mit Bestätigung (gibt es schon).

## 8. Installierbar als App (PWA) – empfohlen

- `manifest.webmanifest` (Name, Icons, `display: standalone`, `orientation: any`, Hintergrund `#05070d`).
- Kleiner Service Worker (z. B. `vite-plugin-pwa`) → Spiel läuft offline, startet ohne Browserleiste, und iOS behandelt den Speicher als dauerhaft.
- Bildschirm wach halten während eines Zugs ist nicht nötig (rundenbasiert).

## 9. Leistung auf Handys

- Canvas mit `devicePixelRatio` begrenzen (max. 2), sonst auf 3×-Displays unnötig teuer.
- Nur bei `dirty` neu zeichnen (gibt es schon) – beim Pinch pro Frame per `requestAnimationFrame` zusammenfassen.
- HTML-Sternbeschriftungen (`.labels`) bei großen Karten außerhalb des Bildausschnitts nicht positionieren.
- KI-Züge laufen im Hauptthread; bei vielen Computergegnern auf schwachen Handys ggf. später in einen Web Worker verschieben (Engine ist bereits DOM-frei).

## 10. Umsetzung in Phasen

| Phase | Inhalt | Dateien | Aufwand |
|---|---|---|---|
| 1 – Spielbar | Pinch/Doppeltipp/Zwei-Finger-Tipp, `touch-action`, Zoom-Knöpfe; Autosave bei `visibilitychange`/`pagehide`/Rundenende; größere Trefferflächen (`pointer: coarse`); Viewport/Safe-Area | `starmap.ts`, `app.ts`, `style.css`, `index.html` | klein |
| 2 – Handy-Layout | Kopfzeile + Menü-Schublade, Bottom Sheet für Sternpanel, Los!-Knopf schwebend, Vollbild-Dialoge, Zurück-Taste | neues `ui/sheet.ts`, `app.ts`, `starpanel.ts`, `modal.ts`, `style.css` | mittel |
| 3 – Komfort | Long-Press-Infos statt Tooltips, ± gedrückt halten/Scrubbing, Schnellwerte ¼/½, Auswahlliste bei dichten Sternen, Flotten per Antippen des Nachbarsterns | `dom.ts`, `starpanel.ts`, `starmap.ts` | mittel |
| 4 – App | PWA (Manifest, Service Worker), `storage.persist()`, Export per Teilen-Menü, Speicheranzeige | `vite.config.ts`, `storage.ts`, `dialogs.ts` | klein |

## 11. Testen

- Unit-Tests (vitest) für die reine Gesten-Logik: Pinch-Mathematik, Tipp-/Zieh-Unterscheidung, Doppeltipp-Erkennung – dafür die Logik aus `starmap.ts` in eine kleine, DOM-freie Klasse `GestureTracker` ziehen.
- Manuell bzw. mit Playwright-Geräteprofilen: iPhone SE (375×667, kleinster Fall), iPhone 15, Pixel 7, iPad hoch/quer.
- Prüfliste pro Gerät: neues Spiel anlegen, Heimatstern wählen, Flotten verteilen, Los!, Kampfdialog, Speichern/Laden, Export/Import, App in den Hintergrund schicken und wieder öffnen (Autosave).

## 12. Entscheidungen (21.12.2026)

1. **Hoch- und Querformat** werden beide unterstützt. Hochformat ist der Hauptfall auf dem Handy; im Querformat liegt das Sheet rechts als Seitenblatt (wie Tablet), damit die Karte nicht zu flach wird. Drehen während eines Zugs behält Auswahl, Zoom und Kartenausschnitt.
2. **PWA kommt** (Phase 4 ist fest eingeplant): Manifest, Icons, Service Worker für Offline-Betrieb, `navigator.storage.persist()`.
3. **Hotseat am Tablet ist wichtig.** Daraus folgt:
   - Übergabe-Bildschirm als Vollbild mit großem „Ich bin {Name} – weiter“-Knopf in Spielerfarbe; erst nach Antippen wird die Karte gezeigt (kein versehentliches Mitlesen).
   - Beim Wechsel schließen sich Sheet, Menü und Info-Blasen, Kartenausschnitt springt zum Heimatstern des neuen Spielers (merkt sich pro Spieler den letzten Ausschnitt).
   - Kampfdialoge zeigen deutlich, welcher Mensch gerade entscheidet (Name + Farbe im Titel), weil das Tablet herumgereicht wird.
   - Autosave nach jeder Übergabe, damit ein weggelegtes Tablet nichts verliert.
   - „Los!“ fragt einmal nach („Zug beenden?“), wenn noch Schiffe frei verteilbar sind – schützt vor versehentlichem Antippen beim Weiterreichen. Abschaltbar in den Optionen.
   - Optional: Bildschirm im Querformat sperren lässt sich per Manifest nicht erzwingen, daher reagiert das Layout einfach auf Drehung.

## 13. Umsetzung (Stand 21.12.2026)

| Datei | Inhalt |
|---|---|
| `src/ui/gestures.ts` | DOM-freie Gestenerkennung (Tippen, Doppeltippen, langes Drücken, Ziehen mit Ausrollen, Pinch, Zwei-Finger-Tipp), getestet in `test/mobile.test.ts` |
| `src/ui/starmap.ts` | nutzt die Gesten; Zoom-Knöpfe + − ⤢; Info-Blase; Auswahlliste bei dicht liegenden Sternen; Nachbar-Links des gewählten eigenen Sterns hervorgehoben; Kartenausschnitt lesen/setzen; Zentrieren im nicht verdeckten Teil |
| `src/ui/device.ts` | Layout-Stufen: Breite > 1100 px Desktop, sonst Hochformat = Smartphone, Querformat = Tablet. Klassen `layout-…` und `pointer-coarse` am `<html>` |
| `src/ui/sheet.ts` | Sternpanel als Blatt (Smartphone: unten, drei Höhen; Tablet: rechts, Wischen schließt) |
| `src/ui/back.ts` | Zurück-Taste schließt Dialog, Menü, Blatt (ein Verlaufseintrag, solange etwas offen ist) |
| `src/ui/hints.ts` | `title`-Tooltips per langem Drücken auf Touch |
| `src/ui/prefs.ts` | Geräte-Einstellungen („Los!" nachfragen, hoher Kontrast) |
| `src/ui/contrast.ts` | Kartenfarben und Linienbreiten je Kontrastmodus, Kontrastberechnung nach WCAG |
| `src/ui/labels.ts` | Auswahl der Sternnamen, die sich nicht überdecken (nur bei hohem Kontrast) |
| `src/ui/dom.ts` | `numberField`: ± gedrückt halten (1er, 5er, 10er), Wischen über die Zahl, Zahlentastatur |
| `src/ui/app.ts` | Kopfzeile mit ☰ und ⌂, Menü-Schublade/Symbolleiste, schwebender „Los!"-Knopf, Badge für neue Meldungen, Autosave bei `pagehide`/`visibilitychange`/Übergabe, Hotseat-Übergabe und Kartenausschnitt je Spieler, „Los!"-Nachfrage |
| `src/ui/modal.ts` | Vollbild auf dem Smartphone, kein Autofokus auf Touch, Zurück-Taste = Abbrechen (im Kampf gesperrt), farbiger Rahmen |
| `src/ui/dialogs.ts` | Hinweise sichtbar auf Touch, Speichergröße, Export über Teilen-Menü, iOS-Hinweis, Kampf mit Spielername/-farbe |
| `src/storage/storage.ts` | Größe je Spielstand/gesamt, klare Meldung bei vollem Speicher |
| `public/` | `manifest.webmanifest`, `sw.js` (offline), Icons |

Geprüft mit Playwright in iPhone-13- und iPad-Querformat-Emulation sowie Desktop (1400×850): neues Spiel, Heimatstern, Pinch, Nachbar antippen → Flottenzeile, langes Drücken → Info, Blatt-Höhen, Zurück-Taste, Menü, Spielstände, Hotseat-Übergabe und „Los!"-Nachfrage. Auf echten Geräten noch nicht getestet.

Abweichungen vom Konzept:
- Neben „Los!"-Nachfrage nennt der Dialog freie Schiffe, fragt aber immer (Garnisonen lassen absichtlich Schiffe stehen).
- Am Desktop ist neu nur die Hervorhebung der Nachbar-Links des gewählten eigenen Sterns; sonst unverändert.
- Der Service Worker läuft nur im gebauten Spiel (`npm run build`/`serve`), nicht im Entwicklungsserver, und nur über https oder localhost.
