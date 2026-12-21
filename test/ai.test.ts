import { aiCombatChoice, planMoves } from '../src/ai/planner';
import {
  createGame,
  defaultSettings,
  endTurn,
  getStar,
  resolveRound,
  startRound,
  surrender,
  currentPlayer,
  type CombatContext,
  type PlayerSetup,
} from '../src/engine/game';
import { starIndex } from '../src/engine/graph';
import { Rng } from '../src/engine/rng';
import { generateComputerTraits } from '../src/engine/traits';
import type { GameState, Star, Traits } from '../src/engine/types';
import { combatDecider } from '../src/ai/planner';

const traits = (t: Partial<Traits>): Traits => ({
  aggression: 10,
  retreat: 10,
  withdrawal: 0,
  attackPattern: 2,
  colonyPattern: 0,
  colonyDepth: 0,
  priorityDistance: 3,
  ...t,
});

/** Spiel, in dem der Heimatstern von Spieler 0 mindestens drei unbesiedelte Nachbarn hat. */
function homeWithNeighbors(): { state: GameState; home: Star; neighbors: number[] } {
  for (let seed = 1; ; seed++) {
    const state = createGame(defaultSettings(seed), [{ isComputer: true }, { isComputer: true }]);
    const home = getStar(state, state.players[0].homeStar);
    if (home.links.length >= 3) {
      home.ships = 11;
      return { state, home, neighbors: [...home.links].sort((a, b) => a - b) };
    }
  }
}

function plan(state: GameState, t: Partial<Traits>): void {
  state.players[0].traits = traits(t);
  planMoves(state, 0);
}

describe('Kolonisierungsmuster', () => {
  it('Muster 0 schickt alles zum letzten, Muster 1 zum ersten Nachbarn', () => {
    const { state, home, neighbors } = homeWithNeighbors();
    plan(state, { colonyPattern: 0 });
    expect(home.orders).toEqual({ [neighbors[neighbors.length - 1]]: 10 });
    plan(state, { colonyPattern: 1 });
    expect(home.orders).toEqual({ [neighbors[0]]: 10 });
  });

  it('Muster 2 verteilt gleichmäßig, Rest von vorn; Muster 3 Rest von hinten', () => {
    const { state, home, neighbors } = homeWithNeighbors();
    const n = neighbors.length;
    plan(state, { colonyPattern: 2 });
    const each = Math.floor(10 / n);
    const extra = 10 - each * n;
    neighbors.forEach((id, i) => expect(home.orders[id] ?? 0).toBe(each + (i < extra ? 1 : 0)));
    plan(state, { colonyPattern: 3 });
    neighbors.forEach((id, i) => expect(home.orders[id] ?? 0).toBe(each + (n - 1 - i < extra ? 1 : 0)));
  });

  it('Muster 4 schickt je ein Schiff zu jedem unbesiedelten Nachbarn', () => {
    const { state, home, neighbors } = homeWithNeighbors();
    plan(state, { colonyPattern: 4 });
    for (const id of neighbors) expect(home.orders[id]).toBe(1);
  });

  it('feste Flottenroute und NONE werden beachtet, die Garnison bleibt', () => {
    const { state, home, neighbors } = homeWithNeighbors();
    home.control.route = neighbors[1];
    plan(state, { colonyPattern: 0 });
    expect(home.orders).toEqual({ [neighbors[1]]: 10 });
    home.control.route = 'ANY';
    home.control.garrison = 6;
    plan(state, { colonyPattern: 1 });
    expect(home.orders).toEqual({ [neighbors[0]]: 5 });
    home.control.route = 'NONE';
    plan(state, {});
    expect(home.orders).toEqual({});
  });
});

describe('Angriff', () => {
  function frontline(aggression: number, attackPattern = 2) {
    const { state, home, neighbors } = homeWithNeighbors();
    const index = starIndex(state.stars);
    for (const id of neighbors) {
      const n = index.get(id)!;
      n.owner = 1;
      n.ships = 2;
    }
    home.ships = 40;
    plan(state, { aggression, attackPattern });
    return { home, neighbors };
  }

  it('Aggression 0 greift nie an', () => {
    for (let i = 0; i < 20; i++) expect(frontline(0).home.orders).toEqual({});
  });

  it('hohe Aggression greift einen klar schwächeren Gegner an', () => {
    let attacks = 0;
    for (let i = 0; i < 20; i++) if (Object.keys(frontline(15).home.orders).length > 0) attacks++;
    expect(attacks).toBeGreaterThanOrEqual(15);
  });

  it('Muster 0 greift den ersten feindlichen Nachbarn an', () => {
    for (let i = 0; i < 10; i++) {
      const { home, neighbors } = frontline(15, 0);
      const targets = Object.keys(home.orders).map(Number);
      if (targets.length) expect(targets).toEqual([neighbors[0]]);
    }
  });
});

describe('Kampfentscheidung', () => {
  const ctx = (state: GameState, self: number, enemy: number, battle: number): CombatContext => ({
    state,
    star: 1,
    battle,
    self: { player: 0, ships: self, lost: 0 },
    enemy: { player: 1, ships: enemy, lost: 0 },
    canRetreat: true,
  });

  it('Rückzugsfaktor 0 flieht nie, 15 flieht vor großer Übermacht meistens', () => {
    const state = createGame(defaultSettings(1), [{ isComputer: true }, { isComputer: true }]);
    state.players[0].traits = traits({ retreat: 0 });
    for (let b = 0; b < 50; b++) expect(aiCombatChoice(ctx(state, 2, 50, b))).toBe('continue');
    state.players[0].traits = traits({ retreat: 15 });
    let retreats = 0;
    for (let b = 0; b < 50; b++) if (aiCombatChoice(ctx(state, 2, 50, b)) === 'retreat') retreats++;
    expect(retreats).toBeGreaterThan(30);
    // Bei eigener Überlegenheit kaum Rückzug
    let r2 = 0;
    for (let b = 0; b < 50; b++) if (aiCombatChoice(ctx(state, 50, 10, b)) === 'retreat') r2++;
    expect(r2).toBe(0);
  });
});

describe('KI-Spiele', () => {
  const computers = (n: number): PlayerSetup[] => Array.from({ length: n }, () => ({ isComputer: true }));

  async function play(state: GameState, maxRounds = 1500) {
    const decide = combatDecider(() => 'continue');
    startRound(state, planMoves);
    while (state.phase !== 'gameOver' && state.round < maxRounds) {
      while (state.phase === 'planning') {
        for (const s of state.stars) {
          const sent = Object.values(s.orders).reduce((a, b) => a + b, 0);
          if (sent > 0) expect(sent).toBeLessThanOrEqual(s.ships - 1);
        }
        endTurn(state, planMoves);
      }
      await resolveRound(state, decide, planMoves);
    }
  }

  it('12 Computer spielen eine Partie mit 300 Sternen zu Ende', async () => {
    const state = createGame({ ...defaultSettings(2024), starCount: 300 }, computers(12));
    await play(state);
    expect(state.phase).toBe('gameOver');
    expect(state.winner).not.toBeNull();
  });

  it('ist deterministisch', async () => {
    const a = createGame({ ...defaultSettings(5), starCount: 100 }, computers(6));
    const b = createGame({ ...defaultSettings(5), starCount: 100 }, computers(6));
    await play(a, 60);
    await play(b, 60);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('Schwierigkeit bestimmt den Bereich der Muster', () => {
    const rng = new Rng(3);
    for (let i = 0; i < 200; i++) {
      const low = generateComputerTraits(rng, 0);
      expect(low.attackPattern).toBe(0);
      expect(low.colonyPattern).toBe(0);
      const high = generateComputerTraits(rng, 9);
      expect(high.attackPattern).toBeGreaterThanOrEqual(6);
      expect(high.colonyPattern).toBeGreaterThanOrEqual(6);
    }
  });
});

describe('Aufgeben', () => {
  it('der Computer übernimmt sofort und plant den laufenden Zug neu', async () => {
    const state = createGame(defaultSettings(9), [{ isComputer: false }, { isComputer: false }]);
    startRound(state, planMoves);
    const me = state.order[0];
    const home = getStar(state, state.players[me].homeStar);
    home.control.route = 'NONE';
    home.ships = 12;
    home.orders = {};
    surrender(state, me, planMoves);
    expect(state.players[me].isComputer).toBe(true);
    expect(home.control.route).toBe('ANY');
    // Der Computer verteilt die Schiffe des Heimatsterns gleich in diesem Zug.
    expect(Object.values(home.orders).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    // Die Partie läuft danach ohne Zutun weiter.
    endTurn(state, planMoves);
    expect(currentPlayer(state)?.isComputer).toBe(false);
  });
});
