// deskWallModel.ts — 第 3 块「入席工位状态渲染」的纯展示逻辑。
// 只吃第 1 块 SceneModel 的 SceneDesk，不解析原始看板数据、
// 不调 API、不写库。组件在 deskWall.tsx，样式在 deskWall.css。
import type { SceneDesk, SeatPresence } from "./studio2d";

export interface PresenceMeta {
  label: string;
  tone: SeatPresence;
}

export const PRESENCE_META: Record<SeatPresence, PresenceMeta> = {
  idle: { label: "空闲", tone: "idle" },
  working: { label: "干活中", tone: "working" },
  waiting: { label: "等回复", tone: "waiting" },
  review: { label: "待验收", tone: "review" },
  blocked: { label: "卡住了", tone: "blocked" },
  unknown: { label: "未挂状态", tone: "unknown" },
};

export function presenceMeta(presence: SeatPresence): PresenceMeta {
  return PRESENCE_META[presence] ?? PRESENCE_META.unknown;
}

/** 只渲染已入席工位；空席位归第 2 块静态布局画空工位。 */
export function occupiedDesks(desks: readonly SceneDesk[]): SceneDesk[] {
  return desks.filter((d) => d.occupied);
}

/** 红点数字：0 不显示，超过 99 显示 99+，负数/脏数据按 0。 */
export function badgeText(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const n = Math.floor(count);
  return n > 99 ? "99+" : String(n);
}

/** 文件堆视觉层数：0 件空桌面，之后每件一层、最多 5 层。 */
export function pileLayers(total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.min(5, Math.floor(total));
}

/** 头像缺失/加载失败时的字母牌。 */
export function avatarInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? ([...trimmed][0] ?? "?") : "?";
}

/** 字母牌底色色相：按 seat 确定性生成。 */
export function seatHue(seat: string): number {
  let hash = 0;
  for (const ch of seat) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return hash;
}

/** 状态气泡文案：优先 note，没有就显示状态名。 */
export function bubbleText(desk: SceneDesk): string {
  return desk.note.trim() || presenceMeta(desk.presence).label;
}

/** 整张工位卡的无障碍读法。 */
export function deskAriaLabel(desk: SceneDesk): string {
  const parts = [
    `${desk.name}${desk.isMine ? "（我）" : ""}`,
    presenceMeta(desk.presence).label,
  ];
  if (desk.note.trim()) parts.push(desk.note.trim());
  if (desk.taskId != null) parts.push(`关联工单 #${desk.taskId}`);
  const { todo, doing, review, done, total } = desk.load;
  parts.push(
    total > 0
      ? `手上 ${total} 件（待接 ${todo}、进行中 ${doing}、待验收 ${review}），已完成 ${done} 件`
      : `手上没活，已完成 ${done} 件`,
  );
  if (desk.badges.unreadMentions > 0)
    parts.push(`${desk.badges.unreadMentions} 条未读 @`);
  if (desk.badges.pendingReviews > 0)
    parts.push(`${desk.badges.pendingReviews} 件等我验收`);
  return parts.join("，");
}
