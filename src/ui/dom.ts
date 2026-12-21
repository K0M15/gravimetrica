type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown>;

/**
 * Kleiner DOM-Baukasten. Texte werden immer als Textknoten eingefügt (nie als HTML),
 * damit Spielernamen und Spielstandnamen nichts einschleusen können.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      el.className = String(v);
    } else if (k === 'style' && typeof v === 'object') {
      Object.assign(el.style, v);
    } else if (k in el && typeof v !== 'string') {
      (el as unknown as Record<string, unknown>)[k] = v;
    } else if (v === true) {
      el.setAttribute(k, '');
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

export function hex(id: number): string {
  return id.toString(16);
}

/**
 * Zahleneingabe mit Plus/Minus-Knöpfen (Ersatz für das Tastenfeld des Originals).
 * Für Touch: ± gedrückt halten zählt immer schneller, waagerechtes Wischen über die Zahl ändert den Wert,
 * Antippen der Zahl öffnet die Zahlentastatur.
 */
export function numberField(
  value: number,
  min: number,
  max: number,
  onChange: (v: number) => void,
): { el: HTMLElement; set: (v: number) => void; get: () => number } {
  const input = h('input', { type: 'number', min, max, value: String(value), class: 'num', inputMode: 'numeric' });
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(Number.isFinite(v) ? v : min)));
  const set = (v: number) => {
    input.value = String(clamp(v));
  };
  const commit = (v: number) => {
    set(v);
    onChange(Number(input.value));
  };
  input.addEventListener('change', () => commit(Number(input.value)));
  scrub(input, () => Number(input.value), (v) => commit(v), max - min);
  const el = h(
    'span',
    { class: 'numfield' },
    repeatButton('−', 'Weniger (gedrückt halten: schneller)', (step) => commit(Number(input.value) - step)),
    input,
    repeatButton('+', 'Mehr (gedrückt halten: schneller)', (step) => commit(Number(input.value) + step)),
  );
  return { el, set, get: () => Number(input.value) };
}

/** Knopf, der beim Gedrückthalten wiederholt auslöst: erst Einerschritte, dann 5er, dann 10er. */
export function repeatButton(label: string, title: string, fire: (step: number) => void): HTMLButtonElement {
  const button = h('button', { class: 'pad', type: 'button', title, 'aria-label': title, 'data-repeat': '' }, label);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let repeated = false;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  button.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    repeated = false;
    let count = 0;
    const tick = () => {
      count++;
      repeated = true;
      fire(count > 25 ? 10 : count > 10 ? 5 : 1);
      timer = setTimeout(tick, 90);
    };
    stop();
    timer = setTimeout(tick, 400);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(ev, stop);
  button.addEventListener('contextmenu', (e) => e.preventDefault());
  // Normales Antippen/Klicken (und Enter/Leertaste) = ein Schritt; nach Wiederholung nicht noch einmal.
  button.addEventListener('click', () => {
    if (repeated) {
      repeated = false;
      return;
    }
    fire(1);
  });
  return button;
}

/** Waagerechtes Wischen über ein Zahlenfeld (nur Finger/Stift) ändert den Wert wie ein Drehregler. */
function scrub(input: HTMLInputElement, get: () => number, commit: (v: number) => void, range: number): void {
  const perPx = Math.max(1, Math.ceil(range / 400)) / 8;
  let start: { x: number; y: number; value: number; id: number; active: boolean } | null = null;
  input.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    start = { x: e.clientX, y: e.clientY, value: get(), id: e.pointerId, active: false };
  });
  input.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x;
    if (!start.active) {
      if (Math.abs(e.clientY - start.y) > 10) {
        start = null; // senkrecht: Seite scrollen lassen
        return;
      }
      if (Math.abs(dx) < 10) return;
      start.active = true;
      input.setPointerCapture(e.pointerId);
      input.blur();
    }
    e.preventDefault();
    commit(start.value + Math.round(dx * perPx));
  });
  const end = (e: PointerEvent) => {
    if (start?.active) e.preventDefault();
    start = null;
  };
  input.addEventListener('pointerup', end);
  input.addEventListener('pointercancel', () => (start = null));
}
