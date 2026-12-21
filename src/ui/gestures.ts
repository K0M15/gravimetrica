/**
 * Gestenerkennung für Maus, Stift und Finger, ohne DOM-Abhängigkeit (testbar).
 * Erkennt: Tippen, Doppeltippen, langes Drücken, Ziehen (Verschieben), Zwei-Finger-Zoom und Zwei-Finger-Tippen.
 */

export type PointerKind = 'mouse' | 'touch' | 'pen';

export interface GestureEvents {
  tap(x: number, y: number, kind: PointerKind): void;
  doubleTap(x: number, y: number, kind: PointerKind): void;
  longPress(x: number, y: number, kind: PointerKind): void;
  /** Verschiebung in Bildschirmpixeln seit dem letzten Aufruf. */
  pan(dx: number, dy: number): void;
  /** Ende eines Ziehens; Geschwindigkeit in Pixel pro Millisekunde (für Ausrollen). */
  panEnd(vx: number, vy: number): void;
  /** Zoomfaktor seit dem letzten Aufruf um den Mittelpunkt (cx, cy), dazu Verschiebung des Mittelpunkts. */
  pinch(factor: number, cx: number, cy: number, dx: number, dy: number): void;
  twoFingerTap(): void;
  /** Jeder neue Kontakt (z. B. um Info-Blasen zu schließen). */
  down?(x: number, y: number, kind: PointerKind): void;
}

export interface Scheduler {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const defaultScheduler: Scheduler = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export const GESTURE = {
  /** Ab dieser Bewegung (px) ist es kein Tippen mehr. */
  tapSlop: { mouse: 4, touch: 10, pen: 6 } as Record<PointerKind, number>,
  longPressMs: 450,
  doubleTapMs: 320,
  doubleTapDist: 28,
  twoFingerTapMs: 300,
};

interface Contact {
  x: number;
  y: number;
  startX: number;
  startY: number;
  kind: PointerKind;
}

export class GestureTracker {
  private readonly contacts = new Map<number, Contact>();
  private moved = false;
  private multi = false;
  private multiStart = 0;
  private longTimer: unknown = null;
  private longFired = false;
  private lastTap: { x: number; y: number; t: number } | null = null;
  private velocity = { vx: 0, vy: 0, t: 0 };

  constructor(
    private readonly events: GestureEvents,
    private readonly scheduler: Scheduler = defaultScheduler,
  ) {}

  get active(): number {
    return this.contacts.size;
  }

  down(id: number, x: number, y: number, kind: PointerKind, now: number): void {
    this.events.down?.(x, y, kind);
    this.contacts.set(id, { x, y, startX: x, startY: y, kind });
    if (this.contacts.size === 1) {
      this.moved = false;
      this.multi = false;
      this.longFired = false;
      this.velocity = { vx: 0, vy: 0, t: now };
      this.cancelLong();
      if (kind !== 'mouse') this.longTimer = this.scheduler.set(() => {
        this.longTimer = null;
        if (this.moved || this.multi || this.contacts.size !== 1) return;
        this.longFired = true;
        this.events.longPress(x, y, kind);
      }, GESTURE.longPressMs);
    } else if (this.contacts.size === 2) {
      this.multi = true;
      this.multiStart = now;
      this.cancelLong();
    }
  }

  move(id: number, x: number, y: number, now: number): void {
    const c = this.contacts.get(id);
    if (!c) return;
    if (this.contacts.size >= 2) {
      const [a, b] = [...this.contacts.values()];
      const before = pair(a, b);
      c.x = x;
      c.y = y;
      const after = pair(a, b);
      if (Math.hypot(c.x - c.startX, c.y - c.startY) > GESTURE.tapSlop.touch) this.moved = true;
      if (before.dist > 0 && after.dist > 0) {
        this.events.pinch(after.dist / before.dist, after.cx, after.cy, after.cx - before.cx, after.cy - before.cy);
      }
      return;
    }
    const dx = x - c.x;
    const dy = y - c.y;
    if (!this.moved) {
      if (Math.hypot(x - c.startX, y - c.startY) < GESTURE.tapSlop[c.kind]) return;
      this.moved = true;
      this.cancelLong();
      // Erste Bewegung ab dem Startpunkt, damit nichts „springt".
      c.x = c.startX;
      c.y = c.startY;
      this.move(id, x, y, now);
      return;
    }
    if (this.multi || this.longFired) {
      c.x = x;
      c.y = y;
      return;
    }
    c.x = x;
    c.y = y;
    const dt = Math.max(1, now - this.velocity.t);
    // Geglättete Geschwindigkeit für das Ausrollen.
    this.velocity = { vx: 0.7 * (dx / dt) + 0.3 * this.velocity.vx, vy: 0.7 * (dy / dt) + 0.3 * this.velocity.vy, t: now };
    this.events.pan(dx, dy);
  }

  up(id: number, now: number, cancelled = false): void {
    const c = this.contacts.get(id);
    if (!c) return;
    this.contacts.delete(id);
    if (this.contacts.size > 0) return;
    this.cancelLong();
    if (cancelled) return;
    if (this.multi) {
      if (!this.moved && now - this.multiStart < GESTURE.twoFingerTapMs) this.events.twoFingerTap();
      return;
    }
    if (this.longFired) return;
    if (this.moved) {
      const idle = now - this.velocity.t;
      this.events.panEnd(idle > 80 ? 0 : this.velocity.vx, idle > 80 ? 0 : this.velocity.vy);
      return;
    }
    const last = this.lastTap;
    if (last && now - last.t < GESTURE.doubleTapMs && Math.hypot(c.x - last.x, c.y - last.y) < GESTURE.doubleTapDist) {
      this.lastTap = null;
      this.events.doubleTap(c.startX, c.startY, c.kind);
      return;
    }
    this.lastTap = { x: c.startX, y: c.startY, t: now };
    this.events.tap(c.startX, c.startY, c.kind);
  }

  private cancelLong(): void {
    if (this.longTimer !== null) this.scheduler.clear(this.longTimer);
    this.longTimer = null;
  }
}

function pair(a: Contact, b: Contact): { dist: number; cx: number; cy: number } {
  return { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
}
