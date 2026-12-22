import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { linkKey, starIndex } from '../engine/graph';
import type { GameState, PlayerId, Star, StarId } from '../engine/types';
import { productionOf } from '../engine/game';
import { declutter } from './labels';
import { shiftToNearestStar } from './camera';
import { HIGH_CONTRAST, NORMAL, readableOnMap } from './contrast';
import { cssColor, h, hex } from './dom';
import { GestureTracker, type PointerKind } from './gestures';

const MAX_LABELS = 400;

/** Was ein Spieler von der Karte sehen darf. */
export interface MapView {
  stars: Star[];
  /** Links als [a, b]. */
  links: [Star, Star][];
  /** Ist Besitzer und Schiffszahl dieses Sterns sichtbar? */
  ownerVisible: (s: Star) => boolean;
}

/** Berechnet die Sicht eines Spielers je nach Sichtbarkeitsoption (oder alles, wenn `viewer` null ist). */
export function computeView(state: GameState, viewer: PlayerId | null): MapView {
  const index = starIndex(state.stars);
  const all = (): MapView => {
    const links: [Star, Star][] = [];
    for (const s of state.stars) for (const n of s.links) if (n > s.id) links.push([s, index.get(n)!]);
    return { stars: state.stars, links, ownerVisible: () => true };
  };
  if (viewer === null || state.visibility === 'visible') return all();

  const p = state.players[viewer];
  const adjacentToOwn = new Set<StarId>();
  for (const s of state.stars) {
    if (s.owner !== viewer) continue;
    adjacentToOwn.add(s.id);
    for (const n of s.links) adjacentToOwn.add(n);
  }
  const known = new Set(p.knownStars);
  const knownLinks = new Set(p.knownLinks);
  let stars: Star[];
  switch (state.visibility) {
    case 'hidden':
      stars = state.stars.filter((s) => known.has(s.id));
      break;
    case 'extraHiddenLinks':
      stars = state.stars;
      break;
    default:
      stars = state.stars.filter((s) => !s.extra);
  }
  const links: [Star, Star][] = [];
  for (const key of knownLinks) {
    const [a, b] = key.split('-').map(Number);
    links.push([index.get(a)!, index.get(b)!]);
  }
  return { stars, links, ownerVisible: (s) => adjacentToOwn.has(s.id) };
}

const vertexShader = /* glsl */ `
  attribute float size;
  attribute vec3 color;
  varying vec3 vColor;
  uniform float uScale;
  void main() {
    vColor = color;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * uScale;
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = smoothstep(0.22, 0.08, d);
    float glow = smoothstep(0.5, 0.1, d) * 0.55;
    gl_FragColor = vec4(vColor * (core + glow) + vec3(core * 0.35), max(core, glow));
  }
`;

type Lines = THREE.LineSegments | LineSegments2;

interface LineStyle {
  /** Breite in Pixeln. WebGL zeichnet einfache Linien immer 1 px breit, breitere brauchen LineSegments2. */
  width: number;
  color?: number;
  opacity?: number;
  blending?: THREE.Blending;
}

/** Linienstücke aus Punktpaaren, entweder mit einer Farbe je Punkt oder mit `style.color`. */
function makeLines(pos: ArrayLike<number>, col: ArrayLike<number> | null, style: LineStyle): Lines {
  const { width, color = 0xffffff, opacity = 1, blending = THREE.NormalBlending } = style;
  const params = { color, vertexColors: col !== null, opacity, blending, transparent: opacity < 1 || blending !== THREE.NormalBlending };
  if (width > 1 && pos.length > 0) {
    const geo = new LineSegmentsGeometry().setPositions(Float32Array.from(pos));
    if (col) geo.setColors(Float32Array.from(col));
    return new LineSegments2(geo, new LineMaterial({ ...params, linewidth: width }));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (col) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial(params));
}

export interface StarMapEvents {
  onStarClick: (id: StarId, kind: PointerKind) => void;
  /** Mit dem Finger auf eine leere Stelle getippt. */
  onEmptyTap?: () => void;
  /** Wie viele Pixel der Karte rechts und unten von Blättern verdeckt sind (Zentrieren im sichtbaren Teil). */
  obscured?: () => { right: number; bottom: number };
}

export interface CameraView {
  x: number;
  y: number;
  zoom: number;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 40;

/** Sternkarte mit Three.js: orthografische Kamera, Sterne als leuchtende Punkte, Links als Linien. */
export class StarMap {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  private readonly labels: HTMLDivElement;
  private readonly labelPool: HTMLDivElement[] = [];
  private starPoints: THREE.Points | null = null;
  private linkLines: Lines | null = null;
  private orderLines: Lines | null = null;
  private readonly selection: THREE.Mesh;
  private readonly starMaterial: THREE.ShaderMaterial;
  private view: MapView = { stars: [], links: [], ownerVisible: () => false };
  private state: GameState | null = null;
  private viewer: PlayerId | null = null;
  private bounds = new THREE.Box2(new THREE.Vector2(0, 0), new THREE.Vector2(1, 1));
  private selected: StarId | null = null;
  private dirty = true;
  private lastPointer: PointerKind = 'mouse';
  private flingFrame = 0;
  private readonly bubble = h('div', { class: 'map-bubble hidden' });
  private neighborLines: Lines | null = null;
  private highContrast = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly events: StarMapEvents,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.setClearColor(0x05070d);
    container.append(this.renderer.domElement);
    this.labels = document.createElement('div');
    this.labels.className = 'labels';
    container.append(this.labels);
    container.append(
      this.bubble,
      h(
        'div',
        { class: 'zoom-buttons' },
        h('button', { type: 'button', title: 'Hineinzoomen', 'aria-label': 'Hineinzoomen', onclick: () => this.zoomBy(1.5) }, '+'),
        h('button', { type: 'button', title: 'Herauszoomen', 'aria-label': 'Herauszoomen', onclick: () => this.zoomBy(1 / 1.5) }, '−'),
        h('button', { type: 'button', title: 'Ganze Karte', 'aria-label': 'Ganze Karte', onclick: () => this.zoomOut() }, '⤢'),
      ),
    );

    this.starMaterial = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: { uScale: { value: 1 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.selection = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1, 40),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }),
    );
    this.selection.visible = false;
    this.selection.position.z = 1;
    this.scene.add(this.selection);

    this.addBackdrop();
    this.bindInput();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      if (this.dirty) this.render();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  /** Zeigt einen Spielstand aus Sicht eines Spielers. `fit` passt die Kamera an die ganze Karte an. */
  setState(state: GameState, viewer: PlayerId | null, fit = false): void {
    const changedGame = this.state?.settings.seed !== state.settings.seed || this.state?.stars.length !== state.stars.length;
    this.state = state;
    this.viewer = viewer;
    this.view = computeView(state, viewer);
    this.rebuild(viewer);
    if (fit || changedGame) this.zoomOut();
    this.dirty = true;
  }

  /** Hoher Kontrast: helle, große Sternnamen und breite, helle Links. */
  setHighContrast(on: boolean): void {
    if (on === this.highContrast) return;
    this.highContrast = on;
    if (this.state) this.rebuild(this.viewer);
    this.dirty = true;
  }

  private get palette() {
    return this.highContrast ? HIGH_CONTRAST : NORMAL;
  }

  /** Spielerfarbe, wie sie auf der Karte gezeigt wird. */
  private playerColor(id: PlayerId): number {
    const color = this.state!.players[id].color;
    return this.highContrast ? readableOnMap(color) : color;
  }

  select(id: StarId | null): void {
    this.selected = id;
    this.updateSelection();
    this.dirty = true;
  }

  /** Zentriert und zoomt auf einen Stern. */
  focus(id: StarId, zoom = 4): void {
    const s = this.state?.stars.find((x) => x.id === id);
    if (!s) return;
    this.camera.zoom = Math.max(this.camera.zoom, zoom);
    this.camera.updateProjectionMatrix();
    // Stern in die Mitte des sichtbaren Teils setzen, nicht hinter das Sternblatt.
    const o = this.events.obscured?.() ?? { right: 0, bottom: 0 };
    const ppu = this.pixelsPerUnit();
    this.camera.position.set(s.x + o.right / 2 / ppu, s.y - o.bottom / 2 / ppu, 5);
    this.dirty = true;
  }

  zoomOut(): void {
    const center = this.bounds.getCenter(new THREE.Vector2());
    this.camera.position.set(center.x, center.y, 5);
    this.camera.zoom = 1;
    this.fitFrustum();
    this.dirty = true;
  }

  // --- Aufbau ----------------------------------------------------------------------------------

  private addBackdrop(): void {
    // Ein paar ferne Hintergrundsterne für Tiefe.
    const n = 1500;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 8000;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 8000;
      pos[i * 3 + 2] = -5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0x334055, size: 1.2, sizeAttenuation: false });
    this.scene.add(new THREE.Points(geo, mat));
  }

  private rebuild(viewer: PlayerId | null): void {
    const state = this.state!;
    const palette = this.palette;
    for (const obj of [this.starPoints, this.linkLines, this.orderLines]) {
      if (!obj) continue;
      this.scene.remove(obj);
      obj.geometry.dispose();
      if (obj !== this.starPoints) (obj.material as THREE.Material).dispose();
    }

    const stars = this.view.stars;
    const pos = new Float32Array(stars.length * 3);
    const col = new Float32Array(stars.length * 3);
    const size = new Float32Array(stars.length);
    const c = new THREE.Color();
    stars.forEach((s, i) => {
      pos.set([s.x, s.y, 0], i * 3);
      c.setHex(s.owner === null && !s.extra ? palette.uncolonizedPoint : this.starColor(s));
      col.set([c.r, c.g, c.b], i * 3);
      size[i] = ((s.homeOf !== null && !s.homeLost ? 20 : 12) + Math.min(6, s.rp * 0.4)) * palette.starScale;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    this.starPoints = new THREE.Points(geo, this.starMaterial);
    this.starPoints.position.z = 0.5;
    this.scene.add(this.starPoints);

    // Links: gleiche Besitzer an beiden Enden färben die Linie leicht ein, Wurmlöcher violett.
    const wormholes = new Set(state.wormholes);
    const lpos = new Float32Array(this.view.links.length * 6);
    const lcol = new Float32Array(this.view.links.length * 6);
    this.view.links.forEach(([a, b], i) => {
      lpos.set([a.x, a.y, 0, b.x, b.y, 0], i * 6);
      if (wormholes.has(linkKey(a.id, b.id))) c.setHex(palette.wormhole);
      else if (a.owner !== null && a.owner === b.owner && this.view.ownerVisible(a) && this.view.ownerVisible(b)) {
        c.setHex(this.playerColor(a.owner)).lerp(new THREE.Color(palette.link), palette.ownedLinkBlend);
      } else c.setHex(palette.link);
      lcol.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6);
    });
    this.linkLines = makeLines(lpos, lcol, { width: palette.linkWidth });
    this.scene.add(this.linkLines);

    // Marschbefehle des aktuellen Spielers: dunkel am Start, hell am Ziel.
    const orders: number[] = [];
    const ocol: number[] = [];
    if (viewer !== null) {
      const index = starIndex(state.stars);
      // Befehle hell (fast weiß) am Ziel, damit sie sich von den eingefärbten eigenen Links abheben.
      const pc = new THREE.Color(this.playerColor(viewer)).lerp(new THREE.Color(0xffffff), 0.6);
      const dim = pc.clone().multiplyScalar(palette.orderStart);
      for (const s of state.stars) {
        if (s.owner !== viewer) continue;
        for (const to of Object.keys(s.orders)) {
          const t = index.get(Number(to))!;
          orders.push(s.x, s.y, 0.2, t.x, t.y, 0.2);
          ocol.push(dim.r, dim.g, dim.b, pc.r, pc.g, pc.b);
        }
      }
    }
    this.orderLines = makeLines(orders, ocol, { width: palette.orderWidth, blending: THREE.AdditiveBlending });
    this.scene.add(this.orderLines);

    const box = new THREE.Box2();
    for (const s of state.stars) box.expandByPoint(new THREE.Vector2(s.x, s.y));
    box.expandByScalar(60);
    this.bounds = box;
    this.updateSelection();
  }

  private starColor(s: Star): number {
    if (s.extra) return this.palette.extra;
    if (s.owner === null) return this.palette.uncolonized;
    if (!this.view.ownerVisible(s)) return this.palette.unknownOwner;
    return this.playerColor(s.owner);
  }

  private updateSelection(): void {
    const s = this.selected === null ? undefined : this.view.stars.find((x) => x.id === this.selected);
    this.selection.visible = !!s;
    if (s) this.selection.position.set(s.x, s.y, 1);

    // Eigener Stern gewählt: Links zu den Nachbarn hervorheben (Ziele für Flotten).
    if (this.neighborLines) {
      this.scene.remove(this.neighborLines);
      this.neighborLines.geometry.dispose();
      (this.neighborLines.material as THREE.Material).dispose();
      this.neighborLines = null;
    }
    if (!s || this.viewer === null || s.owner !== this.viewer) return;
    const pts: number[] = [];
    for (const [a, b] of this.view.links) {
      if (a.id === s.id) pts.push(a.x, a.y, 0.1, b.x, b.y, 0.1);
      else if (b.id === s.id) pts.push(b.x, b.y, 0.1, a.x, a.y, 0.1);
    }
    const { neighbor, neighborOpacity, neighborWidth } = this.palette;
    this.neighborLines = makeLines(pts, null, { width: neighborWidth, color: neighbor, opacity: neighborOpacity });
    this.scene.add(this.neighborLines);
  }


  // --- Darstellung -----------------------------------------------------------------------------

  private resize(): void {
    const w = this.container.clientWidth;
    const hgt = this.container.clientHeight;
    this.renderer.setSize(w, hgt);
    this.fitFrustum();
    this.keepMapVisible();
    this.dirty = true;
  }

  /** Frustum so wählen, dass die ganze Karte bei Zoom 1 hineinpasst. */
  private fitFrustum(): void {
    const w = Math.max(1, this.container.clientWidth);
    const hgt = Math.max(1, this.container.clientHeight);
    const size = this.bounds.getSize(new THREE.Vector2());
    const aspect = w / hgt;
    let halfH = size.y / 2;
    let halfW = halfH * aspect;
    if (halfW < size.x / 2) {
      halfW = size.x / 2;
      halfH = halfW / aspect;
    }
    this.camera.left = -halfW;
    this.camera.right = halfW;
    this.camera.top = halfH;
    this.camera.bottom = -halfH;
    this.camera.updateProjectionMatrix();
  }

  /** Pixel pro Welteinheit. */
  private pixelsPerUnit(): number {
    return (this.container.clientHeight / (this.camera.top - this.camera.bottom)) * this.camera.zoom;
  }

  private render(): void {
    this.dirty = false;
    const ppu = this.pixelsPerUnit();
    this.starMaterial.uniforms.uScale.value = this.renderer.getPixelRatio() * Math.min(1.6, Math.max(0.5, ppu * 2));
    const r = 14 / ppu;
    this.selection.scale.set(r, r, 1);
    this.renderer.render(this.scene, this.camera);
    this.renderLabels(ppu);
  }

  private worldToScreen(x: number, y: number): [number, number] {
    const v = new THREE.Vector3(x, y, 0).project(this.camera);
    return [((v.x + 1) / 2) * this.container.clientWidth, ((1 - v.y) / 2) * this.container.clientHeight];
  }

  /** Stern-ID (hex) und Schiffe in Spielerfarbe, nur wenn genug hineingezoomt ist. */
  private renderLabels(ppu: number): void {
    const w = this.container.clientWidth;
    const hgt = this.container.clientHeight;
    const shown: [Star, number, number][] = [];
    if (ppu > 0.55) {
      for (const s of this.view.stars) {
        const [x, y] = this.worldToScreen(s.x, s.y);
        if (x < -20 || y < -20 || x > w + 20 || y > hgt + 20) continue;
        shown.push([s, x, y]);
        if (shown.length > MAX_LABELS) break;
      }
    }
    while (this.labelPool.length < shown.length) {
      const el = document.createElement('div');
      el.className = 'star-label';
      this.labels.append(el);
      this.labelPool.push(el);
    }
    const text = (s: Star) => (this.view.ownerVisible(s) && s.owner !== null ? `${hex(s.id)} ${s.ships}` : hex(s.id));
    // Die größere Schrift würde sich herausgezoomt überdecken: gewählter Stern zuerst, dann besiedelte, dann der Rest.
    const fits = this.highContrast
      ? declutter(shown.map(([s, x, y]) => ({
          x, y, width: text(s).length * 9 + 6, height: 16, priority: s.id === this.selected ? 2 : s.owner !== null && this.view.ownerVisible(s) ? 1 : 0,
        })))
      : null;
    this.labelPool.forEach((el, i) => {
      const entry = shown[i];
      if (!entry || shown.length > MAX_LABELS || fits?.[i] === false) {
        el.style.display = 'none';
        return;
      }
      const [s, x, y] = entry;
      const label = text(s);
      if (el.textContent !== label) el.textContent = label;
      el.style.color = cssColor(this.starColor(s));
      el.style.display = 'block';
      el.style.transform = `translate(${Math.round(x + 7)}px, ${Math.round(y - 18)}px)`;
    });
  }

  // --- Eingabe ---------------------------------------------------------------------------------

  private screenToWorld(clientX: number, clientY: number): THREE.Vector2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1, 0);
    v.unproject(this.camera);
    return new THREE.Vector2(v.x, v.y);
  }

  /** Sichtbare Sterne im Umkreis des Zeigers, nächster zuerst. Finger bekommen einen größeren Radius. */
  private pickAll(clientX: number, clientY: number, kind: PointerKind): { star: Star; d: number }[] {
    const p = this.screenToWorld(clientX, clientY);
    const maxDist = (kind === 'mouse' ? 40 : 48) / this.pixelsPerUnit();
    const found: { star: Star; d: number }[] = [];
    for (const s of this.view.stars) {
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d < maxDist) found.push({ star: s, d });
    }
    return found.sort((a, b) => a.d - b.d);
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    }, { passive: false });

    const gestures = new GestureTracker({
      down: () => {
        this.stopFling();
        this.hideBubble();
      },
      tap: (x, y, kind) => {
        const candidates = this.pickAll(x, y, kind);
        if (candidates.length === 0) {
          if (kind !== 'mouse') this.events.onEmptyTap?.();
          return;
        }
        // Zwei Sterne fast gleich nah unter dem Finger: lieber nachfragen als raten.
        if (kind !== 'mouse' && candidates.length > 1 && candidates[1].d < candidates[0].d * 1.3 + 0.0001) {
          this.showChooser(candidates.slice(0, 5).map((c) => c.star), x, y, kind);
          return;
        }
        this.events.onStarClick(candidates[0].star.id, kind);
      },
      doubleTap: (x, y) => this.zoomInAt(x, y),
      longPress: (x, y, kind) => {
        const s = this.pickAll(x, y, kind)[0]?.star;
        if (s) this.showInfo(s, x, y);
      },
      pan: (dx, dy) => this.panBy(dx, dy),
      panEnd: (vx, vy) => this.fling(vx, vy),
      pinch: (factor, cx, cy, dx, dy) => {
        this.panBy(dx, dy);
        this.zoomAt(factor, cx, cy);
      },
      twoFingerTap: () => this.zoomOut(),
    });

    // Browser-eigene Gesten auf der Karte abschalten: sonst verschluckt Chrome nach schnellem Wischen den
    // nächsten Tipp (z. B. auf den Menüknopf). Zeigerereignisse kommen trotzdem an.
    for (const type of ['touchstart', 'touchmove'] as const) {
      el.addEventListener(type, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    }

    const kindOf = (e: PointerEvent): PointerKind => (e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse');
    el.addEventListener('pointerdown', (e) => {
      this.lastPointer = kindOf(e);
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      gestures.down(e.pointerId, e.clientX, e.clientY, kindOf(e), e.timeStamp);
    });
    el.addEventListener('pointermove', (e) => gestures.move(e.pointerId, e.clientX, e.clientY, e.timeStamp));
    el.addEventListener('pointerup', (e) => gestures.up(e.pointerId, e.timeStamp));
    el.addEventListener('pointercancel', (e) => gestures.up(e.pointerId, e.timeStamp, true));
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      // Langes Drücken auf Touch löst ebenfalls contextmenu aus: dort nicht die Karte zurücksetzen.
      if (this.lastPointer === 'mouse') this.zoomOut();
    });
  }

  // --- Kamera ----------------------------------------------------------------------------------

  /** Hält immer mindestens einen Stern im sichtbaren (nicht vom Sternblatt verdeckten) Teil der Karte. */
  private keepMapVisible(): void {
    this.shiftIntoView(this.view.stars);
  }

  /** Verschiebt die Karte gerade so weit, dass dieser Stern nicht hinter dem Sternblatt liegt. */
  reveal(id: StarId): void {
    this.shiftIntoView(this.view.stars.filter((s) => s.id === id));
    this.dirty = true;
  }

  private shiftIntoView(stars: Star[]): void {
    if (stars.length === 0) return;
    const ppu = this.pixelsPerUnit();
    const o = this.events.obscured?.() ?? { right: 0, bottom: 0 };
    // Breiter als der schwebende Menüknopf, damit der letzte Stern nicht dahinter liegt.
    const margin = 64 / ppu;
    const halfW = this.container.clientWidth / 2 / ppu;
    const halfH = this.container.clientHeight / 2 / ppu;
    const { x, y } = this.camera.position;
    const { dx, dy } = shiftToNearestStar(
      {
        minX: x - halfW + margin,
        maxX: Math.max(x - halfW + margin, x + halfW - margin - o.right / ppu),
        minY: Math.min(y + halfH - margin, y - halfH + margin + o.bottom / ppu),
        maxY: y + halfH - margin,
      },
      stars,
    );
    this.camera.position.x += dx;
    this.camera.position.y += dy;
  }

  private panBy(dx: number, dy: number): void {
    const ppu = this.pixelsPerUnit();
    this.camera.position.x -= dx / ppu;
    this.camera.position.y += dy / ppu;
    this.keepMapVisible();
    this.dirty = true;
  }

  /** Zoomt um einen Bildschirmpunkt, der dabei unter dem Finger bzw. Mauszeiger bleibt. */
  private zoomAt(factor: number, clientX: number, clientY: number): void {
    const before = this.screenToWorld(clientX, clientY);
    this.camera.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.camera.zoom * factor));
    this.camera.updateProjectionMatrix();
    const after = this.screenToWorld(clientX, clientY);
    this.camera.position.x += before.x - after.x;
    this.camera.position.y += before.y - after.y;
    this.keepMapVisible();
    this.dirty = true;
  }

  private zoomInAt(clientX: number, clientY: number): void {
    const p = this.screenToWorld(clientX, clientY);
    this.camera.position.set(p.x, p.y, 5);
    this.camera.zoom = Math.min(MAX_ZOOM, Math.max(this.camera.zoom * 1.5, 3));
    this.camera.updateProjectionMatrix();
    this.keepMapVisible();
    this.dirty = true;
  }

  /** Zoom-Knopf: um die Mitte des Bildausschnitts. */
  zoomBy(factor: number): void {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
  }

  /** Ausrollen nach schnellem Wischen. */
  private fling(vx: number, vy: number): void {
    this.stopFling();
    if (Math.hypot(vx, vy) < 0.3) return;
    let last = performance.now();
    const step = (t: number) => {
      const dt = Math.min(40, t - last);
      last = t;
      this.panBy(vx * dt, vy * dt);
      const decay = Math.pow(0.995, dt);
      vx *= decay;
      vy *= decay;
      if (Math.hypot(vx, vy) < 0.02) {
        this.flingFrame = 0;
        return;
      }
      this.flingFrame = requestAnimationFrame(step);
    };
    this.flingFrame = requestAnimationFrame(step);
  }

  private stopFling(): void {
    if (this.flingFrame) cancelAnimationFrame(this.flingFrame);
    this.flingFrame = 0;
  }

  /** Kartenausschnitt merken/wiederherstellen (z. B. je Spieler im Hotseat). */
  getCamera(): CameraView {
    return { x: this.camera.position.x, y: this.camera.position.y, zoom: this.camera.zoom };
  }

  setCamera(v: CameraView): void {
    this.stopFling();
    this.camera.position.set(v.x, v.y, 5);
    this.camera.zoom = v.zoom;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  // --- Blasen ----------------------------------------------------------------------------------

  /** Kurzinfo zu einem Stern bei langem Drücken, ohne die Auswahl zu ändern. */
  private showInfo(s: Star, clientX: number, clientY: number): void {
    const state = this.state;
    if (!state) return;
    const visible = this.view.ownerVisible(s);
    const owner = s.owner !== null && visible ? state.players[s.owner] : null;
    const lines: (Node | string)[] = [h('strong', {}, `Stern ${hex(s.id)}`)];
    if (s.extra) lines.push('Unerreichbar, keine Links');
    else if (s.owner === null) lines.push('Unbesiedelt');
    else if (owner) lines.push(h('span', { style: { color: cssColor(this.playerColor(owner.id)) } }, owner.name), `Schiffe: ${s.ships}`, `Produktion: ${productionOf(state, s)}`);
    else lines.push('Besitzer unbekannt');
    if (!s.extra) lines.push(`Links: ${s.links.length}`);
    if (s.homeOf !== null && visible) lines.push(s.homeLost ? 'Ehemaliger Heimatstern' : 'Heimatstern');
    this.showBubble(lines.map((l) => h('div', {}, l)), clientX, clientY);
  }

  private showChooser(stars: Star[], clientX: number, clientY: number, kind: PointerKind): void {
    const buttons = stars.map((s) => {
      const visible = this.view.ownerVisible(s);
      const label = visible && s.owner !== null ? `${hex(s.id)} · ${s.ships}` : hex(s.id);
      return h('button', { type: 'button', style: { color: cssColor(this.starColor(s)) }, onclick: () => {
        this.hideBubble();
        this.events.onStarClick(s.id, kind);
      } }, label);
    });
    this.showBubble([h('div', { class: 'muted small' }, 'Welcher Stern?'), h('div', { class: 'chooser' }, buttons)], clientX, clientY);
  }

  private showBubble(content: Node[], clientX: number, clientY: number): void {
    const rect = this.container.getBoundingClientRect();
    this.bubble.replaceChildren(...content);
    this.bubble.classList.remove('hidden');
    const bw = this.bubble.offsetWidth;
    const bh = this.bubble.offsetHeight;
    const x = Math.max(6, Math.min(rect.width - bw - 6, clientX - rect.left - bw / 2));
    let y = clientY - rect.top - bh - 24;
    if (y < 6) y = clientY - rect.top + 24;
    this.bubble.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.min(y, rect.height - bh - 6))}px)`;
  }

  hideBubble(): void {
    this.bubble.classList.add('hidden');
  }
}
