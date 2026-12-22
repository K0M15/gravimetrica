import { afterEach, describe, expect, it, vi } from 'vitest';
import { contrastRatio, HIGH_CONTRAST, LABEL_CONTRAST, NORMAL, readableOnMap } from '../src/ui/contrast';
import { declutter } from '../src/ui/labels';
import { loadPrefs, savePrefs } from '../src/ui/prefs';
import { PLAYER_COLORS } from '../src/engine/game';

const BG = 0x05070d;

describe('Hoher Kontrast', () => {
  it('rechnet das Kontrastverhältnis nach WCAG', () => {
    expect(contrastRatio(0x000000, 0xffffff)).toBeCloseTo(21);
    expect(contrastRatio(0x777777, 0xffffff)).toBeCloseTo(4.48, 1);
  });

  it('macht jede Spielerfarbe als Sternname lesbar, auch Schwarz', () => {
    for (const c of [...PLAYER_COLORS, 0x000000, 0x0000ff]) {
      expect(contrastRatio(readableOnMap(c), BG)).toBeGreaterThanOrEqual(LABEL_CONTRAST);
    }
  });

  it('lässt ausreichend helle Farben unverändert', () => {
    expect(readableOnMap(0xffee00)).toBe(0xffee00);
  });

  it('Sternnamen ohne Besitzer und Links heben sich deutlich ab', () => {
    for (const c of [HIGH_CONTRAST.uncolonized, HIGH_CONTRAST.unknownOwner, HIGH_CONTRAST.extra]) {
      expect(contrastRatio(c, BG)).toBeGreaterThanOrEqual(LABEL_CONTRAST);
    }
    expect(contrastRatio(NORMAL.link, BG)).toBeLessThan(3);
    expect(contrastRatio(HIGH_CONTRAST.link, BG)).toBeGreaterThanOrEqual(6);
  });
});

describe('Sternnamen ohne Überdeckung', () => {
  const box = (x: number, priority = 0) => ({ x, y: 0, width: 30, height: 16, priority });

  it('lässt bei Überdeckung den wichtigeren Namen stehen', () => {
    expect(declutter([box(0), box(20, 1), box(45)])).toEqual([false, true, false]);
  });

  it('zeigt alle Namen, die nebeneinander passen', () => {
    expect(declutter([box(0), box(30), box(60)])).toEqual([true, true, true]);
  });
});

describe('Einstellung „Hoher Kontrast"', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage(initial?: string) {
    let value: string | null = initial ?? null;
    vi.stubGlobal('localStorage', { getItem: () => value, setItem: (_: string, v: string) => (value = v) });
  }

  it('ist ohne Systemwunsch aus und bleibt nach dem Einschalten gespeichert', () => {
    stubStorage('{"confirmGo":true}');
    const prefs = loadPrefs();
    expect(prefs).toEqual({ confirmGo: true, highContrast: false });
    prefs.highContrast = true;
    savePrefs(prefs);
    expect(loadPrefs().highContrast).toBe(true);
  });

  it('folgt anfangs dem Systemwunsch, eine eigene Wahl geht vor', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(prefers-contrast: more)' }));
    stubStorage();
    expect(loadPrefs().highContrast).toBe(true);
    stubStorage('{"highContrast":false}');
    expect(loadPrefs().highContrast).toBe(false);
  });
});
