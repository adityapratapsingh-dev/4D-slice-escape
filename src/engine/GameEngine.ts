import * as THREE from 'three';
import type { GameAudio } from './audio';
import { computeSliceMarkers } from './levelGenerator';
import { clampW, type GameStatus, type HudSnapshot, type HyperBlock, type LevelData, type SliceMarker } from './types';

const FIXED_DT = 1 / 120;
const MAX_FRAME = 0.05;
const PLAYER_RADIUS = 0.34;
const GHOST_RANGE = 0.34;
const WALK_SPEED = 6.4;

const SURFACE_VERT = `
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const SURFACE_FRAG = `
uniform vec3 uBase;
uniform vec3 uEdge;
uniform vec3 uAccent;
uniform float uOpacity;
uniform float uGhost;
uniform float uDepth;
uniform float uPulse;

varying vec3 vWorld;
varying vec3 vNormalW;
varying vec3 vViewDir;

void main() {
  vec3 n = normalize(vNormalW);
  float key = max(dot(n, normalize(vec3(0.42, 0.88, 0.32))), 0.0);
  float fill = max(dot(n, normalize(vec3(-0.55, 0.3, -0.62))), 0.0);
  float sky = max(n.y, 0.0);
  vec3 color = uBase * (0.36 + 0.58 * key + 0.16 * fill + 0.12 * sky);

  vec2 cellGrid = abs(fract(vWorld.xz * 0.5) - 0.5);
  float line = smoothstep(0.462, 0.5, max(cellGrid.x, cellGrid.y));
  float up = smoothstep(0.55, 0.95, n.y);
  color = mix(color, uEdge, up * line * 0.2);

  float rim = pow(1.0 - max(dot(n, vViewDir), 0.0), 3.0);
  color += uEdge * rim * (0.16 + 0.5 * uGhost);
  color += uAccent * rim * (0.08 + 0.45 * uPulse);
  color = mix(color, uAccent, uGhost * uDepth * 0.32);

  vec3 srgb = mix(color * 12.92, 1.055 * pow(max(color, vec3(0.0)), vec3(0.41666)) - 0.055, step(vec3(0.0031308), color));
  gl_FragColor = vec4(srgb, uOpacity);
}
`;

export type ThemeName = 'dark' | 'light';

export interface EnginePalette {
  bg: number;
  fog: number;
  floor: number;
  floorEdge: number;
  wall: number;
  wallEdge: number;
  bridge: number;
  bridgeEdge: number;
  shard: number;
  portal: number;
  accent: number;
  signal: number;
  ghost: number;
  drone: number;
  grid: number;
}

export const THEMES: Record<ThemeName, EnginePalette> = {
  dark: {
    bg: 0x121417,
    fog: 0x121417,
    floor: 0x1b2128,
    floorEdge: 0xd7dde3,
    wall: 0x343d47,
    wallEdge: 0xe8eaed,
    bridge: 0x243039,
    bridgeEdge: 0x9fe6dc,
    shard: 0x7fe3d4,
    portal: 0xe8b45a,
    accent: 0x6fd7cb,
    signal: 0xe8b45a,
    ghost: 0x93a1ad,
    drone: 0xe8eaed,
    grid: 0x2c343d,
  },
  light: {
    bg: 0xf4f5f7,
    fog: 0xf4f5f7,
    floor: 0xffffff,
    floorEdge: 0x39424b,
    wall: 0xd6dde5,
    wallEdge: 0x2c343c,
    bridge: 0xe7edf2,
    bridgeEdge: 0x0f766e,
    shard: 0x0f8a80,
    portal: 0xb45309,
    accent: 0x0f766e,
    signal: 0xb45309,
    ghost: 0x6b7885,
    drone: 0x1f2933,
    grid: 0xd2d8df,
  },
};

export type EngineEventType =
  | 'start'
  | 'shard'
  | 'gate'
  | 'victory'
  | 'phase'
  | 'bump'
  | 'rescue'
  | 'step';

export interface EngineEvent {
  type: EngineEventType;
  index?: number;
  value?: number;
}

export interface EngineOptions {
  container: HTMLElement;
  audio?: GameAudio;
  theme?: ThemeName;
  onHud: (snapshot: HudSnapshot) => void;
  onEvent?: (event: EngineEvent) => void;
}

interface SlabView {
  block: HyperBlock;
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  ghost: THREE.Mesh;
  ghostMaterial: THREE.ShaderMaterial;
  edges: THREE.LineSegments;
  edgeMaterial: THREE.LineBasicMaterial;
  center: THREE.Vector3;
  base: THREE.Vector3;
  pulse: number;
}

const damp = (current: number, target: number, lambda: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));

const approach = (current: number, target: number, maxDelta: number): number => {
  if (current < target) return Math.min(target, current + maxDelta);
  return Math.max(target, current - maxDelta);
};

const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export class GameEngine {
  private readonly container: HTMLElement;
  private readonly audio?: GameAudio;
  private readonly onHud: (snapshot: HudSnapshot) => void;
  private readonly onEvent?: (event: EngineEvent) => void;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly levelGroup = new THREE.Group();
  private readonly fxGroup = new THREE.Group();
  private readonly reducedMotion: boolean;

  private palette: EnginePalette;
  private themeName: ThemeName;

  get theme(): ThemeName {
    return this.themeName;
  }

  private level: LevelData | null = null;
  private markers: SliceMarker[] = [];

  private slabs: SlabView[] = [];
  private floors: SlabView[] = [];
  private blockers: SlabView[] = [];
  private shardViews: SlabView[] = [];
  private switchViews: SlabView[] = [];

  private drone!: THREE.Group;
  private droneCore!: THREE.Mesh;
  private droneRing!: THREE.Mesh;
  private droneShadow!: THREE.Mesh;
  private portal = new THREE.Group();
  private portalRingA!: THREE.Mesh;
  private portalRingB!: THREE.Mesh;
  private portalCore!: THREE.Mesh;
  private groundGrid: THREE.GridHelper | null = null;

  private particles!: THREE.Points;
  private particleGeo!: THREE.BufferGeometry;
  private particleMat!: THREE.PointsMaterial;
  private particleDot: THREE.CanvasTexture | null = null;
  private particlePos!: Float32Array;
  private particleColor!: Float32Array;
  private particleVel!: Float32Array;
  private particleLife!: Float32Array;
  private particleMax!: Float32Array;
  private particleCursor = 0;

  private status: GameStatus = 'ready';
  private paused = false;
  private started = false;
  private elapsed = 0;
  private slices = 0;
  private w = 0.5;
  private targetW = 0.5;
  private lastCountedW = 0.5;
  private sliceIdle = 0;
  private input = { x: 0, z: 0 };
  private player = { x: 0, z: 0, vx: 0, vz: 0 };
  private facing = 0;
  private lastSafe = { x: 0, z: 0, w: 0.5 };
  private rescue: { x0: number; z0: number; x1: number; z1: number; t: number } | null = null;
  private collected = new Set<string>();
  private openGates = new Set<string>();
  private hitStop = 0;
  private shake = 0;
  private clockTime = 0;
  private accumulator = 0;
  private raf = 0;
  private lastFrame = 0;
  private lastPhaseSound = 0;
  private lastBumpSound = 0;
  private lastHud = 0;
  private lastHudSnapshot: HudSnapshot | null = null;
  private camLook = new THREE.Vector3();
  private readonly camBase = new THREE.Vector3(0, 22, 18);
  private particleBase!: Float32Array;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private solidState = new Map<string, boolean>();

  constructor(options: EngineOptions) {
    this.container = options.container;
    this.audio = options.audio;
    this.onHud = options.onHud;
    this.onEvent = options.onEvent;
    this.themeName = options.theme ?? 'dark';
    this.palette = THEMES[this.themeName];
    this.reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(this.palette.bg, 1);
    this.renderer.domElement.className = 'slice-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    this.camera.position.set(0, 22, 18);

    this.scene.background = new THREE.Color(this.palette.bg);
    this.scene.fog = new THREE.Fog(this.palette.fog, 34, 78);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x2a323b, 0.55);
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(9, 16, 7);
    this.scene.add(hemi, key, this.levelGroup, this.fxGroup);

    this.buildDrone();
    this.buildParticles();
    this.resize();
    this.bindEvents();
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);

    if (this.audio) {
      this.audio.startHum();
      this.audio.setHumSlice(this.w);
    }
  }

  /** ---------- public API ---------- */

  loadLevel(level: LevelData): void {
    this.disposeLevel();
    this.level = level;
    this.markers = computeSliceMarkers(level);
    this.status = 'ready';
    this.paused = false;
    this.started = false;
    this.elapsed = 0;
    this.slices = 0;
    this.w = 0.5;
    this.targetW = 0.5;
    this.lastCountedW = 0.5;
    this.sliceIdle = 0;
    this.input = { x: 0, z: 0 };
    this.player = { x: level.start.x, z: level.start.z, vx: 0, vz: 0 };
    this.facing = 0;
    this.lastSafe = { x: level.start.x, z: level.start.z, w: 0.5 };
    this.rescue = null;
    this.collected.clear();
    this.openGates.clear();
    this.solidState.clear();
    this.hitStop = 0;
    this.shake = 0;
    this.accumulator = 0;
    this.lastHudSnapshot = null;

    if (this.groundGrid) {
      this.levelGroup.remove(this.groundGrid);
      this.groundGrid.geometry.dispose();
      (this.groundGrid.material as THREE.Material).dispose();
      this.groundGrid = null;
    }

    const span = Math.max(level.cols, level.rows) * level.cellSize;
    const grid = new THREE.GridHelper(span + 6, Math.max(level.cols, level.rows) + 3, this.palette.grid, this.palette.grid);
    const gridMaterial = grid.material as THREE.LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.35;
    grid.position.y = -0.54;
    this.groundGrid = grid;
    this.levelGroup.add(grid);

    level.blocks.forEach((block) => {
      if (block.kind === 'exit') {
        this.buildPortal(block);
        return;
      }
      this.buildSlab(block);
    });

    this.drone.position.set(this.player.x, this.droneHeight(), this.player.z);
    this.camLook.set(this.player.x, 0, this.player.z);
    this.updateCamera(1, true);
    this.pushHud(true);
  }

  resetLevel(): void {
    if (!this.level) return;
    this.loadLevel(this.level);
    this.audio?.setHumSlice(this.w);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.audio?.stopHum();
    } else if (this.audio && this.status !== 'victory') {
      this.audio.startHum();
      this.audio.setHumSlice(this.w);
    }
    this.pushHud(true);
  }

  setTheme(theme: ThemeName): void {
    this.themeName = theme;
    this.palette = THEMES[theme];
    this.scene.background = new THREE.Color(this.palette.bg);
    (this.scene.fog as THREE.Fog).color.setHex(this.palette.fog);
    this.renderer.setClearColor(this.palette.bg, 1);
    if (this.groundGrid) {
      const material = this.groundGrid.material as THREE.LineBasicMaterial;
      material.color.setHex(this.palette.grid);
    }
    this.slabs.forEach((slab) => {
      const key = slab.block.kind;
      const { base, edge } = this.slabColors(key);
      slab.material.uniforms.uBase.value.copy(base);
      slab.material.uniforms.uEdge.value.copy(edge);
      slab.material.uniforms.uAccent.value.setHex(this.palette.signal);
      slab.ghostMaterial.uniforms.uAccent.value.setHex(this.palette.signal);
      slab.ghostMaterial.uniforms.uBase.value.copy(base);
      slab.edgeMaterial.color.setHex(this.palette.ghost);
    });
    const coreMaterial = this.droneCore.material as THREE.MeshStandardMaterial;
    coreMaterial.color.setHex(this.palette.drone);
    coreMaterial.emissive.setHex(this.palette.accent);
    (this.droneRing.material as THREE.MeshStandardMaterial).color.setHex(this.palette.accent);
    (this.droneRing.material as THREE.MeshStandardMaterial).emissive.setHex(this.palette.accent);
  }

  setMoveInput(x: number, z: number): void {
    const magnitude = Math.hypot(x, z);
    if (magnitude > 1) {
      this.input = { x: x / magnitude, z: z / magnitude };
    } else {
      this.input = { x, z };
    }
    if (Math.abs(this.input.x) + Math.abs(this.input.z) > 0.05) this.markStarted();
  }

  setSliceTarget(value: number): void {
    const clamped = clampW(value);
    if (Math.abs(clamped - this.targetW) < 0.0005) return;
    this.targetW = clamped;
    this.sliceIdle = 0;
    this.markStarted();
  }

  nudgeSlice(delta: number): void {
    this.setSliceTarget(this.targetW + delta);
  }

  setSliceImmediate(value: number): void {
    this.setSliceTarget(value);
    this.w = clampW(value);
    this.audio?.setHumSlice(this.w);
  }

  /** Space bar: snap to the nearest band holding an uncollected shard (or geometry). */
  snapToHint(): number {
    if (!this.level) return this.targetW;
    const shardBands = this.shardViews
      .filter((view) => !this.collected.has(view.block.id))
      .map((view) => view.block.wCenter);
    const candidates = shardBands.length > 0 ? shardBands : this.markers.map((marker) => marker.w);
    if (candidates.length === 0) return this.targetW;
    let best = candidates[0];
    let bestDistance = Number.POSITIVE_INFINITY;
    candidates.forEach((candidate) => {
      const distance = Math.abs(candidate - this.targetW);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    });
    this.setSliceTarget(best);
    return best;
  }

  get slice(): number {
    return this.w;
  }

  get sliceTarget(): number {
    return this.targetW;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unbindEvents();
    this.disposeLevel();
    this.fxGroup.remove(this.particles);
    this.particleGeo.dispose();
    this.particleMat.dispose();
    this.particleDot?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  /** ---------- setup ---------- */

  private bindEvents(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('resize', this.resize);
  }

  private unbindEvents(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.resize);
  }

  private resize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  };

  private buildDrone(): void {
    this.drone = new THREE.Group();
    const coreMaterial = new THREE.MeshStandardMaterial({
      color: this.palette.drone,
      roughness: 0.32,
      metalness: 0.35,
      flatShading: true,
      emissive: new THREE.Color(this.palette.accent),
      emissiveIntensity: 0.18,
    });
    this.droneCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 0), coreMaterial);
    this.droneCore.castShadow = false;

    const ringMaterial = new THREE.MeshStandardMaterial({
      color: this.palette.accent,
      emissive: new THREE.Color(this.palette.accent),
      emissiveIntensity: 0.8,
      roughness: 0.4,
      metalness: 0.1,
    });
    this.droneRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.016, 8, 64), ringMaterial);
    this.droneRing.rotation.x = Math.PI / 2;
    this.drone.add(this.droneCore, this.droneRing);

    const dot = this.makeDotTexture();
    const shadowMaterial = new THREE.MeshBasicMaterial({
      map: dot,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      color: 0x000000,
    });
    this.droneShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), shadowMaterial);
    this.droneShadow.rotation.x = -Math.PI / 2;
    this.droneShadow.position.y = 0.02;
    this.fxGroup.add(this.droneShadow);
    this.fxGroup.add(this.drone);
  }

  private buildPortal(block: HyperBlock): void {
    this.portal = new THREE.Group();
    this.portal.position.set(block.center.x, 0.9, block.center.z);
    const ringMaterial = new THREE.MeshStandardMaterial({
      color: this.palette.portal,
      emissive: new THREE.Color(this.palette.portal),
      emissiveIntensity: 0.5,
      roughness: 0.35,
      metalness: 0.3,
    });
    this.portalRingA = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.045, 12, 64), ringMaterial);
    this.portalRingA.rotation.x = Math.PI / 2;
    this.portalRingB = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.028, 10, 48), ringMaterial.clone());
    this.portalRingB.rotation.x = Math.PI / 2.4;
    const coreMaterial = new THREE.MeshBasicMaterial({
      color: this.palette.portal,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.portalCore = new THREE.Mesh(new THREE.CircleGeometry(0.66, 48), coreMaterial);
    this.portalCore.rotation.x = -Math.PI / 2;
    this.portalCore.position.y = 0.02;
    const beamMaterial = new THREE.MeshBasicMaterial({
      color: this.palette.portal,
      transparent: true,
      opacity: 0.07,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.46, 2.3, 28, 1, true), beamMaterial);
    beam.position.y = 1.15;
    beam.name = 'portal-beam';
    this.portal.add(this.portalRingA, this.portalRingB, this.portalCore, beam);
    this.levelGroup.add(this.portal);
  }

  private makeDotTexture(): THREE.CanvasTexture {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      gradient.addColorStop(0, 'rgba(255,255,255,1)');
      gradient.addColorStop(0.45, 'rgba(255,255,255,0.65)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, size, size);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private buildParticles(): void {
    const count = 320;
    this.particleGeo = new THREE.BufferGeometry();
    this.particlePos = new Float32Array(count * 3);
    this.particleColor = new Float32Array(count * 3);
    this.particleVel = new Float32Array(count * 3);
    this.particleLife = new Float32Array(count);
    this.particleMax = new Float32Array(count);
    this.particleBase = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      this.particlePos[i * 3 + 1] = -999;
    }
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePos, 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColor, 3));
    const dot = this.makeDotTexture();
    this.particleDot = dot;
    this.particleMat = new THREE.PointsMaterial({
      size: 0.3,
      map: dot,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      blending: THREE.AdditiveBlending,
    });
    this.particles = new THREE.Points(this.particleGeo, this.particleMat);
    this.particles.frustumCulled = false;
    this.fxGroup.add(this.particles);
  }

  private slabColors(kind: HyperBlock['kind']): { base: THREE.Color; edge: THREE.Color } {
    const p = this.palette;
    switch (kind) {
      case 'wall':
        return { base: new THREE.Color(p.wall), edge: new THREE.Color(p.wallEdge) };
      case 'gate':
        return { base: new THREE.Color(p.signal).multiplyScalar(0.5), edge: new THREE.Color(p.signal) };
      case 'bridge':
        return { base: new THREE.Color(p.bridge), edge: new THREE.Color(p.bridgeEdge) };
      case 'shard':
        return { base: new THREE.Color(p.shard), edge: new THREE.Color(p.shard) };
      case 'switch':
        return { base: new THREE.Color(p.signal).multiplyScalar(0.45), edge: new THREE.Color(p.signal) };
      default:
        return { base: new THREE.Color(p.floor), edge: new THREE.Color(p.floorEdge) };
    }
  }

  private buildSlab(block: HyperBlock): void {
    const { base, edge } = this.slabColors(block.kind);
    const accent = new THREE.Color(this.palette.signal);

    let geometry: THREE.BufferGeometry;
    if (block.kind === 'shard') {
      geometry = new THREE.OctahedronGeometry(block.half.x, 0);
    } else if (block.kind === 'switch') {
      geometry = new THREE.CylinderGeometry(block.half.x, block.half.x * 1.15, block.half.y * 2, 8);
    } else {
      geometry = new THREE.BoxGeometry(block.half.x * 2, block.half.y * 2, block.half.z * 2);
    }

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uBase: { value: base.clone() },
        uEdge: { value: edge.clone() },
        uAccent: { value: accent.clone() },
        uOpacity: { value: 1 },
        uGhost: { value: 0 },
        uDepth: { value: 0 },
        uPulse: { value: 0 },
      },
      vertexShader: SURFACE_VERT,
      fragmentShader: SURFACE_FRAG,
      transparent: true,
      depthWrite: true,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(new THREE.Vector3(block.center.x, block.center.y, block.center.z));

    const ghostBase = base.clone().lerp(accent, 0.5);
    const ghostMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uBase: { value: ghostBase },
        uEdge: { value: new THREE.Color(this.palette.signal) },
        uAccent: { value: accent.clone() },
        uOpacity: { value: 0.1 },
        uGhost: { value: 1 },
        uDepth: { value: 0 },
        uPulse: { value: 0 },
      },
      vertexShader: SURFACE_VERT,
      fragmentShader: SURFACE_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const ghost = new THREE.Mesh(geometry, ghostMaterial);
    ghost.position.copy(mesh.position);
    ghost.visible = false;

    const edgeGeometry = new THREE.EdgesGeometry(geometry);
    const edgeMaterial = new THREE.LineBasicMaterial({
      color: new THREE.Color(this.palette.ghost),
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    edges.position.copy(mesh.position);

    this.levelGroup.add(mesh, ghost, edges);

    const view: SlabView = {
      block,
      mesh,
      material,
      ghost,
      ghostMaterial,
      edges,
      edgeMaterial,
      center: mesh.position.clone(),
      base: mesh.position.clone(),
      pulse: 0,
    };

    this.slabs.push(view);
    if (block.kind === 'platform' || block.kind === 'bridge') this.floors.push(view);
    if (block.kind === 'wall' || block.kind === 'gate') this.blockers.push(view);
    if (block.kind === 'shard') this.shardViews.push(view);
    if (block.kind === 'switch') this.switchViews.push(view);
  }

  /** ---------- loop ---------- */

  private frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = Math.min(MAX_FRAME, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.clockTime += raw;

    if (!this.paused) {
      if (this.hitStop > 0) {
        this.hitStop = Math.max(0, this.hitStop - raw);
      } else {
        this.accumulator = Math.min(this.accumulator + raw, MAX_FRAME * 2);
        let guard = 0;
        while (this.accumulator >= FIXED_DT && guard < 8) {
          this.step(FIXED_DT);
          this.accumulator -= FIXED_DT;
          guard += 1;
        }
      }
      this.updateVisuals(raw);
      this.updateParticles(raw);
      this.updateCamera(raw, false);
      this.pushHud(false);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private step(dt: number): void {
    if (this.status === 'victory') return;
    if (this.started) this.elapsed += dt;

    if (Math.abs(this.w - this.targetW) > 0.0004) {
      this.w = clampW(damp(this.w, this.targetW, 17, dt));
      this.audio?.setHumSlice(this.w);
    }
    this.sliceIdle += dt;
    if (this.sliceIdle > 0.26 && Math.abs(this.targetW - this.lastCountedW) > 0.02) {
      this.slices += 1;
      this.lastCountedW = this.targetW;
      this.pushHud(true);
    }

    this.updateDrift();
    this.updatePlayer(dt);
    this.collectShards();
    this.checkSwitches();
    this.checkExit();
  }

  private updateDrift(): void {
    this.slabs.forEach((view) => {
      const drift = view.block.drift;
      if (!drift) return;
      const offset = Math.sin(this.clockTime * drift.speed + drift.phase) * drift.amplitude;
      if (drift.axis === 'x') {
        view.center.x = view.base.x + offset;
      } else {
        view.center.z = view.base.z + offset;
      }
    });
  }

  private updatePlayer(dt: number): void {
    if (this.rescue) {
      this.rescue.t += dt / 0.24;
      const t = Math.min(1, this.rescue.t);
      const ease = t * t * (3 - 2 * t);
      this.player.x = this.rescue.x0 + (this.rescue.x1 - this.rescue.x0) * ease;
      this.player.z = this.rescue.z0 + (this.rescue.z1 - this.rescue.z0) * ease;
      this.player.vx = 0;
      this.player.vz = 0;
      if (t >= 1) this.rescue = null;
      return;
    }

    const moving = Math.abs(this.input.x) + Math.abs(this.input.z) > 0.05;
    const rate = (moving ? 44 : 26) * dt;
    this.player.vx = approach(this.player.vx, this.input.x * WALK_SPEED, rate);
    this.player.vz = approach(this.player.vz, this.input.z * WALK_SPEED, rate);

    const dx = this.player.vx * dt;
    const dz = this.player.vz * dt;
    const distance = Math.hypot(dx, dz);
    if (distance > 1e-6) {
      const steps = Math.max(1, Math.ceil(distance / 0.07));
      let blockedX = false;
      let blockedZ = false;
      for (let i = 0; i < steps; i += 1) {
        const stepX = dx / steps;
        const stepZ = dz / steps;
        if (this.canStand(this.player.x + stepX, this.player.z)) {
          this.player.x += stepX;
        } else {
          blockedX = true;
          this.player.vx = 0;
        }
        if (this.canStand(this.player.x, this.player.z + stepZ)) {
          this.player.z += stepZ;
        } else {
          blockedZ = true;
          this.player.vz = 0;
        }
      }
      if (blockedX && blockedZ && moving) {
        if (this.clockTime - this.lastBumpSound > 0.24) {
          this.lastBumpSound = this.clockTime;
          this.audio?.bump();
          this.addShake(0.1);
          this.emit({ type: 'bump' });
        }
      }
    }

    if (Math.hypot(this.player.vx, this.player.vz) > 1.4) {
      this.audio?.step();
      this.facing = Math.atan2(this.player.vx, this.player.vz);
    }

    if (!this.canStand(this.player.x, this.player.z)) {
      this.startRescue();
      return;
    }
    this.lastSafe = { x: this.player.x, z: this.player.z, w: this.w };
  }

  private startRescue(): void {
    let target: { x: number; z: number } | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    this.floors.forEach((view) => {
      if (!this.isSolid(view)) return;
      const x = view.center.x;
      const z = view.center.z;
      if (!this.canStand(x, z)) return;
      const distance = Math.hypot(x - this.player.x, z - this.player.z);
      if (distance < bestDistance) {
        bestDistance = distance;
        target = { x, z };
      }
    });

    if (!target) {
      this.targetW = this.lastSafe.w;
      this.w = this.lastSafe.w;
      target = { x: this.lastSafe.x, z: this.lastSafe.z };
    }

    this.rescue = {
      x0: this.player.x,
      z0: this.player.z,
      x1: target.x,
      z1: target.z,
      t: 0,
    };
    this.player.vx = 0;
    this.player.vz = 0;
    this.audio?.rescue();
    this.addShake(0.18);
    this.emit({ type: 'rescue' });
  }

  private collectShards(): void {
    let changed = false;
    this.shardViews.forEach((view) => {
      if (this.collected.has(view.block.id)) return;
      if (!this.isSolid(view)) return;
      const distance = Math.hypot(view.center.x - this.player.x, view.center.z - this.player.z);
      if (distance > 0.95) return;
      this.collected.add(view.block.id);
      changed = true;
      const index = this.collected.size - 1;
      this.audio?.shard(index);
      this.burst(view.center.x, view.center.y, view.center.z, this.palette.shard, 28, 3.4);
      this.hitStop = 0.07;
      this.addShake(0.16);
      this.emit({ type: 'shard', index });
    });
    if (changed) this.pushHud(true);
  }

  private checkSwitches(): void {
    let changed = false;
    this.switchViews.forEach((view) => {
      const gateId = view.block.gateId;
      if (!gateId || this.openGates.has(gateId)) return;
      if (!this.isSolid(view)) return;
      const distance = Math.hypot(view.center.x - this.player.x, view.center.z - this.player.z);
      if (distance > 0.9) return;
      this.openGates.add(gateId);
      view.pulse = 1;
      changed = true;
      this.audio?.gate();
      this.burst(view.center.x, 0.6, view.center.z, this.palette.signal, 24, 2.8);
      this.emit({ type: 'gate' });
    });
    if (changed) this.pushHud(true);
  }

  private checkExit(): void {
    if (this.status === 'victory') return;
    if (this.shardViews.length === 0) return;
    if (this.collected.size < this.shardViews.length) return;
    const distance = Math.hypot(
      this.portal.position.x - this.player.x,
      this.portal.position.z - this.player.z,
    );
    if (distance > 1.05) return;
    this.status = 'victory';
    this.audio?.victory();
    this.audio?.stopHum();
    this.burst(this.portal.position.x, 1.1, this.portal.position.z, this.palette.portal, 64, 4.6);
    this.hitStop = 0.16;
    this.addShake(0.3);
    this.emit({ type: 'victory', index: this.slices, value: Math.round(this.elapsed * 1000) });
    this.pushHud(true);
  }

  /** ---------- visuals ---------- */

  private updateVisuals(dt: number): void {
    let lastTransitionSolid = false;
    let transitioned = false;

    this.slabs.forEach((view) => {
      const block = view.block;
      const solid = this.isSolid(view);
      const collected = block.kind === 'shard' && this.collected.has(block.id);
      const gateOpen = block.kind === 'gate' && this.openGates.has(block.gateId ?? '');
      const narrow = block.wHalfWidth < 0.4;
      const distance = Math.abs(this.w - block.wCenter);
      const ghostT = solid ? 0 : 1 - smoothstep(block.wHalfWidth, block.wHalfWidth + GHOST_RANGE, distance);

      if (narrow && !gateOpen && block.kind !== 'shard') {
        const previous = this.solidState.get(block.id);
        if (previous !== undefined && previous !== solid) {
          transitioned = true;
          lastTransitionSolid = solid;
        }
      }
      this.solidState.set(block.id, solid);

      view.mesh.position.copy(view.center);
      view.ghost.position.copy(view.center);
      view.edges.position.copy(view.center);

      if (block.kind === 'shard') {
        view.mesh.rotation.y += dt * 0.9;
        view.ghost.rotation.y = view.mesh.rotation.y;
        view.mesh.rotation.x = Math.sin(this.clockTime * 1.3) * 0.12;
      }
      if (block.kind === 'switch') {
        view.pulse = Math.max(0, view.pulse - dt * 1.6);
      }

      if (gateOpen) {
        view.mesh.visible = false;
        view.ghost.visible = true;
        view.ghostMaterial.uniforms.uOpacity.value = 0.05;
        view.ghostMaterial.uniforms.uDepth.value = 0.9;
        view.edges.visible = true;
        view.edgeMaterial.color.setHex(this.palette.signal);
        view.edgeMaterial.opacity = 0.24;
        return;
      }

      const visibleSolid = solid && !collected;
      view.mesh.visible = visibleSolid;
      if (visibleSolid) {
        const shardPulse =
          block.kind === 'shard' ? 0.55 + 0.45 * Math.sin(this.clockTime * 3.1 + view.base.x) : 0;
        view.material.uniforms.uPulse.value = Math.max(shardPulse, view.pulse);
        view.material.uniforms.uOpacity.value = 1;
        view.material.uniforms.uGhost.value = 0;
        view.material.uniforms.uDepth.value = 0;
        const solidEdge =
          block.kind === 'shard'
            ? this.palette.shard
            : block.kind === 'bridge'
              ? this.palette.bridgeEdge
              : block.kind === 'gate' || block.kind === 'switch'
                ? this.palette.signal
                : this.palette.ghost;
        view.edgeMaterial.color.setHex(solidEdge);
        view.edgeMaterial.opacity =
          block.kind === 'shard' ? 0.85 : block.kind === 'bridge' ? 0.6 : 0.42;
      }

      const showGhost = narrow && !collected && ghostT > 0.03;
      view.ghost.visible = showGhost && !visibleSolid;
      view.edges.visible = visibleSolid || showGhost;
      if (showGhost && !visibleSolid) {
        view.ghostMaterial.uniforms.uOpacity.value = 0.09 + ghostT * 0.14;
        view.ghostMaterial.uniforms.uDepth.value = ghostT;
        view.ghostMaterial.uniforms.uPulse.value = 0;
        view.edgeMaterial.color.setHex(this.palette.signal);
        view.edgeMaterial.opacity = ghostT * 0.7;
      }
      if (!visibleSolid && !showGhost) {
        view.edgeMaterial.opacity = 0;
      }
    });

    if (transitioned && this.clockTime - this.lastPhaseSound > 0.06) {
      this.lastPhaseSound = this.clockTime;
      this.audio?.phase(lastTransitionSolid ? 'solidify' : 'dissolve');
      if (!this.reducedMotion) this.addShake(lastTransitionSolid ? 0.05 : 0.03);
      this.emit({ type: 'phase', value: lastTransitionSolid ? 1 : 0 });
    }

    const bob = Math.sin(this.clockTime * 2.6) * 0.045;
    this.drone.position.set(this.player.x, this.droneHeight() + bob, this.player.z);
    this.drone.rotation.y = damp(this.drone.rotation.y, this.facing, 9, dt);
    this.droneCore.rotation.z = damp(this.droneCore.rotation.z, -this.player.vx * 0.05, 6, dt);
    this.droneCore.rotation.x = damp(this.droneCore.rotation.x, this.player.vz * 0.05, 6, dt);
    this.droneRing.rotation.z += dt * 1.4;
    this.droneShadow.position.set(this.player.x, 0.02, this.player.z);
    const shadowScale = 1 - bob * 0.6;
    this.droneShadow.scale.setScalar(shadowScale);

    const allShards = this.shardViews.length > 0 && this.collected.size >= this.shardViews.length;
    this.portal.position.y = 0.9 + Math.sin(this.clockTime * 1.7) * 0.08;
    this.portalRingA.rotation.z += dt * (allShards ? 1.8 : 0.4);
    this.portalRingB.rotation.z -= dt * (allShards ? 2.4 : 0.55);
    this.portalRingA.rotation.x = Math.PI / 2 + Math.sin(this.clockTime * 0.9) * 0.12;
    const portalMaterial = this.portalRingA.material as THREE.MeshStandardMaterial;
    const portalMaterialB = this.portalRingB.material as THREE.MeshStandardMaterial;
    const targetGlow = allShards ? 1.15 : 0.18;
    portalMaterial.emissiveIntensity = damp(portalMaterial.emissiveIntensity, targetGlow, 4, dt);
    portalMaterialB.emissiveIntensity = damp(portalMaterialB.emissiveIntensity, targetGlow, 4, dt);
    portalMaterial.color.lerp(
      new THREE.Color(allShards ? this.palette.portal : this.palette.ghost),
      1 - Math.exp(-4 * dt),
    );
    portalMaterialB.color.copy(portalMaterial.color);
    const coreMaterial = this.portalCore.material as THREE.MeshBasicMaterial;
    coreMaterial.opacity = allShards ? 0.2 + Math.sin(this.clockTime * 3) * 0.05 : 0.05;
    coreMaterial.color.setHex(allShards ? this.palette.portal : this.palette.ghost);
    const beam = this.portal.getObjectByName('portal-beam') as THREE.Mesh | undefined;
    if (beam) {
      const beamMaterial = beam.material as THREE.MeshBasicMaterial;
      beamMaterial.opacity = allShards ? 0.1 + Math.sin(this.clockTime * 2) * 0.025 : 0.028;
      beamMaterial.color.setHex(allShards ? this.palette.portal : this.palette.ghost);
    }

    this.shake = damp(this.shake, 0, 5.5, dt);
  }

  private updateCamera(dt: number, snap: boolean): void {
    if (!this.level) return;
    const span = Math.max(this.level.cols, this.level.rows) * this.level.cellSize;
    const distance = span * 0.85 + 8;
    const desiredX = this.player.x * 0.72;
    const desiredY = distance * 0.82;
    const desiredZ = this.player.z * 0.72 + distance * 0.58;
    const lambda = snap ? 40 : 3.4;
    this.camBase.x = damp(this.camBase.x, desiredX, lambda, dt);
    this.camBase.y = damp(this.camBase.y, desiredY, lambda, dt);
    this.camBase.z = damp(this.camBase.z, desiredZ, lambda, dt);
    this.camLook.x = damp(this.camLook.x, this.player.x, lambda, dt);
    this.camLook.z = damp(this.camLook.z, this.player.z, lambda, dt);

    const shakeAmount = this.reducedMotion ? 0 : this.shake;
    const sx = Math.sin(this.clockTime * 61) * shakeAmount * 0.4;
    const sz = Math.cos(this.clockTime * 47) * shakeAmount * 0.32;
    const sy = Math.sin(this.clockTime * 39) * shakeAmount * 0.22;
    this.camera.position.set(this.camBase.x + sx, this.camBase.y + sy, this.camBase.z + sz);
    this.camera.lookAt(this.camLook.x, 0.55, this.camLook.z);
  }

  private updateParticles(dt: number): void {
    let dirty = false;
    for (let i = 0; i < this.particleLife.length; i += 1) {
      if (this.particleLife[i] <= 0) continue;
      dirty = true;
      this.particleLife[i] -= dt;
      const i3 = i * 3;
      if (this.particleLife[i] <= 0) {
        this.particlePos[i3 + 1] = -999;
        this.particleColor[i3] = 0;
        this.particleColor[i3 + 1] = 0;
        this.particleColor[i3 + 2] = 0;
        continue;
      }
      this.particleVel[i3 + 1] -= 3.4 * dt;
      const drag = Math.exp(-1.5 * dt);
      this.particleVel[i3] *= drag;
      this.particleVel[i3 + 2] *= drag;
      this.particlePos[i3] += this.particleVel[i3] * dt;
      this.particlePos[i3 + 1] += this.particleVel[i3 + 1] * dt;
      this.particlePos[i3 + 2] += this.particleVel[i3 + 2] * dt;
      const t = this.particleLife[i] / this.particleMax[i];
      this.particleColor[i3] = this.particleBase[i3] * t;
      this.particleColor[i3 + 1] = this.particleBase[i3 + 1] * t;
      this.particleColor[i3 + 2] = this.particleBase[i3 + 2] * t;
    }
    if (dirty) {
      (this.particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      (this.particleGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private burst(x: number, y: number, z: number, color: number, count: number, speed: number): void {
    const tint = new THREE.Color(color);
    for (let i = 0; i < count; i += 1) {
      const index = this.particleCursor % this.particleLife.length;
      this.particleCursor += 1;
      const i3 = index * 3;
      this.particlePos[i3] = x + (Math.random() - 0.5) * 0.3;
      this.particlePos[i3 + 1] = y + (Math.random() - 0.5) * 0.3;
      this.particlePos[i3 + 2] = z + (Math.random() - 0.5) * 0.3;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.7;
      const magnitude = speed * (0.35 + Math.random() * 0.65);
      this.particleVel[i3] = Math.cos(theta) * Math.sin(phi) * magnitude;
      this.particleVel[i3 + 1] = Math.cos(phi) * magnitude * 0.9 + 0.7;
      this.particleVel[i3 + 2] = Math.sin(theta) * Math.sin(phi) * magnitude;
      const life = 0.4 + Math.random() * 0.5;
      this.particleLife[index] = life;
      this.particleMax[index] = life;
      this.particleBase[i3] = tint.r;
      this.particleBase[i3 + 1] = tint.g;
      this.particleBase[i3 + 2] = tint.b;
      this.particleColor[i3] = tint.r;
      this.particleColor[i3 + 1] = tint.g;
      this.particleColor[i3 + 2] = tint.b;
    }
    (this.particleGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.particleGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** ---------- collision ---------- */

  private isSolid(view: SlabView): boolean {
    const block = view.block;
    if (block.kind === 'gate') return !this.openGates.has(block.gateId ?? '');
    return Math.abs(this.w - block.wCenter) < block.wHalfWidth;
  }

  private walkableAt(x: number, z: number): boolean {
    for (let i = 0; i < this.floors.length; i += 1) {
      const view = this.floors[i];
      if (!this.isSolid(view)) continue;
      if (
        Math.abs(x - view.center.x) <= view.block.half.x &&
        Math.abs(z - view.center.z) <= view.block.half.z
      ) {
        return true;
      }
    }
    return false;
  }

  private blockedAt(x: number, z: number): boolean {
    for (let i = 0; i < this.blockers.length; i += 1) {
      const view = this.blockers[i];
      if (!this.isSolid(view)) continue;
      const block = view.block;
      const dx = Math.max(Math.abs(x - view.center.x) - block.half.x, 0);
      const dz = Math.max(Math.abs(z - view.center.z) - block.half.z, 0);
      if (dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS) return true;
    }
    return false;
  }

  private canStand(x: number, z: number): boolean {
    return this.walkableAt(x, z) && !this.blockedAt(x, z);
  }

  /** ---------- hud ---------- */

  private markStarted(): void {
    if (this.status !== 'ready') return;
    this.status = 'playing';
    this.started = true;
    this.emit({ type: 'start' });
    this.pushHud(true);
  }

  private snapshot(): HudSnapshot {
    return {
      status: this.paused ? 'paused' : this.status,
      label: this.level?.label ?? '',
      sublabel: this.level?.sublabel ?? '',
      shards: this.collected.size,
      shardTotal: this.shardViews.length,
      slices: this.slices,
      par: Math.max(0, this.level?.par ?? 0),
      elapsedMs: Math.round(this.elapsed * 1000),
      w: this.w,
      markers: this.markers,
      exitOpen: this.shardViews.length > 0 && this.collected.size >= this.shardViews.length,
      hint: this.level?.hint ?? '',
    };
  }

  private pushHud(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastHud < 90) return;
    const next = this.snapshot();
    const previous = this.lastHudSnapshot;
    if (
      !force &&
      previous &&
      previous.status === next.status &&
      previous.shards === next.shards &&
      previous.slices === next.slices &&
      Math.abs(previous.w - next.w) < 0.0015 &&
      Math.round(previous.elapsedMs / 100) === Math.round(next.elapsedMs / 100) &&
      previous.exitOpen === next.exitOpen
    ) {
      return;
    }
    this.lastHud = now;
    this.lastHudSnapshot = next;
    this.onHud(next);
  }

  private emit(event: EngineEvent): void {
    this.onEvent?.(event);
  }

  private addShake(amount: number): void {
    if (this.reducedMotion) return;
    this.shake = Math.min(0.55, this.shake + amount);
  }

  private droneHeight(): number {
    return 0.46;
  }

  /** ---------- teardown ---------- */

  private disposeLevel(): void {
    this.slabs.forEach((view) => {
      this.levelGroup.remove(view.mesh);
      this.levelGroup.remove(view.ghost);
      this.levelGroup.remove(view.edges);
      view.mesh.geometry.dispose();
      view.material.dispose();
      view.ghostMaterial.dispose();
      view.edges.geometry.dispose();
      view.edgeMaterial.dispose();
    });
    this.slabs = [];
    this.floors = [];
    this.blockers = [];
    this.shardViews = [];
    this.switchViews = [];

    this.portal.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const material = object.material;
        if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
        else material.dispose();
      }
    });
    this.levelGroup.remove(this.portal);
    this.portal.clear();
  }
}
