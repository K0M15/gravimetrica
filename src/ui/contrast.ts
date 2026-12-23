/** Kontrastberechnung nach WCAG 2 und die Farben der Sternkarte je Kontrastmodus. */

const MAP_BG = 0x05070d;
/** WCAG AAA für normalen Text. */
export const LABEL_CONTRAST = 7;

export interface MapPalette {
  /** Name eines unbesiedelten Sterns. */
  uncolonized: number;
  /** Leuchtpunkt eines unbesiedelten Sterns; dunkler als der Name, damit besiedelte Sterne auffallen. */
  uncolonizedPoint: number;
  unknownOwner: number;
  extra: number;
  link: number;
  wormhole: number;
  /** Anteil der neutralen Linkfarbe bei Links zwischen zwei Sternen desselben Besitzers. */
  ownedLinkBlend: number;
  neighbor: number;
  neighborOpacity: number;
  /** Helligkeit eines Marschbefehls am Startstern (am Ziel: 1). */
  orderStart: number;
  /** Linienbreiten in Pixeln. */
  linkWidth: number;
  neighborWidth: number;
  orderWidth: number;
  starScale: number;
}

export const NORMAL: MapPalette = {
  uncolonized: 0x6b7a99,
  uncolonizedPoint: 0x6b7a99,
  unknownOwner: 0x9aa6bf,
  extra: 0x3c4458,
  link: 0x2c3a5a,
  wormhole: 0x9b4dff,
  ownedLinkBlend: 0.8,
  neighbor: 0x9fdcff,
  neighborOpacity: 0.55,
  orderStart: 0.2,
  linkWidth: 1,
  neighborWidth: 1,
  orderWidth: 1,
  starScale: 1,
};

export const HIGH_CONTRAST: MapPalette = {
  uncolonized: 0xc3cee6,
  uncolonizedPoint: 0x7f8fb0,
  unknownOwner: 0xf0f3fa,
  extra: 0x98a2b8,
  link: 0x8494b8,
  wormhole: 0xc79bff,
  ownedLinkBlend: 0.35,
  neighbor: 0x4fb8ff,
  neighborOpacity: 1,
  orderStart: 0.4,
  linkWidth: 2,
  neighborWidth: 3,
  orderWidth: 4,
  starScale: 1.2,
};

function luminance(color: number): number {
  const lin = (shift: number) => {
    const v = ((color >> shift) & 0xff) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(16) + 0.7152 * lin(8) + 0.0722 * lin(0);
}

/** Kontrastverhältnis zweier Farben (1 bis 21). */
export function contrastRatio(a: number, b: number): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Hellt eine Farbe nur so weit auf, bis sie sich genug vom Kartenhintergrund abhebt; der Farbton bleibt erkennbar. */
export function readableOnMap(color: number, min = LABEL_CONTRAST): number {
  let result = color;
  for (let step = 1; step <= 20 && contrastRatio(result, MAP_BG) < min; step++) {
    const mix = (shift: number) => {
      const v = (color >> shift) & 0xff;
      return Math.round(v + (255 - v) * (step / 20)) << shift;
    };
    result = mix(16) | mix(8) | mix(0);
  }
  return result;
}
