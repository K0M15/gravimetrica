/**
 * Zurück-Taste (Android) bzw. Zurück-Wischen schließt das oberste offene Element (Dialog, Sternblatt, Menü)
 * statt die Seite zu verlassen. Dafür liegt genau ein zusätzlicher Verlaufseintrag auf dem Verlauf,
 * solange etwas offen ist.
 */

interface Entry {
  /** Rückgabe false: Element bleibt offen (z. B. Kampfdialog). */
  close: () => boolean | void;
}

const stack: Entry[] = [];
let armed = false;
let ignorePops = 0;
let installed = false;

function install(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--;
      return;
    }
    armed = false;
    const top = stack[stack.length - 1];
    if (top) {
      const result = top.close();
      if (result === false) {
        arm();
        return;
      }
      // close() ruft normalerweise das zurückgegebene release auf; falls nicht, hier entfernen.
      const i = stack.indexOf(top);
      if (i >= 0) stack.splice(i, 1);
    }
    if (stack.length > 0) arm();
  });
}

function arm(): void {
  if (armed) return;
  armed = true;
  history.pushState({ gravimetricaBack: true }, '');
}

/** Meldet ein offenes Element an. Die zurückgegebene Funktion beim Schließen über die Oberfläche aufrufen. */
export function pushBack(close: () => boolean | void): () => void {
  install();
  const entry: Entry = { close };
  stack.push(entry);
  arm();
  return () => {
    const i = stack.indexOf(entry);
    if (i < 0) return;
    stack.splice(i, 1);
    // Kurz warten: Öffnet sich gleich danach etwas Neues (Menüeintrag → Dialog), bleibt der Eintrag einfach stehen.
    setTimeout(() => {
      if (stack.length === 0 && armed) {
        armed = false;
        ignorePops++;
        history.back();
      }
    }, 0);
  };
}
