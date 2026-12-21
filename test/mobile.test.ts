import { describe, expect, it, vi } from 'vitest';
import { GestureTracker, GESTURE, type GestureEvents } from '../src/ui/gestures';
import { layoutFor } from '../src/ui/device';
import { shiftToNearestStar } from '../src/ui/camera';
import { formatSize, isQuotaError, SaveStore, type KeyValueStore } from '../src/storage/storage';
import { createGame, defaultSettings } from '../src/engine/game';

function recorder() {
  const calls: [string, ...number[]][] = [];
  const events: GestureEvents = {
    tap: (x, y) => calls.push(['tap', x, y]),
    doubleTap: (x, y) => calls.push(['doubleTap', x, y]),
    longPress: (x, y) => calls.push(['longPress', x, y]),
    pan: (dx, dy) => calls.push(['pan', dx, dy]),
    panEnd: () => calls.push(['panEnd']),
    pinch: (f, cx, cy) => calls.push(['pinch', f, cx, cy]),
    twoFingerTap: () => calls.push(['twoFingerTap']),
  };
  return { calls, events, names: () => calls.map((c) => c[0]) };
}

describe('Gesten', () => {
  it('kurzes Tippen ist ein Tippen, kleines Zittern zählt nicht als Ziehen', () => {
    const r = recorder();
    const g = new GestureTracker(r.events);
    g.down(1, 100, 100, 'touch', 0);
    g.move(1, 104, 103, 20);
    g.up(1, 80);
    expect(r.names()).toEqual(['tap']);
    expect(r.calls[0]).toEqual(['tap', 100, 100]);
  });

  it('Ziehen verschiebt ohne Sprung und löst kein Tippen aus', () => {
    const r = recorder();
    const g = new GestureTracker(r.events);
    g.down(1, 100, 100, 'touch', 0);
    g.move(1, 130, 100, 16);
    g.move(1, 150, 110, 32);
    g.up(1, 40);
    const pans = r.calls.filter((c) => c[0] === 'pan');
    expect(pans.reduce((a, c) => a + c[1], 0)).toBe(50);
    expect(pans.reduce((a, c) => a + c[2], 0)).toBe(10);
    expect(r.names()).not.toContain('tap');
    expect(r.names().at(-1)).toBe('panEnd');
  });

  it('zwei Tipps kurz hintereinander an derselben Stelle = Doppeltippen', () => {
    const r = recorder();
    const g = new GestureTracker(r.events);
    g.down(1, 50, 50, 'touch', 0);
    g.up(1, 60);
    g.down(2, 55, 52, 'touch', 150);
    g.up(2, 200);
    expect(r.names()).toEqual(['tap', 'doubleTap']);
    // Zu langsam: zwei einzelne Tipps.
    const r2 = recorder();
    const g2 = new GestureTracker(r2.events);
    g2.down(1, 50, 50, 'touch', 0);
    g2.up(1, 60);
    g2.down(2, 50, 50, 'touch', 60 + GESTURE.doubleTapMs + 50);
    g2.up(2, 60 + GESTURE.doubleTapMs + 100);
    expect(r2.names()).toEqual(['tap', 'tap']);
  });

  it('Spreizen zweier Finger zoomt um den Mittelpunkt', () => {
    const r = recorder();
    const g = new GestureTracker(r.events);
    g.down(1, 100, 100, 'touch', 0);
    g.down(2, 200, 100, 'touch', 5);
    g.move(2, 300, 100, 20);
    g.up(1, 40);
    g.up(2, 45);
    const pinch = r.calls.find((c) => c[0] === 'pinch')!;
    expect(pinch[1]).toBeCloseTo(2);
    expect(pinch[2]).toBe(200);
    expect(r.names()).not.toContain('tap');
    expect(r.names()).not.toContain('twoFingerTap');
  });

  it('kurzes Tippen mit zwei Fingern', () => {
    const r = recorder();
    const g = new GestureTracker(r.events);
    g.down(1, 100, 100, 'touch', 0);
    g.down(2, 200, 100, 'touch', 10);
    g.up(1, 120);
    g.up(2, 130);
    expect(r.names()).toEqual(['twoFingerTap']);
  });

  it('langes Drücken (nur Finger/Stift) ersetzt das Tippen', () => {
    vi.useFakeTimers();
    try {
      const r = recorder();
      const g = new GestureTracker(r.events);
      g.down(1, 10, 20, 'touch', 0);
      vi.advanceTimersByTime(GESTURE.longPressMs + 10);
      g.up(1, 600);
      expect(r.names()).toEqual(['longPress']);
      const m = recorder();
      const gm = new GestureTracker(m.events);
      gm.down(1, 10, 20, 'mouse', 0);
      vi.advanceTimersByTime(GESTURE.longPressMs + 10);
      gm.up(1, 600);
      expect(m.names()).toEqual(['tap']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Pointer-Abbruch (z. B. Systemgeste) löst nichts aus', () => {
    const r = recorder();
    const g = new GestureTracker(r.events);
    g.down(1, 10, 10, 'touch', 0);
    g.up(1, 50, true);
    expect(r.names()).toEqual([]);
  });
});

describe('Layout-Stufen', () => {
  it('Hochformat bis 1100 px ist Smartphone, Querformat Tablet, breiter Desktop', () => {
    expect(layoutFor(390, 844)).toBe('phone');
    expect(layoutFor(844, 390)).toBe('tablet');
    expect(layoutFor(820, 1180)).toBe('phone');
    expect(layoutFor(1180, 820)).toBe('desktop');
    expect(layoutFor(1024, 768)).toBe('tablet');
    expect(layoutFor(1920, 1080)).toBe('desktop');
  });
});

class MemoryStore implements KeyValueStore {
  data = new Map<string, string>();
  limit = Infinity;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (v.length > this.limit) {
      const e = new Error('quota');
      e.name = 'QuotaExceededError';
      throw e;
    }
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe('Speicher auf Mobilgeräten', () => {
  const game = () => createGame({ ...defaultSettings(7), starCount: 80, players: 2 }, [{ name: 'A', color: 0xff0000, isComputer: false }, { name: 'B', color: 0x00ff00, isComputer: true }], 'visible', 'x');

  it('zeigt Größe je Spielstand und gesamt', () => {
    const mem = new MemoryStore();
    const store = new SaveStore(mem);
    store.save('Eins', game());
    expect(store.sizeOf('Eins')).toBeGreaterThan(1000);
    expect(store.totalSize()).toBeGreaterThan(store.sizeOf('Eins'));
    expect(formatSize(2048)).toBe('2 KB');
  });

  it('voller Speicher gibt eine verständliche Meldung und lässt den Namen des Spiels unverändert', () => {
    const mem = new MemoryStore();
    mem.limit = 100;
    const store = new SaveStore(mem);
    const state = game();
    const before = state.name;
    expect(() => store.save('Neu', state)).toThrow(/Speicher voll/);
    expect(state.name).toBe(before);
    expect(store.list()).toEqual([]);
    expect(isQuotaError({ name: 'QuotaExceededError' })).toBe(true);
  });
});

describe('Karte bleibt im Bild', () => {
  const rect = { minX: 0, maxX: 100, minY: 0, maxY: 100 };
  it('verschiebt nichts, solange ein Stern zu sehen ist', () => {
    expect(shiftToNearestStar(rect, [{ x: 500, y: 500 }, { x: 50, y: 50 }])).toEqual({ dx: 0, dy: 0 });
    expect(shiftToNearestStar(rect, [])).toEqual({ dx: 0, dy: 0 });
  });
  it('holt sonst den nächstgelegenen Stern gerade an den Rand', () => {
    expect(shiftToNearestStar(rect, [{ x: 130, y: 50 }, { x: -200, y: 0 }])).toEqual({ dx: 30, dy: 0 });
    expect(shiftToNearestStar(rect, [{ x: -10, y: -20 }])).toEqual({ dx: -10, dy: -20 });
  });
});
