export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Höhere Werte bekommen zuerst Platz. */
  priority: number;
}

/** Wählt die Beschriftungen aus, die sich nicht überdecken. Ergebnis: je Eintrag, ob er gezeigt wird. */
export function declutter(boxes: LabelBox[]): boolean[] {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[b].priority - boxes[a].priority || a - b);
  const visible = boxes.map(() => false);
  const placed: LabelBox[] = [];
  for (const i of order) {
    const b = boxes[i];
    const free = placed.every((p) => b.x >= p.x + p.width || p.x >= b.x + b.width || b.y >= p.y + p.height || p.y >= b.y + b.height);
    if (!free) continue;
    visible[i] = true;
    placed.push(b);
  }
  return visible;
}
