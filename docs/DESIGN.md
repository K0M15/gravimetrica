# Design-Dokument: Arbeitstitel „Gravimetrica"

Ein rundenbasiertes Strategiespiel für den Browser (TypeScript + Three.js) im Genre der
Sternkarten-Eroberungsspiele, mit ähnlichen Mechaniken wie Stellar Empires (1993).
Eigener Name, eigene Optik und eigene Hintergrundgeschichte. Die Regeln stammen aus der
öffentlichen Spielhilfe (`SE.HLP`) und dem Tutorial; wo die Hilfe keine Formel nennt,
legen wir eigene Werte fest und markieren sie mit **[eigene Annahme]**.
Die EXE wird nicht dekompiliert (das verbietet ihre Lizenz).

---

## 1. Spielidee

- Jedes Imperium beginnt mit genau einem Heimatstern.
- Sterne sind nur über **Sternverbindungen** (Links) erreichbar, ein Graph.
- Sterne produzieren Schiffe, Schiffe erobern Sterne.
- Unbesiedelte Sterne werden **kolonisiert**, fremde Sterne **annektiert** (Kampf).
- Gewonnen hat, wer als letztes Imperium übrig bleibt.
- 2 bis 12 Spieler, jeder Platz wahlweise Mensch oder Computer (Hotseat am selben Rechner).

## 2. Neues Spiel: Einstellungen

| Feld | Bereich | Standard | Bedeutung |
|---|---|---|---|
| Seed | Zahl | zufällig | Bestimmt die Karte. „Neustart" nutzt denselben Seed. |
| Sternanzahl | 50–1500 | 300 | Ungefähre Anzahl Sterne |
| Spieler | 2–12 | 2 | Menschen und Computer gemischt |
| Schwierigkeit | 0–9 | 5 | Wertebereich der KI-Eigenschaften |
| Extra-Sterne | an/aus | aus | Sterne ohne Links, nie erreichbar (Dekor/Verwirrung) |
| Wilde Links | an/aus | aus | Unerwartete Links rein, erwartete raus |
| Heimatstern-RP | Zahl | 30 | Ressourcenpunkte des Heimatsterns pro Runde |
| Ressourcenbereich | Zahl | 10 | Normale Sterne erhalten 1…Bereich RP (zufällig) |
| Schiffsfaktor | Zahl | 10 | Punkte, die für ein Schiff nötig sind |
| Sternfaktor | Zahl | −1 | Aufbauzeit neuer Kolonien (siehe 4.2) |

Die übrigen Standardwerte stammen aus der mitgelieferten Konfigurationsdatei des Originals (**[vermutet]**).
Spieler und Sternfaktor sind auf deinen Wunsch angepasst: Zwei Spieler auf 300 Sternen ergeben im KI-Test
im Schnitt etwa 80 Runden (56–128), erster Kontakt um Runde 25 (frühestens etwa Runde 19). Mit nachdenkenden Menschen sollte das bei 3–4 Stunden liegen.

## 3. Sternkarte

- Sterne liegen in einer 2D-Ebene (Three.js-Darstellung mit leichter Tiefe möglich).
- Sterne bilden **Cluster**. Die Stern-ID ist hexadezimal; die ersten Stellen nennen den Cluster.
- Links verbinden nahe Sterne; Cluster sind untereinander über wenige Links verbunden.
- **[eigene Annahme] Generator:** Cluster-Zentren zufällig verteilen, Sterne um die Zentren
  streuen, innerhalb eines Clusters Links zu den k nächsten Nachbarn (ohne Kreuzungen,
  z. B. über eine Delaunay-Triangulation, ausgedünnt), zwischen Clustern 1–3 Brücken-Links.
  Garantie: alle normalen Sterne bilden einen zusammenhängenden Graphen.
- Heimatsterne werden möglichst weit voneinander entfernt platziert (Graph-Abstand), der erste am Kartenrand,
  und haben mindestens zwei Links. Bei zwei Spielern liegen sie praktisch an entgegengesetzten Enden der Karte.
  Fairness: 24 Platzierungsversuche, unter denen mit mindestens 85 % des größten Abstands gewinnt der, bei dem jeder
  Spieler etwa gleich viele Sterne näher an sich hat und das Startgebiet (4 Links) ähnlich viele Ressourcen bietet;
  danach werden Heimatsterne um bis zu zwei Links verschoben, solange es fairer wird (Test: im Schnitt unter 8 % Unterschied).
- Wilde Links: ein Anteil der Links wird entfernt (nur wenn der Graph zusammenhängend bleibt),
  dazu kommen einige weite, „unerwartete" Links.
- Deterministischer Zufallsgenerator mit Seed (z. B. mulberry32), damit Neustart dieselbe Karte ergibt.

## 4. Ablauf einer Runde

Jede Runde hat vier Phasen:

1. **Spielerreihenfolge** wird jede Runde neu zufällig bestimmt.
2. **Schiffsproduktion** an allen besetzten Sternen.
3. **Bewegung:** Jeder Spieler nacheinander. Das Spiel schlägt für jeden Stern Befehle vor
   (anhand der Eigenschaften des Spielers und der Sterneinstellungen). Menschen können alles
   ändern und drücken dann „Los".
4. **Bewegungsauflösung:** Alle Flotten ziehen gleichzeitig über ihren Link. Danach Kampf
   überall, wo mehr als ein Spieler Schiffe hat.

### 4.1 Produktion

- Jeder Stern sammelt pro Runde seine **Ressourcenpunkte (RP)** plus **Verbindungspunkte**:
  +1 für jeden Link, dessen anderes Ende demselben Spieler gehört.
- Übersteigt der Vorrat den Schiffsfaktor, entsteht ein Schiff (mehrere, wenn genug da ist), der Rest bleibt.
- Der Heimatstern produziert im Schnitt etwa 5-mal so viel wie ein normaler Stern.
- **Verliert man den Heimatstern und erobert ihn zurück, produziert er nie wieder so gut.**
  **[eigene Annahme]:** Er fällt dann auf einen normalen zufälligen RP-Wert zurück.

### 4.2 Neue Kolonien

- Eine frisch kolonisierte oder annektierte Kolonie braucht Aufbauzeit, bevor sie produziert.
- Sternfaktor negativ (−x): x+1 Runden ohne Produktion. Standard −1: zwei Runden Aufbau, in der dritten Runde nach der
  Übernahme entsteht das erste Schiff (die Kasse der Kolonie startet fast voll).
- Sternfaktor positiv: **[eigene Annahme]** Aufbau kostet Sternfaktor × RP des Sterns an Punkten, die zuerst angesammelt werden müssen.

### 4.3 Bewegung

- Ein Schiff bewegt sich pro Runde höchstens einen Link weit.
- An jedem Stern muss mindestens **1 Schiff als Garnison** bleiben.
- Ankunft an einem Stern: unbesiedelt → kolonisieren; eigener → zusammenlegen; fremd → Kampf.

### 4.4 Kampf

- Mehrere Parteien an einem Stern: zwei zufällige Flotten kämpfen zuerst, der Gewinner gegen die nächste, bis eine übrig ist.
- Kampf läuft in **Gefechten**: beide Seiten schießen gleichzeitig, danach entscheidet jede Seite: weiterkämpfen oder rückziehen.
- **[eigene Annahme] Verluste pro Gefecht:** Jedes Schiff trifft mit 20 % (Verteidiger eines eigenen Sterns 22 %),
  jeder Treffer zerstört ein gegnerisches Schiff. Gibt es auf beiden Seiten keinen Treffer, verliert eine Seite
  ein Schiff (gewichtet nach Stärke des Gegners). Ziehen sich beide zurück, hält der Besitzer den Stern.
  Werte werden in Playtests abgestimmt (`src/engine/combat.ts`).
- Wird eine Flotte im ersten Gefecht vernichtet, erfährt ihr Besitzer nichts davon (Nebel des Krieges).
- **Kampfdialog für Menschen:** Weiter, „Alles oder nichts" (ohne weitere Rückfragen kämpfen), Rückzug.
  Bei zwei Menschen müssen beide zustimmen. Ist kein Rückzug möglich, gibt es nichts zu entscheiden und der Dialog entfällt.
  Bei verdeckter Karte erscheint vor dem Dialog der Wechselbildschirm.

### 4.5 Rückzug

- Nicht möglich, wenn eigene Schiffe sich gerade auf diesen Stern zurückziehen.
- Nur zu einem Nachbarn, an dem man allein steht oder die Mehrheit hat; das Spiel wählt das Ziel.
- Der Rückzug ist die Bewegung der nächsten Runde. Kommen die Schiffe an einem inzwischen fremden Stern an, sind sie verloren.

## 5. Sternsteuerung (pro Stern)

| Feld | Bedeutung |
|---|---|
| Schiffe | Anzahl am Stern |
| Im Rückzug | Ankommende Schiffe aus einem Rückzug |
| Flottenroute | ANY (Spiel entscheidet), NONE (nichts senden) oder fester Nachbarstern |
| Flottenminimum | Kleinste Flotte, die das Spiel zu einem Nachbarn schickt |
| Garnison | Bleibt am Stern; Überschuss wird verteilt |
| Auto-Garnison | Garnison = größte feindliche Flotte an einem Nachbarn |
| Garnison++ | Wird jede Runde zur Garnison addiert |
| Flottenfelder | Schiffe je Nachbar; Summe = Schiffe − 1 |
| Prioritätsdistanz | 1–99 Links |

Schnellknöpfe: Alle, Rest, Leeren, Alle leeren, +/−.

**Priorität setzen:** Alle eigenen Sterne innerhalb von N Links leiten ihre Route Schritt für
Schritt auf den Prioritätsstern um (Breitensuche); der Prioritätsstern selbst bekommt NONE.
Spätere Prioritäten haben Vorrang. Routen bleiben, bis man sie ändert oder „Routen zurücksetzen" nutzt.

## 6. Eigenschaften (für Menschen-Automatik und KI)

Das Spiel trifft die Bewegungsentscheidungen für **alle** Spieler mit denselben Regeln,
gesteuert durch Eigenschaften. Menschen sehen die Vorschläge und können sie ändern.

| Eigenschaft | Bereich | Wirkung |
|---|---|---|
| Aggression | 0–15 | Wahrscheinlichkeit, einen gewählten Zielstern anzugreifen (0 = Mensch wird nie automatisch angreifen) |
| Rückzug | 0–15 | Wahrscheinlichkeit, aus einem Kampf zu fliehen (nur KI) |
| Abzug | 0–15 | Wahrscheinlichkeit, vor einer überlegenen Nachbarflotte vorsorglich abzuziehen |
| Angriffsmuster | 0–9 | Wie Ziele gewählt werden (siehe 6.1) |
| Kolonisierungsmuster | 0–8 | Wie unbesiedelte Sterne verteilt werden (siehe 6.2) |
| Kolonietiefe | 0–15 | Schiffe Richtung Kolonie oder Richtung Front (siehe 6.3) |
| Prioritätsdistanz | 1–99 | Standard für Prioritäten |

Jede Entscheidung hat einen Zufallsanteil. Auch eine fünffach überlegene, aggressive Flotte greift manchmal nicht an.

### 6.1 Angriffsmuster (aufbauend)

0. Ersten feindlichen Nachbarn in der Liste angreifen.
1. Den Nachbarn mit der stärksten feindlichen Flotte angreifen.
2. Wie 1, zusätzlich greifen Schiffe benachbarter eigener Sterne mit an.
3. Wie 2, aber Nachbarn helfen nur, wenn das Ziel auch ihr stärkster Gegner ist; Sterne ohne Angriff prüfen Abzug.
4. Wie 3, Nachbarn helfen nicht, wenn sie nicht gebraucht werden oder selbst bedroht sind. Eingekesselte Sterne prüfen, ob ein Angriff sie wieder mit dem Reich verbindet.
5. Wie 4, Überschuss-Schiffe greifen weitere feindliche Sterne an. Abgeschnittene Sterne können **randalieren** (schwächere Ziele im Feindgebiet angreifen).
6. Wie 5 mit anderem Verfahren für Nebenangriffe. **[eigene Annahme]:** Nebenangriffe nach Verhältnis eigene/feindliche Stärke statt der Reihe nach.
7. Wie 5, plus: auch wenn das Hauptziel nicht angegriffen wird, dürfen Nebenziele angegriffen werden.
8. Wie 7 mit dem Nebenangriffs-Verfahren von 6.
9. Zufällig eines der Muster 0–8 bei jeder Entscheidung.

### 6.2 Kolonisierungsmuster

0. Letzten unbesiedelten Nachbarn kolonisieren.
1. Ersten unbesiedelten Nachbarn kolonisieren.
2. Gleichmäßig verteilen, Rest von vorn nach hinten.
3. Gleichmäßig verteilen, Rest von hinten nach vorn.
4. Wie 2, aber je 1 Schiff pro unbesiedeltem Nachbarn; Rest Richtung Front (Kolonietiefe).
5. Wie 3, entsprechend.
6. Wie 4, aber Rest entlang der Flottenroute.
7. Wie 5, aber Rest entlang der Flottenroute.
8. Zufällig eines der anderen Muster bei jeder Entscheidung.

### 6.3 Kolonietiefe

Schiffe gehen Richtung nächstem unbesiedelten Stern, wenn
`Links bis Unbesiedelt + Kolonietiefe < Links bis Feind`, sonst Richtung Feind.

### 6.4 Schwierigkeit

Schwierigkeit 0–9 begrenzt den Bereich, aus dem die KI-Eigenschaften gewürfelt werden.
Umsetzung:
- Angriffsmuster aus [max(0, d−3), d], Kolonisierungsmuster aus [max(0, min(8,d)−3), min(8, d)].
- Aggression, Rückzug, Abzug und Kolonietiefe werden zufällig gewürfelt und mit Gewicht (d/9)² zu bewährten
  Werten gezogen (Aggression 9–13, Rückzug 9–14, Abzug 2–8, Tiefe 0–2).

Abgestimmt mit KI-Turnieren (12 Computer, 300 Sterne, je 60 Partien, halb/halb):
Stufe 9 gegen 0 gewinnt 77 %, 9 gegen 5 gewinnt 65 %, 5 gegen 0 gewinnt 72 %.

Eigene Ergänzungen der KI, wo die Hilfe nichts sagt:
- Angriffsentscheidung nach Stärkeverhältnis (unter 1:1 fast nie, ab 2:1 meist), skaliert mit der Aggression.
- Nebenangriffe (Muster 5–8) nur gegen denselben Gegner wie das Hauptziel und nur mit Schiffen über
  dem Dreifachen der Hauptzielstärke; nicht benötigte Schiffe verstärken den Hauptangriff.
- Grenzsterne halten so viele Schiffe wie die stärkste Nachbarflotte und kolonisieren nur mit dem Überschuss.

Gute Werte für Menschen laut Hilfe: Aggression 7–10, Abzug 0–4, Angriff 5–8, Kolonie 4–7, Tiefe 0–2.

## 7. Sichtbarkeit (Optionen)

1. **Alles sichtbar:** alle Sterne, Links, Besitzer, Schiffszahlen.
2. **Nur Links verborgen:** alle Sterne sichtbar, aber nur bekannte Links und Besitzer an den eigenen Grenzen.
3. **Sterne und Links verborgen:** nur Bekanntes; entspricht dem Wissen der KI.
4. **Extra-Sterne + verborgene Links:** wie 2, plus die unerreichbaren Extra-Sterne.

Die KI nutzt immer nur das Wissen ihres Spielers (Variante 3).

## 8. Oberfläche (Three.js)

- Sternkarte als 3D-Szene mit orthografischer Kamera: Sterne als leuchtende Punkte in Spielerfarbe, Links als Linien.
- Zoom und Verschieben mit Maus (Rad, Ziehen, Doppelklick zentriert). Label mit Stern-ID (hex) und Schiffen beim Hineinzoomen.
- Seitenleiste: Neues Spiel, Neustart, Optionen, Statistik, Heimatstern, Routen zurücksetzen, Garnisonen zurücksetzen, Speichern/Laden, Los.
- Sternsteuerung und Kampfdialog als HTML-Overlays.
- Statistik: Sterne, Schiffe, Veränderung je Spieler.
- Hotseat: Zwischenbildschirm „Spieler X ist dran", damit sich Menschen nicht gegenseitig in die Karte schauen.

## 9. Speichern

- Spielstände und Konfiguration im **localStorage** als JSON (mit Versionsnummer).
- Mehrere benannte Spielstände, Speichern / Speichern unter / Laden / Löschen.
- Konfiguration (Standardwerte, Farben, Eigenschaften der Menschen) separat speicherbar.
- Export/Import als Datei als Sicherung (localStorage ist auf ~5 MB begrenzt; 1500 Sterne passen gut).

## 10. Technik

- Vite + TypeScript, Three.js, Vitest für Tests.
- Engine (reine Logik, ohne DOM) strikt getrennt von der Darstellung, damit Regeln und KI testbar sind.
- Ordner: `src/engine` (Karte, Regeln, Kampf), `src/ai` (Eigenschaften, Muster), `src/ui` (Three.js, Dialoge), `src/storage`.

## 11. Optionale Erweiterungen (in den Optionen einzeln abschaltbar)

Ideen aus der Ausbauliste des Originalautors, als eigene Umsetzung. Standard: aus. Heimatstern wählen und
Wurmlöcher gelten nur bei Spielbeginn, die anderen lassen sich jederzeit unter Optionen umschalten.

- **Versorgung und Unterhalt:** 1 Produktionspunkt je angefangene 10 Schiffe über 10 am Stern. Sterne ohne eigene
  Verbindung zum Heimatstern (oder zur größten eigenen Gruppe, falls er verloren ist) produzieren nur halb.
- **Allianzen:** Verbündete können sich nicht anfliegen. Menschen schließen und lösen Bündnisse unter Optionen;
  Computer lehnen ab, wenn einer der beiden die Karte anführt. Hat ein Spieler mehr als 40 % der Sterne,
  verbünden sich die übrigen Computer gegen ihn (unter 30 % lösen sie sich wieder). Sind nur noch Verbündete übrig,
  zerbrechen alle Bündnisse.
- **Ereignisse:** pro Runde mit kleiner Wahrscheinlichkeit Meuterei (Flotte ab 20 Schiffen verliert die Hälfte),
  Nova (Stern fällt dauerhaft auf 1 RP, Flotte verliert ein Viertel), Überläufer (Grenzstern mit höchstens 2 Schiffen
  wechselt zum stärksten feindlichen Nachbarn). Heimatsterne sind ausgenommen.
- **Heimatstern wählen:** vor Runde 1 wählt jeder Mensch einen Stern mit mindestens zwei Links und Mindestabstand
  zu den anderen Heimatsternen.
- **Wurmlöcher:** einige weite Links zwischen entfernten Clustern, violett dargestellt.
- **Truppenverlegung:** Fernziel pro Stern; überschüssige Schiffe wandern jede Runde über eigene Sterne dorthin.

## 11a. Spielkomfort

- Automatischer Spielstand nach jedem Zug, jeder Runde und beim Schließen des Browsers; beim Öffnen geht es dort weiter.
- Benannte Spielstände, Export und Import als Datei. Ein Spiel mit eigenem Namen hält seinen Spielstand automatisch aktuell.
- Beim Start eines neuen Spiels bleibt das laufende unter seinem Namen (oder „Spiel vom …") in den Spielständen.
- **Aufgeben:** Der Spieler am Zug übergibt sein Reich an den Computer (Eigenschaften nach Schwierigkeit). Der Computer
  plant den laufenden Zug sofort neu; feste Routen, Prioritäten und Garnisonen werden auf Standard zurückgesetzt.
  Sind keine Menschen mehr im Spiel, kann man zuschauen und pausieren.

## 12. Entscheidungen

- Arbeitstitel „Gravimetrica" bestätigt.
- Kampfformel wird selbst festgelegt und beim Spielen abgestimmt.
- Erweiterungen aus Abschnitt 11 kommen dazu, jeweils abschaltbar.
