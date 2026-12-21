import { pushBack } from './back';
import { layoutMode, onLayoutChange } from './device';
import { h } from './dom';

export type SheetLevel = 'peek' | 'half' | 'full';

/**
 * Macht aus dem Sternpanel auf dem Smartphone ein Blatt von unten (eingeklappt, halb, voll) und
 * auf Tablet/Querformat ein Seitenblatt von rechts. Am Desktop bleibt es die normale Seitenleiste.
 * Ziehen am Griff ändert die Höhe, Wischen nach unten (bzw. rechts) schließt.
 */
export class Sheet {
  readonly handle = h('div', { class: 'sheet-handle', role: 'button', 'aria-label': 'Blatt vergrößern oder verkleinern', tabIndex: 0 }, h('span', {}));
  private level: SheetLevel = 'half';
  private open = false;
  private release: (() => void) | null = null;

  constructor(
    private readonly el: HTMLElement,
    private readonly onClose: () => void,
  ) {
    el.classList.add('sheet');
    el.prepend(this.handle);
    this.bindDrag();
    this.handle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.cycle();
      }
    });
    onLayoutChange(() => this.apply());
    // Tatsächliche Höhe fürs CSS: „Los!" schwebt direkt über dem Blatt, egal wie viel Inhalt es hat.
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => document.documentElement.style.setProperty('--sheet-h', `${el.offsetHeight}px`)).observe(el);
    }
  }

  /** Blatt zeigen; `level` nur, wenn es neu geöffnet wird oder ausdrücklich gewünscht. */
  show(level?: SheetLevel): void {
    if (level) this.level = level;
    if (!this.open) {
      this.open = true;
      // Zurück-Taste schließt das Blatt (nicht am Desktop, dort bleibt „Zurück" beim Browser).
      if (layoutMode() !== 'desktop') this.release = pushBack(() => this.onClose());
    }
    this.apply();
  }

  /** Blatt ist geschlossen worden (Inhalt leer). */
  hidden(): void {
    if (!this.open) return;
    this.open = false;
    document.documentElement.dataset.sheet = '';
    const r = this.release;
    this.release = null;
    r?.();
  }

  setLevel(level: SheetLevel): void {
    this.level = level;
    this.apply();
  }

  get currentLevel(): SheetLevel {
    return this.level;
  }

  private cycle(): void {
    this.setLevel(this.level === 'peek' ? 'half' : this.level === 'half' ? 'full' : 'half');
  }

  private apply(): void {
    this.el.dataset.level = this.level;
    // Für das CSS (z. B. „Los!"-Knopf über dem Blatt).
    document.documentElement.dataset.sheet = this.open ? this.level : '';
    this.el.style.removeProperty('--drag');
    this.el.style.removeProperty('transform');
  }

  private bindDrag(): void {
    let start: { x: number; y: number; h: number; id: number; moved: boolean } | null = null;
    // Gezogen wird am Griff und an der Kopfzeile des Blatts.
    const isGrip = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      if (!el) return false;
      if (el.closest('button, input, select, a, label')) return false;
      return !!el.closest('.sheet-handle, .panel-head');
    };
    this.el.addEventListener('pointerdown', (e) => {
      if (layoutMode() === 'desktop' || !isGrip(e.target)) return;
      start = { x: e.clientX, y: e.clientY, h: this.el.getBoundingClientRect().height, id: e.pointerId, moved: false };
    });
    this.el.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!start.moved) {
        if (Math.hypot(dx, dy) < 8) return;
        start.moved = true;
        this.el.setPointerCapture(e.pointerId);
        this.el.classList.add('dragging');
      }
      if (layoutMode() === 'phone') {
        this.el.style.setProperty('--drag', `${Math.max(40, start.h - dy)}px`);
      } else {
        this.el.style.transform = `translateX(${Math.max(0, dx)}px)`;
      }
    });
    const end = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const s = start;
      start = null;
      this.el.classList.remove('dragging');
      if (!s.moved) {
        if ((e.target as HTMLElement).closest('.sheet-handle')) this.cycle();
        return;
      }
      const dx = e.clientX - s.x;
      const dy = e.clientY - s.y;
      if (layoutMode() !== 'phone') {
        if (dx > 80) this.onClose();
        else this.apply();
        return;
      }
      const height = s.h - dy;
      const vh = window.innerHeight;
      if (height < 70 || (this.level === 'peek' && dy > 30)) {
        this.onClose();
        return;
      }
      const targets: [SheetLevel, number][] = [
        ['peek', 96],
        ['half', vh * 0.5],
        ['full', vh * 0.9],
      ];
      targets.sort((a, b) => Math.abs(a[1] - height) - Math.abs(b[1] - height));
      this.setLevel(targets[0][0]);
    };
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', (e) => {
      if (start?.id === e.pointerId) {
        start = null;
        this.el.classList.remove('dragging');
        this.apply();
      }
    });
  }
}
