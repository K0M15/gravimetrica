import { isCoarse } from './device';

/** Einstellungen der Oberfläche (gehören zum Gerät, nicht zum Spielstand). */
export interface UiPrefs {
  /** „Los!" fragt im Hotseat-Spiel einmal nach, damit beim Weiterreichen kein Zug versehentlich endet. */
  confirmGo: boolean;
}

const KEY = 'gravimetrica:ui';

export function loadPrefs(): UiPrefs {
  const defaults: UiPrefs = { confirmGo: isCoarse() };
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...defaults, ...(JSON.parse(raw) as Partial<UiPrefs>) } : defaults;
  } catch {
    return defaults;
  }
}

export function savePrefs(prefs: UiPrefs): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Speicher voll: Einstellung gilt nur bis zum Neuladen.
  }
}
