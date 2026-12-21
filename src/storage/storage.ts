import { SAVE_VERSION } from '../engine/game';
import type { GameSettings, GameState, Traits, Visibility } from '../engine/types';

/** Minimale Schnittstelle von `window.localStorage`, damit sich das Modul testen lässt. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const PREFIX = 'gravimetrica:';
const INDEX_KEY = `${PREFIX}saves`;
const SAVE_KEY = (name: string) => `${PREFIX}save:${name}`;
const CONFIG_KEY = `${PREFIX}config`;

export interface SaveInfo {
  name: string;
  savedAt: string;
  round: number;
  players: number;
  stars: number;
}

/** Gespeicherte Lieblingseinstellungen (entspricht der Konfigurationsdatei des Originals). */
export interface Config {
  settings: Omit<GameSettings, 'seed'>;
  visibility: Visibility;
  players: { name: string; color: number; isComputer: boolean; traits: Traits }[];
}

export class SaveStore {
  constructor(private readonly store: KeyValueStore) {}

  list(): SaveInfo[] {
    const raw = this.store.getItem(INDEX_KEY);
    if (!raw) return [];
    try {
      return JSON.parse(raw) as SaveInfo[];
    } catch {
      return [];
    }
  }

  /** Speichert unter `name`. Mit `rename` (Standard) übernimmt das Spiel diesen Namen für spätere Speicherungen. */
  save(name: string, state: GameState, rename = true): SaveInfo {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Bitte einen Namen für den Spielstand angeben');
    const previousName = state.name;
    if (rename) state.name = trimmed;
    try {
      this.store.setItem(SAVE_KEY(trimmed), serialize(state));
    } catch (e) {
      state.name = previousName;
      if (isQuotaError(e)) throw new Error('Speicher voll – bitte alte Spielstände löschen oder als Datei exportieren.');
      throw e;
    }
    const info: SaveInfo = {
      name: trimmed,
      savedAt: new Date().toISOString(),
      round: state.round,
      players: state.players.length,
      stars: state.stars.length,
    };
    const saves = this.list().filter((s) => s.name !== trimmed);
    saves.unshift(info);
    this.store.setItem(INDEX_KEY, JSON.stringify(saves));
    return info;
  }

  load(name: string): GameState {
    const raw = this.store.getItem(SAVE_KEY(name));
    if (!raw) throw new Error(`Spielstand „${name}" nicht gefunden`);
    return deserialize(raw);
  }

  remove(name: string): void {
    this.store.removeItem(SAVE_KEY(name));
    this.store.setItem(INDEX_KEY, JSON.stringify(this.list().filter((s) => s.name !== name)));
  }

  /** Größe eines Spielstands in Zeichen (≈ Bytes; localStorage zählt UTF-16, daher grob ×2 im Speicher). */
  sizeOf(name: string): number {
    return this.store.getItem(SAVE_KEY(name))?.length ?? 0;
  }

  /** Gesamtgröße aller Spielstände, des Index und der Einstellungen. */
  totalSize(): number {
    const index = this.store.getItem(INDEX_KEY)?.length ?? 0;
    const config = this.store.getItem(CONFIG_KEY)?.length ?? 0;
    return this.list().reduce((a, s) => a + this.sizeOf(s.name), index + config);
  }

  saveConfig(config: Config): void {
    this.store.setItem(CONFIG_KEY, JSON.stringify(config));
  }

  loadConfig(): Config | null {
    const raw = this.store.getItem(CONFIG_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Config;
    } catch {
      return null;
    }
  }
}

export function serialize(state: GameState): string {
  return JSON.stringify(state);
}

/** Liest einen Spielstand (auch aus einer exportierten Datei) und prüft die Version. */
export function deserialize(raw: string): GameState {
  const state = JSON.parse(raw) as GameState;
  if (typeof state !== 'object' || state === null || !Array.isArray(state.stars) || !Array.isArray(state.players)) {
    throw new Error('Das ist kein gültiger Spielstand');
  }
  if (state.version > SAVE_VERSION) {
    throw new Error('Der Spielstand stammt aus einer neueren Version des Spiels');
  }
  // Felder, die in älteren Spielständen fehlen können.
  state.alliances ??= [];
  state.events ??= [];
  return state;
}

export function isQuotaError(e: unknown): boolean {
  const err = e as { name?: string; code?: number } | null;
  return !!err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
}

/** Lesbare Größe, z. B. „120 KB". */
export function formatSize(chars: number): string {
  if (chars < 1024) return `${chars} B`;
  if (chars < 1024 * 1024) return `${Math.round(chars / 1024)} KB`;
  return `${(chars / 1024 / 1024).toFixed(1)} MB`;
}
