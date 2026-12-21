import { pushBack } from './back';
import { isCoarse } from './device';
import { h } from './dom';

export interface ModalButton {
  label: string;
  primary?: boolean;
  /** Rückgabe false hält den Dialog offen. */
  action?: () => boolean | void;
}

export interface ModalOptions {
  /**
   * Knopf, den die Zurück-Taste auslöst. Standard: der letzte Knopf (meist „Abbrechen"/„Nein"/„OK").
   * null: Zurück-Taste wirkt nicht (Entscheidung erzwingen, z. B. im Kampf).
   */
  cancel?: number | null;
  /** Farbiger Rahmen, z. B. in der Farbe des entscheidenden Spielers. */
  accent?: string;
}

/** Einfacher modaler Dialog. Schließt mit dem Ergebnis des gedrückten Knopfes. */
export function openModal(
  title: string | Node,
  body: Node,
  buttons: ModalButton[],
  wide = false,
  onOpen?: (close: (result: number) => void) => void,
  options: ModalOptions = {},
): Promise<number> {
  return new Promise((resolve) => {
    let closed = false;
    const close = (i: number) => {
      if (closed) return;
      closed = true;
      release();
      overlay.remove();
      resolve(i);
    };
    const cancel = options.cancel === undefined ? buttons.length - 1 : options.cancel;
    const release = pushBack(() => {
      if (cancel === null) return false;
      const b = buttons[cancel];
      if (b?.action?.() === false) return false;
      close(cancel);
      return true;
    });
    const footer = h(
      'div',
      { class: 'modal-buttons' },
      buttons.map((b, i) =>
        h(
          'button',
          {
            type: 'button',
            class: b.primary ? 'primary' : '',
            onclick: () => {
              if (b.action?.() === false) return;
              close(i);
            },
          },
          b.label,
        ),
      ),
    );
    const overlay = h(
      'div',
      { class: 'overlay' },
      h(
        'div',
        { class: wide ? 'modal wide' : 'modal', role: 'dialog', 'aria-modal': 'true', style: options.accent ? { borderColor: options.accent, boxShadow: `0 0 0 2px ${options.accent}, 0 10px 40px #000` } : undefined },
        h('h2', {}, title),
        h('div', { class: 'modal-body' }, body),
        footer,
      ),
    );
    document.body.append(overlay);
    // Auf Touch keinen Fokus setzen: ein fokussiertes Feld würde sofort die Bildschirmtastatur öffnen.
    if (!isCoarse()) (footer.querySelector('button.primary') as HTMLButtonElement | null)?.focus();
    onOpen?.(close);
  });
}

export async function confirmDialog(title: string, text: string, yes = 'Ja', no = 'Nein'): Promise<boolean> {
  return (await openModal(title, h('p', {}, text), [{ label: yes, primary: true }, { label: no }])) === 0;
}

export async function alertDialog(title: string, text: string | Node): Promise<void> {
  await openModal(title, typeof text === 'string' ? h('p', {}, text) : text, [{ label: 'OK', primary: true }]);
}
