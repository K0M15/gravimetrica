import { combatDecider, planMoves } from '../ai/planner';
import {
  clearLinks,
  createGame,
  currentPlayer,
  endTurn,
  resetGarrisons,
  resolveRound,
  choosingPlayer,
  finishHomeChoice,
  startRound,
  surrender,
} from '../engine/game';
import { chooseHomeStar } from '../engine/extensions';
import { Rng } from '../engine/rng';
import type { CombatReport, GameEvent, GameState, PlayerId } from '../engine/types';
import { isQuotaError, SaveStore } from '../storage/storage';
import { availableShips, orderedShips } from '../engine/game';
import { pushBack } from './back';
import { hasTouch, isCoarse, layoutMode, onLayoutChange } from './device';
import type { PointerKind } from './gestures';
import { loadPrefs, savePrefs } from './prefs';
import {
  combatDialog,
  configFrom,
  newGameDialog,
  optionsDialog,
  saveLoadDialog,
  statisticsDialog,
} from './dialogs';
import { cssColor, h, hex } from './dom';
import { alertDialog, confirmDialog, openModal } from './modal';
import { StarMap, type CameraView } from './starmap';
import { StarPanel } from './starpanel';

const AUTOSAVE = 'Automatisch';
const DEFAULT_NAME = 'Neues Spiel';

/** Steuert den Spielablauf in der Oberfläche: Züge, Computer, Hotseat-Wechsel, Kämpfe, Speichern. */
export class App {
  private state: GameState | null = null;
  private readonly store = new SaveStore(window.localStorage);
  private readonly map: StarMap;
  private readonly panel: StarPanel;
  private readonly caption = h('div', { class: 'caption-text' }, 'Gravimetrica');
  /** Spieler und Runde im Menü (auf Smartphone/Tablet gibt es keine Kopfzeile). */
  private readonly drawerStatus = h('div', { class: 'drawer-status mobile-only' });
  private readonly log = h('div', { class: 'log' });
  private readonly goButton: HTMLButtonElement;
  /** Schwebender „Los!"-Knopf für Smartphone und Tablet. */
  private readonly fab: HTMLButtonElement;
  private readonly sidebar: HTMLElement;
  private readonly menuButton: HTMLButtonElement;
  private readonly contrastButton: HTMLButtonElement;
  private readonly backdrop = h('div', { class: 'drawer-backdrop hidden' });
  private releaseDrawer: (() => void) | null = null;
  private seenLog = '';
  private readonly prefs = loadPrefs();
  /** Kartenausschnitt je Spieler im Hotseat-Spiel. */
  private readonly cameras = new Map<PlayerId, CameraView>();
  /** Zuletzt per Tippen angesteuerte Flottenzeile (zweites Tippen wählt den Stern). */
  private fleetFocus: number | null = null;
  private quotaWarned = false;
  private readonly handover = h('div', { class: 'handover hidden' });
  /** Der Mensch, aus dessen Sicht die Karte gezeigt wird. */
  private viewer: PlayerId | null = null;
  private busy = false;
  private spectating = false;

  constructor(root: HTMLElement) {
    const mapEl = h('main', { class: 'map' });
    this.goButton = h('button', { type: 'button', class: 'go', title: 'Zug beenden', onclick: () => void this.go() }, 'Los!');
    this.fab = h('button', { type: 'button', class: 'go fab', title: 'Zug beenden', onclick: () => void this.go() }, 'Los!');
    // Menüeinträge: Symbol für die schmale Leiste (Tablet), Text und Kurzbeschreibung für das ausgeklappte Menü.
    const button = (icon: string, label: string, title: string, fn: () => void) =>
      h('button', { type: 'button', class: 'menu-item', title, 'aria-label': label, onclick: () => {
        this.closeDrawer();
        fn();
      } }, h('span', { class: 'ico', 'aria-hidden': 'true' }, icon), h('span', { class: 'lbl' }, label, h('small', { class: 'desc' }, title)));
    const touchHelp = 'Tippen: Stern wählen · Doppeltippen: hineinzoomen · Zwei Finger: zoomen und verschieben · Zwei-Finger-Tipp oder ⤢: ganze Karte · Lange drücken: Info';
    const mouseHelp = 'Klick: Stern wählen · Doppelklick: hineinzoomen · Rechtsklick: ganze Karte · Mausrad: zoomen · Ziehen: verschieben';
    this.menuButton = h('button', { type: 'button', class: 'icon menu-toggle', title: 'Menü', 'aria-label': 'Menü', onclick: () => this.toggleDrawer() }, '☰');
    this.contrastButton = button('◐', 'Hoher Kontrast', 'Helle Sternnamen und kräftige Links für dunkle Bildschirme', () => this.toggleContrast());
    this.sidebar = h(
      'nav',
      { class: 'sidebar' },
      h('div', { class: 'brand' }, h('span', { class: 'lbl' }, 'Gravimetrica')),
      this.drawerStatus,
      button('✦', 'Neues Spiel', 'Neue Karte und neue Spieler', () => void this.newGame()),
      button('↻', 'Neustart', 'Dieses Spiel mit gleichem Seed neu beginnen', () => void this.newGame(true)),
      button('💾', 'Spielstände', 'Speichern, Laden, Export und Import', () => void this.saves()),
      button('⚙', 'Optionen', 'Sichtbarkeit, Spieler und Eigenschaften', () => void this.options()),
      button('📊', 'Statistik', 'Sterne und Schiffe aller Spieler', () => this.state && void statisticsDialog(this.state)),
      h('hr'),
      button('⌂', 'Heimatstern', 'Zum eigenen Heimatstern springen', () => this.home()),
      h('div', { class: 'mobile-only' }, button('⤢', 'Ganze Karte', 'Die ganze Sternkarte zeigen (auch: Tipp mit zwei Fingern)', () => this.map.zoomOut())),
      this.contrastButton,
      button('⇄', 'Routen zurücksetzen', 'Flottenroute aller eigenen Sterne auf ANY', () => void this.clearLinks()),
      button('⚑', 'Aufgeben', 'Ab sofort spielt der Computer für dich weiter', () => void this.surrender()),
      button('⛨', 'Garnisonen zurücksetzen', 'Garnison, Garnison++, Auto-Garnison und Flottenminimum aller eigenen Sterne zurücksetzen', () => void this.resetGarrisons()),
      h('hr'),
      this.goButton,
      hasTouch() ? h('div', { class: 'help muted small' }, touchHelp) : null,
      !isCoarse() ? h('div', { class: 'help muted small' }, mouseHelp) : null,
      this.log,
    );
    const sidebar = this.sidebar;
    this.backdrop.addEventListener('click', () => this.closeDrawer());
    const topbar = h(
      'header',
      { class: 'caption' },
      this.menuButton,
      this.caption,
      h('button', { type: 'button', class: 'icon home-button', title: 'Zum Heimatstern', 'aria-label': 'Zum Heimatstern', onclick: () => this.home() }, '⌂'),
    );
    this.panel = new StarPanel(
      () => this.state,
      () => this.editor(),
      () => this.refreshMap(),
      () => this.selectStar(null),
      () => (this.state && !this.busy ? (choosingPlayer(this.state)?.id ?? null) : null),
      (id) => this.chooseHome(id),
    );
    root.append(h('div', { class: 'layout' }, sidebar, this.backdrop, h('div', { class: 'center' }, topbar, mapEl, this.fab), this.panel.el), this.handover);
    this.map = new StarMap(mapEl, {
      onStarClick: (id, kind) => this.starTapped(id, kind),
      // Neben die Sterne getippt: Blatt weg, die Karte gehört wieder dem Spieler.
      onEmptyTap: () => this.selectStar(null),
      obscured: () => {
        const mode = layoutMode();
        if (mode === 'desktop' || this.panel.el.classList.contains('hidden')) return { right: 0, bottom: 0 };
        // offsetHeight statt getBoundingClientRect: gilt auch, während das Blatt noch hochfährt.
        const { offsetWidth, offsetHeight } = this.panel.el;
        return mode === 'phone' ? { right: 0, bottom: offsetHeight } : { right: offsetWidth, bottom: 0 };
      },
    });
    this.applyContrast();
    // Mobile Browser senden „beforeunload" oft nicht (App-Wechsel, Tab im Hintergrund beendet).
    // „visibilitychange" und „pagehide" kommen dagegen zuverlässig.
    window.addEventListener('beforeunload', () => this.saveOnLeave());
    window.addEventListener('pagehide', () => this.saveOnLeave());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.saveOnLeave();
    });
    onLayoutChange(() => this.closeDrawer());
    // Dauerhaften Speicher erbitten, damit der Browser Spielstände nicht bei Platzmangel löscht.
    void navigator.storage?.persist?.().catch(() => false);
  }

  // --- Kontrast ---------------------------------------------------------------------------------

  private toggleContrast(): void {
    this.prefs.highContrast = !this.prefs.highContrast;
    savePrefs(this.prefs);
    this.applyContrast();
  }

  private applyContrast(): void {
    const on = this.prefs.highContrast;
    document.documentElement.classList.toggle('high-contrast', on);
    this.contrastButton.setAttribute('aria-pressed', String(on));
    this.map.setHighContrast(on);
  }

  // --- Menü (Smartphone/Tablet) -----------------------------------------------------------------

  private toggleDrawer(): void {
    if (this.sidebar.classList.contains('open')) this.closeDrawer();
    else this.openDrawer();
  }

  private openDrawer(): void {
    if (layoutMode() === 'desktop' || this.sidebar.classList.contains('open')) return;
    this.sidebar.classList.add('open');
    this.backdrop.classList.remove('hidden');
    this.menuButton.classList.remove('badge');
    this.seenLog = this.log.textContent ?? '';
    this.releaseDrawer = pushBack(() => this.closeDrawer());
  }

  private closeDrawer(): void {
    if (!this.sidebar.classList.contains('open')) return;
    this.sidebar.classList.remove('open');
    this.backdrop.classList.add('hidden');
    const r = this.releaseDrawer;
    this.releaseDrawer = null;
    r?.();
  }

  /**
   * Tippen auf einen Stern. Auf Touch gilt: Ist ein eigener Stern gewählt und wird ein Nachbar angetippt,
   * springt das Blatt zu dessen Flottenzeile; ein zweites Tippen auf denselben Nachbarn wählt ihn aus.
   */
  private starTapped(id: number, kind: PointerKind): void {
    if (kind !== 'mouse' && this.panel.current !== null && this.panel.current !== id && this.fleetFocus !== id) {
      if (this.panel.focusFleet(id)) {
        this.fleetFocus = id;
        return;
      }
    }
    this.selectStar(id);
  }

  async start(): Promise<void> {
    if (this.store.list().some((s) => s.name === AUTOSAVE)) {
      try {
        await this.loadGame(this.store.load(AUTOSAVE));
        return;
      } catch {
        // Defekter Autosave: einfach ein neues Spiel anbieten.
      }
    }
    await this.newGame();
  }

  // --- Sicht ------------------------------------------------------------------------------------

  /** Spieler, der gerade Befehle geben darf (Mensch am Zug). */
  private editor(): PlayerId | null {
    if (!this.state || this.busy) return null;
    const p = currentPlayer(this.state);
    return p && !p.isComputer ? p.id : null;
  }

  private refreshMap(fit = false): void {
    if (!this.state) return;
    this.map.setState(this.state, this.viewer, fit);
    this.panel.render();
    this.updateCaption();
  }

  private updateCaption(): void {
    const s = this.state;
    if (!s) return;
    const chooser = choosingPlayer(s);
    const p = chooser ?? currentPlayer(s);
    const who = s.phase === 'gameOver' ? 'Spielende' : this.busy ? 'Auflösung …' : p ? p.name : '';
    this.caption.replaceChildren(
      h('span', { style: { color: p && !this.busy ? cssColor(p.color) : '' } }, who),
      chooser ? ' :: Heimatstern wählen (Stern anklicken, dann „Wahl bestätigen")' : ` :: Runde ${s.round}`,
      this.spectating ? ' (Zuschauen)' : this.humansAlive().length === 0 && s.phase !== 'gameOver' ? ' (Pausiert)' : '',
    );
    this.drawerStatus.replaceChildren(...[...this.caption.childNodes].map((n) => n.cloneNode(true)));
    let text: string;
    let disabled: boolean;
    if (chooser) {
      text = 'Wahl bestätigen';
      disabled = this.busy;
    } else {
      const watching = this.humansAlive().length === 0 && s.phase !== 'gameOver';
      text = watching ? (this.spectating ? 'Pause' : 'Weiter zuschauen') : 'Los!';
      disabled = (this.busy && !watching) || s.phase === 'gameOver';
    }
    for (const b of [this.goButton, this.fab]) {
      b.textContent = text;
      b.disabled = disabled;
    }
    this.fab.classList.toggle('hidden', s.phase === 'gameOver');
  }

  private selectStar(id: number | null): void {
    this.fleetFocus = null;
    this.map.select(id);
    this.panel.show(id);
    if (id === null || layoutMode() === 'desktop') return;
    this.map.reveal(id);
    // Beim Wechsel von einem flachen Blatt steht die endgültige Höhe erst nach der Animation fest.
    setTimeout(() => {
      if (this.panel.current === id) this.map.reveal(id);
    }, 250);
  }

  private renderLog(): void {
    const s = this.state;
    if (!s) return;
    const reports = s.combats.filter((r) => this.isRelevant(r));
    const events = (s.events ?? []).filter((e) => this.viewer === null || s.visibility === 'visible' || e.players.includes(this.viewer));
    this.log.replaceChildren(
      ...(events.length ? [h('h3', {}, `Ereignisse in Runde ${events[0].round}`)] : []),
      ...events.map((e) =>
        h('button', { type: 'button', class: 'log-entry', onclick: () => {
          this.closeDrawer();
          this.selectStar(e.star);
          this.map.focus(e.star);
        } }, eventText(s, e)),
      ),
      ...(reports.length ? [h('h3', {}, `Kämpfe in Runde ${reports[0].round}`)] : []),
      ...reports.map((r) => {
        const winner = r.winner === null ? null : s.players[r.winner];
        return h(
          'button',
          { type: 'button', class: 'log-entry', onclick: () => {
            this.closeDrawer();
            this.selectStar(r.star);
            this.map.focus(r.star);
          } },
          `Stern ${hex(r.star)}: `,
          winner ? h('span', { style: { color: cssColor(winner.color) } }, winner.name) : 'niemand',
          winner ? ' hält den Stern' : ' (alle Flotten vernichtet)',
          r.retreated.length ? ` · Rückzug: ${r.retreated.map((p) => s.players[p].name).join(', ')}` : '',
        );
      }),
    );
    // Neue Meldungen: Punkt am Menüknopf, solange das Menü zu ist.
    const text = this.log.textContent ?? '';
    const fresh = text !== '' && text !== this.seenLog && !this.sidebar.classList.contains('open');
    this.menuButton.classList.toggle('badge', fresh);
    if (this.sidebar.classList.contains('open')) this.seenLog = text;
  }

  /** Kampfberichte, die der aktuelle Betrachter kennen darf. */
  private isRelevant(r: CombatReport): boolean {
    if (this.viewer === null) return true;
    return r.participants.includes(this.viewer) && !r.unaware.includes(this.viewer);
  }

  // --- Spielablauf ------------------------------------------------------------------------------

  private async newGame(restart = false): Promise<void> {
    if (restart && !this.state) return;
    if (
      this.state &&
      this.state.phase !== 'gameOver' &&
      !(await confirmDialog(
        restart ? 'Neustart' : 'Neues Spiel',
        `Das laufende Spiel bleibt unter „${this.archiveName()}" in den Spielständen und kann dort später weitergespielt werden. Fortfahren?`,
      ))
    )
      return;
    const result = await newGameDialog(this.store.loadConfig(), restart ? this.state! : undefined);
    if (!result) return;
    if (this.state && this.state.phase !== 'gameOver') {
      try {
        this.store.save(this.archiveName(), this.state);
      } catch {
        // localStorage voll: das neue Spiel startet trotzdem.
      }
    }
    const state = createGame(result.settings, result.setups, result.visibility, DEFAULT_NAME);
    if (result.saveAsDefault) this.store.saveConfig(configFrom(result, state.players));
    await this.loadGame(state);
  }

  private async loadGame(state: GameState): Promise<void> {
    this.state = state;
    this.spectating = false;
    this.cameras.clear();
    // Beim Fortsetzen aus Sicht des Menschen am Zug, damit die Karte eines anderen nicht kurz aufblitzt.
    const current = choosingPlayer(state) ?? currentPlayer(state);
    this.viewer =
      current && !current.isComputer ? current.id : (state.players.find((p) => !p.isComputer && p.alive)?.id ?? null);
    this.selectStar(null);
    if (state.round === 0 && state.phase === 'planning') startRound(state, planMoves);
    // Sofort sichern, damit „Automatisch" immer das zuletzt geöffnete Spiel ist.
    this.autosave();
    this.refreshMap(true);
    if (this.viewer !== null && state.visibility !== 'visible') this.focusOwn(this.viewer);
    this.renderLog();
    await this.advance();
  }

  private humansAlive(): PlayerId[] {
    return this.state?.players.filter((p) => p.alive && !p.isComputer).map((p) => p.id) ?? [];
  }

  /** Lässt Computer ziehen und löst Runden auf, bis ein Mensch am Zug ist. */
  private async advance(): Promise<void> {
    const s = this.state;
    if (!s || this.busy) return;
    this.busy = true;
    this.updateCaption();
    try {
      for (;;) {
        if (s !== this.state) return;
        if (s.phase === 'gameOver') {
          this.busy = false;
          this.refreshMap();
          this.renderLog();
          await this.gameOver();
          return;
        }
        if (s.phase === 'choosingHome') {
          const chooser = choosingPlayer(s)!;
          if (this.humansAlive().length > 1 && this.viewer !== chooser.id) await this.showHandover(chooser.id);
          this.switchViewer(chooser.id);
          this.busy = false;
          this.selectStar(chooser.homeStar);
          this.refreshMap(true);
          return;
        }
        if (s.phase === 'planning') {
          const p = currentPlayer(s)!;
          if (p.isComputer) {
            endTurn(s, planMoves);
            continue;
          }
          // Ein Mensch ist am Zug.
          this.spectating = false;
          const handover = this.humansAlive().length > 1 && this.viewer !== p.id;
          if (handover) await this.showHandover(p.id);
          const restore = this.switchViewer(p.id);
          this.busy = false;
          this.selectStar(null);
          this.refreshMap();
          restore();
          this.renderLog();
          if (handover) this.autosave();
          return;
        }
        // Auflösung
        await resolveRound(s, combatDecider((ctx) => this.askHuman(ctx)), planMoves);
        if (s === this.state) this.autosave();
        if (this.humansAlive().length === 0 && (s.phase as string) !== 'gameOver') {
          // Nur noch Computer: zuschauen, Runde für Runde, bis „Pause" gedrückt wird.
          this.viewer = null;
          this.refreshMap();
          this.renderLog();
          if (!this.spectating) return;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    } finally {
      this.busy = false;
      this.updateCaption();
    }
  }

  private async askHuman(ctx: Parameters<typeof combatDialog>[0]) {
    // Ohne möglichen Rückzug gibt es nichts zu entscheiden (Weiter = Alles oder nichts): ohne Rückfrage weiter.
    if (!ctx.canRetreat) return 'continue' as const;
    // Verdeckte Karte im Hotseat: erst übergeben, damit niemand die Karte des anderen sieht.
    if (this.humansAlive().length > 1 && ctx.state.visibility !== 'visible' && this.viewer !== ctx.self.player) {
      await this.showHandover(ctx.self.player);
    }
    this.viewer = ctx.self.player;
    this.map.setState(ctx.state, this.viewer);
    this.map.focus(ctx.star);
    this.map.select(ctx.star);
    return combatDialog(ctx);
  }

  private async go(): Promise<void> {
    const s = this.state;
    if (!s) return;
    if (this.humansAlive().length === 0 && s.phase !== 'gameOver') {
      if (this.busy) {
        this.spectating = false;
      } else {
        this.spectating = true;
        await this.advance();
      }
      this.updateCaption();
      return;
    }
    if (this.busy) return;
    if (s.phase === 'choosingHome') {
      finishHomeChoice(s);
      if ((s.phase as string) === 'planning') startRound(s, planMoves);
      this.autosave();
      await this.advance();
      return;
    }
    if (s.phase !== 'planning') return;
    if (!(await this.confirmEndTurn())) return;
    endTurn(s, planMoves);
    this.autosave();
    await this.advance();
  }

  /**
   * Hotseat-Übergabe: Vollbild in der Farbe des nächsten Spielers. Die Karte bleibt verdeckt, bis er
   * bestätigt; offene Blätter, Menüs und Blasen des Vorgängers werden geschlossen.
   */
  private showHandover(player: PlayerId): Promise<void> {
    const p = this.state!.players[player];
    if (this.viewer !== null) this.cameras.set(this.viewer, this.map.getCamera());
    this.closeDrawer();
    this.map.hideBubble();
    this.selectStar(null);
    const color = cssColor(p.color);
    return new Promise((resolve) => {
      this.handover.replaceChildren(
        h(
          'div',
          { class: 'handover-box' },
          h('p', {}, 'Gerät weitergeben. Am Zug ist'),
          h('h1', { style: { color } }, p.name),
          h('button', { type: 'button', class: 'primary handover-go', style: { borderColor: color, background: color }, onclick: () => {
            this.handover.classList.add('hidden');
            resolve();
          } }, `Ich bin ${p.name} – weiter`),
        ),
      );
      this.handover.style.setProperty('--player', color);
      this.handover.classList.remove('hidden');
    });
  }

  /** Wechselt die Sicht zu einem Spieler. Liefert eine Funktion, die nach dem Neuzeichnen dessen Kartenausschnitt herstellt. */
  private switchViewer(player: PlayerId): () => void {
    const previous = this.viewer;
    if (previous !== null && previous !== player) this.cameras.set(previous, this.map.getCamera());
    this.viewer = player;
    if (previous === player) return () => {};
    // Auf verdeckter Karte wäre das eigene Reich bei ganzer Kartenansicht nur ein Punkt in der Ecke.
    if (this.humansAlive().length < 2) return () => {
      if (this.state?.visibility !== 'visible') this.focusOwn(player);
    };
    const saved = this.cameras.get(player);
    return () => {
      if (saved) this.map.setCamera(saved);
      else this.focusOwn(player);
    };
  }

  /** „Los!"-Nachfrage im Hotseat-Spiel (abschaltbar in den Optionen). */
  private async confirmEndTurn(): Promise<boolean> {
    const s = this.state!;
    const p = currentPlayer(s);
    if (!p || p.isComputer || !this.prefs.confirmGo || this.humansAlive().length < 2) return true;
    let free = 0;
    let stars = 0;
    for (const star of s.stars) {
      if (star.owner !== p.id) continue;
      const rest = availableShips(star) - orderedShips(star);
      if (rest > 0) {
        free += rest;
        stars++;
      }
    }
    const note = free > 0 ? ` An ${stars} ${stars === 1 ? 'Stern bleiben' : 'Sternen bleiben'} ${free} Schiffe ohne Marschbefehl.` : '';
    return confirmDialog('Zug beenden?', `Zug von ${p.name} beenden?${note}`, 'Zug beenden', 'Weiter planen');
  }

  private async gameOver(): Promise<void> {
    const s = this.state!;
    const w = s.winner === null ? null : s.players[s.winner];
    const choice = await openModal(
      'Spielende',
      h('p', {}, w ? h('span', {}, h('strong', { style: { color: cssColor(w.color) } }, w.name), ` hat in Runde ${s.round} die Galaxis erobert.`) : 'Niemand hat überlebt.'),
      [{ label: 'Neues Spiel', primary: true }, { label: 'Karte ansehen' }],
    );
    this.viewer = null;
    this.refreshMap();
    if (choice === 0) await this.newGame();
  }

  // --- Knöpfe ----------------------------------------------------------------------------------

  private async saves(): Promise<void> {
    const loaded = await saveLoadDialog(this.store, this.state);
    if (loaded) await this.loadGame(loaded);
  }

  private async options(): Promise<void> {
    const s = this.state;
    if (!s) return;
    const changed = await optionsDialog(s, this.viewer ?? 0, this.prefs);
    if (!changed) return;
    savePrefs(this.prefs);
    // Wer jetzt Computer ist, zieht sofort selbst.
    this.refreshMap();
    if (!this.busy && currentPlayer(s)?.isComputer) await this.advance();

  }

  /** Zentriert die Karte auf den Heimatstern (oder, falls verloren, auf irgendeinen eigenen Stern). */
  private focusOwn(player: PlayerId): void {
    const s = this.state!;
    const homeStar = s.stars.find((x) => x.id === s.players[player].homeStar);
    const target = homeStar?.owner === player ? homeStar : s.stars.find((x) => x.owner === player);
    if (target) this.map.focus(target.id, 2);
  }

  private home(): void {
    const s = this.state;
    if (!s || this.viewer === null) return;
    const p = s.players[this.viewer];
    this.selectStar(p.homeStar);
    this.map.focus(p.homeStar);
  }

  private async clearLinks(): Promise<void> {
    const p = this.editor();
    if (p === null) return;
    if (!(await confirmDialog('Routen zurücksetzen', 'Die Flottenroute aller deiner Sterne auf ANY setzen?'))) return;
    clearLinks(this.state!, p);
    this.refreshMap();
  }

  private chooseHome(id: number): void {
    const s = this.state;
    const chooser = s && choosingPlayer(s);
    if (!s || !chooser) return;
    try {
      const rng = new Rng(s.rng);
      chooseHomeStar(s, chooser.id, id, rng);
      s.rng = rng.state;
    } catch (e) {
      void showError(e);
      return;
    }
    this.selectStar(id);
    this.refreshMap();
  }

  private async surrender(): Promise<void> {
    const p = this.editor();
    if (p === null) return;
    const name = this.state!.players[p].name;
    if (!(await confirmDialog('Aufgeben', `${name} gibt auf. Ab sofort spielt der Computer dieses Reich weiter. Sicher?`))) return;
    surrender(this.state!, p, planMoves);
    this.autosave();
    await this.advance();
  }

  /** Name, unter dem ein laufendes Spiel aufbewahrt wird, wenn ein neues beginnt. */
  private archiveName(): string {
    const s = this.state!;
    if (s.name === DEFAULT_NAME || s.name === AUTOSAVE) s.name = `Spiel vom ${new Date().toLocaleString()}`;
    return s.name;
  }

  /**
   * Speichern beim Verlassen der Seite (auch App-Wechsel). Nicht während einer Auflösung: der letzte Stand
   * davor enthält noch alle Befehle der Runde.
   */
  private saveOnLeave(): void {
    if (!(this.busy && this.state?.phase === 'resolving')) this.autosave();
  }

  /** Automatischer Spielstand nach jeder Runde und jedem Zug, damit nichts verloren geht. */
  private autosave(): void {
    if (!this.state) return;
    try {
      this.store.save(AUTOSAVE, this.state, false);
      // Ein Spiel mit eigenem Namen hält auch seinen benannten Spielstand aktuell.
      if (this.state.name !== DEFAULT_NAME && this.state.name !== AUTOSAVE) this.store.save(this.state.name, this.state, false);
    } catch (e) {
      // localStorage voll oder gesperrt: Spiel läuft trotzdem weiter, aber einmal Bescheid sagen.
      if (!this.quotaWarned && (isQuotaError(e) || String((e as Error).message).startsWith('Speicher voll'))) {
        this.quotaWarned = true;
        void alertDialog('Automatisches Speichern fehlgeschlagen', 'Der Browser-Speicher ist voll. Bitte unter „Spielstände" alte Spielstände löschen oder dieses Spiel als Datei exportieren.');
      }
    }
  }

  private async resetGarrisons(): Promise<void> {
    const p = this.editor();
    if (p === null) return;
    if (!(await confirmDialog('Garnisonen zurücksetzen', 'Garnison, Garnison++, Auto-Garnison und Flottenminimum aller deiner Sterne zurücksetzen?'))) return;
    resetGarrisons(this.state!, p);
    this.refreshMap();
  }
}

function eventText(state: GameState, e: GameEvent): string {
  const name = (p: PlayerId | undefined) => (p === undefined ? '' : state.players[p].name);
  switch (e.kind) {
    case 'mutiny':
      return `Meuterei an Stern ${hex(e.star)}: ${name(e.players[0])} verliert ${e.ships} Schiffe.`;
    case 'nova':
      return `Nova bei Stern ${hex(e.star)}: Der Stern ist ausgebrannt${e.ships ? `, ${e.ships} Schiffe verloren` : ''}.`;
    case 'defection':
      return `Überläufer: Stern ${hex(e.star)} wechselt von ${name(e.players[0])} zu ${name(e.players[1])}.`;
  }
}

export async function showError(e: unknown): Promise<void> {
  await alertDialog('Fehler', String((e as Error)?.message ?? e));
}
