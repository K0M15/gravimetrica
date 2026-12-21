/** Kartenausschnitt in Weltkoordinaten (y nach oben), ohne verdeckte Ränder. */
export interface VisibleRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Kleinste Verschiebung des Ausschnitts, damit mindestens ein Stern darin liegt.
 * (0, 0), wenn schon einer zu sehen ist oder es keine Sterne gibt.
 */
export function shiftToNearestStar(rect: VisibleRect, stars: readonly { x: number; y: number }[]): { dx: number; dy: number } {
  let best = { dx: 0, dy: 0 };
  let bestD = Infinity;
  for (const s of stars) {
    const dx = s.x < rect.minX ? s.x - rect.minX : s.x > rect.maxX ? s.x - rect.maxX : 0;
    const dy = s.y < rect.minY ? s.y - rect.minY : s.y > rect.maxY ? s.y - rect.maxY : 0;
    const d = Math.hypot(dx, dy);
    if (d === 0) return { dx: 0, dy: 0 };
    if (d < bestD) {
      bestD = d;
      best = { dx, dy };
    }
  }
  return best;
}
