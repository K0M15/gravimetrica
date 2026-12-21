import type { Rng } from './rng';
import type { Traits } from './types';

/** Empfohlene Startwerte für Menschen (aus der Strategie-Hilfe des Originals). */
export function defaultHumanTraits(): Traits {
  return {
    aggression: 8,
    retreat: 5,
    withdrawal: 2,
    attackPattern: 6,
    colonyPattern: 5,
    colonyDepth: 1,
    priorityDistance: 3,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Würfelt einen Wert aus [lo, hi] und zieht ihn je nach Gewicht zum Zielbereich. */
function pulled(rng: Rng, lo: number, hi: number, targetLo: number, targetHi: number, weight: number): number {
  const raw = rng.int(lo, hi);
  const target = rng.int(targetLo, targetHi);
  return clamp(Math.round(raw + (target - raw) * weight), lo, hi);
}

/**
 * Eigenschaften eines Computerspielers. Die Schwierigkeit (0–9) bestimmt den Bereich der Muster
 * und wie nahe Aggression, Abzug usw. an den bewährten Werten liegen.
 */
export function generateComputerTraits(rng: Rng, difficulty: number): Traits {
  const d = clamp(Math.round(difficulty), 0, 9);
  // Quadratisch, damit sich die oberen Stufen deutlich voneinander abheben.
  const weight = (d / 9) ** 2;
  const attackLo = Math.max(0, d - 3);
  const colonyHi = Math.min(8, d);
  const colonyLo = Math.max(0, Math.min(colonyHi, d - 3));
  return {
    aggression: pulled(rng, 0, 15, 9, 13, weight),
    retreat: pulled(rng, 0, 15, 9, 14, weight),
    withdrawal: pulled(rng, 0, 15, 2, 8, weight),
    attackPattern: rng.int(attackLo, d),
    colonyPattern: rng.int(colonyLo, colonyHi),
    colonyDepth: pulled(rng, 0, 15, 0, 2, weight),
    priorityDistance: rng.int(2, 5),
  };
}
