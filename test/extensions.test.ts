import { combatDecider, planMoves } from '../src/ai/planner';
import {
  chooseHomeStar,
  homeStarProblem,
  isAllied,
  minHomeDistance,
  setAlliance,
  updateAlliances,
} from '../src/engine/extensions';
import {
  createGame,
  defaultSettings,
  endTurn,
  finishHomeChoice,
  getStar,
  produce,
  resolveRound,
  setOrder,
  startRound,
  type PlayerSetup,
} from '../src/engine/game';
import { bfsDistances, starIndex } from '../src/engine/graph';
import { Rng } from '../src/engine/rng';
import type { Extensions, GameState } from '../src/engine/types';

const allOff: Extensions = { supply: false, alliances: false, events: false, chooseHomeStar: false, wormholes: false, multiJump: false };
const settings = (seed: number, ext: Partial<Extensions>, starCount = 150) => ({
  ...defaultSettings(seed),
  starCount,
  extensions: { ...allOff, ...ext },
});
const computers = (n: number): PlayerSetup[] => Array.from({ length: n }, () => ({ isComputer: true }));

async function play(state: GameState, maxRounds = 1500) {
  const decide = combatDecider(() => 'continue');
  startRound(state, planMoves);
  while (state.phase !== 'gameOver' && state.round < maxRounds) {
    while (state.phase === 'planning') endTurn(state, planMoves);
    await resolveRound(state, decide, planMoves);
  }
}

describe('Versorgung und Unterhalt', () => {
  it('abgeschnittene Sterne produzieren nur halb, große Flotten kosten Unterhalt', () => {
    const state = createGame(settings(1, { supply: true }), computers(2));
    const index = starIndex(state.stars);
    const home = getStar(state, state.players[0].homeStar);
    // Ein eigener Stern weit weg vom Heimatstern, ohne eigene Verbindung
    const d = bfsDistances(index, [home.id]);
    const far = state.stars.find((s) => (d.get(s.id) ?? 0) > 4 && s.owner === null && s.links.every((n) => index.get(n)!.owner === null))!;
    far.owner = 0;
    far.rp = 8;
    far.ships = 1;
    produce(state);
    expect(far.store).toBe(4);
    home.ships = 35; // 3 Punkte Unterhalt
    home.store = 0;
    produce(state);
    expect(home.ships * 10 + home.store).toBe(35 * 10 + 27);
  });
});

describe('Allianzen', () => {
  it('Verbündete können sich nicht angreifen, auch nicht per KI', () => {
    const state = createGame(settings(2, { alliances: true }), computers(2));
    startRound(state);
    const home = getStar(state, state.players[0].homeStar);
    const n = getStar(state, home.links[0]);
    n.owner = 1;
    n.ships = 1;
    home.ships = 50;
    setAlliance(state, 0, 1, true);
    expect(isAllied(state, 0, 1)).toBe(true);
    expect(() => setOrder(state, home.id, n.id, 5)).toThrow();
    state.players[0].traits.aggression = 15;
    for (let i = 0; i < 10; i++) {
      planMoves(state, 0);
      expect(home.orders[n.id]).toBeUndefined();
    }
  });

  it('Computer verbünden sich gegen einen übermächtigen Spieler, nur Verbündete übrig = Bündnisse enden', () => {
    const state = createGame(settings(3, { alliances: true }), computers(3));
    const normal = state.stars.filter((s) => !s.extra);
    normal.slice(0, Math.ceil(normal.length * 0.5)).forEach((s) => {
      if (s.homeOf === null) s.owner = 0;
    });
    updateAlliances(state);
    expect(isAllied(state, 1, 2)).toBe(true);
    state.players[0].alive = false;
    updateAlliances(state);
    expect(state.alliances).toEqual([]);
  });

  it('ohne Erweiterung gibt es keine Bündnisse', () => {
    const state = createGame(settings(3, {}), computers(3));
    setAlliance(state, 1, 2, true);
    expect(isAllied(state, 1, 2)).toBe(false);
  });
});

describe('Ereignisse', () => {
  it('treten auf, wenn eingeschaltet, und nie, wenn ausgeschaltet', async () => {
    const on = createGame(settings(4, { events: true }), computers(4));
    let seen = 0;
    const decide = combatDecider(() => 'continue');
    startRound(on, planMoves);
    while (on.phase !== 'gameOver' && on.round < 300) {
      seen += on.events.length;
      while (on.phase === 'planning') endTurn(on, planMoves);
      await resolveRound(on, decide, planMoves);
    }
    expect(seen).toBeGreaterThan(0);
    const off = createGame(settings(4, {}), computers(4));
    startRound(off, planMoves);
    for (let i = 0; i < 50 && off.phase !== 'gameOver'; i++) {
      expect(off.events).toEqual([]);
      while (off.phase === 'planning') endTurn(off, planMoves);
      await resolveRound(off, decide, planMoves);
    }
  });
});

describe('Heimatstern wählen', () => {
  it('Menschen wählen vor Runde 1, mit Mindestabstand', () => {
    const state = createGame(settings(5, { chooseHomeStar: true }), [{ isComputer: false }, { isComputer: true }]);
    expect(state.phase).toBe('choosingHome');
    const index = starIndex(state.stars);
    const enemyHome = state.players[1].homeStar;
    const near = index.get(enemyHome)!.links[0];
    expect(homeStarProblem(state, 0, near)).not.toBeNull();
    const d = bfsDistances(index, [enemyHome]);
    const ok = state.stars.find((s) => !s.extra && s.links.length >= 2 && (d.get(s.id) ?? 0) >= minHomeDistance(state) && s.owner === null)!;
    chooseHomeStar(state, 0, ok.id, new Rng(1));
    expect(state.players[0].homeStar).toBe(ok.id);
    expect(ok.owner).toBe(0);
    expect(ok.rp).toBe(state.settings.homeStarRp);
    expect(state.stars.filter((s) => s.owner === 0)).toHaveLength(1);
    finishHomeChoice(state);
    expect(state.phase).toBe('planning');
    startRound(state);
    expect(state.round).toBe(1);
  });
});

describe('Truppenverlegung', () => {
  it('Schiffe wandern über eigene Sterne zum Fernziel', () => {
    const state = createGame(settings(6, { multiJump: true }), computers(2));
    const index = starIndex(state.stars);
    const home = getStar(state, state.players[0].homeStar);
    const a = home.links.map((n) => index.get(n)!).find((x) => x.links.some((n) => n !== home.id && !home.links.includes(n)))!;
    const b = index.get(a.links.find((n) => n !== home.id && !home.links.includes(n))!)!;
    for (const s of [a, b]) {
      s.owner = 0;
      s.ships = 1;
    }
    home.ships = 20;
    home.control.longTarget = b.id;
    planMoves(state, 0);
    expect(home.orders[a.id]).toBe(19);
  });
});

describe('Alle Erweiterungen', () => {
  it('ein KI-Spiel mit allen Erweiterungen läuft bis zum Ende', async () => {
    const state = createGame(
      settings(7, { supply: true, alliances: true, events: true, wormholes: true, multiJump: true }, 200),
      computers(6),
    );
    await play(state);
    expect(state.phase).toBe('gameOver');
  });
});
