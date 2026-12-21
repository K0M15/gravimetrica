/** Kern-Datentypen der Spiel-Engine. Alles hier ist reines JSON und damit direkt speicherbar. */

export type PlayerId = number;
export type StarId = number;

/** ANY: das Spiel entscheidet, NONE: keine Schiffe senden, Zahl: immer zu diesem Nachbarn. */
export type FleetRoute = 'ANY' | 'NONE' | StarId;

export interface Traits {
  /** 0–15: Neigung, einen gewählten Zielstern anzugreifen. */
  aggression: number;
  /** 0–15: Neigung, aus einem laufenden Kampf zu fliehen (nur KI). */
  retreat: number;
  /** 0–15: Neigung, vor einer überlegenen Nachbarflotte vorsorglich abzuziehen. */
  withdrawal: number;
  /** 0–9: Verfahren zur Zielauswahl. */
  attackPattern: number;
  /** 0–8: Verfahren zur Kolonisierung. */
  colonyPattern: number;
  /** 0–15: Schiffe eher Richtung Front (hoch) oder Richtung Kolonien (niedrig). */
  colonyDepth: number;
  /** 1–99: Standard-Reichweite für Prioritäten. */
  priorityDistance: number;
}

export interface StarControl {
  route: FleetRoute;
  fleetMinimum: number;
  garrison: number;
  autoGarrison: boolean;
  garrisonPlus: number;
  /** Erweiterung „Truppenverlegung": eigener Stern, zu dem Schiffe über mehrere Runden wandern. */
  longTarget?: StarId | null;
}

export interface Star {
  id: StarId;
  x: number;
  y: number;
  /** Cluster-Nummer (= id >> 4, also die vorderen Hex-Ziffern). */
  cluster: number;
  /** Ressourcenpunkte pro Runde. */
  rp: number;
  links: StarId[];
  owner: PlayerId | null;
  ships: number;
  /** Unerreichbarer Extra-Stern ohne Links. */
  extra: boolean;
  /** Heimatstern dieses Spielers (bleibt zur Anzeige auch nach Verlust gesetzt). */
  homeOf: PlayerId | null;
  /** Der Heimatstern ging einmal verloren und produziert nicht mehr wie früher. */
  homeLost: boolean;
  /** Angesammelte Produktionspunkte. */
  store: number;
  /** Aufbau neuer Kolonien: Runden ohne Produktion. */
  devRounds: number;
  /** Aufbau neuer Kolonien: Punkte, die erst angesammelt werden müssen. */
  devPoints: number;
  control: StarControl;
  /** Marschbefehle dieser Runde: Nachbar -> Schiffe. */
  orders: Record<StarId, number>;
}

export interface Player {
  id: PlayerId;
  name: string;
  /** Farbe als 0xRRGGBB. */
  color: number;
  isComputer: boolean;
  traits: Traits;
  alive: boolean;
  homeStar: StarId;
  /** Sterne, die dieser Spieler kennt (für verborgene Karten und die KI). */
  knownStars: StarId[];
  /** Bekannte Links als "a-b" mit a < b. */
  knownLinks: string[];
  /** Gesamtschiffe am Ende der letzten Runde (für die Statistik). */
  lastShipTotal: number;
  eliminatedInRound: number | null;
}

export type Visibility = 'visible' | 'hiddenLinks' | 'hidden' | 'extraHiddenLinks';

export interface Extensions {
  supply: boolean;
  alliances: boolean;
  events: boolean;
  chooseHomeStar: boolean;
  wormholes: boolean;
  multiJump: boolean;
}

export interface GameSettings {
  seed: number;
  starCount: number;
  players: number;
  difficulty: number;
  extraStars: boolean;
  wildLinks: boolean;
  homeStarRp: number;
  resourceRange: number;
  shipFactor: number;
  starFactor: number;
  extensions: Extensions;
}

export interface Retreat {
  player: PlayerId;
  from: StarId;
  to: StarId;
  ships: number;
}

export interface CombatSide {
  player: PlayerId;
  ships: number;
  lost: number;
}

export type CombatChoice = 'continue' | 'retreat' | 'doOrDie';

export interface CombatReport {
  round: number;
  star: StarId;
  /** Alle beteiligten Spieler. */
  participants: PlayerId[];
  winner: PlayerId | null;
  battles: number;
  /** Spieler, die im ersten Gefecht vernichtet wurden und daher nichts davon erfahren. */
  unaware: PlayerId[];
  retreated: PlayerId[];
}

export type Phase = 'choosingHome' | 'planning' | 'resolving' | 'gameOver';

export type GameEventKind = 'mutiny' | 'nova' | 'defection';

export interface GameEvent {
  round: number;
  kind: GameEventKind;
  star: StarId;
  /** Betroffene Spieler (bisheriger und ggf. neuer Besitzer). */
  players: PlayerId[];
  ships: number;
}

export interface GameState {
  version: number;
  name: string;
  settings: GameSettings;
  visibility: Visibility;
  rng: number;
  round: number;
  phase: Phase;
  /** Zugreihenfolge dieser Runde. */
  order: PlayerId[];
  /** Index in `order` des Spielers, der gerade plant. */
  turn: number;
  stars: Star[];
  /** Links, die Wurmlöcher sind (als "a-b"), zur besonderen Darstellung. */
  wormholes: string[];
  players: Player[];
  /** Schiffe auf dem Rückzug, die in der nächsten Auflösung ankommen. */
  retreats: Retreat[];
  /** Kampfberichte der letzten Auflösung. */
  combats: CombatReport[];
  winner: PlayerId | null;
  /** Erweiterung „Allianzen": verbündete Spielerpaare als "a-b" mit a < b. */
  alliances: string[];
  /** Ereignisse der letzten Runde (Erweiterung „Ereignisse"). */
  events: GameEvent[];
}
