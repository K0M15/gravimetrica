import { addLink, bfsDistances, isConnected, linkKey, removeLink, starIndex } from './graph';
import { Rng } from './rng';
import type { GameSettings, Star, StarId } from './types';

/** Höchstens 16 Sterne pro Cluster, damit die Cluster-Nummer die vorderen Hex-Ziffern der ID ist. */
export const CLUSTER_SIZE = 16;

export interface GeneratedMap {
  stars: Star[];
  homeStars: StarId[];
  wormholes: string[];
}

interface Point {
  x: number;
  y: number;
}

function dist2(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** Gabriel-Graph: Kante a–b, wenn kein anderer Punkt im Kreis mit Durchmesser ab liegt. Planar und zusammenhängend. */
export function gabrielEdges(points: readonly Point[]): [number, number][] {
  const edges: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const mx = (points[i].x + points[j].x) / 2;
      const my = (points[i].y + points[j].y) / 2;
      const r2 = dist2(points[i], points[j]) / 4;
      let ok = true;
      for (let k = 0; k < points.length && ok; k++) {
        if (k === i || k === j) continue;
        const dx = points[k].x - mx;
        const dy = points[k].y - my;
        if (dx * dx + dy * dy < r2) ok = false;
      }
      if (ok) edges.push([i, j]);
    }
  }
  return edges;
}

function newStar(id: StarId, x: number, y: number, rp: number, extra: boolean): Star {
  return {
    id,
    x,
    y,
    cluster: id >> 4,
    rp,
    links: [],
    owner: null,
    ships: 0,
    extra,
    homeOf: null,
    homeLost: false,
    store: 0,
    devRounds: 0,
    devPoints: 0,
    control: { route: 'ANY', fleetMinimum: 1, garrison: 1, autoGarrison: false, garrisonPlus: 0 },
    orders: {},
  };
}

/** Verteilt `total` Sterne auf Cluster mit 6–14 (höchstens 16) Sternen. */
function clusterSizes(rng: Rng, total: number): number[] {
  const count = Math.max(1, Math.round(total / 10));
  const sizes = Array.from({ length: count }, () => rng.int(6, 14));
  let diff = total - sizes.reduce((a, b) => a + b, 0);
  let guard = 0;
  while (diff !== 0 && guard++ < 100000) {
    const i = rng.int(0, count - 1);
    if (diff > 0 && sizes[i] < CLUSTER_SIZE) {
      sizes[i]++;
      diff--;
    } else if (diff < 0 && sizes[i] > 3) {
      sizes[i]--;
      diff++;
    }
  }
  return sizes;
}

/** Streut Punkte mit Mindestabstand (einfaches Dart-Throwing, Mindestabstand sinkt bei Bedarf). */
function scatter(n: number, sample: () => Point, minDist: number, existing: Point[] = []): Point[] {
  const out: Point[] = [];
  let d = minDist;
  while (out.length < n) {
    let placed = false;
    for (let attempt = 0; attempt < 40 && !placed; attempt++) {
      const p = sample();
      const d2 = d * d;
      if (out.every((q) => dist2(p, q) >= d2) && existing.every((q) => dist2(p, q) >= d2)) {
        out.push(p);
        placed = true;
      }
    }
    if (!placed) d *= 0.9;
  }
  return out;
}

/**
 * Erzeugt eine Sternkarte: Cluster mit Gabriel-Graph-Links, Brücken zwischen benachbarten Clustern,
 * optional wilde Links, Extra-Sterne und Wurmlöcher. Heimatsterne liegen möglichst weit auseinander.
 */
export function generateMap(settings: GameSettings, rng: Rng): GeneratedMap {
  const total = Math.max(50, Math.min(1500, Math.round(settings.starCount)));
  const sizes = clusterSizes(rng, total);
  const width = Math.sqrt(total) * 60;
  const clusterSpacing = width / Math.sqrt(sizes.length);
  const clusterRadius = clusterSpacing * 0.38;

  const centers = scatter(
    sizes.length,
    () => ({ x: rng.range(0, width), y: rng.range(0, width) }),
    clusterSpacing * 0.9,
  );

  const stars: Star[] = [];
  const clusters: Star[][] = [];
  sizes.forEach((size, c) => {
    const center = centers[c];
    const pts = scatter(
      size,
      () => {
        const a = rng.range(0, Math.PI * 2);
        const r = clusterRadius * Math.sqrt(rng.next());
        return { x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r };
      },
      clusterRadius * 0.35,
    );
    const members = pts.map((p, i) => newStar(c * CLUSTER_SIZE + i, p.x, p.y, rng.int(1, settings.resourceRange), false));
    // Links innerhalb des Clusters, danach etwas ausdünnen, solange alles verbunden bleibt.
    for (const [i, j] of gabrielEdges(pts)) addLink(members[i], members[j]);
    const index = starIndex(members);
    for (const a of members) {
      for (const bId of [...a.links]) {
        if (bId < a.id || !rng.chance(0.2)) continue;
        const b = index.get(bId)!;
        removeLink(a, b);
        if (!isConnected(index, members.map((s) => s.id))) addLink(a, b);
      }
    }
    clusters.push(members);
    stars.push(...members);
  });

  // Brücken zwischen benachbarten Clustern: das nächstgelegene Sternpaar, manchmal ein zweites.
  for (const [ci, cj] of gabrielEdges(centers)) {
    const pairs: [Star, Star, number][] = [];
    for (const a of clusters[ci]) for (const b of clusters[cj]) pairs.push([a, b, dist2(a, b)]);
    pairs.sort((p, q) => p[2] - q[2]);
    addLink(pairs[0][0], pairs[0][1]);
    if (rng.chance(0.3)) {
      const second = pairs.find(([a, b]) => a !== pairs[0][0] && b !== pairs[0][1]);
      if (second) addLink(second[0], second[1]);
    }
  }

  const index = starIndex(stars);
  const allIds = stars.map((s) => s.id);
  const avgLink = averageLinkLength(stars, index);

  if (settings.wildLinks) applyWildLinks(rng, stars, index, avgLink);

  const wormholes: string[] = [];
  if (settings.extensions.wormholes) {
    const count = Math.max(1, Math.round(sizes.length / 10));
    for (let n = 0, guard = 0; n < count && guard < 1000; guard++) {
      const a = rng.pick(stars);
      const b = rng.pick(stars);
      if (a.cluster === b.cluster || a.links.includes(b.id) || dist2(a, b) < (width * 0.4) ** 2) continue;
      addLink(a, b);
      wormholes.push(linkKey(a.id, b.id));
      n++;
    }
  }

  const homeStars = placeHomeStars(rng, index, allIds, settings.players);
  for (const id of homeStars) index.get(id)!.rp = settings.homeStarRp;

  if (settings.extraStars) {
    const extraCount = Math.max(3, Math.round(total * 0.1));
    const pts = scatter(
      extraCount,
      () => ({ x: rng.range(0, width), y: rng.range(0, width) }),
      clusterRadius * 0.5,
      stars,
    );
    const firstCluster = sizes.length;
    pts.forEach((p, i) => {
      const id = (firstCluster + Math.floor(i / CLUSTER_SIZE)) * CLUSTER_SIZE + (i % CLUSTER_SIZE);
      stars.push(newStar(id, p.x, p.y, rng.int(1, settings.resourceRange), true));
    });
  }

  return { stars, homeStars, wormholes };
}

function averageLinkLength(stars: readonly Star[], index: Map<StarId, Star>): number {
  let sum = 0;
  let n = 0;
  for (const a of stars) {
    for (const bId of a.links) {
      if (bId < a.id) continue;
      sum += Math.sqrt(dist2(a, index.get(bId)!));
      n++;
    }
  }
  return n ? sum / n : 1;
}

/** Wilde Links: einige erwartete Links fallen weg, einige unerwartete kommen hinzu. */
function applyWildLinks(rng: Rng, stars: Star[], index: Map<StarId, Star>, avgLink: number): void {
  const edges: [Star, Star][] = [];
  for (const a of stars) for (const bId of a.links) if (bId > a.id) edges.push([a, index.get(bId)!]);
  rng.shuffle(edges);
  const removeCount = Math.round(edges.length * 0.1);
  let removed = 0;
  for (const [a, b] of edges) {
    if (removed >= removeCount) break;
    if (a.links.length < 2 || b.links.length < 2) continue;
    removeLink(a, b);
    if (bfsDistances(index, [a.id]).has(b.id)) removed++;
    else addLink(a, b);
  }
  const addCount = Math.max(1, Math.round(stars.length * 0.03));
  const lo = (avgLink * 2) ** 2;
  const hi = (avgLink * 4) ** 2;
  for (let n = 0, guard = 0; n < addCount && guard < 5000; guard++) {
    const a = rng.pick(stars);
    const candidates = stars.filter((b) => {
      const d = dist2(a, b);
      return d >= lo && d <= hi && !a.links.includes(b.id);
    });
    if (candidates.length === 0) continue;
    addLink(a, rng.pick(candidates));
    n++;
  }
}

/** Versuche für die Heimatstern-Platzierung; der fairste Versuch gewinnt. */
const HOME_ATTEMPTS = 24;
/** Radius (Links) des Startgebiets, dessen Ressourcen für die Fairness verglichen werden. */
const HOME_AREA = 4;

/**
 * Heimatsterne nach dem Prinzip „am weitesten von allen bisherigen entfernt" (Abstand in Links).
 * Mehrere Versuche mit verschiedenen Startpunkten; unter den Versuchen mit (fast) maximalem Abstand
 * gewinnt der fairste: jeder Spieler soll etwa gleich viele Sterne näher an sich haben als an den anderen
 * und ein ähnlich ergiebiges Startgebiet.
 */
function placeHomeStars(rng: Rng, index: Map<StarId, Star>, allIds: StarId[], players: number): StarId[] {
  // Heimatsterne brauchen mindestens zwei Links, sonst wären sie eine Sackgasse.
  const eligible = allIds.filter((id) => index.get(id)!.links.length >= 2);
  const candidates = eligible.length >= players ? eligible : allIds;
  const distCache = new Map<StarId, Map<StarId, number>>();
  const distFrom = (id: StarId) => {
    let d = distCache.get(id);
    if (!d) distCache.set(id, (d = bfsDistances(index, [id])));
    return d;
  };

  const attempt = (): StarId[] => {
    // Erster Heimatstern am Rand der Karte: der vom Zufallsstern am weitesten entfernte Stern.
    const probe = distFrom(rng.pick(allIds));
    let first = candidates[0];
    for (const id of candidates) if ((probe.get(id) ?? -1) > (probe.get(first) ?? -1)) first = id;
    const homes: StarId[] = [first];
    const minDist = new Map<StarId, number>(allIds.map((id) => [id, Infinity]));
    const update = (home: StarId) => {
      const d = distFrom(home);
      for (const id of allIds) minDist.set(id, Math.min(minDist.get(id)!, d.get(id) ?? Infinity));
    };
    update(first);
    while (homes.length < players) {
      let best: StarId[] = [];
      let bestD = -1;
      for (const id of candidates) {
        if (homes.includes(id)) continue;
        const d = minDist.get(id)!;
        if (d > bestD) {
          bestD = d;
          best = [id];
        } else if (d === bestD) best.push(id);
      }
      const next = rng.pick(best);
      homes.push(next);
      update(next);
    }
    return homes;
  };

  const evaluate = (homes: StarId[]) => {
    const dists = homes.map(distFrom);
    let separation = Infinity;
    for (let i = 0; i < homes.length; i++)
      for (let j = i + 1; j < homes.length; j++) separation = Math.min(separation, dists[i].get(homes[j]) ?? Infinity);
    // Einflussgebiet: Sterne, die eindeutig am nächsten an einem Heimatstern liegen (Gleichstand zählt halb für alle).
    const territory = homes.map(() => 0);
    const area = homes.map(() => 0);
    for (const id of allIds) {
      const ds = dists.map((d) => d.get(id) ?? Infinity);
      const min = Math.min(...ds);
      const nearest = ds.flatMap((d, i) => (d === min ? [i] : []));
      for (const i of nearest) territory[i] += 1 / nearest.length;
      ds.forEach((d, i) => {
        if (d > 0 && d <= HOME_AREA) area[i] += index.get(id)!.rp;
      });
    }
    const spread = (v: number[]) => {
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      return mean > 0 ? (Math.max(...v) - Math.min(...v)) / mean : 0;
    };
    return { separation, unfairness: spread(territory) + 0.5 * spread(area) };
  };

  const tries = Array.from({ length: HOME_ATTEMPTS }, () => {
    const homes = attempt();
    return { homes, ...evaluate(homes) };
  });
  const maxSeparation = Math.max(...tries.map((t) => t.separation));
  // Höchstens etwas näher als der größtmögliche Abstand, damit genug Zeit zum Aufbau bleibt.
  const minSeparation = Math.floor(maxSeparation * 0.85);
  const far = tries.filter((t) => t.separation >= minSeparation);
  let best = far.reduce((a, b) => (b.unfairness < a.unfairness ? b : a));

  // Feinabstimmung: Heimatsterne einzeln um bis zu zwei Links verschieben, solange es fairer wird.
  const eligibleSet = new Set(candidates);
  for (let step = 0; step < 20 && best.unfairness > 0.02; step++) {
    let improved = best;
    best.homes.forEach((home, i) => {
      for (const [id] of bfsDistances(index, [home], 2)) {
        if (id === home || !eligibleSet.has(id) || best.homes.includes(id)) continue;
        const homes = best.homes.map((h, j) => (j === i ? id : h));
        const e = evaluate(homes);
        if (e.separation >= minSeparation && e.unfairness < improved.unfairness) improved = { homes, ...e };
      }
    });
    if (improved === best) break;
    best = improved;
  }
  return rng.shuffle(best.homes);
}
