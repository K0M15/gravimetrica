import type { Star, StarId } from './types';

export function linkKey(a: StarId, b: StarId): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/** Index von Stern-ID auf Stern. IDs sind nicht lückenlos, daher eine Map. */
export function starIndex(stars: readonly Star[]): Map<StarId, Star> {
  return new Map(stars.map((s) => [s.id, s]));
}

/**
 * Breitensuche ab den Startsternen. Liefert Anzahl Links bis zu jedem erreichten Stern.
 * `canEnter` begrenzt, welche Sterne betreten werden dürfen (Start zählt immer).
 */
export function bfsDistances(
  index: Map<StarId, Star>,
  starts: readonly StarId[],
  maxDepth = Infinity,
  canEnter: (s: Star) => boolean = () => true,
): Map<StarId, number> {
  const dist = new Map<StarId, number>();
  const queue: StarId[] = [];
  for (const s of starts) {
    dist.set(s, 0);
    queue.push(s);
  }
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    const d = dist.get(id)!;
    if (d >= maxDepth) continue;
    for (const n of index.get(id)!.links) {
      if (dist.has(n)) continue;
      const star = index.get(n)!;
      if (!canEnter(star)) continue;
      dist.set(n, d + 1);
      queue.push(n);
    }
  }
  return dist;
}

/** True, wenn alle angegebenen Sterne über Links verbunden sind. */
export function isConnected(index: Map<StarId, Star>, ids: readonly StarId[]): boolean {
  if (ids.length === 0) return true;
  return bfsDistances(index, [ids[0]]).size === ids.length;
}

export function addLink(a: Star, b: Star): void {
  if (a.id === b.id || a.links.includes(b.id)) return;
  a.links.push(b.id);
  b.links.push(a.id);
}

export function removeLink(a: Star, b: Star): void {
  a.links = a.links.filter((x) => x !== b.id);
  b.links = b.links.filter((x) => x !== a.id);
}
