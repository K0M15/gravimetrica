import { availableShips, getStar, orderedShips, productionOf, setPriority } from '../engine/game';
import type { FleetRoute, GameState, PlayerId, Star, StarId } from '../engine/types';
import { cssColor, h, hex, numberField } from './dom';
import { homeStarProblem } from '../engine/extensions';
import { alertDialog, confirmDialog } from './modal';
import { computeView } from './starmap';
import { isCoarse } from './device';
import { Sheet, type SheetLevel } from './sheet';

/**
 * Sternsteuerung als Seitenleiste: zeigt den gewählten Stern. Eigene Sterne des Spielers am Zug
 * lassen sich bearbeiten (Flottenfelder, Route, Garnison, Priorität). Änderungen wirken sofort.
 */
export class StarPanel {
  readonly el = h('aside', { class: 'star-panel hidden' });
  /** Inhalt (der Griff des Blatts liegt davor im `el`). */
  private readonly body = h('div', { class: 'panel-body' });
  private readonly sheet: Sheet;
  private readonly fleetRowsById = new Map<StarId, HTMLElement>();
  private starId: StarId | null = null;
  private snapshot: { orders: Star['orders']; control: Star['control'] } | null = null;

  constructor(
    private readonly getState: () => GameState | null,
    private readonly getEditor: () => PlayerId | null,
    private readonly onChange: () => void,
    private readonly onClose: () => void,
    private readonly getChooser: () => PlayerId | null = () => null,
    private readonly onChooseHome: (id: StarId) => void = () => {},
  ) {
    this.el.append(this.body);
    this.sheet = new Sheet(this.el, () => this.onClose());
  }

  /** Blatt (Smartphone) auf eine Höhe stellen. */
  setLevel(level: SheetLevel): void {
    this.sheet.setLevel(level);
  }

  /** Alles schließen, z. B. beim Spielerwechsel im Hotseat. */
  close(): void {
    this.show(null);
  }

  /**
   * Hebt die Flottenzeile zu einem Nachbarstern hervor und scrollt dorthin.
   * false, wenn der gewählte Stern nicht bearbeitbar ist oder kein Nachbar.
   */
  focusFleet(to: StarId): boolean {
    const row = this.fleetRowsById.get(to);
    if (!row || this.el.classList.contains('hidden')) return false;
    if (this.sheet.currentLevel === 'peek') this.sheet.setLevel('half');
    for (const r of this.fleetRowsById.values()) r.classList.remove('focused');
    row.classList.add('focused');
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return true;
  }

  show(id: StarId | null): void {
    if (id !== this.starId) {
      this.starId = id;
      const state = this.getState();
      const star = state && id !== null ? getStar(state, id) : null;
      this.snapshot = star ? { orders: { ...star.orders }, control: { ...star.control } } : null;
    }
    this.render();
  }

  get current(): StarId | null {
    return this.starId;
  }

  render(): void {
    const state = this.getState();
    this.fleetRowsById.clear();
    if (!state || this.starId === null) {
      this.el.classList.add('hidden');
      this.sheet.hidden();
      return;
    }
    const wasHidden = this.el.classList.contains('hidden');
    this.el.classList.remove('hidden');
    const star = getStar(state, this.starId);
    const editor = this.getEditor();
    const view = computeView(state, editor);
    const visible = view.ownerVisible(star);
    const owner = star.owner !== null && visible ? state.players[star.owner] : null;
    const editable = editor !== null && star.owner === editor && state.phase === 'planning';
    // Eigener Stern: halbes Blatt mit Flotten; fremder Stern: nur eingeklappt mit Kurzinfo.
    if (wasHidden) this.sheet.show(editable || this.getChooser() !== null ? 'half' : 'peek');
    else this.sheet.show();

    const header = h(
      'div',
      { class: 'panel-head' },
      h('h2', {}, `Stern ${hex(star.id)}`),
      h('button', { type: 'button', class: 'icon', title: 'Schließen', onclick: () => this.onClose() }, '×'),
    );
    const ownerLine = h(
      'p',
      {},
      star.extra
        ? 'Unerreichbarer Stern ohne Links.'
        : star.owner === null
          ? 'Unbesiedelt.'
          : owner
            ? h('span', {}, 'Besitzer: ', h('strong', { style: { color: cssColor(owner.color) } }, owner.name))
            : 'Besitzer unbekannt.',
    );

    const chooser = this.getChooser();
    if (chooser !== null) {
      const problem = homeStarProblem(state, chooser, star.id);
      const isHome = state.players[chooser].homeStar === star.id;
      this.body.replaceChildren(
        header,
        ownerLine,
        h('p', {}, `Links: ${star.links.length}`),
        isHome
          ? h('p', {}, 'Das ist dein aktueller Heimatstern.')
          : problem
            ? h('p', { class: 'muted' }, problem)
            : h('button', { type: 'button', class: 'primary', onclick: () => this.onChooseHome(star.id) }, 'Als Heimatstern wählen'),
      );
      return;
    }

    if (!editable) {
      const info: Node[] = [header, ownerLine];
      if (owner) info.push(h('p', {}, `Schiffe: ${star.ships}`));
      if (star.homeOf !== null && visible) info.push(h('p', { class: 'muted' }, star.homeLost ? 'Ehemaliger Heimatstern' : 'Heimatstern'));
      this.body.replaceChildren(...info);
      return;
    }

    const neighbors = [...star.links].sort((a, b) => a - b).map((n) => getStar(state, n));
    const retreating = state.retreats.filter((r) => r.to === star.id && r.player === editor).reduce((a, r) => a + r.ships, 0);
    const remainingEl = h('span', { class: 'remaining' });
    const fleetSetters: ((v: number) => void)[] = [];
    const touch = isCoarse();
    const updateRemaining = () => {
      const rest = availableShips(star) - orderedShips(star);
      remainingEl.textContent = `Bleiben am Stern: ${star.ships - orderedShips(star)} (frei: ${rest})`;
    };
    const setFleet = (to: StarId, value: number) => {
      const others = orderedShips(star) - (star.orders[to] ?? 0);
      const v = Math.max(0, Math.min(value, availableShips(star) - others));
      if (v === 0) delete star.orders[to];
      else star.orders[to] = v;
      return v;
    };
    const refreshAll = () => {
      neighbors.forEach((n, i) => fleetSetters[i](star.orders[n.id] ?? 0));
      updateRemaining();
      this.onChange();
    };

    const fleetRows = neighbors.map((n) => {
      const nVisible = view.ownerVisible(n);
      const color = n.extra ? '#556' : n.owner === null ? '#8a96b0' : nVisible ? cssColor(state.players[n.owner].color) : '#9aa6bf';
      const label = n.owner !== null && nVisible ? `${hex(n.id)} (${n.ships})` : hex(n.id);
      const nf = numberField(star.orders[n.id] ?? 0, 0, availableShips(star), (v) => {
        nf.set(setFleet(n.id, v));
        updateRemaining();
        this.onChange();
      });
      fleetSetters.push(nf.set);
      const quick = (title: string, text: string, fn: () => void) =>
        h('button', { type: 'button', class: 'pad', title, onclick: () => {
          fn();
          refreshAll();
        } }, text);
      const row = h(
        'div',
        { class: 'fleet-row' },
        h('span', { class: 'fleet-target', style: { color } }, label),
        nf.el,
        h(
          'span',
          { class: 'quick' },
          touch ? quick('Ein Viertel der Schiffe hierhin', '¼', () => setFleet(n.id, Math.floor(availableShips(star) / 4))) : null,
          touch ? quick('Die Hälfte der Schiffe hierhin', '½', () => setFleet(n.id, Math.floor(availableShips(star) / 2))) : null,
          quick('Alle Schiffe hierhin', touch ? 'Alle' : 'A', () => {
            star.orders = {};
            setFleet(n.id, availableShips(star));
          }),
          quick('Restliche Schiffe hierhin', touch ? 'Rest' : 'R', () => setFleet(n.id, (star.orders[n.id] ?? 0) + availableShips(star) - orderedShips(star))),
          quick('Leeren', touch ? '0' : 'C', () => setFleet(n.id, 0)),
        ),
      );
      this.fleetRowsById.set(n.id, row);
      return row;
    });

    const route = h(
      'select',
      {},
      h('option', { value: 'ANY' }, 'ANY (Spiel entscheidet)'),
      h('option', { value: 'NONE' }, 'NONE (nichts senden)'),
      neighbors.map((n) => h('option', { value: String(n.id) }, `→ ${hex(n.id)}`)),
    );
    route.value = String(star.control.route);
    route.addEventListener('change', () => {
      const v = route.value;
      star.control.route = (v === 'ANY' || v === 'NONE' ? v : Number(v)) as FleetRoute;
      this.onChange();
    });

    const c = star.control;
    const autoG = h('input', { type: 'checkbox', checked: c.autoGarrison });
    autoG.addEventListener('change', () => (c.autoGarrison = autoG.checked));
    const prio = numberField(state.players[editor].traits.priorityDistance, 1, 99, () => {});

    const body = [
      header,
      ownerLine,
      h(
        'div',
        { class: 'stat-row' },
        h('span', {}, `Schiffe: ${star.ships}`),
        h('span', {}, `Im Rückzug: ${retreating}`),
        h('span', { title: 'Ressourcen + Verbindungspunkte pro Runde' }, `Produktion: ${productionOf(state, star)}`),
      ),
      star.devRounds > 0 || star.devPoints > 0
        ? h('p', { class: 'muted' }, star.devRounds > 0 ? `Im Aufbau: erstes Schiff in ${star.devRounds + 1} Runden` : `Im Aufbau: noch ${star.devPoints} Punkte`)
        : null,
      h('label', { class: 'field' }, h('span', {}, 'Flottenroute'), route),
      h('h3', {}, 'Flotten'),
      ...fleetRows,
      h(
        'div',
        { class: 'row' },
        remainingEl,
        h('button', { type: 'button', class: 'pad', title: 'Alle Flottenfelder leeren', onclick: () => {
          star.orders = {};
          refreshAll();
        } }, touch ? 'Alle leeren' : 'CA'),
      ),
      h('h3', {}, 'Garnison'),
      h('label', { class: 'field' }, h('span', {}, 'Garnison'), numberField(c.garrison, 1, 9999, (v) => (c.garrison = v)).el),
      h('label', { class: 'field' }, h('span', {}, 'Auto-Garnison'), autoG),
      h('label', { class: 'field' }, h('span', {}, 'Garnison++'), numberField(c.garrisonPlus, 0, 999, (v) => (c.garrisonPlus = v)).el),
      h('label', { class: 'field' }, h('span', {}, 'Flottenminimum'), numberField(c.fleetMinimum, 1, 999, (v) => (c.fleetMinimum = v)).el),
      h('p', { class: 'muted small' }, 'Garnison und Route wirken ab dem nächsten Vorschlag des Spiels (nächste Runde).'),
      state.settings.extensions.multiJump ? this.longTargetField(state, star) : null,
      h('h3', {}, 'Priorität'),
      h(
        'div',
        { class: 'row' },
        prio.el,
        h('button', { type: 'button', onclick: async () => {
          const d = prio.get();
          if (!(await confirmDialog('Priorität setzen', `Alle eigenen Sterne im Umkreis von ${d} Links schicken ihre Schiffe Richtung Stern ${hex(star.id)}. Fortfahren?`))) return;
          setPriority(state, star.id, d);
          this.render();
          this.onChange();
        } }, 'Priorität setzen'),
      ),
      h(
        'div',
        { class: 'row end' },
        h('button', { type: 'button', title: 'Änderungen an diesem Stern zurücknehmen', onclick: () => {
          if (!this.snapshot) return;
          star.orders = { ...this.snapshot.orders };
          star.control = { ...this.snapshot.control };
          this.render();
          this.onChange();
        } }, 'Zurücksetzen'),
      ),
    ];
    this.body.replaceChildren(...body.filter((x): x is NonNullable<typeof x> => x !== null));
    updateRemaining();
  }

  /** Erweiterung „Truppenverlegung": Fernziel als Hex-ID eines eigenen Sterns. */
  private longTargetField(state: GameState, star: Star): HTMLElement {
    const current = star.control.longTarget;
    const input = h('input', { type: 'text', value: current === undefined || current === null ? '' : hex(current), placeholder: 'z. B. 2a', class: 'num wide' });
    const apply = async () => {
      const raw = input.value.trim();
      if (!raw) {
        star.control.longTarget = null;
        this.onChange();
        return;
      }
      const id = parseInt(raw, 16);
      const target = state.stars.find((s) => s.id === id);
      if (!target || target.owner !== star.owner) {
        await alertDialog('Fernziel', 'Das Fernziel muss ein eigener Stern sein.');
        return;
      }
      star.control.longTarget = id;
      this.onChange();
    };
    input.addEventListener('change', () => void apply());
    return h(
      'div',
      {},
      h('h3', {}, 'Fernziel'),
      h('div', { class: 'row' }, input, h('button', { type: 'button', onclick: () => {
        input.value = '';
        void apply();
      } }, 'Entfernen')),
      h('p', { class: 'muted small' }, 'Überschüssige Schiffe wandern jede Runde über eigene Sterne zu diesem Stern (ab dem nächsten Vorschlag).'),
    );
  }
}
