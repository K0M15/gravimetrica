import { bfsDistances, isConnected, starIndex } from '../src/engine/graph';
import {
  availableShips,
  createGame,
  defaultSettings,
  endTurn,
  getStar,
  produce,
  resolveRound,
  setOrder,
  setPriority,
  startRound,
  statistics,
  type CombatDecider,
  type Planner,
  type PlayerSetup,
} from '../src/engine/game';
import { battle } from '../src/engine/combat';
import { Rng } from '../src/engine/rng';
import type { GameState, Star } from '../src/engine/types';
import { SaveStore, type KeyValueStore } from '../src/storage/storage';

const humans = (n: number): PlayerSetup[] => Array.from({ length: n }, () => ({ isComputer: false }));
const always: CombatDecider = () => 'continue';
const currentPhase = (state: GameState) => state.phase;

/** Einfacher Test-Planer: schwächster fremder Nachbar, sonst Richtung nächster Front. */
const greedy: Planner = (state, player) => {
  const index = starIndex(state.stars);
  const own = state.stars.filter((s) => s.owner === player);
  const frontier = own.filter((s) => s.links.some((n) => index.get(n)!.owner !== player)).map((s) => s.id);
  const dist = bfsDistances(index, frontier, Infinity, (s) => s.owner === player);
  for (const star of own) {
    const ships = availableShips(star);
    if (ships === 0) continue;
    const foreign = star.links.map((n) => index.get(n)!).filter((n) => n.owner !== player);
    if (foreign.length > 0) {
      const weakest = foreign.reduce((a, b) => (a.ships <= b.ships ? a : b));
      if (weakest.ships < ships) star.orders = { [weakest.id]: ships };
      continue;
    }
    const d = dist.get(star.id);
    const next = star.links.find((n) => d !== undefined && dist.get(n) === d - 1);
    if (next !== undefined) star.orders = { [next]: ships };
  }
};

async function playRounds(state: GameState, rounds: number, planner: Planner = greedy): Promise<void> {
  for (let i = 0; i < rounds && state.phase !== 'gameOver'; i++) {
    while (state.phase === 'planning') endTurn(state, planner);
    await resolveRound(state, always, planner);
  }
}

describe('Kartengenerator', () => {
  it('erzeugt die gewünschte Sternanzahl mit Hex-Clustern und zusammenhängendem Graphen', () => {
    for (const starCount of [50, 300, 1500]) {
      const state = createGame({ ...defaultSettings(42), starCount }, humans(12));
      const normal = state.stars.filter((s) => !s.extra);
      expect(normal.length).toBe(starCount);
      expect(new Set(state.stars.map((s) => s.id)).size).toBe(state.stars.length);
      for (const s of state.stars) expect(s.cluster).toBe(s.id >> 4);
      expect(isConnected(starIndex(state.stars), normal.map((s) => s.id))).toBe(true);
    }
  });

  it('ist mit gleichem Seed reproduzierbar und mit anderem verschieden', () => {
    const a = createGame(defaultSettings(7), humans(4));
    const b = createGame(defaultSettings(7), humans(4));
    const c = createGame(defaultSettings(8), humans(4));
    expect(JSON.stringify(a.stars)).toBe(JSON.stringify(b.stars));
    expect(JSON.stringify(a.stars)).not.toBe(JSON.stringify(c.stars));
  });

  it('setzt Heimatsterne weit auseinander mit Heimat-RP', () => {
    const state = createGame(defaultSettings(3), humans(6));
    const index = starIndex(state.stars);
    const homes = state.players.map((p) => p.homeStar);
    for (const h of homes) {
      const star = index.get(h)!;
      expect(star.rp).toBe(30);
      const d = bfsDistances(index, [h]);
      for (const other of homes) if (other !== h) expect(d.get(other)!).toBeGreaterThanOrEqual(3);
    }
  });

  it('Extra-Sterne haben keine Links, wilde Links lassen den Graphen zusammenhängend', () => {
    const state = createGame({ ...defaultSettings(11), extraStars: true, wildLinks: true }, humans(5));
    const extras = state.stars.filter((s) => s.extra);
    expect(extras.length).toBeGreaterThan(0);
    for (const s of extras) expect(s.links).toEqual([]);
    const normal = state.stars.filter((s) => !s.extra).map((s) => s.id);
    expect(isConnected(starIndex(state.stars), normal)).toBe(true);
  });

  it('Wurmlöcher werden nur mit der Erweiterung erzeugt', () => {
    expect(createGame(defaultSettings(5), humans(3)).wormholes).toEqual([]);
    const s = defaultSettings(5);
    s.extensions.wormholes = true;
    expect(createGame(s, humans(3)).wormholes.length).toBeGreaterThan(0);
  });
});

describe('Produktion', () => {
  it('Heimatstern mit 30 RP baut 3 Schiffe pro Runde, Verbindungspunkte zählen mit', () => {
    const state = createGame(defaultSettings(1), humans(2));
    const home = getStar(state, state.players[0].homeStar);
    produce(state);
    expect(home.ships).toBe(4);
    const neighbor = getStar(state, home.links[0]);
    neighbor.owner = 0;
    neighbor.ships = 1;
    home.store = 0;
    produce(state);
    // 30 RP + 1 Verbindungspunkt = 31 -> 3 Schiffe, 1 Punkt Rest
    expect(home.ships).toBe(7);
    expect(home.store).toBe(1);
  });

  it('neue Kolonien bauen ihr erstes Schiff in der dritten Runde nach der Übernahme', async () => {
    const state = createGame(defaultSettings(2), humans(2));
    startRound(state);
    const home = getStar(state, state.players[0].homeStar);
    const target = home.links[0];
    setOrder(state, home.id, target, 1);
    const finish = async () => {
      while (currentPhase(state) === 'planning') endTurn(state);
      await resolveRound(state, always);
    };
    await finish(); // Übernahme, danach Produktion der 1. Runde
    const colony = getStar(state, target);
    expect(colony.owner).toBe(0);
    expect(colony.ships).toBe(1);
    await finish(); // 2. Runde: noch im Aufbau
    expect(colony.ships).toBe(1);
    await finish(); // 3. Runde: erstes Schiff
    expect(colony.ships).toBeGreaterThanOrEqual(2);
  });

  it('zwei Spieler starten weit voneinander entfernt', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const state = createGame(defaultSettings(seed), humans(2));
      const index = starIndex(state.stars);
      const d = bfsDistances(index, [state.players[0].homeStar]);
      const diameter = Math.max(...d.values());
      expect(d.get(state.players[1].homeStar)!).toBeGreaterThanOrEqual(diameter * 0.8);
    }
  });
});

describe('Befehle', () => {
  it('lässt immer ein Schiff als Garnison zurück', () => {
    const state = createGame(defaultSettings(4), humans(2));
    startRound(state);
    const home = getStar(state, state.players[0].homeStar);
    expect(() => setOrder(state, home.id, home.links[0], home.ships)).toThrow();
    setOrder(state, home.id, home.links[0], home.ships - 1);
  });

  it('Priorität leitet Routen über eigene Sterne zum Ziel', () => {
    const state = createGame(defaultSettings(6), humans(2));
    const index = starIndex(state.stars);
    const home = getStar(state, state.players[0].homeStar);
    // Kette Heimat -> a -> b besetzen
    const a = index.get(home.links[0])!;
    const b = index.get(a.links.find((n) => n !== home.id)!)!;
    for (const s of [a, b]) {
      s.owner = 0;
      s.ships = 5;
    }
    setPriority(state, home.id, 2);
    expect(home.control.route).toBe('NONE');
    expect(a.control.route).toBe(home.id);
    expect(a.orders[home.id]).toBe(4);
    expect(b.control.route === a.id || b.control.route === home.id).toBe(true);
  });
});

describe('Kampf', () => {
  it('ein Gefecht verursacht immer mindestens einen Verlust', () => {
    const rng = new Rng(1);
    for (let i = 0; i < 200; i++) {
      const r = battle(rng, 1, 1, false, true);
      expect(r.lossA + r.lossB).toBeGreaterThanOrEqual(1);
    }
  });

  it('größere Flotte gewinnt fast immer und übernimmt den Stern', async () => {
    let wins = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const state = createGame(defaultSettings(seed), humans(2));
      startRound(state);
      const home = getStar(state, state.players[0].homeStar);
      const enemy = getStar(state, home.links[0]);
      enemy.owner = 1;
      enemy.ships = 5;
      home.ships = 40;
      setOrder(state, home.id, enemy.id, 39);
      while (state.phase === 'planning') endTurn(state);
      await resolveRound(state, always);
      if (getStar(state, enemy.id).owner === 0) wins++;
      expect(state.combats.length).toBeGreaterThan(0);
    }
    expect(wins).toBeGreaterThanOrEqual(19);
  });

  it('Rückzug: Schiffe kommen nächste Runde am eigenen Nachbarstern an', async () => {
    const state = createGame(defaultSettings(9), humans(2));
    startRound(state);
    const index = starIndex(state.stars);
    const home = getStar(state, state.players[0].homeStar);
    const target = index.get(home.links[0])!;
    target.owner = 1;
    target.ships = 30;
    home.ships = 21;
    setOrder(state, home.id, target.id, 20);
    while (state.phase === 'planning') endTurn(state);
    const decide: CombatDecider = (ctx) => (ctx.self.player === 0 && ctx.canRetreat ? 'retreat' : 'continue');
    await resolveRound(state, decide);
    const r = state.retreats.find((x) => x.player === 0);
    if (state.combats[0].retreated.includes(0)) {
      expect(r?.to).toBe(home.id);
      const before = getStar(state, home.id).ships;
      while (currentPhase(state) === 'planning') endTurn(state);
      await resolveRound(state, always);
      expect(getStar(state, home.id).ships).toBeGreaterThanOrEqual(before + r!.ships);
    } else {
      // Im ersten Gefecht vernichtet: dann weiß Spieler 0 nichts davon.
      expect(state.combats[0].unaware).toContain(0);
    }
  });
});

describe('Ganzes Spiel', () => {
  it('läuft mit 12 Spielern bis zu einem Sieger, ohne Schiffe aus dem Nichts', async () => {
    const state = createGame({ ...defaultSettings(123), starCount: 80 }, humans(12));
    startRound(state, greedy);
    await playRounds(state, 400);
    expect(state.phase).toBe('gameOver');
    expect(state.winner).not.toBeNull();
    const owners = new Set(state.stars.filter((s: Star) => s.owner !== null).map((s) => s.owner));
    expect([...owners]).toEqual([state.winner]);
    for (const s of state.stars) if (s.owner !== null) expect(s.ships).toBeGreaterThanOrEqual(1);
  });

  it('Statistik zählt Sterne und Schiffe', () => {
    const state = createGame(defaultSettings(10), humans(3));
    startRound(state);
    const stats = statistics(state);
    expect(stats).toHaveLength(3);
    for (const s of stats) {
      expect(s.stars).toBe(1);
      expect(s.ships).toBe(4);
    }
  });
});

describe('Speichern', () => {
  class MemoryStore implements KeyValueStore {
    data = new Map<string, string>();
    getItem(k: string) {
      return this.data.get(k) ?? null;
    }
    setItem(k: string, v: string) {
      this.data.set(k, v);
    }
    removeItem(k: string) {
      this.data.delete(k);
    }
  }

  it('speichert, listet, lädt und löscht Spielstände', async () => {
    const store = new SaveStore(new MemoryStore());
    const state = createGame(defaultSettings(77), humans(4));
    startRound(state, greedy);
    await playRounds(state, 5);
    store.save('Test', state);
    expect(store.list().map((s) => s.name)).toEqual(['Test']);
    const loaded = store.load('Test');
    expect(loaded).toEqual(state);
    // Gleicher Zufallszustand -> gleicher Spielverlauf nach dem Laden
    await playRounds(state, 3);
    await playRounds(loaded, 3);
    expect(JSON.stringify(loaded)).toBe(JSON.stringify(state));
    store.remove('Test');
    expect(store.list()).toEqual([]);
  });

  it('1500 Sterne passen gut in den localStorage', () => {
    const state = createGame({ ...defaultSettings(1), starCount: 1500, extraStars: true }, humans(12));
    expect(JSON.stringify(state).length).toBeLessThan(2_000_000);
  });
});

describe('Faire Startpositionen', () => {
  it('bei zwei Spielern liegen etwa gleich viele Sterne näher an jedem Heimatstern', () => {
    let total = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const state = createGame(defaultSettings(seed * 7919), humans(2));
      const index = starIndex(state.stars);
      const [a, b] = state.players.map((p) => bfsDistances(index, [p.homeStar]));
      let nearA = 0;
      let nearB = 0;
      for (const s of state.stars) {
        if (a.get(s.id)! < b.get(s.id)!) nearA++;
        else if (b.get(s.id)! < a.get(s.id)!) nearB++;
      }
      const imbalance = Math.abs(nearA - nearB) / (nearA + nearB);
      expect(imbalance).toBeLessThan(0.2);
      total += imbalance;
    }
    expect(total / 20).toBeLessThan(0.08);
  });
});
