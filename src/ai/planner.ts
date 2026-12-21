import type { CombatContext, CombatDecider, Planner } from '../engine/game';
import { isAllied, isHostile } from '../engine/extensions';
import { bfsDistances, starIndex } from '../engine/graph';
import { Rng } from '../engine/rng';
import type { CombatChoice, GameState, PlayerId, Star, StarId, Traits } from '../engine/types';

/**
 * Bewegungsplanung nach den Eigenschaften eines Spielers. Sie läuft für jeden Spieler zu Beginn seines Zuges:
 * Computer übernehmen das Ergebnis, Menschen sehen es als Vorschlag und können es ändern.
 * Die Planung nutzt nur, was der Spieler sehen kann: eigene Sterne und deren direkte Nachbarn.
 */
export const planMoves: Planner = (state, player) => {
  const rng = new Rng(state.rng);
  new TurnPlanner(state, player, rng).run();
  state.rng = rng.state;
};

/** Bei Nebenangriffen behält der Hauptangriff einen deutlichen Überschuss, nur der Rest wird verteilt. */
const SIDE_FACTOR = 3;

function sideNeedFor(enemyShips: number): number {
  return Math.ceil(enemyShips * SIDE_FACTOR) + 1;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

class TurnPlanner {
  private readonly traits: Traits;
  private readonly index: Map<StarId, Star>;
  private readonly own: Star[];
  private readonly avail = new Map<StarId, number>();
  private readonly orders = new Map<StarId, Map<StarId, number>>();
  /** Sterne, deren Entscheidung (Angriff, Hilfe, Abzug) bereits gefallen ist. */
  private readonly decided = new Set<StarId>();
  private readonly distHostile: Map<StarId, number>;
  private readonly distUncolonized: Map<StarId, number>;

  constructor(
    private readonly state: GameState,
    private readonly player: PlayerId,
    private readonly rng: Rng,
  ) {
    this.traits = state.players[player].traits;
    this.index = starIndex(state.stars);
    this.own = state.stars.filter((s) => s.owner === player).sort((a, b) => a.id - b.id);
    for (const s of this.own) {
      const garrison = Math.max(1, s.control.garrison);
      this.avail.set(s.id, Math.max(0, s.ships - garrison));
    }
    const isOwn = (s: Star) => s.owner === player;
    this.distHostile = bfsDistances(
      this.index,
      this.own.filter((s) => this.hostiles(s).length > 0).map((s) => s.id),
      Infinity,
      isOwn,
    );
    this.distUncolonized = bfsDistances(
      this.index,
      this.own.filter((s) => this.uncolonized(s).length > 0).map((s) => s.id),
      Infinity,
      isOwn,
    );
  }

  run(): void {
    for (const s of this.own) s.orders = {};
    for (const s of this.own) if (this.hostiles(s).length > 0 && this.free(s) > 0) this.attackPhase(s);
    for (const s of this.own) if (this.free(s) > 0) this.movePhase(s);
    this.write();
  }

  // --- Nachbarn ("Flottenfeld-Liste" in Reihenfolge der Stern-ID) -------------------------

  private neighbors(s: Star): Star[] {
    return [...s.links].sort((a, b) => a - b).map((n) => this.index.get(n)!);
  }

  private hostiles(s: Star): Star[] {
    return this.neighbors(s).filter((n) => isHostile(this.state, this.player, n.owner));
  }

  private uncolonized(s: Star): Star[] {
    return this.neighbors(s).filter((n) => n.owner === null && !n.extra);
  }

  private ownNeighbors(s: Star): Star[] {
    return this.neighbors(s).filter((n) => n.owner === this.player);
  }

  private strongestHostile(s: Star): Star | null {
    const h = this.hostiles(s);
    return h.length ? h.reduce((a, b) => (b.ships > a.ships ? b : a)) : null;
  }

  private free(s: Star): number {
    return this.avail.get(s.id) ?? 0;
  }

  private send(from: Star, to: StarId, ships: number): number {
    const n = Math.min(ships, this.free(from), from.ships - 1 - this.sentFrom(from));
    if (n <= 0) return 0;
    let m = this.orders.get(from.id);
    if (!m) this.orders.set(from.id, (m = new Map()));
    m.set(to, (m.get(to) ?? 0) + n);
    this.avail.set(from.id, this.free(from) - n);
    return n;
  }

  private sentFrom(s: Star): number {
    let total = 0;
    for (const v of this.orders.get(s.id)?.values() ?? []) total += v;
    return total;
  }

  // --- Angriff ---------------------------------------------------------------------------------

  /** Würfelt mit der Aggression, ob ein Angriff mit `own` gegen `enemy` Schiffe gewagt wird. */
  private willAttack(own: number, enemy: number): boolean {
    const agg = this.traits.aggression;
    if (agg <= 0 || own <= 0) return false;
    const ratio = own / Math.max(1, enemy);
    const base = ratio < 1 ? 0.02 : ratio < 1.5 ? 0.15 : ratio < 2 ? 0.5 : ratio < 3 ? 0.8 : 0.95;
    return this.rng.chance(clamp01(base * (agg / 10)));
  }

  private pattern(): number {
    const p = this.traits.attackPattern;
    return p >= 9 ? this.rng.int(0, 8) : Math.max(0, p);
  }

  private attackPhase(lead: Star): void {
    if (this.decided.has(lead.id)) return;
    const pattern = this.pattern();
    const hostiles = this.hostiles(lead);
    const surrounded = this.ownNeighbors(lead).length === 0;
    let target: Star = pattern === 0 ? hostiles[0] : this.strongestHostile(lead)!;
    let rampage = false;

    if (pattern >= 4 && surrounded) {
      // Eingekesselt: lieber den Stern angreifen, der die Verbindung zum Reich wiederherstellt.
      const linking = hostiles.filter((h) => h.links.some((n) => n !== lead.id && this.index.get(n)!.owner === this.player));
      if (linking.length > 0) target = linking.reduce((a, b) => (b.ships < a.ships ? b : a));
      else if (pattern >= 5) {
        // Abgeschnitten: randalieren, also schwächere Ziele im Feindgebiet angreifen.
        target = hostiles.reduce((a, b) => (b.ships < a.ships ? b : a));
        rampage = true;
      }
    }

    const contributors: [Star, number][] = [[lead, this.free(lead)]];
    let committed = this.free(lead);
    if (pattern >= 2 && !rampage) {
      for (const helper of this.ownNeighborsOf(target)) {
        if (helper.id === lead.id || this.decided.has(helper.id) || this.free(helper) === 0) continue;
        if (pattern >= 3 && this.strongestHostile(helper)?.id !== target.id) continue;
        let share = this.free(helper);
        if (pattern >= 4) {
          // Nicht mehr helfen als für eine klare Überlegenheit nötig, und nicht, wenn die eigenen
          // Schiffe gegen andere Gegner gebraucht werden.
          const plenty = sideNeedFor(target.ships);
          if (committed >= plenty) break;
          const otherThreat = Math.max(0, ...this.hostiles(helper).filter((h) => h.id !== target.id).map((h) => h.ships));
          share = Math.min(share - otherThreat, plenty - committed);
          if (share <= 0) continue;
        }
        contributors.push([helper, share]);
        committed += share;
      }
    }

    if (this.willAttack(committed, target.ships)) {
      const mainNeed = sideNeedFor(target.ships);
      const sideAttacks = pattern >= 5 && committed > mainNeed && hostiles.length > 1;
      for (const [star, share] of contributors) {
        const amount = star === lead && sideAttacks ? Math.min(share, mainNeed) : share;
        this.send(star, target.id, amount);
        this.decided.add(star.id);
      }
      if (sideAttacks) {
        this.sideAttacks(lead, target.id, pattern === 6 || pattern === 8, 0);
        // Was nicht für Nebenangriffe gebraucht wurde, verstärkt den Hauptangriff.
        this.send(lead, target.id, this.free(lead));
      }
      return;
    }

    this.decided.add(lead.id);
    // Der starke Hauptgegner bleibt bedrohlich, daher bleibt eine Reserve in seiner Stärke zurück.
    if (pattern >= 7) this.sideAttacks(lead, target.id, pattern === 8, target.ships);
    if (pattern >= 3 && this.free(lead) > 0) this.withdrawal(lead);
  }

  private ownNeighborsOf(target: Star): Star[] {
    return [...target.links]
      .sort((a, b) => a - b)
      .map((n) => this.index.get(n)!)
      .filter((s) => s.owner === this.player);
  }

  /**
   * Nebenangriffe mit übrigen Schiffen. Verfahren A (Muster 5/7): Gegner in Listenreihenfolge.
   * Verfahren B (Muster 6/8): schwächste Gegner zuerst.
   */
  private sideAttacks(lead: Star, mainTarget: StarId, weakestFirst: boolean, reserve: number): void {
    // Nur gegen den Gegner des Hauptziels, um keinen Zweifrontenkrieg zu eröffnen.
    const enemy = this.index.get(mainTarget)!.owner;
    let others = this.hostiles(lead).filter((h) => h.id !== mainTarget && h.owner === enemy);
    if (weakestFirst) others = [...others].sort((a, b) => a.ships - b.ships);
    for (const h of others) {
      const need = sideNeedFor(h.ships);
      if (this.free(lead) - reserve < need) {
        if (weakestFirst) break;
        continue;
      }
      if (this.willAttack(need, h.ships)) this.send(lead, h.id, need);
    }
  }

  /** Vorsorglicher Abzug vor einer deutlich stärkeren Nachbarflotte. */
  private withdrawal(star: Star): void {
    const factor = this.traits.withdrawal;
    if (factor <= 0) return;
    const threat = this.strongestHostile(star);
    if (!threat || threat.ships <= star.ships * 1.2) return;
    const p = (factor / 15) * clamp01((threat.ships / Math.max(1, star.ships) - 1) / 2);
    if (!this.rng.chance(p)) return;
    const safe = this.ownNeighbors(star).sort(
      (a, b) => (this.strongestHostile(a)?.ships ?? 0) - (this.strongestHostile(b)?.ships ?? 0),
    )[0];
    if (!safe) return;
    // Beim Abzug zählt die Garnison nicht, nur das eine Pflichtschiff bleibt.
    this.avail.set(star.id, star.ships - 1 - this.sentFrom(star));
    this.send(star, safe.id, this.free(star));
  }

  // --- Kolonisierung und Verlegung ---------------------------------------------------------------

  private colonyPattern(): number {
    const p = this.traits.colonyPattern;
    return p >= 8 ? this.rng.int(0, 7) : Math.max(0, p);
  }

  private movePhase(star: Star): void {
    const route = star.control.route;
    if (route === 'NONE') return;
    const uncol = this.uncolonized(star);
    const strongest = this.strongestHostile(star);
    // Grenzsterne halten so viele Schiffe wie die stärkste Nachbarflotte zur Verteidigung.
    const reserve = strongest ? strongest.ships : 0;
    let spare = Math.max(0, this.free(star) - reserve);
    if (spare === 0) return;
    if (this.longMove(star, spare)) return;
    const pattern = this.colonyPattern();
    const fixedRoute =
      typeof route === 'number' && star.links.includes(route) && !isAllied(this.state, this.player, this.index.get(route)!.owner)
        ? route
        : null;

    if (fixedRoute !== null && pattern < 6) {
      this.send(star, fixedRoute, spare);
      return;
    }

    if (uncol.length > 0) {
      switch (pattern) {
        case 0:
          this.send(star, uncol[uncol.length - 1].id, spare);
          return;
        case 1:
          this.send(star, uncol[0].id, spare);
          return;
        case 2:
        case 3:
          this.spread(star, uncol, spare, pattern === 3);
          return;
        default: {
          // 4–7: je ein Schiff pro unbesiedeltem Nachbarn, der Rest weiter.
          const list = pattern % 2 === 1 ? [...uncol].reverse() : uncol;
          for (const u of list) if (spare > 0) spare -= this.send(star, u.id, 1);
          if (spare <= 0) return;
          if (pattern >= 6 && fixedRoute !== null) this.send(star, fixedRoute, spare);
          else if (!strongest) this.moveByDepth(star, spare, true);
          return;
        }
      }
    }
    if (fixedRoute !== null) {
      this.send(star, fixedRoute, spare);
      return;
    }
    if (!strongest) this.moveByDepth(star, spare, false);
  }

  /** Erweiterung „Truppenverlegung": Schiffe wandern über eigene Sterne zum Fernziel. */
  private longMove(star: Star, ships: number): boolean {
    const target = star.control.longTarget;
    if (!this.state.settings.extensions.multiJump || target === undefined || target === null || target === star.id) return false;
    const t = this.index.get(target);
    if (!t || t.owner !== this.player) return false;
    const dist = bfsDistances(this.index, [target], Infinity, (s) => s.owner === this.player);
    const d = dist.get(star.id);
    if (d === undefined) return false;
    const next = this.ownNeighbors(star).find((n) => dist.get(n.id) === d - 1);
    if (!next) return false;
    this.send(star, next.id, ships);
    return true;
  }

  /** Gleichmäßig verteilen, der Rest von vorn (bzw. von hinten) beginnend. */
  private spread(star: Star, targets: Star[], ships: number, fromBack: boolean): void {
    const list = fromBack ? [...targets].reverse() : targets;
    const each = Math.floor(ships / list.length);
    let extra = ships - each * list.length;
    for (const t of list) {
      const n = each + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      if (n > 0) this.send(star, t.id, n);
    }
  }

  /**
   * Kolonietiefe: Richtung nächster unbesiedelter Stern, wenn
   * Links bis Unbesiedelt + Kolonietiefe < Links bis Feind, sonst Richtung Front.
   */
  private moveByDepth(star: Star, ships: number, excludeOwnUncolonized: boolean): void {
    let distU = this.distUncolonized;
    if (excludeOwnUncolonized) {
      distU = bfsDistances(
        this.index,
        this.own.filter((s) => s.id !== star.id && this.uncolonized(s).length > 0).map((s) => s.id),
        Infinity,
        (s) => s.owner === this.player,
      );
    }
    const dU = distU.has(star.id) ? distU.get(star.id)! + 1 : Infinity;
    const dH = this.distHostile.has(star.id) ? this.distHostile.get(star.id)! + 1 : Infinity;
    if (dU === Infinity && dH === Infinity) return;
    const toward = dU + this.traits.colonyDepth < dH ? distU : this.distHostile;
    const d = toward.get(star.id)!;
    if (d === 0) return;
    const next = this.ownNeighbors(star).find((n) => toward.get(n.id) === d - 1);
    if (next) this.send(star, next.id, ships);
  }

  private write(): void {
    for (const s of this.own) {
      const m = this.orders.get(s.id);
      if (!m) continue;
      const minimum = Math.max(1, s.control.fleetMinimum);
      for (const [to, n] of m) if (n >= minimum) s.orders[to] = n;
    }
  }
}

/**
 * Kampfentscheidung eines Computerspielers: je stärker der Gegner im Verhältnis und je höher
 * der Rückzugsfaktor, desto wahrscheinlicher der Rückzug. Mit Zufallsanteil.
 */
export function aiCombatChoice(ctx: CombatContext): CombatChoice {
  if (!ctx.canRetreat) return 'continue';
  const traits = ctx.state.players[ctx.self.player].traits;
  const threat = ctx.enemy.ships / Math.max(1, ctx.self.ships);
  const p = (traits.retreat / 15) * clamp01((threat - 0.6) / 1.4);
  const rng = new Rng(ctx.state.rng ^ (ctx.star * 2654435761) ^ ctx.battle);
  return rng.chance(p) ? 'retreat' : 'continue';
}

/** Kombinierter Entscheider: Computer entscheiden selbst, Menschen werden gefragt. */
export function combatDecider(askHuman: CombatDecider): CombatDecider {
  return (ctx) => (ctx.state.players[ctx.self.player].isComputer ? aiCombatChoice(ctx) : askHuman(ctx));
}
