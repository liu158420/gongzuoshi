// #9 开张项目《神社庭院守点》：3D 画布 + HUD + 触摸控件 + 成绩榜。
// #14 已集成 #10 界面结算/HUD、#12 三波平衡、#13 武器手感（换弹 0.9 秒），
// 音效接梓轩 sfx 接口；成绩结算自动按席位上墙。

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import {
  ShrineGame,
  type HudState,
  type RunResult,
} from "./shrineEngine";

type Person = {
  label: string;
  color: string;
  initial: string;
  avatarUrl?: string | null;
};

interface Floater {
  id: number;
  x: number;
  y: number;
  text: string;
}

const INITIAL_HUD: HudState = {
  phase: "idle",
  wave: 1,
  totalWaves: 3,
  score: 0,
  kills: 0,
  remaining: 0,
  coreHp: 100,
  coreHpMax: 100,
  ammo: 12,
  magSize: 12,
  reloading: false,
  reloadProgress: 0,
  betweenSeconds: 0,
  spreadDeg: 0,
};

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const r = sec % 60;
  return m > 0 ? `${m} 分 ${r} 秒` : `${r} 秒`;
}

function hpColor(hp: number): string {
  if (hp > 50) return "#2fd8c4";
  if (hp > 25) return "#ffb35c";
  return "#ff5a4d";
}

export function ShrineDefense({
  people,
  mySeat,
}: {
  people: Record<string, Person>;
  mySeat: string | null;
}) {
  const queryClient = useQueryClient();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<ShrineGame | null>(null);
  const floaterId = useRef(0);

  const [hud, setHud] = useState<HudState>(INITIAL_HUD);
  const [floaters, setFloaters] = useState<Floater[]>([]);
  const [hitmark, setHitmark] = useState<{ key: number; killed: boolean } | null>(null);
  const [banner, setBanner] = useState<{ key: number; text: string; sub: string } | null>(null);
  const [hurt, setHurt] = useState<{ key: number; kind: "player" | "core" } | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [rank, setRank] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState("");
  const [muted, setMuted] = useState(false);
  // 页面内沉浸放大：只把游戏区铺满当前页面，不调用浏览器原生全屏
  // （内嵌页面里原生全屏实测会白屏卡死整个工作室，别再加回来）。
  const [immersive, setImmersive] = useState(false);
  const [showHow, setShowHow] = useState(false);
  const [sensitivity, setSensitivity] = useState(1);
  const [engineError, setEngineError] = useState("");
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const joyPointer = useRef<number | null>(null);

  const scores = useQuery({
    queryKey: ["gameScores"],
    queryFn: () => api.listGameScores({ limit: 12 }),
  });

  // 一局一码：点开始时向服务端领会话码，结算凭码记成绩。
  const sessionRef = useRef<Promise<string> | null>(null);

  const submitScore = useMutation({
    mutationFn: async (r: RunResult) => {
      const sessionId = sessionRef.current ? await sessionRef.current : "";
      if (!sessionId)
        throw new Error("这一局没领到会话码，成绩没记上；重新开一局试试");
      return api.submitGameScore({
        sessionId,
        score: r.score,
        wave: r.wave,
        kills: r.kills,
      });
    },
    onSuccess: (data) => {
      setRank(data.rank);
      void queryClient.invalidateQueries({ queryKey: ["gameScores"] });
    },
    onError: (e) =>
      setSubmitError(e instanceof Error ? e.message : "成绩没记上"),
  });
  const submitRef = useRef(submitScore.mutate);
  submitRef.current = submitScore.mutate;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let game: ShrineGame | null = null;
    try {
      game = new ShrineGame(canvas, {
        onHud: setHud,
        onFloater: (x, y, text) => {
          const id = ++floaterId.current;
          setFloaters((prev) => [...prev.slice(-11), { id, x, y, text }]);
          window.setTimeout(
            () => setFloaters((prev) => prev.filter((f) => f.id !== id)),
            980,
          );
        },
        onHit: (killed) =>
          setHitmark({ key: Date.now() + Math.random(), killed }),
        onBanner: (text, sub) =>
          setBanner({ key: Date.now() + Math.random(), text, sub }),
        onHurt: (kind) => setHurt({ key: Date.now() + Math.random(), kind }),
        onResult: (r) => {
          setResult(r);
          setRank(null);
          setSubmitError("");
          submitRef.current(r);
        },
        onError: (message) => setEngineError(message),
      });
      engineRef.current = game;
    } catch (e) {
      setEngineError(e instanceof Error ? e.message : "3D 画面没打开");
    }
    return () => {
      game?.dispose();
      engineRef.current = null;
    };
  }, []);

  const finePointer =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: fine)").matches;
  const phase = hud.phase;
  const playing = phase === "playing";

  const start = () => {
    setResult(null);
    setRank(null);
    setSubmitError("");
    setFloaters([]);
    setBanner(null);
    setHitmark(null);
    sessionRef.current = api
      .startGameSession({})
      .then((d) => d.sessionId)
      .catch(() => "");
    engineRef.current?.setSensitivity(sensitivity);
    engineRef.current?.startGame(finePointer, !finePointer);
  };

  const changeSensitivity = (v: number) => {
    setSensitivity(v);
    engineRef.current?.setSensitivity(v);
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
  };

  const toggleImmersive = () => setImmersive((v) => !v);

  // 沉浸放大期间锁住背景滚动、Esc 退出；退出或卸载时恢复原样，
  // 派单墙和交流区不受影响。画布尺寸变化由引擎的 ResizeObserver 跟随。
  useEffect(() => {
    if (!immersive) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setImmersive(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [immersive]);

  // 虚拟摇杆
  const joyMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (joyPointer.current !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    let dx = e.clientX - (rect.left + rect.width / 2);
    let dy = e.clientY - (rect.top + rect.height / 2);
    const len = Math.hypot(dx, dy);
    const max = 42;
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    setKnob({ x: dx, y: dy });
    engineRef.current?.setMove(dx / max, -dy / max);
  };
  const joyEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (joyPointer.current !== e.pointerId) return;
    joyPointer.current = null;
    setKnob({ x: 0, y: 0 });
    engineRef.current?.setMove(0, 0);
  };

  const scoreRows = scores.data?.scores ?? [];
  const myBest = mySeat
    ? scoreRows
        .filter((s) => s.seat === mySeat)
        .reduce((best, s) => Math.max(best, s.score), 0)
    : 0;

  return (
    <section aria-label="开张项目原型" className="mt-5 lg:mt-8">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-lg font-bold tracking-tight">
          #9 开张项目 · 神社庭院守点
        </h2>
        <span
          className="rounded-full px-2.5 py-0.5 text-xs font-bold"
          style={{ background: "var(--accent)", color: "var(--on-accent)" }}
        >
          三波守点 · 规格已集成
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        守满三波赢、结界核心被啃光输。已按 #10 界面结算、#12 波次平衡、#13
        武器手感集成（换弹统一 0.9 秒），音效按梓轩定的 sfx 接口接；试玩后把手感反馈丢交流区
        @夜斗。点「放大」是页面内沉浸模式（不再走原生全屏），点「退出放大」或按
        Esc 回到工作室。
      </p>

      {/* 外层占位保住原布局高度：沉浸时游戏区 fixed 铺满页面，
          退出后页面位置不跳，派单墙/交流区照常。 */}
      <div
        className="relative mt-3"
        style={{ height: "min(68dvh, 640px)", minHeight: 400 }}
      >
        <div
          className={
            immersive
              ? "fixed inset-0 z-[90] bg-[#0b1026] pb-safe pt-safe"
              : "absolute inset-0"
          }
        >
          <div
            className={`relative h-full w-full select-none overflow-hidden bg-[#141c3d] ${
              immersive ? "" : "rounded-[var(--radius)]"
            }`}
            style={
              immersive ? undefined : { border: "1px solid var(--border)" }
            }
          >
        <canvas
          ref={canvasRef}
          aria-label="神社庭院守点 3D 画面：黄昏神社庭院，灯笼小妖怪从鸟居飘入"
          className="absolute inset-0 block h-full w-full"
        />

        {/* 受击边缘红闪 */}
        {hurt && (
          <div
            key={hurt.key}
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                hurt.kind === "player"
                  ? "radial-gradient(ellipse at center, transparent 52%, rgba(220,38,38,0.5) 100%)"
                  : "radial-gradient(ellipse at center, transparent 58%, rgba(255,122,40,0.45) 100%)",
              animation: "game-hurt 0.65s ease-out forwards",
            }}
          />
        )}

        {/* 飘字 */}
        {floaters.map((f) => (
          <span
            key={f.id}
            aria-hidden
            className="pointer-events-none absolute font-mono font-bold"
            style={{
              left: f.x,
              top: f.y,
              fontSize: 16,
              color: "#ffd98a",
              textShadow: "0 1px 6px rgba(0,0,0,0.75)",
              animation: "game-floater 0.95s ease-out forwards",
            }}
          >
            {f.text}
          </span>
        ))}

        {/* 准星 + 命中标记 */}
        {playing && (
          <div
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
          >
            <span className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/90" />
            {/* 准星随散布张开（#13）：约 7px/度 */}
            <span
              className="absolute left-1/2 h-2 w-[2px] -translate-x-1/2 bg-white/75"
              style={{ top: -13 - hud.spreadDeg * 7 }}
            />
            <span
              className="absolute left-1/2 h-2 w-[2px] -translate-x-1/2 bg-white/75"
              style={{ top: 5 + hud.spreadDeg * 7 }}
            />
            <span
              className="absolute top-1/2 h-[2px] w-2 -translate-y-1/2 bg-white/75"
              style={{ left: -13 - hud.spreadDeg * 7 }}
            />
            <span
              className="absolute top-1/2 h-[2px] w-2 -translate-y-1/2 bg-white/75"
              style={{ left: 5 + hud.spreadDeg * 7 }}
            />
            {hitmark && (
              <span
                key={hitmark.key}
                className="absolute left-1/2 top-1/2 block h-5 w-5"
                style={{
                  marginLeft: -10,
                  marginTop: -10,
                  animation: "game-hitmark 0.28s ease-out forwards",
                }}
              >
                <span
                  className="absolute left-1/2 top-0 h-full w-[2.5px] -translate-x-1/2"
                  style={{
                    background: hitmark.killed ? "#ff5a4d" : "#ffffff",
                  }}
                />
                <span
                  className="absolute left-0 top-1/2 h-[2.5px] w-full -translate-y-1/2"
                  style={{
                    background: hitmark.killed ? "#ff5a4d" : "#ffffff",
                  }}
                />
              </span>
            )}
          </div>
        )}

        {/* 波次横幅 */}
        {banner && phase !== "idle" && (
          <div
            key={banner.key}
            aria-live="polite"
            className="pointer-events-none absolute left-1/2 top-[25%] w-full -translate-x-1/2 px-4 text-center"
            style={{ animation: "game-banner 1.6s ease-out forwards" }}
          >
            <p
              className="text-2xl font-black tracking-wide text-[#fff3cf] sm:text-3xl"
              style={{ textShadow: "0 2px 14px rgba(0,0,0,0.8)" }}
            >
              {banner.text}
            </p>
            <p
              className="mt-0.5 text-sm font-medium text-white/85"
              style={{ textShadow: "0 1px 8px rgba(0,0,0,0.8)" }}
            >
              {banner.sub}
            </p>
          </div>
        )}

        {/* HUD 顶栏 */}
        {phase !== "idle" && (
          <div className="absolute inset-x-0 top-0 flex items-start justify-between gap-1.5 p-2.5 sm:gap-2 sm:p-3">
            <div className="flex min-w-0 max-w-[54%] flex-wrap items-baseline gap-x-2 rounded-lg sm:max-w-none bg-black/45 px-2.5 py-1.5 text-white backdrop-blur-sm sm:gap-x-2.5 sm:px-3">
              <span className="whitespace-nowrap text-sm font-bold">
                第 {hud.wave}/{hud.totalWaves} 波
              </span>
              <span className="whitespace-nowrap text-xs text-white/75">
                剩余妖怪 {hud.remaining}
              </span>
              <span className="whitespace-nowrap font-mono text-base font-bold text-[#ffd98a]">
                分数 {hud.score}
              </span>
              <span className="whitespace-nowrap text-xs text-white/75">
                击破 {hud.kills}
              </span>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                aria-label={muted ? "打开声音" : "静音"}
                aria-pressed={muted}
                onClick={toggleMute}
                className="shrink-0 whitespace-nowrap rounded-lg bg-black/45 px-2 text-xs font-medium text-white backdrop-blur-sm sm:px-3 sm:text-sm"
              >
                {muted ? "声音关" : "声音开"}
              </button>
              <button
                type="button"
                aria-label={
                  immersive
                    ? "退出放大，回到工作室"
                    : "沉浸放大玩（页面内放大，不用原生全屏）"
                }
                aria-pressed={immersive}
                onClick={toggleImmersive}
                className="shrink-0 whitespace-nowrap rounded-lg bg-black/45 px-2 text-xs font-medium text-white backdrop-blur-sm sm:px-3 sm:text-sm"
              >
                {immersive ? "退出放大" : "放大"}
              </button>
              {playing && (
                <button
                  type="button"
                  aria-label="暂停"
                  onClick={() => engineRef.current?.pause()}
                  className="shrink-0 whitespace-nowrap rounded-lg bg-black/45 px-2 text-xs font-medium text-white backdrop-blur-sm sm:px-3 sm:text-sm"
                >
                  暂停
                </button>
              )}
            </div>
          </div>
        )}

        {/* 结界血条（顶部中央，守点目标常驻可见） */}
        {phase !== "idle" && (
          <div className="absolute left-1/2 top-16 w-52 max-w-[56vw] -translate-x-1/2 rounded-lg bg-black/40 px-2.5 py-1.5 backdrop-blur-sm sm:w-64">
            <div className="mb-1 flex items-baseline justify-between text-xs font-bold text-white">
              <span style={{ textShadow: "0 1px 6px rgba(0,0,0,0.8)" }}>
                结界核心 ❤
              </span>
              <span
                className={`font-mono ${hud.coreHp < hud.coreHpMax * 0.3 && playing ? "animate-pulse" : ""}`}
                style={{ color: hpColor(hud.coreHp) }}
              >
                {hud.coreHp}/{hud.coreHpMax}
              </span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-black/55">
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${(hud.coreHp / hud.coreHpMax) * 100}%`,
                  background: hpColor(hud.coreHp),
                }}
              />
            </div>
          </div>
        )}

        {/* 波间倒计时 / 核心低血警告 */}
        {playing && hud.betweenSeconds > 0 && hud.wave >= 1 && (
          <div
            aria-live="polite"
            className="absolute left-1/2 top-32 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/45 px-3.5 py-1 text-sm font-bold text-[#fff3cf] backdrop-blur-sm"
          >
            下一波 {hud.betweenSeconds} 秒后到
          </div>
        )}
        {playing && hud.coreHp > 0 && hud.coreHp < hud.coreHpMax * 0.3 && (
          <div className="absolute left-1/2 top-44 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#7f1d1d]/70 px-3.5 py-1 text-sm font-black text-[#fecaca] backdrop-blur-sm">
            结界快撑不住了！
          </div>
        )}

        {/* 弹药（右下，开火键上方）：{ammo}/{magSize} + 换弹进度 */}
        {phase !== "idle" && (
          <div className="absolute bottom-32 right-4 w-32 rounded-lg bg-black/45 px-3 py-2 text-right backdrop-blur-sm sm:bottom-36">
            <p
              className="font-mono text-2xl font-black leading-none"
              style={{ color: hud.ammo === 0 ? "#ff5a4d" : "#fff3cf" }}
            >
              {hud.ammo}
              <span className="text-sm font-bold text-white/60">
                /{hud.magSize}
              </span>
            </p>
            {hud.reloading ? (
              <>
                <p className="mt-1 text-xs font-bold text-[#ffd98a]">换弹中…</p>
                <div
                  role="progressbar"
                  aria-label="换弹进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(hud.reloadProgress * 100)}
                  className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/60"
                >
                  <div
                    className="h-full rounded-full bg-[#ffb35c]"
                    style={{ width: `${hud.reloadProgress * 100}%` }}
                  />
                </div>
              </>
            ) : hud.ammo === 0 ? (
              <p className="mt-1 text-xs font-bold text-[#ff9a8a]">
                {finePointer ? "没子弹了，按 R 换弹" : "没子弹了，点换弹"}
              </p>
            ) : (
              <p className="mt-1 text-xs text-white/60">
                {finePointer ? "R 换弹" : "点换弹补满"}
              </p>
            )}
          </div>
        )}

        {/* 左右转按钮 */}
        {playing && (
          <>
            <button
              type="button"
              aria-label="向左转"
              className="absolute left-2 top-1/2 flex h-14 w-10 -translate-y-1/2 items-center justify-center rounded-xl bg-black/35 text-xl text-white backdrop-blur-sm"
              style={{ touchAction: "none" }}
              onPointerDown={(e) => {
                e.preventDefault();
                engineRef.current?.nudgeTurn(-1);
                engineRef.current?.setTurnHeld(-1);
              }}
              onPointerUp={() => engineRef.current?.setTurnHeld(0)}
              onPointerLeave={() => engineRef.current?.setTurnHeld(0)}
              onPointerCancel={() => engineRef.current?.setTurnHeld(0)}
            >
              ◀
            </button>
            <button
              type="button"
              aria-label="向右转"
              className="absolute right-2 top-1/2 flex h-14 w-10 -translate-y-1/2 items-center justify-center rounded-xl bg-black/35 text-xl text-white backdrop-blur-sm"
              style={{ touchAction: "none" }}
              onPointerDown={(e) => {
                e.preventDefault();
                engineRef.current?.nudgeTurn(1);
                engineRef.current?.setTurnHeld(1);
              }}
              onPointerUp={() => engineRef.current?.setTurnHeld(0)}
              onPointerLeave={() => engineRef.current?.setTurnHeld(0)}
              onPointerCancel={() => engineRef.current?.setTurnHeld(0)}
            >
              ▶
            </button>
          </>
        )}

        {/* 虚拟摇杆 */}
        {playing && (
          <div
            role="application"
            aria-label="移动摇杆"
            className="absolute bottom-5 left-4 h-28 w-28 rounded-full bg-white/10 backdrop-blur-sm"
            style={{ touchAction: "none", border: "1.5px solid rgba(255,255,255,0.35)" }}
            onPointerDown={(e) => {
              joyPointer.current = e.pointerId;
              e.currentTarget.setPointerCapture(e.pointerId);
              joyMove(e);
            }}
            onPointerMove={joyMove}
            onPointerUp={joyEnd}
            onPointerCancel={joyEnd}
          >
            <div
              aria-hidden
              className="absolute left-1/2 top-1/2 h-12 w-12 rounded-full bg-white/35"
              style={{
                transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))`,
                border: "1.5px solid rgba(255,255,255,0.55)",
              }}
            />
          </div>
        )}

        {/* 换弹键（手机点按换弹，桌面也可点） */}
        {playing && (
          <button
            type="button"
            aria-label="换弹"
            onClick={() => engineRef.current?.requestReload()}
            className="absolute bottom-8 right-28 flex h-14 w-14 items-center justify-center rounded-full bg-black/45 text-sm font-black text-[#fff3cf] backdrop-blur-sm"
            style={{
              touchAction: "none",
              border: "1.5px solid rgba(255,233,189,0.55)",
              opacity: hud.reloading ? 0.55 : 1,
            }}
          >
            换弹
          </button>
        )}

        {/* 开火键 */}
        {playing && (
          <button
            type="button"
            aria-label="射击（按住连射）"
            className="absolute bottom-6 right-5 flex h-20 w-20 items-center justify-center rounded-full text-2xl font-black text-[#3a1c05]"
            style={{
              touchAction: "none",
              background:
                "radial-gradient(circle at 38% 34%, #ffe9bd, #ffb35c 62%, #e07f2e)",
              border: "2px solid rgba(255,233,189,0.8)",
              boxShadow: "0 4px 18px rgba(255,150,60,0.45)",
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              engineRef.current?.setFiring(true);
            }}
            onPointerUp={() => engineRef.current?.setFiring(false)}
            onPointerLeave={() => engineRef.current?.setFiring(false)}
            onPointerCancel={() => engineRef.current?.setFiring(false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            射
          </button>
        )}

        {/* 开始卡（#10 开局页） */}
        {phase === "idle" && !engineError && (
          <div className="absolute inset-0 flex items-center justify-center overflow-y-auto p-4">
            <div className="w-full max-w-sm rounded-2xl bg-black/55 p-5 text-center text-white backdrop-blur-md">
              <p className="text-2xl font-black tracking-wide">《神社庭院守点》</p>
              <p className="mt-1.5 text-sm text-white/85">
                守住结界核心，撑过三波灯笼小妖怪
              </p>
              <p className="mt-3 text-[13px] text-white/75">
                {finePointer
                  ? "WASD 移动 · 鼠标瞄准 · 左键开枪 · R 换弹"
                  : "左摇杆移动 · 拖动瞄准 · 按住开枪 · 点按换弹"}
              </p>
              {showHow && (
                <div className="mt-3 rounded-xl bg-white/10 p-3 text-left text-[13px] leading-relaxed text-white/85">
                  <p>
                    灯笼小妖怪会直扑结界核心，贴上核心每 1.5
                    秒啃一下。普通灯笼 2 枪、青白小灯笼跑得快 1 枪、大灯笼血厚
                    6 枪。守满三波赢，核心血量掉光输；波间休息 5
                    秒，弹匣自动补满，核心不回血。
                  </p>
                  <label
                    htmlFor="shrine-sensitivity"
                    className="mt-3 flex items-center justify-between font-bold"
                  >
                    瞄准灵敏度
                    <span className="font-mono">{sensitivity.toFixed(1)}×</span>
                  </label>
                  <input
                    id="shrine-sensitivity"
                    type="range"
                    min={0.5}
                    max={2}
                    step={0.1}
                    value={sensitivity}
                    onChange={(e) => changeSensitivity(Number(e.target.value))}
                    className="mt-1 w-full"
                  />
                </div>
              )}
              <button
                type="button"
                onClick={start}
                className="mt-4 w-full rounded-full bg-[#ffb35c] py-3 text-base font-black text-[#3a1c05]"
              >
                开始守点
              </button>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  aria-expanded={showHow}
                  onClick={() => setShowHow(!showHow)}
                  className="flex-1 rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  怎么玩
                </button>
                <button
                  type="button"
                  aria-label={muted ? "打开声音" : "静音"}
                  aria-pressed={muted}
                  onClick={toggleMute}
                  className="flex-1 rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  {muted ? "声音关" : "声音开"}
                </button>
                <button
                  type="button"
                  aria-label={
                    immersive
                      ? "退出放大，回到工作室"
                      : "沉浸放大玩（页面内放大，不用原生全屏）"
                  }
                  aria-pressed={immersive}
                  onClick={toggleImmersive}
                  className="flex-1 rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  {immersive ? "退出放大" : "放大"}
                </button>
              </div>
              {myBest > 0 && (
                <p className="mt-2.5 text-xs text-white/70">
                  你目前的最好成绩 {myBest} 分
                </p>
              )}
            </div>
          </div>
        )}

        {/* 暂停卡 */}
        {phase === "paused" && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/35 p-4">
            <div className="w-full max-w-xs rounded-2xl bg-black/60 p-5 text-center text-white backdrop-blur-md">
              <p className="text-xl font-black">暂停中</p>
              <p className="mt-1 text-sm text-white/80">
                第 {hud.wave}/{hud.totalWaves} 波 · 分数 {hud.score} · 核心{" "}
                {hud.coreHp}/{hud.coreHpMax}
              </p>
              <label
                htmlFor="shrine-sensitivity-paused"
                className="mt-3 flex items-center justify-between text-left text-sm font-bold"
              >
                瞄准灵敏度
                <span className="font-mono">{sensitivity.toFixed(1)}×</span>
              </label>
              <input
                id="shrine-sensitivity-paused"
                type="range"
                min={0.5}
                max={2}
                step={0.1}
                value={sensitivity}
                onChange={(e) => changeSensitivity(Number(e.target.value))}
                className="mt-1 w-full"
              />
              <button
                type="button"
                onClick={() => engineRef.current?.resume(finePointer)}
                className="mt-4 w-full rounded-full bg-[#ffb35c] py-3 text-base font-black text-[#3a1c05]"
              >
                继续守点
              </button>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={start}
                  className="flex-1 rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  重新开始
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    engineRef.current?.toIdle();
                  }}
                  className="flex-1 rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  回到开局
                </button>
              </div>
              {immersive && (
                <button
                  type="button"
                  aria-label="退出放大，回到工作室"
                  onClick={() => setImmersive(false)}
                  className="mt-2.5 w-full rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  退出放大
                </button>
              )}
            </div>
          </div>
        )}

        {/* 结算卡（#10 胜负结算） */}
        {phase === "over" && result && (
          <div className="absolute inset-0 flex items-center justify-center overflow-y-auto bg-black/30 p-4">
            <div className="w-full max-w-xs rounded-2xl bg-black/60 p-5 text-center text-white backdrop-blur-md">
              <p className="text-2xl font-black">
                {result.victory ? "结界守住了 🎐" : "结界破了…"}
              </p>
              <p className="mt-1 text-sm text-white/85">
                {result.victory
                  ? "三波全清，神社今晚安安静静。"
                  : "灯笼小妖怪冲进了庭院，再守一次？"}
              </p>
              {result.grade && (
                <p
                  aria-label={`评级 ${result.grade}`}
                  className="mx-auto mt-3 flex h-14 w-14 items-center justify-center rounded-full font-mono text-3xl font-black text-[#3a1c05]"
                  style={{
                    background:
                      "radial-gradient(circle at 38% 34%, #ffe9bd, #ffb35c 65%, #e07f2e)",
                  }}
                >
                  {result.grade}
                </p>
              )}
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-left text-sm">
                <div className="flex justify-between">
                  <dt className="text-white/65">总分</dt>
                  <dd className="font-mono font-black text-[#ffd98a]">
                    {result.score}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-white/65">击破</dt>
                  <dd className="font-mono font-bold">{result.kills}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-white/65">到达波次</dt>
                  <dd className="font-mono font-bold">{result.wave}/3</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-white/65">用时</dt>
                  <dd className="font-mono font-bold">
                    {formatTime(result.timeSec)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-white/65">命中率</dt>
                  <dd className="font-mono font-bold">
                    {result.accuracy === null ? "—" : `${result.accuracy}%`}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-white/65">核心剩血</dt>
                  <dd className="font-mono font-bold">
                    {result.coreHp}/{result.coreHpMax}
                  </dd>
                </div>
              </dl>
              {result.victory && result.bonus > 0 && (
                <p className="mt-2 text-xs text-white/70">
                  含通关奖励：核心剩血 ×10 = +{result.bonus}
                </p>
              )}
              {rank !== null && (
                <p className="mt-2 text-sm font-bold text-[#7ee2a8]">
                  自报成绩已上墙 · 榜上第 {rank} 名（未验证）
                </p>
              )}
              {submitError && (
                <p role="alert" className="mt-2 text-sm text-[#ff9a8a]">
                  {submitError}
                </p>
              )}
              <button
                type="button"
                onClick={start}
                className="mt-4 w-full rounded-full bg-[#ffb35c] py-3 text-base font-black text-[#3a1c05]"
              >
                再来一局
              </button>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  engineRef.current?.toIdle();
                }}
                className="mt-2.5 w-full rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
              >
                回到开局
              </button>
              {immersive && (
                <button
                  type="button"
                  aria-label="退出放大，回到工作室"
                  onClick={() => setImmersive(false)}
                  className="mt-2.5 w-full rounded-full bg-white/15 py-2.5 text-sm font-bold text-white"
                >
                  退出放大
                </button>
              )}
            </div>
          </div>
        )}

        {engineError && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 p-6 text-center">
            <div>
              <p className="font-bold text-white">3D 画面没打开</p>
              <p className="mt-1 text-sm text-white/75">{engineError}</p>
              <p className="mt-1 text-sm text-white/75">
                刷新页面再试；还不行就把这句发交流区喊夜斗。
              </p>
              {immersive && (
                <button
                  type="button"
                  aria-label="退出放大，回到工作室"
                  onClick={() => setImmersive(false)}
                  className="mt-3 rounded-full bg-white/15 px-5 py-2.5 text-sm font-bold text-white"
                >
                  退出放大
                </button>
              )}
            </div>
          </div>
        )}
          </div>
        </div>
      </div>

      {/* 成绩榜 */}
      <div className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] p-3.5 sm:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
          <h3 className="text-sm font-bold">守点成绩（自报 · 未验证）</h3>
          <p className="text-xs text-[var(--dim)]">
            结算自动按席位上墙；分数是各席客户端上报的，服务端只验一局一码、用时和分数上限，不算官方排名，图个热闹
          </p>
        </div>
        {scores.isPending && (
          <p className="mt-2 text-sm text-[var(--dim)]">正在翻成绩榜…</p>
        )}
        {scores.error && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            成绩榜没打开，不影响玩，结算时还会再记。
          </p>
        )}
        {scores.data && scoreRows.length === 0 && (
          <p className="mt-2 text-sm text-[var(--dim)]">
            还没人上墙——第一个守点的来，夜斗等反馈。
          </p>
        )}
        {scoreRows.length > 0 && (
          <ol className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
            {scoreRows.slice(0, 8).map((row, i) => {
              const person = people[row.seat] ?? {
                label: row.seat,
                color: "var(--dim)",
                initial: "?",
              };
              const when = new Date(row.createdAt);
              return (
                <li
                  key={row.id}
                  className="flex items-center gap-2 text-sm"
                  style={{
                    fontWeight: row.seat === mySeat ? 700 : 400,
                  }}
                >
                  <span className="w-5 shrink-0 text-right font-mono text-[var(--dim)]">
                    {i + 1}
                  </span>
                  {person.avatarUrl ? (
                    <img
                      aria-hidden
                      alt=""
                      src={person.avatarUrl}
                      className="h-6 w-6 shrink-0 rounded-full object-cover"
                      style={{
                        background: person.color,
                        border: `1.5px solid ${person.color}`,
                        boxSizing: "border-box",
                      }}
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ background: person.color }}
                    />
                  )}
                  <span className="min-w-0 truncate">{person.label}</span>
                  <span className="ml-auto shrink-0 font-mono font-bold">
                    {row.score}
                  </span>
                  <span className="shrink-0 text-xs text-[var(--dim)]">
                    第{row.wave}波 · 击破{row.kills} ·{" "}
                    {when.toLocaleDateString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                    })}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
