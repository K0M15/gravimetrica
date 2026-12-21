import { battle } from './combat';
import { isAllied, rollEvents, suppliedStars, supplyAdjusted, updateAlliances } from './extensions';
import { bfsDistances, linkKey, starIndex } from './graph';
import { generateMap } from './mapgen';
import { Rng } from './rng';
import { defaultHumanTraits, generateComputerTraits } from './traits';
import type {
  CombatChoice,
  CombatReport,
  GameSettings,
  GameState,
  Player,
  PlayerId,
  Retreat,
  Star,
  StarControl,
  StarId,
  Traits,
  Visibility,
} from './types';

export const SAVE_VERSION = 1;

export const PLAYER_COLORS: readonly number[] = [
  0x00e5ff, 0xff3b3b, 0xffe14d, 0x3dff6e, 0xff4dff, 0xb0b0b0, 0xff9a1f, 0x5b7bff, 0xa86bff, 0xffffff, 0x7fffd4, 0xff8fb3,
];

export function defaultSettings(seed: number): GameSettings {
  return {
    seed,
    starCount: 300,
    players: 2,
    difficulty: 5,
    extraStars: false,
    wildLinks: false,
    homeStarRp: 30,
    resourceRange: 10,
    shipFactor: 10,
    starFactor: -1,
    extensions: {
      supply: false,
      alliances: false,
      events: false,
      chooseHomeStar: false,
      wormholes: false,
      multiJump: false,
    },
  };
}

export interface PlayerSetup {
  name?: string;
  color?: number;
  isComputer: boolean;
  /** Eigenschaften für Menschen (z. B. aus der Konfiguration). Computer würfeln ihre neu. */
  traits?: Traits;
}

export function defaultControl(): StarControl {
  return { route: 'ANY', fleetMinimum: 1, garrison: 1, autoGarrison: false, garrisonPlus: 0 };
}

/** Plant die Bewegungsbefehle eines Spielers (KI und Vorschläge für Menschen). */
export type Planner = (state: GameState, player: PlayerId) => void;

/** Fragt einen Spieler nach jedem Gefecht, ob er weiterkämpft oder sich zurückzieht. */
export interface CombatContext {
  state: GameState;
  star: StarId;
  battle: number;
  /** Eigene und gegnerische Seite mit aktuellen Schiffen und Verlusten im letzten Gefecht. */
  self: { player: PlayerId; ships: number; lost: number };
  enemy: { player: PlayerId; ships: number; lost: number };
  canRetreat: boolean;
}

export type CombatDecider = (ctx: CombatContext) => CombatChoice | Promise<CombatChoice>;

// ---------------------------------------------------------------------------
// Spiel anlegen
// ---------------------------------------------------------------------------

export function createGame(
  settings: GameSettings,
  setups: readonly PlayerSetup[],
  visibility: Visibility = 'visible',
  name = 'Neues Spiel',
): GameState {
  const playerCount = Math.max(2, Math.min(12, setups.length));
  const s: GameSettings = { ...settings, players: playerCount, extensions: { ...settings.extensions } };
  const rng = new Rng(s.seed);
  const map = generateMap(s, rng);
  const traitRng = new Rng(s.seed ^ 0x5bd1e995);

  const players: Player[] = map.homeStars.map((home, i) => {
    const setup = setups[i];
    return {
      id: i,
      name: setup.name ?? `Spieler ${(i + 1).toString(16)}`,
      color: setup.color ?? PLAYER_COLORS[i % PLAYER_COLORS.length],
      isComputer: setup.isComputer,
      traits: setup.isComputer
        ? generateComputerTraits(traitRng, s.difficulty)
        : { ...(setup.traits ?? defaultHumanTraits()) },
      alive: true,
      homeStar: home,
      knownStars: [],
      knownLinks: [],
      lastShipTotal: 1,
      eliminatedInRound: null,
    };
  });

  const index = starIndex(map.stars);
  for (const p of players) {
    const star = index.get(p.homeStar)!;
    star.owner = p.id;
    star.homeOf = p.id;
    star.ships = 1;
  }

  const state: GameState = {
    version: SAVE_VERSION,
    name,
    settings: s,
    visibility,
    rng: rng.state,
    round: 0,
    phase: 'planning',
    order: [],
    turn: 0,
    stars: map.stars,
    wormholes: map.wormholes,
    players,
    retreats: [],
    combats: [],
    winner: null,
    alliances: [],
    events: [],
  };
  // Erweiterung „Heimatstern wählen": vor Runde 1 wählen alle Menschen nacheinander.
  const humans = players.filter((p) => !p.isComputer).map((p) => p.id);
  if (s.extensions.chooseHomeStar && humans.length > 0) {
    state.phase = 'choosingHome';
    state.order = humans;
  }
  updateKnowledge(state);
  return state;
}

// ---------------------------------------------------------------------------
// Hilfsfunktionen
// ---------------------------------------------------------------------------

/** Zufall mit dem im Spielstand gespeicherten Zustand; der neue Zustand wird zurückgeschrieben. */
function withRng<T>(state: GameState, fn: (rng: Rng) => T): T {
  const rng = new Rng(state.rng);
  const result = fn(rng);
  state.rng = rng.state;
  return result;
}

export function getStar(state: GameState, id: StarId): Star {
  const star = state.stars.find((s) => s.id === id);
  if (!star) throw new Error(`Stern ${id.toString(16)} existiert nicht`);
  return star;
}

export function currentPlayer(state: GameState): Player | null {
  if (state.phase !== 'planning' || state.order.length === 0) return null;
  return state.players[state.order[state.turn]];
}

export function starsOf(state: GameState, player: PlayerId): Star[] {
  return state.stars.filter((s) => s.owner === player);
}

export function orderedShips(star: Star): number {
  return Object.values(star.orders).reduce((a, b) => a + b, 0);
}

/** Schiffe, die noch verteilt werden können (eines bleibt immer als Garnison). */
export function availableShips(star: Star): number {
  return Math.max(0, star.ships - 1);
}

/** Produktionspunkte pro Runde: Ressourcen plus 1 je Link zu einem eigenen Stern. */
export function productionOf(state: GameState, star: Star, index = starIndex(state.stars)): number {
  if (star.owner === null) return 0;
  const linkage = star.links.filter((n) => index.get(n)!.owner === star.owner).length;
  return star.rp + linkage;
}

// ---------------------------------------------------------------------------
// Befehle (Sternsteuerung)
// ---------------------------------------------------------------------------

/** Setzt die Schiffe, die von `from` zum Nachbarn `to` fliegen. Prüft Link, Besitz und Garnison. */
export function setOrder(state: GameState, from: StarId, to: StarId, ships: number): void {
  const star = getStar(state, from);
  if (!star.links.includes(to)) throw new Error('Kein Link zwischen diesen Sternen');
  if (isAllied(state, star.owner, getStar(state, to).owner)) throw new Error('Verbündete Sterne können nicht angeflogen werden');
  const n = Math.max(0, Math.floor(ships));
  const others = orderedShips(star) - (star.orders[to] ?? 0);
  if (others + n > availableShips(star)) throw new Error('Mindestens ein Schiff muss als Garnison bleiben');
  if (n === 0) delete star.orders[to];
  else star.orders[to] = n;
}

export function clearOrders(star: Star): void {
  star.orders = {};
}

/**
 * Priorität: Alle eigenen Sterne innerhalb von `distance` Links leiten ihre Route über den kürzesten
 * eigenen Weg zum Prioritätsstern und schicken alle verfügbaren Schiffe los. Der Stern selbst erhält NONE.
 */
export function setPriority(state: GameState, starId: StarId, distance: number): void {
  const target = getStar(state, starId);
  const owner = target.owner;
  if (owner === null) throw new Error('Priorität nur auf eigenen Sternen');
  const index = starIndex(state.stars);
  const dist = bfsDistances(index, [starId], Math.max(1, Math.min(99, distance)), (s) => s.owner === owner);
  target.control.route = 'NONE';
  target.orders = {};
  for (const [id, d] of dist) {
    if (d === 0) continue;
    const star = index.get(id)!;
    const next = star.links.find((n) => dist.get(n) === d - 1)!;
    star.control.route = next;
    star.orders = {};
    const ships = availableShips(star);
    if (ships > 0) star.orders[next] = ships;
  }
}

/** Heimatstern-Wahl des aktuellen Menschen abschließen; nach dem letzten beginnt das Spiel. */
export function finishHomeChoice(state: GameState): void {
  if (state.phase !== 'choosingHome') return;
  state.turn++;
  if (state.turn >= state.order.length) {
    state.phase = 'planning';
    state.order = [];
    state.turn = 0;
    updateKnowledge(state);
  }
}

/** Spieler, der gerade seinen Heimatstern wählt. */
export function choosingPlayer(state: GameState): Player | null {
  return state.phase === 'choosingHome' ? state.players[state.order[state.turn]] : null;
}

/**
 * Aufgeben: der Spieler wird ab sofort vom Computer gespielt. Ist er gerade am Zug, plant der Computer
 * diesen Zug sofort neu (sonst blieben die halbfertigen Befehle des Menschen für diese Runde stehen).
 */
export function surrender(state: GameState, player: PlayerId, planner?: Planner): void {
  const p = state.players[player];
  if (!p.alive || p.isComputer) return;
  p.isComputer = true;
  p.traits = withRng(state, (rng) => generateComputerTraits(rng, state.settings.difficulty));
  // Menschliche Einstellungen (feste Routen, Prioritäten, Garnisonen) passen nicht zur KI.
  for (const s of starsOf(state, player)) s.control = { ...defaultControl(), longTarget: s.control.longTarget };
  if (planner && currentPlayer(state)?.id === player) planner(state, player);
}

/** Setzt die Flottenroute aller eigenen Sterne auf ANY. */
export function clearLinks(state: GameState, player: PlayerId): void {
  for (const s of starsOf(state, player)) s.control.route = 'ANY';
}

/** Setzt Garnison, Garnison++, Auto-Garnison und Flottenminimum aller eigenen Sterne zurück. */
export function resetGarrisons(state: GameState, player: PlayerId): void {
  for (const s of starsOf(state, player)) s.control = { ...defaultControl(), route: s.control.route };
}

/** Wendet Auto-Garnison und Garnison++ zu Beginn des Zuges an. */
function applyGarrisonRules(state: GameState, player: PlayerId): void {
  const index = starIndex(state.stars);
  for (const star of starsOf(state, player)) {
    const c = star.control;
    if (c.autoGarrison) {
      let largest = 1;
      for (const n of star.links) {
        const other = index.get(n)!;
        if (other.owner !== null && other.owner !== player) largest = Math.max(largest, other.ships);
      }
      c.garrison = largest;
    }
    if (c.garrisonPlus > 0) c.garrison += c.garrisonPlus;
  }
}

// ---------------------------------------------------------------------------
// Rundenablauf
// ---------------------------------------------------------------------------

/** Neue Runde: zufällige Reihenfolge, Produktion, dann Zug des ersten Spielers. */
export function startRound(state: GameState, planner?: Planner): void {
  if (state.phase === 'gameOver' || state.phase === 'choosingHome') return;
  state.round++;
  state.order = withRng(state, (rng) => rng.shuffle(state.players.filter((p) => p.alive).map((p) => p.id)));
  state.turn = 0;
  state.phase = 'planning';
  produce(state);
  state.events = withRng(state, (rng) => rollEvents(state, rng));
  updateAlliances(state);
  for (const s of state.stars) s.orders = {};
  prepareTurn(state, planner);
}

function prepareTurn(state: GameState, planner?: Planner): void {
  const player = currentPlayer(state);
  if (!player) return;
  applyGarrisonRules(state, player.id);
  planner?.(state, player.id);
}

/** Beendet den Zug des aktuellen Spielers. Nach dem letzten Spieler wechselt die Phase zu „resolving". */
export function endTurn(state: GameState, planner?: Planner): void {
  if (state.phase !== 'planning') return;
  state.turn++;
  if (state.turn >= state.order.length) {
    state.phase = 'resolving';
    return;
  }
  prepareTurn(state, planner);
}

export function produce(state: GameState): void {
  const index = starIndex(state.stars);
  const factor = Math.max(1, state.settings.shipFactor);
  const supply = state.settings.extensions.supply;
  const supplied = new Map<PlayerId, Set<StarId>>();
  if (supply) for (const p of state.players) if (p.alive) supplied.set(p.id, suppliedStars(state, p.id));
  for (const star of state.stars) {
    if (star.owner === null || star.extra) continue;
    if (star.devRounds > 0) {
      star.devRounds--;
      continue;
    }
    let points = productionOf(state, star, index);
    if (supply) points = supplyAdjusted(points, star, supplied.get(star.owner)?.has(star.id) ?? false);
    if (star.devPoints > 0) {
      const used = Math.min(points, star.devPoints);
      star.devPoints -= used;
      points -= used;
    }
    star.store += points;
    if (star.store >= factor) {
      const built = Math.floor(star.store / factor);
      star.ships += built;
      star.store -= built * factor;
    }
  }
}

/** Übernahme eines Sterns: Aufbauzeit setzen, verlorener Heimatstern produziert schlechter. */
function capture(state: GameState, star: Star, newOwner: PlayerId, rng: Rng): void {
  const f = state.settings.starFactor;
  star.owner = newOwner;
  // Fast volle Kasse: das erste Schiff entsteht in der ersten Produktionsrunde nach dem Aufbau.
  star.store = Math.max(0, state.settings.shipFactor - 1);
  star.devRounds = f < 0 ? -f + 1 : 0;
  star.devPoints = f > 0 ? f * star.rp : 0;
  star.control = defaultControl();
  star.orders = {};
  if (star.homeOf !== null && star.homeOf !== newOwner && !star.homeLost) {
    star.homeLost = true;
    star.rp = rng.int(1, Math.max(1, state.settings.resourceRange));
  }
}

type Forces = Map<StarId, Map<PlayerId, number>>;

function addForce(forces: Forces, star: StarId, player: PlayerId, ships: number): void {
  if (ships <= 0) return;
  let m = forces.get(star);
  if (!m) forces.set(star, (m = new Map()));
  m.set(player, (m.get(player) ?? 0) + ships);
}

/**
 * Rückzugsziel: ein Nachbar, an dem der Spieler allein steht oder die Mehrheit hat.
 * Bevorzugt den Nachbarn mit den meisten eigenen Schiffen.
 */
function findRetreatTarget(star: Star, player: PlayerId, forces: Forces): StarId | null {
  let best: StarId | null = null;
  let bestShips = 0;
  for (const n of star.links) {
    const m = forces.get(n);
    const own = m?.get(player) ?? 0;
    if (own <= 0) continue;
    let others = 0;
    for (const [p, v] of m!) if (p !== player) others += v;
    if (others > 0 && own <= others) continue;
    if (own > bestShips) {
      bestShips = own;
      best = n;
    }
  }
  return best;
}

/**
 * Bewegungsauflösung: alle Flotten ziehen gleichzeitig, Rückzüge der Vorrunde kommen an,
 * danach Kämpfe an allen umkämpften Sternen. Startet am Ende die nächste Runde.
 */
export async function resolveRound(state: GameState, decide: CombatDecider, planner?: Planner): Promise<void> {
  if (state.phase !== 'resolving') throw new Error('Erst müssen alle Spieler ihren Zug beenden');
  const index = starIndex(state.stars);
  const rng = new Rng(state.rng);
  const forces: Forces = new Map();
  const defenders = new Map<StarId, PlayerId | null>();

  // 1. Bewegung
  for (const star of state.stars) {
    defenders.set(star.id, star.owner);
    if (star.owner === null) continue;
    let sent = 0;
    for (const [toStr, n] of Object.entries(star.orders)) {
      const to = Number(toStr);
      if (!star.links.includes(to) || n <= 0 || isAllied(state, star.owner, index.get(to)!.owner)) continue;
      const ships = Math.min(n, star.ships - 1 - sent);
      if (ships <= 0) break;
      addForce(forces, to, star.owner, ships);
      sent += ships;
    }
    addForce(forces, star.id, star.owner, star.ships - sent);
    star.orders = {};
  }
  for (const r of state.retreats) {
    // Rückzug kommt nur an, wenn der Stern beim Eintreffen noch dem Spieler gehört.
    if (index.get(r.to)!.owner === r.player) addForce(forces, r.to, r.player, r.ships);
  }
  state.retreats = [];

  // 2. Kämpfe
  const newRetreats: Retreat[] = [];
  const reports: CombatReport[] = [];
  const contested = rng.shuffle([...forces.entries()].filter(([, m]) => m.size > 1).map(([id]) => id));
  for (const starId of contested) {
    reports.push(await fight(state, index.get(starId)!, forces, defenders.get(starId) ?? null, newRetreats, rng, decide));
  }

  // 3. Besitz festlegen
  for (const star of state.stars) {
    const m = forces.get(star.id);
    const entries = m ? [...m.entries()].filter(([, v]) => v > 0) : [];
    if (entries.length === 0) {
      if (star.owner !== null) {
        star.owner = null;
        star.ships = 0;
        star.control = defaultControl();
      }
      continue;
    }
    const [player, ships] = entries[0];
    if (star.owner !== player) capture(state, star, player, rng);
    star.ships = ships;
  }
  state.retreats = newRetreats;
  state.combats = reports;
  state.rng = rng.state;

  // 4. Ausgeschiedene Spieler und Sieger
  for (const p of state.players) {
    if (!p.alive) continue;
    const hasStar = state.stars.some((s) => s.owner === p.id);
    const retreating = newRetreats.some((r) => r.player === p.id);
    if (!hasStar && !retreating) {
      p.alive = false;
      p.eliminatedInRound = state.round;
    }
  }
  updateKnowledge(state);
  for (const p of state.players) p.lastShipTotal = totalShips(state, p.id);

  const alive = state.players.filter((p) => p.alive);
  if (alive.length <= 1) {
    state.phase = 'gameOver';
    state.winner = alive[0]?.id ?? null;
    return;
  }
  startRound(state, planner);
}

async function fight(
  state: GameState,
  star: Star,
  forces: Forces,
  defender: PlayerId | null,
  retreats: Retreat[],
  rng: Rng,
  decide: CombatDecider,
): Promise<CombatReport> {
  const m = forces.get(star.id)!;
  const participants = [...m.keys()];
  const report: CombatReport = {
    round: state.round,
    star: star.id,
    participants,
    winner: null,
    battles: 0,
    unaware: [],
    retreated: [],
  };
  const doOrDie = new Set<PlayerId>();
  const queue = rng.shuffle(participants.filter((p) => (m.get(p) ?? 0) > 0));
  let a = queue.shift()!;

  const canRetreat = (p: PlayerId) =>
    !retreats.some((r) => r.player === p && r.to === star.id) &&
    findRetreatTarget(star, p, forces) !== null;

  const retreat = (p: PlayerId) => {
    const to = findRetreatTarget(star, p, forces)!;
    retreats.push({ player: p, from: star.id, to, ships: m.get(p)! });
    m.delete(p);
    report.retreated.push(p);
  };

  while (queue.length > 0) {
    const b = queue.shift()!;
    let firstBattle = true;
    while ((m.get(a) ?? 0) > 0 && (m.get(b) ?? 0) > 0) {
      const res = battle(rng, m.get(a)!, m.get(b)!, a === defender, b === defender);
      report.battles++;
      m.set(a, m.get(a)! - res.lossA);
      m.set(b, m.get(b)! - res.lossB);
      if (firstBattle) {
        for (const p of [a, b]) if (m.get(p)! <= 0) report.unaware.push(p);
        firstBattle = false;
      }
      if (m.get(a)! <= 0 || m.get(b)! <= 0) break;

      const ask = async (self: PlayerId, enemy: PlayerId, selfLoss: number, enemyLoss: number) => {
        if (doOrDie.has(self)) return 'continue' as CombatChoice;
        const choice = await decide({
          state,
          star: star.id,
          battle: report.battles,
          self: { player: self, ships: m.get(self)!, lost: selfLoss },
          enemy: { player: enemy, ships: m.get(enemy)!, lost: enemyLoss },
          canRetreat: canRetreat(self),
        });
        if (choice === 'doOrDie') doOrDie.add(self);
        return choice;
      };
      const choiceA = await ask(a, b, res.lossA, res.lossB);
      const choiceB = await ask(b, a, res.lossB, res.lossA);
      let retreatA = choiceA === 'retreat' && canRetreat(a);
      let retreatB = choiceB === 'retreat' && canRetreat(b);
      // Ziehen sich beide zurück, hält der Besitzer des Sterns seine Stellung.
      if (retreatA && retreatB) {
        if (a === defender) retreatA = false;
        else if (b === defender) retreatB = false;
      }
      if (retreatA) retreat(a);
      if (retreatB) retreat(b);
      if (retreatA || retreatB) break;
    }
    for (const p of [a, b]) if ((m.get(p) ?? 0) <= 0) m.delete(p);
    if (m.has(a)) continue;
    if (m.has(b)) a = b;
    else if (queue.length > 0) a = queue.shift()!;
    else break;
  }
  report.winner = [...m.entries()].find(([, v]) => v > 0)?.[0] ?? null;
  return report;
}

// ---------------------------------------------------------------------------
// Wissen, Statistik
// ---------------------------------------------------------------------------

/** Ein Spieler kennt eigene Sterne, deren Nachbarn und die Links seiner Sterne. Wissen bleibt erhalten. */
export function updateKnowledge(state: GameState): void {
  for (const p of state.players) {
    if (!p.alive) continue;
    const stars = new Set(p.knownStars);
    const links = new Set(p.knownLinks);
    for (const s of state.stars) {
      if (s.owner !== p.id) continue;
      stars.add(s.id);
      for (const n of s.links) {
        stars.add(n);
        links.add(linkKey(s.id, n));
      }
    }
    p.knownStars = [...stars];
    p.knownLinks = [...links];
  }
}

export function totalShips(state: GameState, player: PlayerId): number {
  let total = 0;
  for (const s of state.stars) if (s.owner === player) total += s.ships;
  for (const r of state.retreats) if (r.player === player) total += r.ships;
  return total;
}

export interface PlayerStats {
  player: PlayerId;
  name: string;
  alive: boolean;
  stars: number;
  ships: number;
  change: number;
}

export function statistics(state: GameState): PlayerStats[] {
  return state.players.map((p) => {
    const ships = totalShips(state, p.id);
    return {
      player: p.id,
      name: p.name,
      alive: p.alive,
      stars: state.stars.filter((s) => s.owner === p.id).length,
      ships,
      change: ships - p.lastShipTotal,
    };
  });
}
