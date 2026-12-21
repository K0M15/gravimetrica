import { defaultSettings, PLAYER_COLORS, statistics, type CombatContext, type PlayerSetup } from '../engine/game';
import { randomSeed } from '../engine/rng';
import { defaultHumanTraits } from '../engine/traits';
import { aiAcceptsAlliance, isAllied, setAlliance } from '../engine/extensions';
import type { CombatChoice, Extensions, GameSettings, GameState, Player, Traits, Visibility } from '../engine/types';
import { deserialize, formatSize, serialize, type Config, type SaveStore } from '../storage/storage';
import { isCoarse, isIos, isStandalone } from './device';
import { cssColor, h, hex, numberField } from './dom';
import type { UiPrefs } from './prefs';
import { alertDialog, confirmDialog, openModal } from './modal';

export const VISIBILITY_LABELS: Record<Visibility, string> = {
  visible: 'Alle Sterne und Links sichtbar',
  hiddenLinks: 'Nur Links verborgen',
  hidden: 'Sterne und Links verborgen',
  extraHiddenLinks: 'Extra-Sterne, Links verborgen',
};

export const EXTENSION_LABELS: Record<keyof Extensions, [string, string]> = {
  supply: ['Versorgung und Unterhalt', 'Große Flotten kosten Produktion, vom Reich abgeschnittene Sterne produzieren nur halb.'],
  alliances: ['Allianzen', 'Bündnisse zwischen Spielern. Computer verbünden sich gegen übermächtige Gegner.'],
  events: ['Ereignisse', 'Zufällige Meutereien, Novae und Überläufer.'],
  chooseHomeStar: ['Heimatstern wählen', 'Menschen suchen sich vor Runde 1 ihren Heimatstern aus (nur bei Spielbeginn).'],
  wormholes: ['Wurmlöcher', 'Seltene Links quer über die Karte (nur bei Spielbeginn).'],
  multiJump: ['Truppenverlegung', 'Fernziel für einen Stern: Schiffe wandern über mehrere eigene Sterne dorthin.'],
};

/** Nur bei Spielbeginn wählbar, weil sie die Karte oder den Start verändern. */
const START_ONLY: (keyof Extensions)[] = ['chooseHomeStar', 'wormholes'];

function extensionsEditor(ext: Extensions, running: boolean): HTMLElement {
  return h(
    'div',
    {},
    (Object.keys(EXTENSION_LABELS) as (keyof Extensions)[]).map((key) => {
      const [label, hint] = EXTENSION_LABELS[key];
      const box = checkbox(ext[key], (v) => (ext[key] = v));
      if (running && START_ONLY.includes(key)) box.disabled = true;
      return field(label, box, hint);
    }),
  );
}

const TRAIT_INFO: [keyof Traits, string, number, number, string][] = [
  ['aggression', 'Aggression', 0, 15, 'Neigung anzugreifen. 0 = das Spiel greift für dich nie automatisch an.'],
  ['retreat', 'Rückzug', 0, 15, 'Neigung der KI, aus Kämpfen zu fliehen.'],
  ['withdrawal', 'Abzug', 0, 15, 'Neigung, vor überlegenen Nachbarn abzuziehen. 0 = nie.'],
  ['attackPattern', 'Angriffsmuster', 0, 9, 'Wie Ziele gewählt werden (9 = zufällig).'],
  ['colonyPattern', 'Kolonisierungsmuster', 0, 8, 'Wie Kolonisten verteilt werden (8 = zufällig).'],
  ['colonyDepth', 'Kolonietiefe', 0, 15, 'Höher = mehr Schiffe wandern Richtung Front.'],
  ['priorityDistance', 'Prioritätsdistanz', 1, 99, 'Standardreichweite für Prioritäten.'],
];

function traitsEditor(traits: Traits): HTMLElement {
  return h(
    'div',
    { class: 'traits' },
    TRAIT_INFO.map(([key, label, min, max, hint]) =>
      h('label', { title: hint }, labelText(label, hint), numberField(traits[key], min, max, (v) => (traits[key] = v)).el),
    ),
  );
}

function colorInput(color: number, onChange: (c: number) => void): HTMLInputElement {
  const input = h('input', { type: 'color', value: cssColor(color) });
  input.addEventListener('input', () => onChange(parseInt(input.value.slice(1), 16)));
  return input;
}

function field(label: string, control: Node, hint?: string): HTMLElement {
  return h('label', { class: 'field', title: hint }, labelText(label, hint), control);
}

/** Beschriftung; auf Touch steht der Hinweis sichtbar darunter, weil es dort keine Tooltips gibt. */
function labelText(label: string, hint?: string): HTMLElement {
  return h('span', {}, label, hint && isCoarse() ? h('small', { class: 'field-hint' }, hint) : null);
}

function checkbox(checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const input = h('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

export interface NewGameResult {
  settings: GameSettings;
  setups: PlayerSetup[];
  visibility: Visibility;
  saveAsDefault: boolean;
}

/** Initialisierungsdialog: Karte, Spieler und Regeln für ein neues Spiel (oder Neustart mit gleichem Seed). */
export async function newGameDialog(config: Config | null, restart?: GameState): Promise<NewGameResult | null> {
  const base = restart?.settings ?? { ...defaultSettings(randomSeed()), ...(config?.settings ?? {}) };
  const settings: GameSettings = { ...base, seed: restart ? restart.settings.seed : randomSeed(), extensions: { ...base.extensions } };
  let visibility: Visibility = restart?.visibility ?? config?.visibility ?? 'visible';
  const slots: { name: string; color: number; isComputer: boolean; traits: Traits }[] = Array.from({ length: 12 }, (_, i) => {
    const fromGame = restart?.players[i];
    const fromConfig = config?.players[i];
    return {
      name: fromGame?.name ?? fromConfig?.name ?? `Spieler ${hex(i + 1)}`,
      color: fromGame?.color ?? fromConfig?.color ?? PLAYER_COLORS[i],
      isComputer: fromGame?.isComputer ?? fromConfig?.isComputer ?? i > 0,
      traits: { ...(fromGame && !fromGame.isComputer ? fromGame.traits : fromConfig?.traits ?? defaultHumanTraits()) },
    };
  });
  let saveAsDefault = false;

  const seedInput = h('input', { type: 'number', value: String(settings.seed), class: 'num wide' });
  seedInput.addEventListener('change', () => (settings.seed = Math.max(1, Math.floor(Number(seedInput.value)) || 1)));
  const seedRow = h(
    'span',
    { class: 'row' },
    seedInput,
    h('button', { type: 'button', onclick: () => {
      settings.seed = randomSeed();
      seedInput.value = String(settings.seed);
    } }, 'Würfeln'),
  );

  const playerTable = h('div', { class: 'player-slots' });
  const renderPlayers = () => {
    playerTable.replaceChildren(
      ...slots.slice(0, settings.players).map((slot, i) => {
        const name = h('input', { type: 'text', value: slot.name, maxLength: 24 });
        name.addEventListener('input', () => (slot.name = name.value || `Spieler ${hex(i + 1)}`));
        const kind = h('select', {}, h('option', { value: 'human' }, 'Mensch'), h('option', { value: 'ai' }, 'Computer'));
        kind.value = slot.isComputer ? 'ai' : 'human';
        kind.addEventListener('change', () => (slot.isComputer = kind.value === 'ai'));
        return h('div', { class: 'slot' }, colorInput(slot.color, (c) => (slot.color = c)), name, kind);
      }),
    );
  };
  renderPlayers();

  const visSelect = h(
    'select',
    {},
    (Object.keys(VISIBILITY_LABELS) as Visibility[]).map((v) => h('option', { value: v }, VISIBILITY_LABELS[v])),
  );
  visSelect.value = visibility;
  visSelect.addEventListener('change', () => (visibility = visSelect.value as Visibility));

  const body = h(
    'div',
    { class: 'grid2' },
    h(
      'div',
      {},
      h('h3', {}, 'Karte'),
      field('Seed', seedRow, 'Gleicher Seed = gleiche Karte'),
      field('Sternanzahl', numberField(settings.starCount, 50, 1500, (v) => (settings.starCount = v)).el),
      field('Spieler', numberField(settings.players, 2, 12, (v) => {
        settings.players = v;
        renderPlayers();
      }).el),
      field('Schwierigkeit', numberField(settings.difficulty, 0, 9, (v) => (settings.difficulty = v)).el, '0 = leicht, 9 = schwer'),
      field('Extra-Sterne', checkbox(settings.extraStars, (v) => (settings.extraStars = v)), 'Sterne ohne Links, nie erreichbar'),
      field('Wilde Links', checkbox(settings.wildLinks, (v) => (settings.wildLinks = v)), 'Unerwartete Links rein, erwartete raus'),
      h('h3', {}, 'Produktion'),
      field('Heimatstern-RP', numberField(settings.homeStarRp, 1, 200, (v) => (settings.homeStarRp = v)).el),
      field('Ressourcenbereich', numberField(settings.resourceRange, 1, 100, (v) => (settings.resourceRange = v)).el, 'Normale Sterne: 1 bis dieser Wert'),
      field('Schiffsfaktor', numberField(settings.shipFactor, 1, 200, (v) => (settings.shipFactor = v)).el, 'Punkte pro Schiff'),
      field('Sternfaktor', numberField(settings.starFactor, -20, 20, (v) => (settings.starFactor = v)).el, 'Negativ: etwa x+1 Runden Aufbau für neue Kolonien'),
      h('h3', {}, 'Anzeige'),
      field('Sichtbarkeit', visSelect),
      field('Als Standard speichern', checkbox(false, (v) => (saveAsDefault = v))),
    ),
    h('div', {}, h('h3', {}, 'Spieler'), playerTable, h('h3', {}, 'Erweiterungen'), extensionsEditor(settings.extensions, false)),
  );

  const choice = await openModal(restart ? 'Spiel neu starten' : 'Neues Spiel', body, [
    { label: 'Starten', primary: true },
    { label: 'Abbrechen' },
  ], true);
  if (choice !== 0) return null;
  const setups = slots.slice(0, settings.players).map((s) => ({
    name: s.name,
    color: s.color,
    isComputer: s.isComputer,
    traits: s.isComputer ? undefined : s.traits,
  }));
  return { settings, setups, visibility, saveAsDefault };
}

export function configFrom(result: NewGameResult, players: Player[]): Config {
  const rest: Partial<GameSettings> = { ...result.settings };
  delete rest.seed;
  return {
    settings: rest as Config['settings'],
    visibility: result.visibility,
    players: players.map((p) => ({ name: p.name, color: p.color, isComputer: p.isComputer, traits: p.traits })),
  };
}

/** Optionen: Sichtbarkeit sowie Name, Farbe, Computer und Eigenschaften jedes Spielers. Jederzeit änderbar. */
export async function optionsDialog(state: GameState, focusPlayer: number, prefs: UiPrefs): Promise<boolean> {
  let visibility = state.visibility;
  const players = state.players.map((p) => ({ ...p, traits: { ...p.traits } }));
  let selected = focusPlayer;
  let confirmGo = prefs.confirmGo;

  const visSelect = h('select', {}, (Object.keys(VISIBILITY_LABELS) as Visibility[]).map((v) => h('option', { value: v }, VISIBILITY_LABELS[v])));
  visSelect.value = visibility;
  visSelect.addEventListener('change', () => (visibility = visSelect.value as Visibility));

  const playerSelect = h('select', {}, players.map((p) => h('option', { value: String(p.id) }, p.name)));
  const detail = h('div', {});
  const renderDetail = () => {
    const p = players[selected];
    const name = h('input', { type: 'text', value: p.name, maxLength: 24 });
    name.addEventListener('input', () => {
      p.name = name.value || p.name;
      (playerSelect.options[selected] as HTMLOptionElement).textContent = p.name;
    });
    detail.replaceChildren(
      field('Name', name),
      field('Computer', checkbox(p.isComputer, (v) => (p.isComputer = v))),
      field('Farbe', colorInput(p.color, (c) => (p.color = c))),
      h('h3', {}, 'Eigenschaften'),
      traitsEditor(p.traits),
    );
  };
  playerSelect.value = String(selected);
  playerSelect.addEventListener('change', () => {
    selected = Number(playerSelect.value);
    renderDetail();
  });
  renderDetail();

  const extensions = { ...state.settings.extensions };
  const alliances = h('div', {});
  const renderAlliances = () => {
    if (!state.settings.extensions.alliances) {
      alliances.replaceChildren(h('p', { class: 'muted small' }, 'Allianzen sind ausgeschaltet. Nach dem Einschalten Optionen erneut öffnen.'));
      return;
    }
    const me = state.players[focusPlayer];
    alliances.replaceChildren(
      h('p', { class: 'muted small' }, `Bündnisse von ${me.name}. Computer lehnen ab, wenn einer von euch beiden die Karte anführt.`),
      ...state.players
        .filter((p) => p.alive && p.id !== me.id)
        .map((p) => {
          const box = checkbox(isAllied(state, me.id, p.id), async (v) => {
            if (v && p.isComputer && !aiAcceptsAlliance(state, p.id, me.id)) {
              box.checked = false;
              await alertDialog('Abgelehnt', `${p.name} lehnt das Bündnis ab.`);
              return;
            }
            if (v && !p.isComputer && !(await confirmDialog('Bündnis', `Stimmt ${p.name} dem Bündnis zu?`))) {
              box.checked = false;
              return;
            }
            setAlliance(state, me.id, p.id, v);
          });
          return field(p.name, box);
        }),
    );
  };
  renderAlliances();

  const body = h(
    'div',
    {},
    field('Sichtbarkeit', visSelect),
    field('Spieler', playerSelect),
    detail,
    h('h3', {}, 'Erweiterungen'),
    extensionsEditor(extensions, true),
    h('h3', {}, 'Allianzen'),
    alliances,
    h('h3', {}, 'Dieses Gerät'),
    field('„Los!" nachfragen', checkbox(confirmGo, (v) => (confirmGo = v)), 'Im Spiel mit mehreren Menschen fragt „Los!" vor dem Zugende einmal nach – schützt beim Weiterreichen des Tablets.'),
  );
  const ok = (await openModal('Optionen', body, [{ label: 'OK', primary: true }, { label: 'Abbrechen' }])) === 0;
  if (!ok) return false;
  prefs.confirmGo = confirmGo;
  state.visibility = visibility;
  state.settings.extensions = extensions;
  players.forEach((p, i) => {
    const target = state.players[i];
    target.name = p.name;
    target.color = p.color;
    target.isComputer = p.isComputer;
    target.traits = p.traits;
  });
  return true;
}

export async function statisticsDialog(state: GameState): Promise<void> {
  const rows = statistics(state)
    .sort((a, b) => b.stars - a.stars || b.ships - a.ships)
    .map((s) =>
      h(
        'tr',
        { class: s.alive ? '' : 'dead' },
        h('td', {}, h('span', { class: 'swatch', style: { background: cssColor(state.players[s.player].color) } }), s.name),
        h('td', { class: 'n' }, s.stars),
        h('td', { class: 'n' }, s.ships),
        h('td', { class: 'n' }, s.change > 0 ? `+${s.change}` : String(s.change)),
      ),
    );
  const table = h(
    'table',
    { class: 'stats' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Spieler'), h('th', {}, 'Sterne'), h('th', {}, 'Schiffe'), h('th', {}, 'Veränderung'))),
    h('tbody', {}, rows),
  );
  await alertDialog(`Statistik – Runde ${state.round}`, table);
}

/** Speichern und Laden: benannte Spielstände im localStorage, dazu Export/Import als Datei. */
export async function saveLoadDialog(store: SaveStore, state: GameState | null): Promise<GameState | null> {
  let loaded: GameState | null = null;
  let close = () => {};
  const name = h('input', { type: 'text', value: state?.name ?? '', placeholder: 'Name des Spielstands', maxLength: 40 });
  const list = h('div', { class: 'save-list' });
  const renderList = () => {
    const saves = store.list();
    list.replaceChildren(
      ...(saves.length
        ? saves.map((s) =>
            h(
              'div',
              { class: 'save-row' },
              h('div', { class: 'save-info' }, h('strong', {}, s.name), h('small', {}, ` Runde ${s.round}, ${s.players} Spieler, ${s.stars} Sterne, ${new Date(s.savedAt).toLocaleString()}, ${formatSize(store.sizeOf(s.name))}`)),
              h('span', {},
                h('button', { type: 'button', onclick: () => {
                  try {
                    loaded = store.load(s.name);
                    close();
                  } catch (e) {
                    void alertDialog('Laden fehlgeschlagen', String((e as Error).message));
                  }
                } }, 'Laden'),
                h('button', { type: 'button', onclick: async () => {
                  if (await confirmDialog('Löschen', `Spielstand „${s.name}" löschen?`)) {
                    store.remove(s.name);
                    renderList();
                  }
                } }, 'Löschen'),
              ),
            ),
          )
        : [h('p', { class: 'muted' }, 'Noch keine Spielstände gespeichert.')]),
    );
    usage.textContent = `Belegt: ${formatSize(store.totalSize())} von etwa 5 MB im Browser-Speicher.`;
  };
  const usage = h('p', { class: 'muted small' });
  renderList();

  const fileInput = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      loaded = deserialize(await file.text());
      close();
    } catch (e) {
      void alertDialog('Import fehlgeschlagen', String((e as Error).message));
    }
  });

  const saveRow = state
    ? h(
        'div',
        { class: 'row' },
        name,
        h('button', { type: 'button', class: 'primary', onclick: () => {
          try {
            store.save(name.value, state);
            renderList();
          } catch (e) {
            void alertDialog('Speichern fehlgeschlagen', String((e as Error).message));
          }
        } }, 'Speichern'),
        h('button', { type: 'button', onclick: () => void exportFile(serialize(state), `${(name.value || 'gravimetrica').replace(/[^\w-]+/g, '_')}.json`) }, 'Als Datei exportieren'),
      )
    : null;

  const body = h(
    'div',
    {},
    saveRow,
    h('h3', {}, 'Gespeicherte Spiele'),
    list,
    usage,
    h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => fileInput.click() }, 'Datei importieren …'), fileInput),
    isIos() && !isStandalone()
      ? h('p', { class: 'muted small' }, 'Tipp: Safari löscht Spielstände von Webseiten, die eine Woche nicht besucht wurden. Über „Teilen → Zum Home-Bildschirm“ installiert bleibt alles erhalten. Wichtige Spiele zusätzlich als Datei exportieren.')
      : null,
  );
  await openModal('Spielstände', body, [{ label: 'Schließen' }], false, (c) => (close = () => c(-1)));
  return loaded;
}

/** Export: auf Touch-Geräten über das Teilen-Menü (Dateien, Mail, Messenger), sonst als Download. */
async function exportFile(json: string, filename: string): Promise<void> {
  const file = new File([json], filename, { type: 'application/json' });
  if (isCoarse() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      // Teilen nicht möglich: auf Download ausweichen.
    }
  }
  const a = h('a', { href: URL.createObjectURL(file), download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Kampfdialog für einen Menschen nach einem Gefecht: Weiter, Alles oder nichts, Rückzug. */
export async function combatDialog(ctx: CombatContext): Promise<CombatChoice> {
  const { state } = ctx;
  const side = (s: CombatContext['self'], label: string) => {
    const p = state.players[s.player];
    return h(
      'div',
      { class: 'combat-side' },
      h('div', { class: 'combat-name', style: { color: cssColor(p.color) } }, p.name),
      h('div', { class: 'combat-ships' }, String(s.ships)),
      h('div', { class: 'muted' }, `${label}: ${s.lost} verloren`),
    );
  };
  const me = state.players[ctx.self.player];
  const body = h(
    'div',
    {},
    h('p', {}, `Gefecht ${ctx.battle} um Stern ${hex(ctx.star)}. Entscheidung für `, h('strong', { style: { color: cssColor(me.color) } }, me.name), ':'),
    h('div', { class: 'combat' }, side(ctx.self, 'Du'), h('div', { class: 'vs' }, 'gegen'), side(ctx.enemy, 'Gegner')),
    ctx.canRetreat ? null : h('p', { class: 'muted' }, 'Rückzug nicht möglich: kein sicherer Nachbarstern oder eigene Schiffe ziehen sich hierher zurück.'),
  );
  const buttons = [
    { label: 'Weiter', primary: true },
    { label: 'Alles oder nichts' },
    ...(ctx.canRetreat ? [{ label: 'Rückzug' }] : []),
  ];
  // Das Tablet wird herumgereicht: Titel und Rahmen in der Farbe dessen, der entscheidet. Zurück-Taste wirkt nicht.
  const title = h('span', {}, `Kampf um Stern ${hex(ctx.star)} – `, h('span', { style: { color: cssColor(me.color) } }, me.name));
  const i = await openModal(title, body, buttons, false, undefined, { cancel: null, accent: cssColor(me.color) });
  return i === 0 ? 'continue' : i === 1 ? 'doOrDie' : 'retreat';
}
