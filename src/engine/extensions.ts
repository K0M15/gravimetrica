/**
 * Optionale Erweiterungen (alle in den Optionen abschaltbar):
 * Versorgung/Unterhalt, Allianzen, Ereignisse, Heimatstern wählen, Wurmlöcher, Truppenverlegung.
 */
import { bfsDistances, linkKey, starIndex } from './graph';
import type { Rng } from './rng';
import type { GameEvent, GameState, PlayerId, Star, StarId } from './types';

// ---------------------------------------------------------------------------
// Allianzen
// ---------------------------------------------------------------------------

export function isAllied(state: GameState, a: PlayerId | null, b: PlayerId | null): boolean {
  if (a === null || b === null || a === b || !state.settings.extensions.alliances) return false;
  return (state.alliances ?? []).includes(linkKey(a, b));
}

/** Feindlich = anderer Spieler, der kein Verbündeter ist. */
export function isHostile(state: GameState, me: PlayerId, other: PlayerId | null): boolean {
  return other !== null && other !== me && !isAllied(state, me, other);
}

export function setAlliance(state: GameState, a: PlayerId, b: PlayerId, allied: boolean): void {
  const key = linkKey(a, b);
  const list = (state.alliances ??= []).filter((k) => k !== key);
  if (allied && a !== b) list.push(key);
  state.alliances = list;
}

export function alliesOf(state: GameState, player: PlayerId): PlayerId[] {
  return state.players.filter((p) => p.alive && isAllied(state, player, p.id)).map((p) => p.id);
}

function starShare(state: GameState): Map<PlayerId, number> {
  const counts = new Map<PlayerId, number>();
  let total = 0;
  for (const s of state.stars) {
    if (s.extra) continue;
    total++;
    if (s.owner !== null) counts.set(s.owner, (counts.get(s.owner) ?? 0) + 1);
  }
  for (const [k, v] of counts) counts.set(k, v / Math.max(1, total));
  return counts;
}

/** Nimmt ein Computer ein Bündnis an? Nicht mit dem Spitzenreiter, und nur, wenn er selbst nicht führt. */
export function aiAcceptsAlliance(state: GameState, computer: PlayerId, proposer: PlayerId): boolean {
  const share = starShare(state);
  const leader = [...share.entries()].sort((x, y) => y[1] - x[1])[0]?.[0];
  return leader !== proposer && leader !== computer;
}

/**
 * Computer-Diplomatie zu Rundenbeginn: Besitzt ein Spieler mehr als 40 % der Sterne, verbünden sich die
 * übrigen Computer gegen ihn. Fällt er unter 30 %, lösen sich diese Bündnisse wieder.
 * Bleiben nur noch Verbündete übrig, zerbrechen alle Bündnisse (es kann nur ein Imperium geben).
 */
export function updateAlliances(state: GameState): void {
  if (!state.settings.extensions.alliances) return;
  const alive = state.players.filter((p) => p.alive);
  const share = starShare(state);
  const [leader, leaderShare] = [...share.entries()].sort((x, y) => y[1] - x[1])[0] ?? [null, 0];
  const computers = alive.filter((p) => p.isComputer && p.id !== leader);
  if (leader !== null && leaderShare > 0.4) {
    for (const a of computers) {
      setAlliance(state, a.id, leader, false);
      for (const b of computers) if (a.id < b.id) setAlliance(state, a.id, b.id, true);
    }
  } else if (leaderShare < 0.3) {
    for (const a of computers) for (const b of computers) if (a.id < b.id) setAlliance(state, a.id, b.id, false);
  }
  const allAllied = alive.every((a) => alive.every((b) => a.id === b.id || isAllied(state, a.id, b.id)));
  if (alive.length > 1 && allAllied) state.alliances = [];
}

// ---------------------------------------------------------------------------
// Versorgung und Unterhalt
// ---------------------------------------------------------------------------

/**
 * Sterne, die über eigene Sterne mit dem Kern des Reiches verbunden sind. Kern = Heimatstern,
 * falls noch im Besitz, sonst die größte zusammenhängende Sterngruppe.
 */
export function suppliedStars(state: GameState, player: PlayerId): Set<StarId> {
  const index = starIndex(state.stars);
  const own = state.stars.filter((s) => s.owner === player);
  if (own.length === 0) return new Set();
  const isOwn = (s: Star) => s.owner === player;
  const home = index.get(state.players[player].homeStar);
  if (home && home.owner === player) return new Set(bfsDistances(index, [home.id], Infinity, isOwn).keys());
  let best = new Set<StarId>();
  const seen = new Set<StarId>();
  for (const s of own) {
    if (seen.has(s.id)) continue;
    const group = new Set(bfsDistances(index, [s.id], Infinity, isOwn).keys());
    for (const id of group) seen.add(id);
    if (group.size > best.size) best = group;
  }
  return best;
}

/** Unterhalt: 1 Produktionspunkt je angefangene 10 Schiffe über 10 am Stern. Abgeschnittene Sterne produzieren nur halb. */
export function supplyAdjusted(points: number, star: Star, supplied: boolean): number {
  const upkeep = Math.ceil(Math.max(0, star.ships - 10) / 10);
  const base = supplied ? points : Math.floor(points / 2);
  return Math.max(0, base - upkeep);
}

// ---------------------------------------------------------------------------
// Ereignisse
// ---------------------------------------------------------------------------

/** Würfelt zu Rundenbeginn zufällige Ereignisse aus: Meuterei, Nova, Überläufer. */
export function rollEvents(state: GameState, rng: Rng): GameEvent[] {
  const events: GameEvent[] = [];
  if (!state.settings.extensions.events) return events;
  const index = starIndex(state.stars);
  const owned = state.stars.filter((s) => s.owner !== null && s.homeOf === null);

  // Meuterei: eine große Flotte verliert die Hälfte ihrer Schiffe.
  const big = owned.filter((s) => s.ships >= 20);
  if (big.length && rng.chance(0.04)) {
    const s = rng.pick(big);
    const lost = Math.floor(s.ships / 2);
    s.ships -= lost;
    events.push({ round: state.round, kind: 'mutiny', star: s.id, players: [s.owner!], ships: lost });
  }

  // Nova: ein Stern verliert dauerhaft seine Ressourcen, die Flotte dort ein Viertel.
  if (rng.chance(0.03)) {
    const candidates = state.stars.filter((s) => !s.extra && s.homeOf === null && s.rp > 1);
    if (candidates.length) {
      const s = rng.pick(candidates);
      s.rp = 1;
      const lost = Math.floor(s.ships / 4);
      s.ships -= lost;
      events.push({ round: state.round, kind: 'nova', star: s.id, players: s.owner === null ? [] : [s.owner], ships: lost });
    }
  }

  // Überläufer: ein schwach besetzter Grenzstern wechselt zum stärksten feindlichen Nachbarn.
  if (rng.chance(0.04)) {
    const border = owned.filter(
      (s) => s.ships <= 2 && s.links.some((n) => isHostile(state, s.owner!, index.get(n)!.owner)),
    );
    if (border.length) {
      const s = rng.pick(border);
      const neighbor = s.links
        .map((n) => index.get(n)!)
        .filter((n) => isHostile(state, s.owner!, n.owner))
        .reduce((a, b) => (b.ships > a.ships ? b : a));
      const from = s.owner!;
      s.owner = neighbor.owner;
      s.orders = {};
      s.control = { route: 'ANY', fleetMinimum: 1, garrison: 1, autoGarrison: false, garrisonPlus: 0 };
      events.push({ round: state.round, kind: 'defection', star: s.id, players: [from, neighbor.owner!], ships: s.ships });
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// Heimatstern wählen
// ---------------------------------------------------------------------------

/** Mindestabstand (in Links) eines gewählten Heimatsterns zu den anderen Heimatsternen. */
export function minHomeDistance(state: GameState): number {
  return Math.max(3, Math.round(Math.sqrt(state.stars.filter((s) => !s.extra).length) / 2));
}

/** Prüft, ob `starId` als Heimatstern für `player` gewählt werden darf. Liefert sonst einen Grund. */
export function homeStarProblem(state: GameState, player: PlayerId, starId: StarId): string | null {
  const index = starIndex(state.stars);
  const star = index.get(starId);
  if (!star || star.extra) return 'Dieser Stern ist nicht erreichbar.';
  if (star.links.length < 2) return 'Ein Heimatstern braucht mindestens zwei Links.';
  if (star.owner !== null && star.owner !== player) return 'Dieser Stern gehört schon jemandem.';
  const d = bfsDistances(index, [starId]);
  const min = minHomeDistance(state);
  for (const p of state.players) {
    if (p.id === player) continue;
    if ((d.get(p.homeStar) ?? Infinity) < min) return `Zu nah an ${p.name} (mindestens ${min} Links Abstand).`;
  }
  return null;
}

/** Verlegt den Heimatstern vor Spielbeginn. */
export function chooseHomeStar(state: GameState, player: PlayerId, starId: StarId, rng: Rng): void {
  const problem = homeStarProblem(state, player, starId);
  if (problem) throw new Error(problem);
  const index = starIndex(state.stars);
  const oldHome = index.get(state.players[player].homeStar)!;
  if (oldHome.id === starId) return;
  const target = index.get(starId)!;
  oldHome.owner = null;
  oldHome.homeOf = null;
  oldHome.ships = 0;
  oldHome.rp = rng.int(1, Math.max(1, state.settings.resourceRange));
  target.owner = player;
  target.homeOf = player;
  target.ships = 1;
  target.rp = state.settings.homeStarRp;
  state.players[player].homeStar = starId;
  state.players[player].knownStars = [];
  state.players[player].knownLinks = [];
}
