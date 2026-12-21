/** Geräteerkennung und Layout-Stufen (Desktop, Tablet, Smartphone). */

export type LayoutMode = 'desktop' | 'tablet' | 'phone';

/** Reine Entscheidung, damit sie testbar ist: Hochformat bis 1100 px = Smartphone-Layout, Querformat bis 1100 px = Tablet. */
export function layoutFor(width: number, height: number): LayoutMode {
  if (width > 1100) return 'desktop';
  return height > width ? 'phone' : 'tablet';
}

const coarseQuery = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
const anyCoarseQuery = typeof matchMedia === 'function' ? matchMedia('(any-pointer: coarse)') : null;

/** Hauptzeiger ist ein Finger. */
export function isCoarse(): boolean {
  return !!coarseQuery?.matches;
}

/** Gerät hat (auch) einen Touchscreen. */
export function hasTouch(): boolean {
  return !!anyCoarseQuery?.matches || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
}

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Läuft als installierte App (Home-Bildschirm)? */
export function isStandalone(): boolean {
  return (
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
    (typeof navigator !== 'undefined' && (navigator as Navigator & { standalone?: boolean }).standalone === true)
  );
}

let mode: LayoutMode = 'desktop';
const listeners: ((m: LayoutMode) => void)[] = [];

export function layoutMode(): LayoutMode {
  return mode;
}

export function onLayoutChange(fn: (m: LayoutMode) => void): void {
  listeners.push(fn);
}

/** Setzt `layout-…` und `pointer-coarse` am <html>-Element und hält sie bei Drehung/Größenänderung aktuell. */
export function initLayout(): void {
  const root = document.documentElement;
  const update = () => {
    const next = layoutFor(window.innerWidth, window.innerHeight);
    root.classList.toggle('pointer-coarse', isCoarse());
    if (next === mode && root.classList.contains(`layout-${mode}`)) return;
    root.classList.remove('layout-desktop', 'layout-tablet', 'layout-phone');
    root.classList.add(`layout-${next}`);
    mode = next;
    for (const fn of listeners) fn(mode);
  };
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  coarseQuery?.addEventListener?.('change', update);
  update();
}
