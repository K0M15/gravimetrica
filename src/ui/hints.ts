import { h } from './dom';

/**
 * Tooltips auf Touch-Geräten: `title`-Texte erscheinen dort nie. Langes Drücken auf ein Element mit `title`
 * zeigt den Text deshalb als Blase; der anschließende Klick wird verschluckt, damit nichts ausgelöst wird.
 * Am Desktop bleibt der normale Tooltip.
 */
export function installTouchHints(): void {
  const bubble = h('div', { class: 'hint-bubble hidden', role: 'tooltip' });
  document.body.append(bubble);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  let suppressClick = false;

  const hide = () => bubble.classList.add('hidden');
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    start = null;
  };

  document.addEventListener(
    'pointerdown',
    (e) => {
      hide();
      cancel();
      suppressClick = false;
      if (e.pointerType === 'mouse') return;
      const el = e.target as Element | null;
      if (el?.closest?.('[data-repeat]')) return; // ± zählt beim Halten, keine Blase
      const target = el?.closest?.('[title]') as HTMLElement | null;
      if (!target || target.tagName === 'CANVAS') return;
      const text = target.getAttribute('title');
      if (!text) return;
      start = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => {
        timer = null;
        suppressClick = true;
        bubble.textContent = text;
        bubble.classList.remove('hidden');
        const r = target.getBoundingClientRect();
        const bw = bubble.offsetWidth;
        const bh = bubble.offsetHeight;
        const x = Math.max(6, Math.min(window.innerWidth - bw - 6, r.left + r.width / 2 - bw / 2));
        const y = r.top - bh - 8 >= 6 ? r.top - bh - 8 : r.bottom + 8;
        bubble.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
        navigator.vibrate?.(10);
      }, 500);
    },
    true,
  );
  document.addEventListener(
    'pointermove',
    (e) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
    },
    true,
  );
  document.addEventListener('pointerup', cancel, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener(
    'click',
    (e) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    },
    true,
  );
  document.addEventListener('scroll', hide, true);
}
