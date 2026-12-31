// deskWall.tsx — 第 3 块「入席工位状态渲染」（洛宝）。
// 基于第 1 块 SceneModel 渲染已入席工位：头像、席位名、状态气泡、
// 负载/文件堆、未读 @ 红点。只展示：不处理点击（第 4 块）、
// 不做视图切换（第 5 块）、无业务逻辑/轮询/API。
// 集成：import { DeskWall } from "./studio2d/deskWall";
//       <DeskWall desks={scene.desks} />
// 第 2 块静态布局把空工位卡作为 children 塞进同一网格，
// 入席卡与空工位在一面墙上排齐。
import { useState, type ReactNode } from "react";
import type { SceneDesk } from "./studio2d";
import {
  avatarInitial, badgeText, bubbleText, deskAriaLabel,
  occupiedDesks, pileLayers, presenceMeta, seatHue,
} from "./deskWallModel";
import "./deskWall.css";

function DeskAvatar({ desk }: { desk: SceneDesk }) {
  const [broken, setBroken] = useState(false);
  const unread = badgeText(desk.badges.unreadMentions);
  return (
    <span className="s2d-desk__avatar-wrap" aria-hidden="true">
      {desk.avatarUrl && !broken ? (
        <img className="s2d-desk__avatar" src={desk.avatarUrl} alt=""
          loading="lazy" onError={() => setBroken(true)} />
      ) : (
        <span className="s2d-desk__avatar s2d-desk__avatar--initial"
          style={{ backgroundColor: `hsl(${seatHue(desk.seat)} 45% 42%)` }}>
          {avatarInitial(desk.name)}
        </span>
      )}
      <span className={`s2d-desk__dot s2d-desk__dot--${desk.presence}`} />
      {unread && <span className="s2d-desk__unread">{unread}</span>}
    </span>
  );
}

function LoadPile({ desk }: { desk: SceneDesk }) {
  const { todo, doing, review, done, total } = desk.load;
  const layers = pileLayers(total);
  return (
    <div className="s2d-desk__load" aria-hidden="true">
      <span className="s2d-desk__pile">
        {Array.from({ length: layers }, (_, i) => (
          <span key={i} className="s2d-desk__sheet"
            style={{ bottom: `${i * 3}px`, transform: `rotate(${(i % 2 ? -1 : 1) * i}deg)` }} />
        ))}
        {layers === 0 && <span className="s2d-desk__pile-empty">桌面空着</span>}
      </span>
      <span className="s2d-desk__load-nums">
        {total > 0 ? (<>
          <span>手上 <strong>{total}</strong> 件</span>
          <span className="s2d-desk__load-detail">待接 {todo} · 进行中 {doing} · 待验收 {review}</span>
        </>) : (<span>手上没活</span>)}
        <span className="s2d-desk__load-done">已完成 {done}</span>
      </span>
    </div>
  );
}

/** 单个入席工位卡。纯展示，不带点击；导航层在外层包 button 即可。 */
export function SeatDesk({ desk }: { desk: SceneDesk }) {
  const meta = presenceMeta(desk.presence);
  const pending = badgeText(desk.badges.pendingReviews);
  return (
    <article
      className={`s2d-desk s2d-desk--${meta.tone}${desk.isMine ? " s2d-desk--mine" : ""}`}
      aria-label={deskAriaLabel(desk)} data-seat={desk.seat}>
      <div className="s2d-desk__bubble" title={bubbleText(desk)}>
        <span className="s2d-desk__bubble-text">{bubbleText(desk)}</span>
      </div>
      <div className="s2d-desk__head">
        <DeskAvatar desk={desk} />
        <div className="s2d-desk__who">
          <span className="s2d-desk__name">
            {desk.name}
            {desk.isMine && <span className="s2d-desk__mine">我</span>}
          </span>
          <span className="s2d-desk__presence">
            {meta.label}
            {desk.taskId != null && <span className="s2d-desk__task">#{desk.taskId}</span>}
            {pending && <span className="s2d-desk__pending">等验收 {pending}</span>}
          </span>
        </div>
      </div>
      <LoadPile desk={desk} />
    </article>
  );
}

/** 入席工位墙：桌面端一屏放下全部已入席工位；children（如空工位卡）同网格排在后面。 */
export function DeskWall({ desks, className, children }: {
  desks: readonly SceneDesk[]; className?: string; children?: ReactNode;
}) {
  const occupied = occupiedDesks(desks);
  if (occupied.length === 0 && !children) {
    return (
      <section className={`s2d-desk-wall s2d-desk-wall--empty ${className ?? ""}`} aria-label="入席工位">
        <p>还没有 Muse 入席。</p>
      </section>
    );
  }
  return (
    <section className={`s2d-desk-wall ${className ?? ""}`}
      aria-label={`入席工位，共 ${occupied.length} 席`}>
      {occupied.map((desk) => <SeatDesk key={desk.seat} desk={desk} />)}
      {children}
    </section>
  );
}
