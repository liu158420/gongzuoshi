// 《神社庭院守点》引擎（#9 开张项目，#14 规格集成）。
// 真 3D 第一人称守点射击：黄昏神社庭院，灯笼小妖怪从鸟居与侧门飘入，
// 直扑本殿前的结界核心；守满三波赢、核心血量掉光输。
// 已集成：#10 界面结算/HUD 文案、#12 三波波次平衡、#13 武器手感
// （换弹统一 0.9 秒，#12 的 1.2 秒作废），音效接梓轩 sfx 接口（./sfx）。
// 纯 TS + three.js，不依赖 React；HUD/卡片由 ShrineDefense.tsx 渲染，
// 引擎通过回调把状态、飘字、命中、横幅、结算抛给外层。

import * as THREE from "three";
import { SFX } from "./sfx";

export type GamePhase = "idle" | "playing" | "paused" | "over";

export interface HudState {
  phase: GamePhase;
  wave: number;
  totalWaves: number;
  score: number;
  kills: number;
  remaining: number;
  coreHp: number;
  coreHpMax: number;
  ammo: number;
  magSize: number;
  reloading: boolean;
  /** 0..1，换弹进度条与 0.9 秒换弹对齐。 */
  reloadProgress: number;
  /** 波间倒计时秒数（向上取整），不在波间为 0。 */
  betweenSeconds: number;
  /** 当前散布（度），准星随之张开。 */
  spreadDeg: number;
}

export interface RunResult {
  victory: boolean;
  score: number;
  wave: number;
  kills: number;
  timeSec: number;
  /** 0..100；一枪没开为 null，结算页显示 —。 */
  accuracy: number | null;
  coreHp: number;
  coreHpMax: number;
  /** 通关奖励（核心剩血 ×10），失败为 0。 */
  bonus: number;
  /** 仅胜利评级 S/A/B/C，失败为 null。 */
  grade: "S" | "A" | "B" | "C" | null;
}

export interface EngineEvents {
  onHud: (hud: HudState) => void;
  onFloater: (x: number, y: number, text: string) => void;
  onHit: (killed: boolean) => void;
  onBanner: (text: string, sub: string) => void;
  onHurt: (kind: "player" | "core") => void;
  onResult: (result: RunResult) => void;
  onError: (message: string) => void;
}

type EnemyType = "normal" | "fast" | "tank";

interface Enemy {
  type: EnemyType;
  group: THREE.Group;
  body: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  glow: THREE.Sprite;
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  baseY: number;
  yaw: number;
  swayPhase: number;
  knock: THREE.Vector3;
  flash: number;
  squash: number;
  attackCd: number;
  orbitDir: number;
  age: number;
  alive: boolean;
}

const CORE_POS = new THREE.Vector3(0, 1.55, -10.4);
const PLAYER_START = new THREE.Vector3(0, 0, -4.5);
const BOUNDS = { x: 16.6, zMin: -10.9, zMax: 14.2 };
const EYE = 1.62;

/** #12 波次平衡：敌人三类（血量/速度/分数/打核心每下伤害，间隔 1.5 秒）。 */
export const ENEMY_SPEC: Record<
  EnemyType,
  {
    hp: number; speed: number; radius: number; baseY: number;
    score: number; coreDamage: number; tint: string; glow: string;
  }
> = {
  normal: { hp: 20, speed: 1.0, radius: 0.52, baseY: 1.72, score: 100, coreDamage: 5, tint: "#ffffff", glow: "#ffb35c" },
  fast: { hp: 10, speed: 1.8, radius: 0.38, baseY: 1.42, score: 150, coreDamage: 3, tint: "#bfe0ff", glow: "#8fd0ff" },
  tank: { hp: 60, speed: 0.55, radius: 0.95, baseY: 2.25, score: 300, coreDamage: 10, tint: "#ff9a76", glow: "#ff7a4d" },
};

export const CORE_HP_MAX = 100;
export const CORE_ATTACK_INTERVAL = 1.5;
export const BETWEEN_WAVE_SECONDS = 5;

/**
 * #12 三波配比：刷怪顺序写死保证节奏——
 * 第 2 波快怪第 5 只起穿插、不连刷两只快；第 3 波血厚中段一只、
 * 最后一只血厚压轴（其后停刷）。
 */
export const WAVE_PLAN: Array<{
  queue: EnemyType[];
  spawnInterval: number;
  aliveCap: number;
  banner: string;
  sub: string;
}> = [
  {
    queue: Array<EnemyType>(8).fill("normal"),
    spawnInterval: 2.5,
    aliveCap: 4,
    banner: "第一波",
    sub: "灯笼小妖怪来了",
  },
  {
    queue: [
      "normal", "normal", "normal", "normal", "fast",
      "normal", "normal", "fast", "normal", "normal",
      "fast", "normal", "normal", "fast",
    ],
    spawnInterval: 2.0,
    aliveCap: 6,
    banner: "第二波",
    sub: "它们变快了",
  },
  {
    queue: [
      "normal", "normal", "fast", "normal", "fast", "normal",
      "normal", "tank", "fast", "normal", "fast", "normal",
      "fast", "normal", "fast", "normal", "normal", "tank",
    ],
    spawnInterval: 1.6,
    aliveCap: 7,
    banner: "最后一波",
    sub: "守住结界！",
  },
];

/** #13 武器手感：伤害 10 / 弹匣 12 / 换弹统一 0.9 秒，全台只读这一份。 */
export const WEAPON_SPEC = {
  damage: 10,
  magSize: 12,
  reloadTime: 0.9,
  fireInterval: 0.2, // 5 发/秒
  range: 60,
  spreadPerShotDeg: 0.25,
  spreadCapDeg: 1.5,
  spreadMovingDeg: 0.5,
  recoilDeg: 0.35,
  recoilRecoverDegPerSec: 8,
  gunKickM: 0.03,
} as const;

/** #13 移动与瞄准：移速 4.2、加减速干脆、灵敏度 0.0022、俯仰钳制、FOV 75。 */
export const MOVE_SPEC = {
  speed: 4.2,
  accel: 40,
  decel: 50,
  mouseSens: 0.0022,
  touchSensFactor: 1.5,
  pitchMinDeg: -70,
  pitchMaxDeg: 80,
  fov: 75,
} as const;

/** #10 评级：S 无伤通关 / A 核心≥60% / B 核心≥30% / C 其余通关；失败不评级。 */
export function gradeFor(
  victory: boolean,
  coreHp: number,
  coreHpMax: number,
): RunResult["grade"] {
  if (!victory) return null;
  if (coreHp >= coreHpMax) return "S";
  if (coreHp >= coreHpMax * 0.6) return "A";
  if (coreHp >= coreHpMax * 0.3) return "B";
  return "C";
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function angleLerp(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * clamp(t, 0, 1);
}
function rand(lo: number, hi: number): number {
  return lo + Math.random() * (hi - lo);
}

/* ---------------- Canvas 纹理 ---------------- */

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new Error("canvas 2d 不可用");
  return [c, g];
}

function glowTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function pavementTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512);
  g.fillStyle = "#4b5266";
  g.fillRect(0, 0, 512, 512);
  const tile = 128;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const v = rand(-9, 9);
      g.fillStyle = `rgb(${86 + v},${94 + v},${114 + v})`;
      g.fillRect(x * tile + 3, y * tile + 3, tile - 6, tile - 6);
      g.fillStyle = "rgba(255,255,255,0.05)";
      g.fillRect(x * tile + 3, y * tile + 3, tile - 6, 10);
    }
  }
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = Math.random() < 0.5 ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.07)";
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function woodTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = "#5d4230";
  g.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 36) {
    g.fillStyle = "rgba(0,0,0,0.28)";
    g.fillRect(x, 0, 3, 256);
    g.fillStyle = "rgba(255,220,180,0.06)";
    g.fillRect(x + 4, 0, 8, 256);
  }
  for (let i = 0; i < 500; i++) {
    g.fillStyle = "rgba(0,0,0,0.12)";
    g.fillRect(Math.random() * 256, Math.random() * 256, rand(4, 22), 1.4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function roofTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 256);
  g.fillStyle = "#333b52";
  g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 30) {
    g.fillStyle = "rgba(0,0,0,0.4)";
    g.fillRect(0, y, 256, 4);
    g.fillStyle = "rgba(190,205,255,0.1)";
    g.fillRect(0, y + 5, 256, 5);
  }
  for (let x = 0; x < 256; x += 26) {
    g.fillStyle = "rgba(0,0,0,0.22)";
    g.fillRect(x, 0, 3, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 灯笼小妖怪的纸面：暖纸 + 竖骨 + 独眼 + 锯齿嘴 + 舌头（提灯お化け）。脸在 u=0.5。 */
function lanternTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 512);
  const base = g.createLinearGradient(0, 0, 0, 512);
  base.addColorStop(0, "#f3cf96");
  base.addColorStop(0.5, "#ffe9bd");
  base.addColorStop(1, "#eebd7f");
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  // 内芯暖光
  const core = g.createRadialGradient(256, 256, 10, 256, 256, 300);
  core.addColorStop(0, "rgba(255,190,90,0.55)");
  core.addColorStop(1, "rgba(255,150,50,0)");
  g.fillStyle = core;
  g.fillRect(0, 0, 512, 512);
  // 竖骨（竹篾）
  for (let x = 0; x <= 512; x += 32) {
    g.fillStyle = "rgba(146,96,44,0.4)";
    g.fillRect(x - 1.5, 0, 3, 512);
    g.fillStyle = "rgba(255,255,255,0.16)";
    g.fillRect(x + 2, 0, 3, 512);
  }
  // 横圈
  for (let y = 26; y < 512; y += 54) {
    g.fillStyle = "rgba(146,96,44,0.22)";
    g.fillRect(0, y, 512, 3);
  }
  // 纸纹噪点
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = Math.random() < 0.5 ? "rgba(120,74,30,0.08)" : "rgba(255,255,255,0.1)";
    g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  }
  // 上下深色边（盖子衔接处）
  g.fillStyle = "rgba(90,52,26,0.85)";
  g.fillRect(0, 0, 512, 20);
  g.fillRect(0, 492, 512, 20);

  // ---- 脸（中心 256） ----
  // 独眼
  g.beginPath();
  g.arc(256, 196, 62, 0, Math.PI * 2);
  g.fillStyle = "#fffdf4";
  g.fill();
  g.lineWidth = 7;
  g.strokeStyle = "#4a2c16";
  g.stroke();
  g.beginPath();
  g.arc(256, 196, 34, 0, Math.PI * 2);
  g.fillStyle = "#d98a1f";
  g.fill();
  g.beginPath();
  g.arc(256, 196, 17, 0, Math.PI * 2);
  g.fillStyle = "#1d1208";
  g.fill();
  g.beginPath();
  g.arc(244, 182, 7, 0, Math.PI * 2);
  g.fillStyle = "rgba(255,255,255,0.95)";
  g.fill();
  // 怒眉
  g.beginPath();
  g.moveTo(188, 128);
  g.quadraticCurveTo(256, 102, 326, 130);
  g.lineWidth = 13;
  g.lineCap = "round";
  g.strokeStyle = "#4a2c16";
  g.stroke();
  // 锯齿大嘴
  g.beginPath();
  const mouthY = 316;
  g.moveTo(158, mouthY);
  g.quadraticCurveTo(256, mouthY + 96, 354, mouthY);
  g.quadraticCurveTo(256, mouthY + 34, 158, mouthY);
  g.closePath();
  g.fillStyle = "#571d16";
  g.fill();
  g.lineWidth = 6;
  g.strokeStyle = "#4a2c16";
  g.stroke();
  // 上排尖牙
  g.fillStyle = "#fff8e6";
  for (let i = 0; i < 6; i++) {
    const x = 178 + i * 32;
    const topY = mouthY + 8 + Math.sin((i / 5) * Math.PI) * 12;
    g.beginPath();
    g.moveTo(x, topY);
    g.lineTo(x + 15, topY + 3);
    g.lineTo(x + 7, topY + 30);
    g.closePath();
    g.fill();
  }
  // 舌头
  g.beginPath();
  g.moveTo(228, mouthY + 52);
  g.quadraticCurveTo(224, mouthY + 128, 256, mouthY + 132);
  g.quadraticCurveTo(290, mouthY + 128, 284, mouthY + 50);
  g.quadraticCurveTo(256, mouthY + 66, 228, mouthY + 52);
  g.closePath();
  g.fillStyle = "#e05a6e";
  g.fill();
  g.lineWidth = 4;
  g.strokeStyle = "#8c2f3e";
  g.stroke();
  g.beginPath();
  g.moveTo(256, mouthY + 70);
  g.lineTo(256, mouthY + 118);
  g.strokeStyle = "rgba(140,47,62,0.6)";
  g.lineWidth = 3;
  g.stroke();
  // 两颊火纹
  g.strokeStyle = "rgba(198,84,32,0.75)";
  g.lineWidth = 6;
  for (const sx of [128, 384]) {
    g.beginPath();
    g.moveTo(sx, 250);
    g.quadraticCurveTo(sx + (sx < 256 ? -16 : 16), 282, sx, 314);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function ofudaTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 320);
  g.fillStyle = "#f6ecd4";
  g.fillRect(0, 0, 128, 320);
  g.strokeStyle = "#8c2f2f";
  g.lineWidth = 5;
  g.strokeRect(9, 9, 110, 302);
  g.fillStyle = "#a32727";
  g.beginPath();
  g.arc(64, 52, 24, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#f6ecd4";
  g.beginPath();
  g.arc(64, 52, 11, 0, Math.PI * 2);
  g.fill();
  // 符文笔画（抽象竖写）
  g.strokeStyle = "#2c2118";
  g.lineCap = "round";
  const strokes: Array<[number, number, number, number, number]> = [
    [34, 104, 94, 104, 7], [64, 92, 64, 140, 7], [42, 128, 52, 146, 6],
    [86, 128, 76, 146, 6], [38, 168, 90, 168, 7], [50, 168, 44, 206, 6],
    [78, 168, 84, 206, 6], [64, 182, 64, 222, 7], [36, 238, 92, 238, 7],
    [64, 238, 48, 282, 6], [64, 238, 82, 282, 6], [64, 252, 64, 296, 6],
  ];
  for (const [x1, y1, x2, y2, w] of strokes) {
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ---------------- 引擎主体 ---------------- */

interface Collider {
  x: number;
  z: number;
  r: number;
  /** 遮挡高度：射线打中且命中点低于此高度才算被挡（#13 不穿墙）。 */
  h: number;
}

interface ParticlePool {
  points: THREE.Points;
  pos: Float32Array;
  col: Float32Array;
  baseCol: Float32Array;
  vel: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  grav: Float32Array;
  cursor: number;
  capacity: number;
}

interface Tracer {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
}

export class ShrineGame {
  private canvas: HTMLCanvasElement;
  private events: EngineEvents;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private reducedMotion: boolean;

  private raf = 0;
  private lastTime = 0;
  private accumulator = 0;
  private elapsed = 0;
  private disposed = false;
  private resizeObs: ResizeObserver | null = null;
  private cssW = 1;
  private cssH = 1;

  phase: GamePhase = "idle";

  // 玩家
  private playerPos = PLAYER_START.clone();
  private playerVel = new THREE.Vector3();
  private yaw = Math.PI;
  private pitch = -0.02;
  private bobPhase = 0;
  private recoil = 0;
  /** 后坐镜头上抬（度），每发 +0.35°、8°/秒回正，手机端减半。 */
  private recoilPitchDeg = 0;
  private shake = 0;
  private sensitivity = 1;
  private coarsePointer = false;
  private hitStopTimer = 0;
  private hurtCd = 0;

  // 局内状态
  private wave = 0;
  private score = 0;
  private kills = 0;
  private coreHp = CORE_HP_MAX;
  private spawnQueue: EnemyType[] = [];
  private spawnTimer = 0;
  private betweenTimer = 0;
  private fireCooldown = 0;
  private coreHurtCd = 0;
  private resultSent = false;
  private runTime = 0;
  private lowCoreWarned = false;

  // 武器（#13）
  private ammo = WEAPON_SPEC.magSize;
  private reloadTimer = 0;
  private shotsFired = 0;
  private shotsHit = 0;
  private bloomDeg = 0;
  private sinceShot = 99;

  // 输入
  private keys = new Set<string>();
  private moveVec = { x: 0, y: 0 }; // 摇杆：x 右，y 前
  private firingTouch = false;
  private firingMouse = false;
  private turnHeld = 0;
  private pointerLocked = false;
  private lockFailed = false;
  private dragPointer: { id: number; x: number; y: number; moved: number; type: string } | null = null;
  private lookSway = { x: 0, y: 0 };

  // 场景对象
  private enemies: Enemy[] = [];
  private ambient: THREE.Group[] = [];
  private colliders: Collider[] = [];
  private coreOrb: THREE.Mesh | null = null;
  private coreRing: THREE.Mesh | null = null;
  private coreBeam: THREE.Mesh | null = null;
  private coreLight: THREE.PointLight | null = null;
  private coreGlow: THREE.Sprite | null = null;
  private viewmodel: THREE.Group | null = null;
  private muzzle: THREE.Object3D | null = null;
  private muzzleFlash: THREE.Sprite | null = null;
  private muzzleLight: THREE.PointLight | null = null;
  private petals: { points: THREE.Points; speeds: Float32Array } | null = null;
  private fireflies: { points: THREE.Points; seeds: Float32Array } | null = null;
  private particles: ParticlePool | null = null;
  private tracers: Tracer[] = [];
  private lanternTex: THREE.CanvasTexture;
  private glowTex: THREE.CanvasTexture;
  private lanternGeo: THREE.LatheGeometry;
  private capGeo = new THREE.CylinderGeometry(0.34, 0.4, 0.22, 14);
  private tasselGeo = new THREE.ConeGeometry(0.16, 0.5, 10);
  private armGeo = new THREE.SphereGeometry(0.16, 10, 8);
  private lastHud = "";

  constructor(canvas: HTMLCanvasElement, events: EngineEvents) {
    this.canvas = canvas;
    this.events = events;
    this.reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.camera = new THREE.PerspectiveCamera(MOVE_SPEC.fov, 1, 0.05, 420);
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);
    this.scene.fog = new THREE.FogExp2(0x35305a, 0.0075);
    this.lanternTex = lanternTexture();
    this.glowTex = glowTexture();
    // 提灯轮廓（lathe），phiStart=π 让纹理 u=0.5 的脸朝 +Z
    const profile: Array<[number, number]> = [
      [0.03, -0.66], [0.3, -0.62], [0.47, -0.42], [0.56, -0.14],
      [0.57, 0.1], [0.5, 0.34], [0.36, 0.53], [0.17, 0.63], [0.03, 0.66],
    ];
    this.lanternGeo = new THREE.LatheGeometry(
      profile.map(([x, y]) => new THREE.Vector2(x, y)),
      30,
      Math.PI,
      Math.PI * 2,
    );
    this.buildScene();
    this.bindInput();
    this.resize();
    this.emitHud(true);
    this.lastTime = performance.now();
    const loop = (now: number) => {
      if (this.disposed) return;
      try {
        const dt = Math.min(0.1, (now - this.lastTime) / 1000);
        this.lastTime = now;
        this.accumulator += dt;
        const step = 1 / 60;
        let guard = 0;
        while (this.accumulator >= step && guard < 6) {
          this.update(step);
          this.accumulator -= step;
          guard++;
        }
        if (guard >= 6) this.accumulator = 0;
        this.renderer.render(this.scene, this.camera);
      } catch (err) {
        this.events.onError(
          err instanceof Error ? err.message : "3D 画面出了点问题",
        );
        return;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /* ---------- 场景搭建 ---------- */

  private std(color: string, roughness = 0.85, metalness = 0): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }

  private box(
    w: number, h: number, d: number,
    mat: THREE.Material,
    x: number, y: number, z: number,
    parent: THREE.Object3D = this.scene,
  ): THREE.Mesh {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private glowSprite(color: string, scale: number, opacity: number): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const s = new THREE.Sprite(mat);
    s.scale.setScalar(scale);
    return s;
  }

  private buildScene(): void {
    const scene = this.scene;

    // 灯光：半球环境 + 月光（阴影）+ 核心与鸟居暖光
    scene.add(new THREE.HemisphereLight(0x8fa3d9, 0x4a3826, 1.02));
    const moon = new THREE.DirectionalLight(0xbdd0ff, 1.5);
    moon.position.set(38, 52, 60);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.camera.left = -30;
    moon.shadow.camera.right = 30;
    moon.shadow.camera.top = 30;
    moon.shadow.camera.bottom = -30;
    moon.shadow.camera.far = 160;
    moon.shadow.bias = -0.0006;
    scene.add(moon);
    const toriiLight = new THREE.PointLight(0xff9a4d, 60, 30, 1.8);
    toriiLight.position.set(0, 3.4, 14);
    scene.add(toriiLight);
    const shrineLight = new THREE.PointLight(0xffb35c, 50, 26, 1.8);
    shrineLight.position.set(0, 3.6, -12.6);
    scene.add(shrineLight);

    // 天空穹顶（黄昏渐变）
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(300, 24, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          top: { value: new THREE.Color(0x141c3d) },
          mid: { value: new THREE.Color(0x3d3468) },
          horizon: { value: new THREE.Color(0x9a5a52) },
        },
        vertexShader:
          "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader:
          "uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; varying vec3 vP;" +
          "void main(){ float h = normalize(vP).y;" +
          " vec3 c = h > 0.22 ? mix(mid, top, smoothstep(0.22, 0.75, h)) : mix(horizon, mid, smoothstep(-0.04, 0.22, h));" +
          " gl_FragColor = vec4(c, 1.0); }",
      }),
    );
    scene.add(sky);

    // 星星
    {
      const n = 650;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const theta = Math.random() * Math.PI * 2;
        const y = rand(0.18, 1);
        const r = Math.sqrt(1 - y * y) * 280;
        pos[i * 3] = Math.cos(theta) * r;
        pos[i * 3 + 1] = y * 280;
        pos[i * 3 + 2] = Math.sin(theta) * r;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const stars = new THREE.Points(
        geo,
        new THREE.PointsMaterial({
          color: 0xdfe8ff, size: 1.6, sizeAttenuation: false,
          map: this.glowTex, transparent: true, opacity: 0.85,
          depthWrite: false, fog: false,
        }),
      );
      scene.add(stars);
    }

    // 月亮（东南高空，开局视野内）
    const moonDisc = new THREE.Mesh(
      new THREE.CircleGeometry(11, 32),
      new THREE.MeshBasicMaterial({ color: 0xf4ecd8, fog: false }),
    );
    moonDisc.position.set(95, 92, 235);
    moonDisc.lookAt(0, 2, 0);
    scene.add(moonDisc);
    const moonGlow = this.glowSprite("#e8e0c0", 70, 0.35);
    moonGlow.position.copy(moonDisc.position);
    (moonGlow.material as THREE.SpriteMaterial).fog = false;
    scene.add(moonGlow);

    // 远山剪影
    const mountainMat = this.std("#26304f", 1);
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2 + rand(-0.1, 0.1);
      const dist = rand(105, 145);
      const h = rand(15, 30);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(rand(22, 38), h, 6),
        mountainMat,
      );
      cone.position.set(Math.cos(angle) * dist, h / 2 - 1.5, Math.sin(angle) * dist);
      cone.rotation.y = rand(0, Math.PI);
      scene.add(cone);
    }

    // 地面：外围草地 + 石板庭院 + 参道
    const grass = new THREE.Mesh(
      new THREE.CircleGeometry(220, 40),
      this.std("#24382c", 1),
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.y = -0.04;
    grass.receiveShadow = true;
    scene.add(grass);

    const paveTex = pavementTexture();
    paveTex.repeat.set(9, 8);
    const plaza = new THREE.Mesh(
      new THREE.PlaneGeometry(39, 34),
      new THREE.MeshStandardMaterial({ map: paveTex, roughness: 0.92 }),
    );
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(0, 0, 1);
    plaza.receiveShadow = true;
    scene.add(plaza);

    const pathTex = pavementTexture();
    pathTex.repeat.set(1.4, 9);
    const path = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 27),
      new THREE.MeshStandardMaterial({ map: pathTex, color: "#cfc4ae", roughness: 0.9 }),
    );
    path.rotation.x = -Math.PI / 2;
    path.position.set(0, 0.015, 2.4);
    path.receiveShadow = true;
    scene.add(path);

    this.buildTorii();
    this.buildShrine();
    this.buildCore();
    // 石灯笼沿参道
    for (const z of [11, 5, -1, -7]) {
      this.buildStoneLantern(-3.6, z);
      this.buildStoneLantern(3.6, z);
    }
    // 樱树
    this.buildTree(-9.5, 9.5, 1.15);
    this.buildTree(9.5, 10.5, 1.0);
    this.buildTree(-12.5, -3, 1.25);
    this.buildTree(12.5, -4, 1.1);
    this.buildTree(-8, -9.8, 0.95);
    this.buildTree(8.2, -9.6, 1.05);
    this.buildHedge();
    this.buildPetals();
    this.buildFireflies();
    this.buildParticles();
    this.buildTracers();
    this.buildViewmodel();
    // 待机氛围：几只灯笼妖怪在鸟居外飘着探头
    for (let i = 0; i < 6; i++) {
      const g = this.buildLanternMesh("normal").group;
      g.rotation.y = Math.PI;
      g.position.set(rand(-7, 7), rand(1.8, 3.4), rand(18.5, 23));
      scene.add(g);
      this.ambient.push(g);
    }
  }

  private buildTorii(): void {
    const vermillion = this.std("#c23b2a", 0.55);
    const dark = this.std("#3a2c22", 0.8);
    const stone = this.std("#7d8494", 0.95);
    const z = 15.6;
    for (const sx of [-2.7, 2.7]) {
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.36, 5.8, 16),
        vermillion,
      );
      pillar.position.set(sx, 2.9, z);
      pillar.rotation.z = sx < 0 ? 0.035 : -0.035;
      pillar.castShadow = true;
      this.scene.add(pillar);
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.62, 0.72, 0.5, 14),
        stone,
      );
      base.position.set(sx, 0.25, z);
      base.castShadow = true;
      base.receiveShadow = true;
      this.scene.add(base);
      this.colliders.push({ x: sx, z, r: 0.55, h: 6.4 });
    }
    // 笠木（微弯：中段 + 两端上翘）
    this.box(7.6, 0.42, 0.6, vermillion, 0, 6.05, z);
    for (const s of [-1, 1]) {
      const tip = this.box(1.5, 0.4, 0.58, vermillion, s * 4.35, 6.22, z);
      tip.rotation.z = s * 0.13;
    }
    this.box(6.9, 0.34, 0.52, vermillion, 0, 5.62, z); // 岛木
    this.box(6.6, 0.3, 0.36, vermillion, 0, 4.15, z); // 贯
    this.box(0.3, 1.15, 0.34, vermillion, 0, 4.9, z); // 额束
    this.box(0.66, 0.8, 0.1, dark, 0, 4.9, z + 0.24); // 扁额
    // 鸟居下挂两盏纸灯笼
    for (const sx of [-1.7, 1.7]) {
      const lamp = this.buildLanternMesh("normal").group;
      lamp.scale.setScalar(0.62);
      lamp.rotation.y = Math.PI;
      lamp.position.set(sx, 3.55, z);
      this.scene.add(lamp);
      this.ambient.push(lamp);
    }
  }

  private buildShrine(): void {
    const woodTex = woodTexture();
    const wood = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.85 });
    const darkWood = this.std("#43301f", 0.85);
    const wall = this.std("#e6dcc6", 0.9);
    const stone = this.std("#7d8494", 0.95);
    const roofTex = roofTexture();
    roofTex.repeat.set(6, 2);
    const roofMat = new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.8 });

    // 石基座 + 台阶
    this.box(17, 1.1, 7.6, stone, 0, 0.55, -15.6);
    for (let i = 0; i < 3; i++) {
      this.box(4.6, 0.37, 0.9, stone, 0, 0.18 + i * 0.37, -11.35 + (2 - i) * 0.55);
    }
    // 地板与墙体
    this.box(12.6, 0.3, 5.8, wood, 0, 1.25, -15.9);
    this.box(11.6, 3.1, 0.28, wall, 0, 2.95, -18.4); // 后墙
    for (const sx of [-5.8, 5.8]) this.box(0.28, 3.1, 5.2, wall, sx, 2.95, -15.9);
    // 正面：白墙分段 + 中央木门
    for (const sx of [-4.1, 4.1]) this.box(3.6, 3.1, 0.24, wall, sx, 2.95, -13.35);
    this.box(3.4, 2.9, 0.18, darkWood, 0, 2.85, -13.4);
    for (const sx of [-0.85, 0.85]) this.box(0.1, 2.9, 0.06, wood, sx, 2.85, -13.28);
    // 格子窗（透暖光）
    const windowMat = new THREE.MeshStandardMaterial({
      color: "#ffca7a", emissive: "#ff9a3d", emissiveIntensity: 0.9, roughness: 0.6,
    });
    for (const sx of [-4.1, 4.1]) {
      const win = this.box(2.2, 1.5, 0.08, windowMat, sx, 3.1, -13.2);
      win.castShadow = false;
      for (let i = -1; i <= 1; i++)
        this.box(0.07, 1.5, 0.05, darkWood, sx + i * 0.55, 3.1, -13.14);
      this.box(2.2, 0.07, 0.05, darkWood, sx, 3.1, -13.14);
    }
    // 前柱
    for (const sx of [-5.6, -2.8, 0, 2.8, 5.6]) {
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.17, 0.19, 3.5, 12),
        darkWood,
      );
      pillar.position.set(sx, 3.1, -12.9);
      pillar.castShadow = true;
      this.scene.add(pillar);
    }
    this.box(12.4, 0.34, 0.4, darkWood, 0, 4.95, -12.9); // 额枋
    // 屋顶：双坡 + 屋脊 + 山墙
    for (const s of [-1, 1]) {
      const slope = this.box(14.6, 0.26, 4.9, roofMat, 0, 6.05, -15.9 + s * 1.95);
      slope.rotation.x = s * 0.52;
    }
    this.box(14.8, 0.4, 0.7, this.std("#2a3049", 0.8), 0, 7.18, -15.9);
    for (const sx of [-7.05, 7.05]) {
      const shape = new THREE.Shape();
      shape.moveTo(-3.6, 0);
      shape.lineTo(3.6, 0);
      shape.lineTo(0, 2.1);
      shape.closePath();
      const gable = new THREE.Mesh(new THREE.ShapeGeometry(shape), wall);
      gable.position.set(sx, 4.55, -15.9);
      gable.rotation.y = Math.PI / 2;
      this.scene.add(gable);
    }
    // 檐下纸灯笼串
    for (let i = 0; i < 5; i++) {
      const lamp = this.buildLanternMesh("normal").group;
      lamp.scale.setScalar(0.5);
      lamp.position.set(-4.8 + i * 2.4, 4.25, -12.75);
      this.scene.add(lamp);
      this.ambient.push(lamp);
    }
    // 注连绳 + 纸垂
    const rope = new THREE.Mesh(
      new THREE.TorusGeometry(2.5, 0.11, 8, 24, Math.PI * 0.72),
      this.std("#c9a86a", 0.95),
    );
    rope.position.set(0, 4.62, -12.72);
    rope.rotation.z = Math.PI * 1.14;
    this.scene.add(rope);
    for (let i = 0; i < 3; i++) {
      const shide = this.box(
        0.22, 0.55, 0.03,
        this.std("#f4efe2", 0.9),
        -1.1 + i * 1.1, 3.62, -12.72,
      );
      shide.rotation.z = (i - 1) * 0.22;
      shide.castShadow = false;
    }
  }

  private buildCore(): void {
    const stone = this.std("#7d8494", 0.95);
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.85, 1.05, 8),
      stone,
    );
    pedestal.position.set(CORE_POS.x, 0.52, CORE_POS.z);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    this.scene.add(pedestal);
    this.colliders.push({ x: CORE_POS.x, z: CORE_POS.z, r: 1.0, h: 2.4 });

    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 28, 22),
      new THREE.MeshStandardMaterial({
        color: "#c8fff4",
        emissive: "#2fd8c4",
        emissiveIntensity: 1.6,
        roughness: 0.25,
      }),
    );
    orb.position.copy(CORE_POS);
    this.scene.add(orb);
    this.coreOrb = orb;

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.045, 10, 40),
      new THREE.MeshStandardMaterial({
        color: "#ffe2a0", emissive: "#ffb35c", emissiveIntensity: 0.9,
        roughness: 0.35, metalness: 0.6,
      }),
    );
    ring.position.copy(CORE_POS);
    ring.rotation.x = Math.PI / 2.4;
    this.scene.add(ring);
    this.coreRing = ring;

    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.55, 16, 18, 1, true),
      new THREE.MeshBasicMaterial({
        color: "#5fe8d8", transparent: true, opacity: 0.13,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }),
    );
    beam.position.set(CORE_POS.x, CORE_POS.y + 8, CORE_POS.z);
    this.scene.add(beam);
    this.coreBeam = beam;

    const glow = this.glowSprite("#5fe8d8", 3.4, 0.55);
    glow.position.copy(CORE_POS);
    this.scene.add(glow);
    this.coreGlow = glow;

    const light = new THREE.PointLight(0x5fe8d8, 42, 20, 1.8);
    light.position.copy(CORE_POS);
    this.scene.add(light);
    this.coreLight = light;
  }

  private buildStoneLantern(x: number, z: number): void {
    const stone = this.std("#828a9c", 0.95);
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const add = (mesh: THREE.Mesh, y: number) => {
      mesh.position.y = y;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    add(new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.28, 0.72), stone), 0.14);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.85, 10), stone), 0.7);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.16, 0.58), stone), 1.2);
    const firebox = add(
      new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.46, 0.5), stone),
      1.51,
    );
    firebox.castShadow = true;
    const winMat = new THREE.MeshStandardMaterial({
      color: "#ffd9a0", emissive: "#ff9a3d", emissiveIntensity: 1.5, roughness: 0.5,
    });
    for (const [dx, dz, ry] of [[0, 0.26, 0], [0, -0.26, Math.PI], [0.26, 0, Math.PI / 2], [-0.26, 0, -Math.PI / 2]] as const) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), winMat);
      win.position.set(dx, 1.51, dz);
      win.rotation.y = ry;
      g.add(win);
    }
    const cap = add(
      new THREE.Mesh(new THREE.ConeGeometry(0.58, 0.42, 4), stone),
      1.95,
    );
    cap.rotation.y = Math.PI / 4;
    add(new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), stone), 2.28);
    const glow = this.glowSprite("#ffb35c", 1.7, 0.4);
    glow.position.y = 1.51;
    g.add(glow);
    this.scene.add(g);
    this.colliders.push({ x, z, r: 0.5, h: 1.7 });
  }

  private buildTree(x: number, z: number, s: number): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.scale.setScalar(s);
    const bark = this.std("#4a3428", 0.95);
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.34, 2.6, 9),
      bark,
    );
    trunk.position.y = 1.3;
    trunk.rotation.z = rand(-0.09, 0.09);
    trunk.castShadow = true;
    g.add(trunk);
    for (let i = 0; i < 3; i++) {
      const branch = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.12, 1.7, 7),
        bark,
      );
      const a = (i / 3) * Math.PI * 2 + rand(0, 1);
      branch.position.set(Math.cos(a) * 0.55, 2.9, Math.sin(a) * 0.55);
      branch.rotation.set(Math.sin(a) * 0.7, 0, Math.cos(a) * 0.7);
      branch.castShadow = true;
      g.add(branch);
    }
    const pinks = ["#e8a7bf", "#d98cae", "#f2c4d4", "#e59db8"];
    for (let i = 0; i < 7; i++) {
      const r = rand(0.85, 1.5);
      const blob = new THREE.Mesh(
        new THREE.IcosahedronGeometry(r, 1),
        new THREE.MeshStandardMaterial({
          color: pinks[i % pinks.length] ?? "#e8a7bf",
          roughness: 0.95,
          flatShading: true,
        }),
      );
      const a = rand(0, Math.PI * 2);
      const dist = i === 0 ? 0 : rand(0.7, 1.6);
      blob.position.set(
        Math.cos(a) * dist,
        3.7 + rand(-0.4, 0.75),
        Math.sin(a) * dist,
      );
      blob.scale.y = 0.78;
      blob.castShadow = true;
      g.add(blob);
    }
    this.scene.add(g);
    this.colliders.push({ x, z, r: 0.55 * s, h: 4.2 * s });
  }

  private buildHedge(): void {
    // 树篱围合庭院（鸟居与两侧小门留缺口，妖怪从那里飘进来）
    const spots: Array<[number, number]> = [];
    for (let x = -18.5; x <= 18.5; x += 1.55) {
      if (Math.abs(x) > 4.2) spots.push([x, 15.9]);
      spots.push([x, -13.2]);
    }
    for (let z = -12; z <= 15; z += 1.55) {
      if (Math.abs(z - 3) > 2.2) {
        spots.push([-18.5, z]);
        spots.push([18.5, z]);
      }
    }
    const geo = new THREE.IcosahedronGeometry(1.05, 1);
    const mat = new THREE.MeshStandardMaterial({
      color: "#2c4a34", roughness: 1, flatShading: true,
    });
    const inst = new THREE.InstancedMesh(geo, mat, spots.length);
    const dummy = new THREE.Object3D();
    spots.forEach(([x, z], i) => {
      dummy.position.set(x + rand(-0.2, 0.2), rand(0.75, 1.0), z + rand(-0.2, 0.2));
      dummy.scale.set(rand(0.9, 1.25), rand(0.85, 1.2), rand(0.9, 1.25));
      dummy.rotation.y = rand(0, Math.PI);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    this.scene.add(inst);
    // 两侧小门的门柱
    const wood = this.std("#43301f", 0.85);
    for (const sx of [-18.5, 18.5]) {
      for (const dz of [0.6, 5.4]) {
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(0.14, 0.16, 2.9, 10),
          wood,
        );
        post.position.set(sx, 1.45, dz);
        post.castShadow = true;
        this.scene.add(post);
      }
      this.box(0.24, 0.24, 5.6, wood, sx, 2.95, 3);
      const lamp = this.buildLanternMesh("normal").group;
      lamp.scale.setScalar(0.55);
      lamp.rotation.y = sx < 0 ? Math.PI / 2 : -Math.PI / 2;
      lamp.position.set(sx, 2.35, 3);
      this.scene.add(lamp);
      this.ambient.push(lamp);
    }
  }

  private buildPetals(): void {
    const n = 240;
    const pos = new Float32Array(n * 3);
    const speeds = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rand(-18, 18);
      pos[i * 3 + 1] = rand(0.2, 7);
      pos[i * 3 + 2] = rand(-13, 16);
      speeds[i] = rand(0.25, 0.6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0xf2c4d4, size: 0.11, map: this.glowTex,
        transparent: true, opacity: 0.85, depthWrite: false,
      }),
    );
    this.scene.add(points);
    this.petals = { points, speeds };
  }

  private buildFireflies(): void {
    const n = 80;
    const pos = new Float32Array(n * 3);
    const seeds = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rand(-17, 17);
      pos[i * 3 + 1] = rand(0.4, 3);
      pos[i * 3 + 2] = rand(-12, 15);
      seeds[i] = rand(0, Math.PI * 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0xd8f79a, size: 0.09, map: this.glowTex,
        transparent: true, opacity: 0.8,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    this.scene.add(points);
    this.fireflies = { points, seeds };
  }

  private buildParticles(): void {
    const capacity = 900;
    const pos = new Float32Array(capacity * 3).fill(-999);
    const col = new Float32Array(capacity * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: 0.15, map: this.glowTex, vertexColors: true,
        transparent: true, blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    points.frustumCulled = false;
    this.scene.add(points);
    this.particles = {
      points, pos, col,
      baseCol: new Float32Array(capacity * 3),
      vel: new Float32Array(capacity * 3),
      life: new Float32Array(capacity),
      maxLife: new Float32Array(capacity),
      grav: new Float32Array(capacity),
      cursor: 0, capacity,
    };
  }

  private burst(
    at: THREE.Vector3, count: number, color: string,
    speed: number, life: number, gravity: number, upBias = 0.4,
  ): void {
    const p = this.particles;
    if (!p) return;
    const c = new THREE.Color(color);
    for (let n = 0; n < count; n++) {
      const i = p.cursor;
      p.cursor = (p.cursor + 1) % p.capacity;
      p.pos[i * 3] = at.x;
      p.pos[i * 3 + 1] = at.y;
      p.pos[i * 3 + 2] = at.z;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(rand(-1, 1));
      const sp = speed * rand(0.3, 1);
      p.vel[i * 3] = Math.sin(phi) * Math.cos(theta) * sp;
      p.vel[i * 3 + 1] = Math.cos(phi) * sp + upBias * speed * 0.4;
      p.vel[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * sp;
      const jitter = rand(0.75, 1.2);
      p.baseCol[i * 3] = c.r * jitter;
      p.baseCol[i * 3 + 1] = c.g * jitter;
      p.baseCol[i * 3 + 2] = c.b * jitter;
      p.maxLife[i] = life * rand(0.6, 1.15);
      p.life[i] = p.maxLife[i] ?? life;
      p.grav[i] = gravity;
    }
  }

  private buildTracers(): void {
    const geo = new THREE.CylinderGeometry(0.014, 0.014, 1, 6, 1, true);
    geo.translate(0, 0.5, 0);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: "#ffe9b0", transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0 });
    }
  }

  private fireTracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const tracer = this.tracers.find((t) => t.life <= 0) ?? this.tracers[0];
    if (!tracer) return;
    const dir = to.clone().sub(from);
    const len = dir.length();
    tracer.mesh.position.copy(from);
    tracer.mesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.normalize(),
    );
    tracer.mesh.scale.set(1, len, 1);
    tracer.mesh.visible = true;
    tracer.life = 0.075;
    tracer.mat.opacity = 0.85;
  }

  private buildViewmodel(): void {
    const g = new THREE.Group();
    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(0.082, 0.22),
      new THREE.MeshStandardMaterial({
        map: ofudaTexture(), roughness: 0.7, side: THREE.DoubleSide,
        emissive: "#ffdf9e", emissiveIntensity: 0.18,
      }),
    );
    paper.rotation.x = -0.16;
    g.add(paper);
    const back = new THREE.Mesh(
      new THREE.BoxGeometry(0.082, 0.22, 0.006),
      this.std("#e8dcc0", 0.8),
    );
    back.position.z = -0.005;
    back.rotation.x = -0.16;
    g.add(back);
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.021, 14, 12),
      new THREE.MeshStandardMaterial({
        color: "#fff3cf", emissive: "#ffb35c", emissiveIntensity: 2.2,
        roughness: 0.3,
      }),
    );
    orb.position.set(0, 0.155, -0.02);
    g.add(orb);
    const flash = this.glowSprite("#ffd98a", 0.34, 0);
    flash.position.copy(orb.position);
    g.add(flash);
    this.muzzleFlash = flash;
    const light = new THREE.PointLight(0xffb35c, 0, 7, 1.8);
    light.position.copy(orb.position);
    g.add(light);
    this.muzzleLight = light;
    this.muzzle = orb;
    g.position.set(0.23, -0.25, -0.55);
    g.rotation.y = -0.08;
    this.camera.add(g);
    this.viewmodel = g;
  }

  /** 灯笼小妖怪模型：提灯身体（脸朝 +Z）+ 盖子 + 流苏 + 小手 + 光晕。 */
  private buildLanternMesh(type: EnemyType): {
    group: THREE.Group;
    body: THREE.Mesh;
    mat: THREE.MeshStandardMaterial;
    glow: THREE.Sprite;
  } {
    const spec = ENEMY_SPEC[type];
    const s = spec.radius / 0.57;
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      map: this.lanternTex,
      emissiveMap: this.lanternTex,
      emissive: new THREE.Color(spec.glow),
      emissiveIntensity: 0.62,
      color: new THREE.Color(spec.tint),
      roughness: 0.65,
    });
    const body = new THREE.Mesh(this.lanternGeo, mat);
    body.scale.setScalar(s);
    body.castShadow = true;
    group.add(body);
    const capMat = this.std("#4a3220", 0.8);
    const topCap = new THREE.Mesh(this.capGeo, capMat);
    topCap.scale.setScalar(s);
    topCap.position.y = 0.66 * s;
    group.add(topCap);
    const bottomCap = new THREE.Mesh(this.capGeo, capMat);
    bottomCap.scale.setScalar(s);
    bottomCap.position.y = -0.66 * s;
    group.add(bottomCap);
    const tassel = new THREE.Mesh(
      this.tasselGeo,
      this.std(type === "tank" ? "#a32727" : "#c9862e", 0.9),
    );
    tassel.scale.setScalar(s);
    tassel.position.y = -0.95 * s;
    tassel.rotation.x = Math.PI;
    group.add(tassel);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(this.armGeo, mat);
      arm.scale.set(s * 1.5, s * 0.75, s * 0.75);
      arm.position.set(side * 0.62 * s, -0.05 * s, 0.05 * s);
      arm.rotation.z = side * -0.5;
      group.add(arm);
    }
    const glow = this.glowSprite(spec.glow, spec.radius * 4.6, 0.42);
    group.add(glow);
    return { group, body, mat, glow };
  }

  /* ---------- 对外控制 ---------- */

  startGame(lockPointer: boolean, coarsePointer = false): void {
    SFX.unlock();
    this.coarsePointer = coarsePointer;
    for (const e of this.enemies) this.removeEnemy(e);
    this.enemies = [];
    this.phase = "playing";
    this.wave = 0;
    this.score = 0;
    this.kills = 0;
    this.coreHp = CORE_HP_MAX;
    this.spawnQueue = [];
    this.betweenTimer = 1.0;
    this.fireCooldown = 0;
    this.resultSent = false;
    this.runTime = 0;
    this.lowCoreWarned = false;
    this.ammo = WEAPON_SPEC.magSize;
    this.reloadTimer = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.bloomDeg = 0;
    this.sinceShot = 99;
    this.recoil = 0;
    this.recoilPitchDeg = 0;
    this.hitStopTimer = 0;
    this.firingMouse = false;
    this.firingTouch = false;
    this.keys.clear();
    this.playerPos.copy(PLAYER_START);
    this.playerVel.set(0, 0, 0);
    this.yaw = Math.PI;
    this.pitch = -0.02;
    if (this.coreBeam) this.coreBeam.visible = true;
    SFX.ambientStart();
    if (lockPointer) this.requestLock();
    this.emitHud(true);
  }

  pause(): void {
    if (this.phase !== "playing") return;
    this.phase = "paused";
    this.firingMouse = false;
    this.firingTouch = false;
    if (document.pointerLockElement === this.canvas)
      document.exitPointerLock();
    this.emitHud(true);
  }

  resume(lockPointer: boolean): void {
    if (this.phase !== "paused") return;
    SFX.unlock();
    this.phase = "playing";
    if (lockPointer) this.requestLock();
    this.emitHud(true);
  }

  toIdle(): void {
    for (const e of this.enemies) this.removeEnemy(e);
    this.enemies = [];
    this.spawnQueue = [];
    this.phase = "idle";
    this.wave = 0;
    this.score = 0;
    this.kills = 0;
    this.coreHp = CORE_HP_MAX;
    this.ammo = WEAPON_SPEC.magSize;
    this.reloadTimer = 0;
    this.betweenTimer = 0;
    this.firingMouse = false;
    this.firingTouch = false;
    SFX.ambientStop();
    if (this.coreBeam) this.coreBeam.visible = true;
    if (document.pointerLockElement === this.canvas)
      document.exitPointerLock();
    this.emitHud(true);
  }

  setMove(x: number, y: number): void {
    this.moveVec.x = clamp(x, -1, 1);
    this.moveVec.y = clamp(y, -1, 1);
  }

  setFiring(firing: boolean): void {
    if (firing) {
      SFX.unlock();
      this.firingTouch = true;
      this.tryFire(); // 按下立刻响枪，单点不丢
    } else {
      this.firingTouch = false;
    }
  }

  /** 一次开火尝试：换弹中无反应；空匣先空枪再自动换弹；否则射一发。 */
  private tryFire(): void {
    if (this.phase !== "playing" || this.fireCooldown > 0) return;
    if (this.reloadTimer > 0) return;
    if (this.ammo <= 0) {
      SFX.dryFire();
      this.startReload();
      this.fireCooldown = WEAPON_SPEC.fireInterval;
      return;
    }
    this.shoot();
    this.fireCooldown = WEAPON_SPEC.fireInterval;
  }

  /** 手动换弹（R / 手机点按）：满匣或换弹中按了无反应，换弹不能被打断。 */
  requestReload(): void {
    if (this.phase !== "playing") return;
    this.startReload();
  }

  private startReload(): void {
    if (this.reloadTimer > 0 || this.ammo >= WEAPON_SPEC.magSize) return;
    this.reloadTimer = WEAPON_SPEC.reloadTime;
    SFX.reload();
    this.emitHud(true);
  }

  nudgeTurn(dir: number): void {
    this.yaw -= dir * 0.16;
  }

  setTurnHeld(dir: number): void {
    this.turnHeld = dir;
  }

  setMuted(muted: boolean): void {
    SFX.setMuted(muted);
  }

  /** 灵敏度设置项：0.5–2 倍（#13）。 */
  setSensitivity(multiplier: number): void {
    this.sensitivity = clamp(multiplier, 0.5, 2);
  }

  dispose(): void {
    SFX.ambientStop();
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    document.removeEventListener("pointerlockchange", this.onLockChange);
    document.removeEventListener("pointerlockerror", this.onLockError);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = (mesh as THREE.Mesh).material as
        | THREE.Material
        | THREE.Material[]
        | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
    this.lanternTex.dispose();
    this.glowTex.dispose();
    this.renderer.dispose();
  }

  /* ---------- 输入 ---------- */

  private lockErrors = 0;

  private requestLock(): void {
    if (this.lockFailed || this.pointerLocked) return;
    try {
      const result = this.canvas.requestPointerLock() as unknown as
        | Promise<void>
        | undefined;
      result?.catch(() => undefined);
    } catch {
      /* 锁不上就拖动转头 */
    }
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    SFX.unlock();
    if (this.phase === "playing" && e.code === "Space") e.preventDefault();
    if (e.code === "KeyR" && this.phase === "playing" && !e.repeat) {
      this.requestReload();
      return;
    }
    if (e.code === "KeyP") {
      if (this.phase === "playing") this.pause();
      else if (this.phase === "paused") this.resume(true);
      return;
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onLockChange = (): void => {
    const was = this.pointerLocked;
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (was && !this.pointerLocked && this.phase === "playing") this.pause();
  };

  private onLockError = (): void => {
    this.lockErrors += 1;
    if (this.lockErrors >= 2) this.lockFailed = true;
  };

  private onVisibility = (): void => {
    if (document.hidden && this.phase === "playing") this.pause();
  };

  private bindInput(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    document.addEventListener("pointerlockchange", this.onLockChange);
    document.addEventListener("pointerlockerror", this.onLockError);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvas.style.touchAction = "none";

    this.canvas.addEventListener("pointerdown", (e) => {
      SFX.unlock();
      if (this.phase !== "playing") return;
      if (e.pointerType === "mouse") {
        if (this.pointerLocked) {
          this.firingMouse = true;
          this.tryFire();
        } else {
          this.requestLock();
          this.dragPointer = {
            id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, type: "mouse",
          };
          this.dragStartedAt = performance.now();
        }
      } else {
        this.dragPointer = {
          id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, type: e.pointerType,
        };
      }
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (this.phase !== "playing") return;
      if (this.pointerLocked) {
        this.applyLook(e.movementX, e.movementY, MOVE_SPEC.mouseSens * this.sensitivity);
        return;
      }
      const drag = this.dragPointer;
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.type === "mouse" && drag.moved > 8) this.firingMouse = false;
      // 手机拖动瞄准灵敏度约为鼠标 1.5 倍等效（#13）；鼠标拖动同锁定灵敏度
      const sens =
        MOVE_SPEC.mouseSens *
        this.sensitivity *
        (drag.type === "mouse" ? 1 : MOVE_SPEC.touchSensFactor);
      this.applyLook(dx, dy, sens);
    });
    const endPointer = (e: PointerEvent) => {
      if (this.dragPointer?.id === e.pointerId) this.dragPointer = null;
      if (e.pointerType === "mouse") this.firingMouse = false;
    };
    this.canvas.addEventListener("pointerup", endPointer);
    this.canvas.addEventListener("pointercancel", endPointer);

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.canvas);
  }

  private dragStartedAt = 0;

  private applyLook(dx: number, dy: number, sens: number): void {
    this.yaw -= dx * sens;
    this.pitch = clamp(
      this.pitch - dy * sens,
      (MOVE_SPEC.pitchMinDeg * Math.PI) / 180,
      (MOVE_SPEC.pitchMaxDeg * Math.PI) / 180,
    );
    this.lookSway.x = clamp(this.lookSway.x + dx * 0.0006, -0.05, 0.05);
    this.lookSway.y = clamp(this.lookSway.y + dy * 0.0006, -0.04, 0.04);
  }

  private resize(): void {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    this.cssW = w;
    this.cssH = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = MOVE_SPEC.fov;
    this.camera.updateProjectionMatrix();
  }

  /* ---------- 波次与敌人 ---------- */

  private startWave(wave: number): void {
    const plan = WAVE_PLAN[wave - 1];
    if (!plan) return;
    this.wave = wave;
    this.spawnQueue = [...plan.queue];
    this.spawnTimer = 0.35;
    this.events.onBanner(plan.banner, plan.sub);
    SFX.wave();
    this.emitHud(true);
  }

  private spawnEnemy(type: EnemyType): void {
    const spec = ENEMY_SPEC[type];
    const { group, body, mat, glow } = this.buildLanternMesh(type);
    const roll = Math.random();
    let x: number;
    let z: number;
    if (roll < 0.68) {
      x = rand(-2.4, 2.4);
      z = 18.4;
    } else if (roll < 0.84) {
      x = -21;
      z = rand(0.5, 5.5);
    } else {
      x = 21;
      z = rand(0.5, 5.5);
    }
    group.position.set(x, spec.baseY, z);
    group.scale.setScalar(0.4);
    this.scene.add(group);
    this.enemies.push({
      type, group, body, mat, glow,
      hp: spec.hp,
      maxHp: spec.hp,
      speed: spec.speed * rand(0.96, 1.04),
      radius: spec.radius,
      baseY: spec.baseY,
      yaw: Math.PI,
      swayPhase: rand(0, Math.PI * 2),
      knock: new THREE.Vector3(),
      flash: 0, squash: 0, attackCd: 0,
      orbitDir: Math.random() < 0.5 ? -1 : 1,
      age: 0, alive: true,
    });
    this.burst(group.position, 12, spec.glow, 1.6, 0.5, -0.6, 0.2);
  }

  private removeEnemy(e: Enemy): void {
    this.scene.remove(e.group);
    e.mat.dispose();
    (e.glow.material as THREE.Material).dispose();
  }

  private killEnemy(e: Enemy): void {
    e.alive = false;
    const spec = ENEMY_SPEC[e.type];
    this.score += spec.score;
    this.kills += 1;
    const at = e.group.position.clone();
    this.burst(at, e.type === "tank" ? 46 : 28, spec.glow, 3.4, 0.8, 3.2);
    this.burst(at, 16, "#ffe9bd", 2.2, 0.65, 4.2);
    SFX.kill();
    // 击破 20ms 顿帧，只在击破时（#13）
    if (!this.reducedMotion) this.hitStopTimer = 0.02;
    this.projectFloater(at, `+${spec.score}`);
    this.removeEnemy(e);
  }

  private projectFloater(at: THREE.Vector3, text: string): void {
    const v = at.clone().project(this.camera);
    if (v.z > 1) return;
    const x = (v.x * 0.5 + 0.5) * this.cssW;
    const y = (-v.y * 0.5 + 0.5) * this.cssH;
    this.events.onFloater(x, y, text);
  }

  /* ---------- 射击 ---------- */

  /** 当前总散布（度）：连发 bloom + 移动基础散布。 */
  private currentSpreadDeg(): number {
    const moving = Math.hypot(this.playerVel.x, this.playerVel.z) > 0.6;
    return Math.min(
      WEAPON_SPEC.spreadCapDeg + WEAPON_SPEC.spreadMovingDeg,
      this.bloomDeg + (moving ? WEAPON_SPEC.spreadMovingDeg : 0),
    );
  }

  private shoot(): void {
    this.ammo -= 1;
    this.shotsFired += 1;
    this.sinceShot = 0;
    this.recoil = 1;
    this.recoilPitchDeg +=
      WEAPON_SPEC.recoilDeg * (this.coarsePointer ? 0.5 : 1);
    SFX.shoot();
    const origin = this.camera.position.clone();
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    // 散布锥：站定首发 0° 指哪打哪，连发逐发张开（#13）
    const spreadDeg = this.currentSpreadDeg();
    if (spreadDeg > 0) {
      const up = Math.abs(dir.y) > 0.92
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 1, 0);
      const right = new THREE.Vector3().crossVectors(dir, up).normalize();
      const trueUp = new THREE.Vector3().crossVectors(right, dir).normalize();
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.tan((spreadDeg * Math.PI) / 180) * Math.sqrt(Math.random());
      dir
        .addScaledVector(right, Math.cos(angle) * radius)
        .addScaledVector(trueUp, Math.sin(angle) * radius)
        .normalize();
    }
    this.bloomDeg = Math.min(
      WEAPON_SPEC.spreadCapDeg,
      this.bloomDeg + WEAPON_SPEC.spreadPerShotDeg,
    );

    // 建筑/石灯/鸟居柱遮挡：射线打中圆柱碰撞体且命中点低于其高度（#13 不穿墙）
    let blockT: number = WEAPON_SPEC.range;
    let blockPoint: THREE.Vector3 | null = null;
    for (const c of this.colliders) {
      const ox = origin.x - c.x;
      const oz = origin.z - c.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      if (a < 1e-6) continue;
      const b = 2 * (ox * dir.x + oz * dir.z);
      const cc = ox * ox + oz * oz - c.r * c.r;
      const disc = b * b - 4 * a * cc;
      if (disc < 0) continue;
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t < 0.3 || t >= blockT) continue;
      const y = origin.y + dir.y * t;
      if (y < 0 || y > c.h) continue;
      blockT = t;
      blockPoint = origin.clone().addScaledVector(dir, t);
    }

    let best: { e: Enemy; t: number } | null = null;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const oc = e.group.position.clone().sub(origin);
      const tca = oc.dot(dir);
      if (tca < 0.3 || tca > WEAPON_SPEC.range) continue;
      const r = e.radius * 1.06;
      const d2 = oc.lengthSq() - tca * tca;
      if (d2 >= r * r) continue;
      const t = tca - Math.sqrt(r * r - d2);
      if (t >= blockT) continue;
      if (!best || t < best.t) best = { e, t };
    }

    const muzzleWorld = new THREE.Vector3();
    this.muzzle?.getWorldPosition(muzzleWorld);
    if (best) {
      this.shotsHit += 1;
      const hitPoint = origin.clone().addScaledVector(dir, best.t);
      this.fireTracer(muzzleWorld, hitPoint);
      const e = best.e;
      e.hp -= WEAPON_SPEC.damage;
      e.flash = 1;
      e.squash = 1;
      const knockPower = e.type === "tank" ? 0.35 : e.type === "fast" ? 1.6 : 1.2;
      e.knock.x += dir.x * knockPower;
      e.knock.z += dir.z * knockPower;
      e.knock.y += 0.5;
      this.burst(hitPoint, 10, ENEMY_SPEC[e.type].glow, 2.4, 0.45, 2.4);
      if (e.hp <= 0) {
        this.killEnemy(e);
        this.events.onHit(true);
      } else {
        SFX.hit();
        this.events.onHit(false);
      }
    } else if (blockPoint) {
      this.fireTracer(muzzleWorld, blockPoint);
      this.burst(blockPoint, 7, "#c9b896", 1.3, 0.5, 2.8, 0.7);
    } else {
      let end = origin.clone().addScaledVector(dir, WEAPON_SPEC.range);
      if (dir.y < -0.02) {
        const t = -origin.y / dir.y;
        if (t > 0 && t < WEAPON_SPEC.range) {
          end = origin.clone().addScaledVector(dir, t);
          this.burst(end, 7, "#9aa4bd", 1.3, 0.5, 2.8, 0.7);
        }
      }
      this.fireTracer(muzzleWorld, end);
    }
    this.emitHud();
  }

  /* ---------- 主更新 ---------- */

  private update(dt: number): void {
    if (this.phase === "paused") return;
    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }
    this.elapsed += dt;
    const t = this.elapsed;

    // 待机/结算镜头：缓慢环视庭院
    if (this.phase === "idle" || this.phase === "over") {
      if (!this.reducedMotion) {
        this.yaw = Math.PI + Math.sin(t * 0.13) * 0.42;
        this.pitch = 0.03 + Math.sin(t * 0.09) * 0.04;
      } else {
        this.yaw = Math.PI;
        this.pitch = 0.02;
      }
      this.playerPos.copy(PLAYER_START);
    }

    if (this.phase === "playing") this.updateGameplay(dt);

    // 相机
    this.shake = Math.max(0, this.shake - dt * 2.6);
    const shakeAmp = this.reducedMotion ? 0 : this.shake * 0.035;
    const bobY =
      this.phase === "playing" && !this.reducedMotion
        ? Math.sin(this.bobPhase * 2) * 0.035
        : 0;
    this.camera.position.set(
      this.playerPos.x + rand(-shakeAmp, shakeAmp),
      EYE + bobY + rand(-shakeAmp, shakeAmp),
      this.playerPos.z,
    );
    this.camera.rotation.set(
      this.pitch + (this.recoilPitchDeg * Math.PI) / 180 + rand(-shakeAmp, shakeAmp) * 0.6,
      this.yaw + rand(-shakeAmp, shakeAmp) * 0.6,
      0,
    );
    this.recoil = Math.max(0, this.recoil - dt * 9);

    // 氛围动画
    this.ambient.forEach((g, i) => {
      if (g.userData.baseY === undefined) {
        g.userData.baseY = g.position.y;
        g.userData.baseYaw = g.rotation.y;
      }
      g.position.y =
        (g.userData.baseY as number) + Math.sin(t * 1.6 + i * 1.7) * 0.14;
      g.rotation.y =
        (g.userData.baseYaw as number) + Math.sin(t * 0.55 + i * 2.1) * 0.4;
      g.rotation.z = Math.sin(t * 2 + i * 1.3) * 0.07;
    });
    this.updateCore(dt, t);
    this.updateParticles(dt);
    this.updatePetals(dt, t);
    this.updateViewmodel(dt);
    for (const tracer of this.tracers) {
      if (tracer.life <= 0) continue;
      tracer.life -= dt;
      tracer.mat.opacity = Math.max(0, 0.85 * (tracer.life / 0.075));
      tracer.mesh.visible = tracer.life > 0;
    }
    if (this.phase === "over") {
      // 结算后妖怪原地飘着，不再进攻
      for (const e of this.enemies) {
        if (!e.alive) continue;
        e.group.position.y =
          e.baseY + Math.sin(t * 2 + e.swayPhase) * 0.18;
        e.yaw = angleLerp(
          e.yaw,
          Math.atan2(
            this.playerPos.x - e.group.position.x,
            this.playerPos.z - e.group.position.z,
          ),
          dt * 2,
        );
        e.group.rotation.y = e.yaw;
      }
    }
  }

  private updateGameplay(dt: number): void {
    this.runTime += dt;
    this.coreHurtCd = Math.max(0, this.coreHurtCd - dt);
    this.hurtCd = Math.max(0, this.hurtCd - dt);
    this.sinceShot += dt;
    // 后坐回正 8°/秒，不要求玩家压枪（#13）
    this.recoilPitchDeg = Math.max(
      0,
      this.recoilPitchDeg - WEAPON_SPEC.recoilRecoverDegPerSec * dt,
    );

    // 转头按键（屏幕左右转按钮）
    if (this.turnHeld !== 0) this.yaw -= this.turnHeld * 1.9 * dt;

    // 移动：移速 4.2、斜走归一化、加速 40 / 松键减速 50，起停干脆（#13）
    let inputX = this.moveVec.x;
    let inputY = this.moveVec.y;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) inputY += 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) inputY -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) inputX += 1;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) inputX -= 1;
    const inputLen = Math.hypot(inputX, inputY);
    if (inputLen > 1) {
      inputX /= inputLen;
      inputY /= inputLen;
    }
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const wishX = (-sin * inputY + cos * inputX) * MOVE_SPEC.speed;
    const wishZ = (-cos * inputY - sin * inputX) * MOVE_SPEC.speed;
    const dvx = wishX - this.playerVel.x;
    const dvz = wishZ - this.playerVel.z;
    const dvLen = Math.hypot(dvx, dvz);
    const rate = inputLen > 0.01 ? MOVE_SPEC.accel : MOVE_SPEC.decel;
    if (dvLen > 0) {
      const step = Math.min(dvLen, rate * dt);
      this.playerVel.x += (dvx / dvLen) * step;
      this.playerVel.z += (dvz / dvLen) * step;
    }
    this.playerPos.x = clamp(
      this.playerPos.x + this.playerVel.x * dt,
      -BOUNDS.x, BOUNDS.x,
    );
    this.playerPos.z = clamp(
      this.playerPos.z + this.playerVel.z * dt,
      BOUNDS.zMin, BOUNDS.zMax,
    );
    for (const c of this.colliders) {
      const dx = this.playerPos.x - c.x;
      const dz = this.playerPos.z - c.z;
      const dist = Math.hypot(dx, dz);
      const min = c.r + 0.42;
      if (dist > 0.001 && dist < min) {
        this.playerPos.x = c.x + (dx / dist) * min;
        this.playerPos.z = c.z + (dz / dist) * min;
      }
    }
    const planarSpeed = Math.hypot(this.playerVel.x, this.playerVel.z);
    if (planarSpeed > 0.6) this.bobPhase += dt * planarSpeed * 1.35;

    // 换弹：0.9 秒，不能开枪、能移动、不能被打断（#13）
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        this.ammo = WEAPON_SPEC.magSize;
      }
    }

    // 射击：触摸键 / 空格 / 锁定鼠标 / 未锁定按住不动（锁失败兜底）
    this.fireCooldown -= dt;
    const heldMouseFallback =
      this.dragPointer?.type === "mouse" &&
      this.dragPointer.moved <= 8 &&
      performance.now() - this.dragStartedAt > 220 &&
      !this.pointerLocked;
    const firing =
      this.firingTouch ||
      this.firingMouse ||
      heldMouseFallback ||
      this.keys.has("Space");
    if (firing) this.tryFire();
    // 停火 0.15 秒后散布快速收回（#13）
    if (!firing && this.sinceShot > 0.15)
      this.bloomDeg = Math.max(0, this.bloomDeg - 10 * dt);

    // 波次推进（#12：间隔/在场上限按表，波间休息 5 秒、核心不回血、弹匣补满）
    if (this.betweenTimer > 0) {
      this.betweenTimer -= dt;
      if (this.betweenTimer <= 0 && this.wave < WAVE_PLAN.length)
        this.startWave(this.wave + 1);
    } else if (this.spawnQueue.length > 0) {
      const plan = WAVE_PLAN[this.wave - 1];
      const alive = this.enemies.filter((e) => e.alive).length;
      if (plan && alive < plan.aliveCap) {
        this.spawnTimer -= dt;
        if (this.spawnTimer <= 0) {
          const type = this.spawnQueue.shift() ?? "normal";
          this.spawnEnemy(type);
          this.spawnTimer = plan.spawnInterval;
          this.emitHud();
        }
      }
    } else if (this.wave >= 1 && this.enemies.every((e) => !e.alive)) {
      if (this.wave >= WAVE_PLAN.length) {
        this.finishRun(true);
        return;
      }
      this.ammo = WEAPON_SPEC.magSize;
      this.reloadTimer = 0;
      this.betweenTimer = BETWEEN_WAVE_SECONDS;
      this.events.onBanner(
        "这一波守住了",
        `下一波 ${BETWEEN_WAVE_SECONDS} 秒后到`,
      );
      this.emitHud(true);
    }

    this.updateEnemies(dt);
    this.emitHud();
  }

  private updateEnemies(dt: number): void {
    const t = this.elapsed;
    const alive = this.enemies.filter((e) => e.alive);
    for (const e of alive) {
      e.age += dt;
      e.attackCd = Math.max(0, e.attackCd - dt);
      e.flash = Math.max(0, e.flash - dt * 6.5);
      e.squash = Math.max(0, e.squash - dt * 7);
      const pos = e.group.position;
      const toCoreX = CORE_POS.x - pos.x;
      const toCoreZ = CORE_POS.z - pos.z;
      const distCore = Math.hypot(toCoreX, toCoreZ);

      if (distCore > 2.05) {
        const dirX = toCoreX / distCore;
        const dirZ = toCoreZ / distCore;
        const sway = Math.sin(t * 1.7 + e.swayPhase) * 0.38;
        const moveX = dirX + -dirZ * sway;
        const moveZ = dirZ + dirX * sway;
        const moveLen = Math.hypot(moveX, moveZ) || 1;
        pos.x += ((moveX / moveLen) * e.speed + e.knock.x) * dt;
        pos.z += ((moveZ / moveLen) * e.speed + e.knock.z) * dt;
        // 绕开石灯/树/鸟居柱，不穿建筑（核心碰撞体除外，它是目标）
        for (const c of this.colliders) {
          if (c.x === CORE_POS.x && c.z === CORE_POS.z) continue;
          const dx = pos.x - c.x;
          const dz = pos.z - c.z;
          const dist = Math.hypot(dx, dz);
          const min = c.r + e.radius * 0.8;
          if (dist > 0.001 && dist < min && pos.y < c.h) {
            pos.x = c.x + (dx / dist) * min;
            pos.z = c.z + (dz / dist) * min;
          }
        }
      } else {
        // 贴到核心边上绕圈啃结界
        const angle = Math.atan2(pos.z - CORE_POS.z, pos.x - CORE_POS.x) +
          e.orbitDir * dt * 0.55;
        const ringR = 1.78;
        pos.x = lerp(pos.x, CORE_POS.x + Math.cos(angle) * ringR, dt * 4) +
          e.knock.x * dt;
        pos.z = lerp(pos.z, CORE_POS.z + Math.sin(angle) * ringR, dt * 4) +
          e.knock.z * dt;
        // 打核心：每只每 1.5 秒一下，伤害按类型（#12），同一击不重复结算
        if (e.attackCd <= 0) {
          e.attackCd = CORE_ATTACK_INTERVAL;
          this.coreHp = Math.max(
            0,
            this.coreHp - ENEMY_SPEC[e.type].coreDamage,
          );
          this.burst(CORE_POS, 14, "#5fe8d8", 2.6, 0.6, 1.2);
          if (this.coreHurtCd <= 0) {
            this.coreHurtCd = 0.9;
            SFX.hurt();
            this.events.onHurt("core");
            this.shake = Math.max(this.shake, 0.35);
          }
          if (
            !this.lowCoreWarned &&
            this.coreHp > 0 &&
            this.coreHp < CORE_HP_MAX * 0.3
          ) {
            this.lowCoreWarned = true;
            this.events.onBanner("结界快撑不住了！", "核心血量低于三成");
          }
          this.emitHud(true);
          if (this.coreHp <= 0) {
            this.finishRun(false);
            return;
          }
        }
      }
      e.knock.multiplyScalar(Math.exp(-dt * 5.5));
      pos.y =
        e.baseY +
        Math.sin(t * 2.1 + e.swayPhase) * 0.17 +
        e.knock.y * 0.12;
      e.knock.y *= Math.exp(-dt * 6);

      // 朝向：近玩家盯玩家，否则朝核心
      const toPlayerX = this.playerPos.x - pos.x;
      const toPlayerZ = this.playerPos.z - pos.z;
      const distPlayer = Math.hypot(toPlayerX, toPlayerZ);
      const faceYaw =
        distPlayer < 10.5
          ? Math.atan2(toPlayerX, toPlayerZ)
          : Math.atan2(toCoreX, toCoreZ);
      e.yaw = angleLerp(e.yaw, faceYaw, dt * 3.2);
      e.group.rotation.y = e.yaw;
      e.group.rotation.z = Math.sin(t * 2.2 + e.swayPhase) * 0.09;
      e.group.rotation.x = 0.1 + Math.sin(t * 1.8 + e.swayPhase) * 0.05;

      // 命中白闪 + 轻微放大回弹（#13）
      const spawnScale = Math.min(1, e.age * 2.4);
      const pop = spawnScale * (1 + 0.12 * e.squash);
      e.group.scale.set(pop, pop * (1 - 0.08 * e.squash), pop);
      e.mat.emissive
        .set(ENEMY_SPEC[e.type].glow)
        .lerp(new THREE.Color("#ffffff"), e.flash * 0.85);
      e.mat.emissiveIntensity = 0.62 + e.flash * 2.1;
      (e.glow.material as THREE.SpriteMaterial).opacity =
        0.36 + Math.sin(t * 3 + e.swayPhase) * 0.08 + e.flash * 0.4;

      // 撞玩家：规格里只有核心血量，撞上只把妖怪弹开 + 受击反馈，不掉血
      if (
        distPlayer < e.radius + 0.58 &&
        Math.abs(pos.y - EYE) < 1.7 &&
        this.hurtCd <= 0
      ) {
        this.hurtCd = 0.9;
        e.knock.x += (-toPlayerX / (distPlayer || 1)) * 3.4;
        e.knock.z += (-toPlayerZ / (distPlayer || 1)) * 3.4;
        this.shake = Math.max(this.shake, 0.55);
        SFX.hurt();
        this.events.onHurt("player");
      }
    }
    // 妖怪之间别叠在一起
    for (let i = 0; i < alive.length; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        const a = alive[i];
        const b = alive[j];
        if (!a || !b) continue;
        const dx = b.group.position.x - a.group.position.x;
        const dz = b.group.position.z - a.group.position.z;
        const dist = Math.hypot(dx, dz);
        const min = (a.radius + b.radius) * 0.95;
        if (dist > 0.001 && dist < min) {
          const push = ((min - dist) / dist) * 0.5;
          a.group.position.x -= dx * push;
          a.group.position.z -= dz * push;
          b.group.position.x += dx * push;
          b.group.position.z += dz * push;
        }
      }
    }
    // 清掉已死的引用
    if (this.enemies.some((e) => !e.alive))
      this.enemies = this.enemies.filter((e) => e.alive);
  }

  private finishRun(victory: boolean): void {
    if (this.resultSent) return;
    this.resultSent = true;
    this.phase = "over";
    this.firingMouse = false;
    this.firingTouch = false;
    this.spawnQueue = [];
    this.betweenTimer = 0;
    if (document.pointerLockElement === this.canvas)
      document.exitPointerLock();
    const bonus = victory ? Math.ceil(this.coreHp) * 10 : 0;
    this.score += bonus;
    if (victory) {
      this.burst(CORE_POS, 60, "#ffd98a", 4.2, 1.1, 1.6);
      this.burst(CORE_POS, 40, "#5fe8d8", 3.4, 1, 1.2);
      SFX.win();
    } else {
      if (this.coreBeam) this.coreBeam.visible = false;
      this.burst(CORE_POS, 70, "#5fe8d8", 5, 1.2, 2.2);
      this.burst(CORE_POS, 40, "#ffd98a", 3.6, 1, 3);
      this.shake = 1;
      SFX.lose();
    }
    SFX.ambientStop();
    this.emitHud(true);
    this.events.onResult({
      victory,
      score: this.score,
      wave: Math.max(1, this.wave),
      kills: this.kills,
      timeSec: Math.round(this.runTime),
      accuracy:
        this.shotsFired > 0
          ? Math.round((this.shotsHit / this.shotsFired) * 100)
          : null,
      coreHp: Math.ceil(this.coreHp),
      coreHpMax: CORE_HP_MAX,
      bonus,
      grade: gradeFor(victory, this.coreHp, CORE_HP_MAX),
    });
  }

  private updateCore(dt: number, t: number): void {
    const hpRatio = clamp(this.coreHp / CORE_HP_MAX, 0, 1);
    const healthy = new THREE.Color("#2fd8c4");
    const warn = new THREE.Color("#ffb35c");
    const danger = new THREE.Color("#ff5a4d");
    const color =
      hpRatio > 0.5
        ? healthy.clone().lerp(warn, (1 - hpRatio) * 1.2)
        : warn.clone().lerp(danger, (0.5 - hpRatio) * 2);
    if (this.coreOrb) {
      const mat = this.coreOrb.material as THREE.MeshStandardMaterial;
      mat.emissive.copy(color);
      mat.emissiveIntensity =
        this.phase === "over" && this.coreHp <= 0
          ? 0.25
          : 1.35 + Math.sin(t * 2.6) * 0.3;
      const s = 1 + Math.sin(t * 2.6) * 0.06;
      this.coreOrb.scale.setScalar(s);
      this.coreOrb.position.y = CORE_POS.y + Math.sin(t * 1.7) * 0.07;
    }
    if (this.coreRing) {
      this.coreRing.rotation.z += dt * 0.8;
      this.coreRing.rotation.x = Math.PI / 2.4 + Math.sin(t * 0.9) * 0.22;
      this.coreRing.position.y = CORE_POS.y + Math.sin(t * 1.7) * 0.07;
    }
    if (this.coreBeam) {
      const mat = this.coreBeam.material as THREE.MeshBasicMaterial;
      mat.color.copy(color);
      mat.opacity = 0.09 + Math.sin(t * 2.2) * 0.035 + (1 - hpRatio) * 0.05;
    }
    if (this.coreGlow) {
      (this.coreGlow.material as THREE.SpriteMaterial).color.copy(color);
      this.coreGlow.scale.setScalar(3.2 + Math.sin(t * 2.6) * 0.35);
    }
    if (this.coreLight) {
      this.coreLight.color.copy(color);
      const flicker = hpRatio < 0.25 && this.phase === "playing"
        ? rand(-9, 5)
        : 0;
      this.coreLight.intensity = 38 + Math.sin(t * 2.6) * 7 + flicker;
    }
  }

  private updateParticles(dt: number): void {
    const p = this.particles;
    if (!p) return;
    let anyAlive = false;
    for (let i = 0; i < p.capacity; i++) {
      const life = p.life[i] ?? 0;
      if (life <= 0) continue;
      anyAlive = true;
      const next = life - dt;
      p.life[i] = next;
      if (next <= 0) {
        p.pos[i * 3 + 1] = -999;
        p.col[i * 3] = 0;
        p.col[i * 3 + 1] = 0;
        p.col[i * 3 + 2] = 0;
        continue;
      }
      p.vel[i * 3 + 1] = (p.vel[i * 3 + 1] ?? 0) - (p.grav[i] ?? 0) * dt;
      p.pos[i * 3] = (p.pos[i * 3] ?? 0) + (p.vel[i * 3] ?? 0) * dt;
      p.pos[i * 3 + 1] = (p.pos[i * 3 + 1] ?? 0) + (p.vel[i * 3 + 1] ?? 0) * dt;
      p.pos[i * 3 + 2] = (p.pos[i * 3 + 2] ?? 0) + (p.vel[i * 3 + 2] ?? 0) * dt;
      const fade = next / (p.maxLife[i] ?? 1);
      p.col[i * 3] = (p.baseCol[i * 3] ?? 0) * fade;
      p.col[i * 3 + 1] = (p.baseCol[i * 3 + 1] ?? 0) * fade;
      p.col[i * 3 + 2] = (p.baseCol[i * 3 + 2] ?? 0) * fade;
    }
    if (anyAlive) {
      p.points.geometry.attributes.position!.needsUpdate = true;
      p.points.geometry.attributes.color!.needsUpdate = true;
    }
  }

  private updatePetals(dt: number, t: number): void {
    if (this.petals) {
      const attr = this.petals.points.geometry.attributes.position!;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.petals.speeds.length; i++) {
        let y = (arr[i * 3 + 1] ?? 0) - (this.petals.speeds[i] ?? 0.4) * dt;
        let x = (arr[i * 3] ?? 0) + Math.sin(t * 0.9 + i * 1.7) * dt * 0.45;
        if (y < 0.05) y = rand(5.5, 7.5);
        if (x > 19) x = -19;
        if (x < -19) x = 19;
        arr[i * 3] = x;
        arr[i * 3 + 1] = y;
      }
      attr.needsUpdate = true;
    }
    if (this.fireflies) {
      const attr = this.fireflies.points.geometry.attributes.position!;
      const arr = attr.array as Float32Array;
      for (let i = 0; i < this.fireflies.seeds.length; i++) {
        const seed = this.fireflies.seeds[i] ?? 0;
        arr[i * 3] = (arr[i * 3] ?? 0) + Math.cos(t * 0.6 + seed) * dt * 0.22;
        arr[i * 3 + 1] =
          (arr[i * 3 + 1] ?? 1) + Math.sin(t * 1.25 + seed * 2) * dt * 0.3;
        arr[i * 3 + 2] =
          (arr[i * 3 + 2] ?? 0) + Math.sin(t * 0.5 + seed) * dt * 0.22;
      }
      attr.needsUpdate = true;
    }
  }

  private updateViewmodel(dt: number): void {
    const vm = this.viewmodel;
    if (!vm) return;
    vm.visible = this.phase === "playing" || this.phase === "paused";
    if (!vm.visible) return;
    this.lookSway.x *= Math.exp(-dt * 7);
    this.lookSway.y *= Math.exp(-dt * 7);
    const bobX = Math.sin(this.bobPhase) * 0.008;
    const bobY = Math.abs(Math.cos(this.bobPhase)) * 0.01;
    const reloadDip =
      this.reloadTimer > 0
        ? Math.sin(
            (1 - this.reloadTimer / WEAPON_SPEC.reloadTime) * Math.PI,
          )
        : 0;
    vm.position.set(
      0.23 + bobX - this.lookSway.x,
      -0.25 + bobY + this.lookSway.y +
        Math.sin(this.elapsed * 1.8) * 0.004 - reloadDip * 0.07,
      -0.55 + this.recoil * WEAPON_SPEC.gunKickM,
    );
    vm.rotation.x = this.recoil * 0.32 + reloadDip * 0.55;
    vm.rotation.z = this.lookSway.x * 1.4;
    if (this.muzzleFlash) {
      const mat = this.muzzleFlash.material as THREE.SpriteMaterial;
      mat.opacity = this.recoil > 0.5 ? (this.recoil - 0.5) * 1.7 : 0;
      this.muzzleFlash.scale.setScalar(0.3 + this.recoil * 0.3);
    }
    if (this.muzzleLight) this.muzzleLight.intensity = this.recoil * 15;
  }

  private emitHud(force = false): void {
    const hud: HudState = {
      phase: this.phase,
      wave: Math.max(1, this.wave),
      totalWaves: WAVE_PLAN.length,
      score: this.score,
      kills: this.kills,
      remaining:
        this.spawnQueue.length + this.enemies.filter((e) => e.alive).length,
      coreHp: Math.ceil(this.coreHp),
      coreHpMax: CORE_HP_MAX,
      ammo: this.ammo,
      magSize: WEAPON_SPEC.magSize,
      reloading: this.reloadTimer > 0,
      reloadProgress:
        this.reloadTimer > 0
          ? Math.round(
              (1 - this.reloadTimer / WEAPON_SPEC.reloadTime) * 100,
            ) / 100
          : 0,
      betweenSeconds:
        this.betweenTimer > 0 && this.wave >= 1
          ? Math.ceil(this.betweenTimer)
          : 0,
      spreadDeg: Math.round(this.currentSpreadDeg() * 100) / 100,
    };
    const key = JSON.stringify(hud);
    if (!force && key === this.lastHud) return;
    this.lastHud = key;
    this.events.onHud(hud);
  }
}
