import type { Rng } from './rng';

/**
 * Kampfformel [eigene Annahme, wird beim Spielen abgestimmt]:
 * Jedes Schiff trifft pro Gefecht mit einer festen Wahrscheinlichkeit; der Verteidiger
 * eines eigenen Sterns trifft etwas besser. Ein Treffer zerstört ein gegnerisches Schiff.
 */
export const HIT_CHANCE = 0.2;
export const DEFENDER_HIT_CHANCE = 0.22;

function gaussian(rng: Rng): number {
  const u = 1 - rng.next();
  const v = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Anzahl Treffer von `ships` Schiffen mit Trefferchance `p`. Für große Flotten genähert. */
export function rollHits(rng: Rng, ships: number, p: number): number {
  if (ships <= 0) return 0;
  if (ships <= 60) {
    let hits = 0;
    for (let i = 0; i < ships; i++) if (rng.next() < p) hits++;
    return hits;
  }
  const mean = ships * p;
  const sd = Math.sqrt(ships * p * (1 - p));
  return Math.max(0, Math.min(ships, Math.round(mean + sd * gaussian(rng))));
}

export interface BattleResult {
  /** Verluste von Seite A und Seite B. */
  lossA: number;
  lossB: number;
}

/**
 * Ein Gefecht: beide Seiten schießen gleichzeitig. Damit Kämpfe nicht endlos ohne Ergebnis laufen,
 * verliert bei null Treffern auf beiden Seiten eine Seite ein Schiff (gewichtet nach Stärke des Gegners).
 */
export function battle(rng: Rng, shipsA: number, shipsB: number, aDefends: boolean, bDefends: boolean): BattleResult {
  const hitsA = rollHits(rng, shipsA, aDefends ? DEFENDER_HIT_CHANCE : HIT_CHANCE);
  const hitsB = rollHits(rng, shipsB, bDefends ? DEFENDER_HIT_CHANCE : HIT_CHANCE);
  let lossA = Math.min(shipsA, hitsB);
  let lossB = Math.min(shipsB, hitsA);
  if (lossA === 0 && lossB === 0) {
    if (rng.next() < shipsB / (shipsA + shipsB)) lossA = 1;
    else lossB = 1;
  }
  return { lossA, lossB };
}
