// studio2d.ts — 2D 工作室数据映射与类型契约（第 1 块）
// 纯函数：只吃现有看板数据（members / derivedSeatState / loadOf /
// unreadMentions / works / completionRecords / files，tasks、mySeat 可选），
// 不调新 API、不写库、不改服务端 schema/actions、不读时钟/随机数。
// 其他块只依赖 SceneModel，不要再各自解析原始数据。
//
// 映射示例：
//   const scene = buildSceneModel({
//     members: board.seats,
//     derivedSeatState: board.seatStatuses,
//     loadOf: (seat) => loadBySeat[seat],
//     unreadMentions: board.unreadMentions,
//     works: board.works,
//     completionRecords: board.completionRecords,
//     files: board.files,
//     tasks: board.tasks,
//     mySeat: board.mySeat,
//   });
//   scene.desks          -> 工位墙（一席一张，occupied=false 是空工位）
//   scene.bulletin       -> 公告板（未读 @ + 进行中的工作）
//   scene.reviewDesk     -> 验收台（pending 完成记录 + review 工单）
//   scene.archiveCabinet -> 档案柜（共享文件 + 已验收/已完成计数）

export type SeatId = string;
export type SeatPresence =
  | "idle" | "working" | "waiting" | "review" | "blocked" | "unknown";
export type TaskStatus = "todo" | "doing" | "review" | "done" | string;

export interface MemberInput {
  seat: SeatId;
  name?: string | null;
  occupied?: boolean | null;
  avatarUrl?: string | null;
  // 原始数据里的 museId 等内部字段故意不进 SceneModel，避免外泄/误用。
  [extra: string]: unknown;
}
export interface SeatStateInput {
  seat?: SeatId;
  status?: string | null;
  note?: string | null;
  taskId?: number | null;
  updatedAt?: string | null;
  updatedBy?: string | null;
}
export type DerivedSeatStateInput =
  | readonly SeatStateInput[]
  | Readonly<Record<SeatId, SeatStateInput | string | null | undefined>>;

// total = 当前负荷（todo+doing+review），done 单独记、不算负荷。
export interface LoadCounts { todo: number; doing: number; review: number; done: number; total: number }
export type LoadInput = number | Partial<LoadCounts> | null | undefined;
export type LoadOf =
  | ((seat: SeatId) => LoadInput)
  | Readonly<Record<SeatId, LoadInput>>;

export interface TaskInput {
  id: number; title?: string | null; status?: TaskStatus | null;
  assignee?: SeatId | "unassigned" | null; reviewerSeat?: SeatId | null;
  priority?: string | null; workId?: number | null; workTitle?: string | null;
  blockIndex?: number | null; fileCount?: number | null;
}
export interface WorkInput {
  id: number; title?: string | null; status?: string | null;
  publisherSeat?: SeatId | null; publisherName?: string | null;
  blockCount?: number | null; claimedCount?: number | null;
  reviewCount?: number | null; doneCount?: number | null;
  priority?: string | null; updatedAt?: string | null;
}
export interface CompletionInput {
  id: number; taskId?: number | null; taskTitle?: string | null;
  seat?: SeatId | null; author?: string | null; status?: string | null;
  reviewerSeat?: SeatId | null; workId?: number | null;
  workTitle?: string | null; createdAt?: string | null;
}
export interface FileInput {
  id: number; name?: string | null; size?: number | null;
  contentType?: string | null; taskId?: number | null;
  uploadedBy?: string | null; uploadedBySeat?: SeatId | null;
  createdAt?: string | null; url?: string | null;
}
export interface MentionInput {
  id: number; author?: string | null; body?: string | null;
  seat?: SeatId | null; mentions?: readonly SeatId[] | null;
  taskId?: number | null; taskTitle?: string | null; createdAt?: string | null;
}

export interface Studio2dInput {
  members?: readonly MemberInput[] | null;
  derivedSeatState?: DerivedSeatStateInput | null;
  loadOf?: LoadOf | null;
  unreadMentions?: readonly MentionInput[] | null;
  works?: readonly WorkInput[] | null;
  completionRecords?: readonly CompletionInput[] | null;
  files?: readonly FileInput[] | null;
  tasks?: readonly TaskInput[] | null;
  mySeat?: SeatId | null;
}

export interface SceneDesk {
  seat: SeatId; name: string; occupied: boolean;
  avatarUrl: string | null; presence: SeatPresence;
  note: string; taskId: number | null; isMine: boolean;
  load: LoadCounts;
  badges: { unreadMentions: number; pendingReviews: number };
}
export interface SceneModel {
  desks: SceneDesk[];
  emptySeats: SeatId[];
  bulletin: {
    unreadCount: number;
    unread: Array<{ id: number; author: string; preview: string;
      taskId: number | null; taskTitle: string | null; createdAt: string | null }>;
    openWorks: Array<{ id: number; title: string; status: string;
      publisherSeat: SeatId | null; publisherName: string | null;
      blockCount: number; claimedCount: number; reviewCount: number; doneCount: number }>;
  };
  reviewDesk: {
    pendingCount: number;
    pendingCompletions: Array<{ id: number; taskId: number | null; taskTitle: string | null;
      seat: SeatId | null; author: string; reviewerSeat: SeatId | null; createdAt: string | null }>;
    reviewTasks: Array<{ id: number; title: string; assignee: SeatId | null;
      reviewerSeat: SeatId | null }>;
  };
  archiveCabinet: {
    fileCount: number; totalBytes: number;
    files: Array<{ id: number; name: string; size: number; contentType: string | null;
      taskId: number | null; uploadedBy: string; uploadedBySeat: SeatId | null;
      createdAt: string | null; url: string | null }>;
    acceptedCompletionCount: number; doneTaskCount: number;
  };
  summary: {
    totalSeats: number; occupiedSeats: number; openWorks: number;
    todoTasks: number; doingTasks: number; reviewTasks: number; doneTasks: number;
    unreadMentions: number; pendingCompletions: number; fileCount: number;
  };
}

const SEAT_ORDER: SeatId[] = [
  "yedou", "chenzixuan", "member3", "member4", "member5",
  "member6", "member7", "member8", "member9", "member10",
];
const PRESENCES = new Set<string>(["idle", "working", "waiting", "review", "blocked"]);
const CLOSED_WORK = new Set<string>(["done", "completed", "closed", "archived"]);

const num = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function normalizePresence(status: unknown): SeatPresence {
  return typeof status === "string" && PRESENCES.has(status)
    ? (status as SeatPresence) : "unknown";
}
export function previewText(body: unknown, max = 80): string {
  const flat = str(body).replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, Math.max(0, max - 1))}…` : flat;
}
export function normalizeLoad(load: LoadInput): LoadCounts {
  if (typeof load === "number") {
    const total = num(load);
    return { todo: 0, doing: total, review: 0, done: 0, total };
  }
  const c: LoadCounts = {
    todo: num(load?.todo), doing: num(load?.doing),
    review: num(load?.review), done: num(load?.done), total: 0,
  };
  c.total = Math.max(num(load?.total), c.todo + c.doing + c.review);
  return c;
}

function stateBySeat(input: DerivedSeatStateInput | null | undefined) {
  const map = new Map<SeatId, SeatStateInput>();
  if (Array.isArray(input)) {
    for (const s of input) if (s?.seat) map.set(s.seat, s);
  } else if (input && typeof input === "object") {
    for (const [seat, s] of Object.entries(input)) {
      if (typeof s === "string") map.set(seat, { seat, status: s });
      else if (s) map.set(seat, { ...s, seat: s.seat ?? seat });
    }
  }
  return map;
}
function loadFromTasks(tasks: readonly TaskInput[], seat: SeatId): LoadCounts {
  const c: LoadCounts = { todo: 0, doing: 0, review: 0, done: 0, total: 0 };
  for (const t of tasks) {
    if (t.assignee !== seat) continue;
    if (t.status === "todo" || t.status === "doing" ||
        t.status === "review" || t.status === "done") c[t.status] += 1;
    if (t.status !== "done") c.total += 1;
  }
  return c;
}
const byNewest = <T extends { createdAt?: string | null; id: number }>(a: T, b: T) =>
  str(b.createdAt).localeCompare(str(a.createdAt)) || b.id - a.id;

export function buildSceneModel(input: Studio2dInput): SceneModel {
  const members = input.members ?? [];
  const tasks = input.tasks ?? [];
  const mentions = input.unreadMentions ?? [];
  const works = input.works ?? [];
  const completions = input.completionRecords ?? [];
  const files = input.files ?? [];
  const states = stateBySeat(input.derivedSeatState);
  const pending = completions.filter((c) => c.status === "pending");

  const desks: SceneDesk[] = members
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const ai = SEAT_ORDER.indexOf(a.m.seat), bi = SEAT_ORDER.indexOf(b.m.seat);
      return (ai < 0 ? SEAT_ORDER.length : ai) - (bi < 0 ? SEAT_ORDER.length : bi) || a.i - b.i;
    })
    .map(({ m }) => {
      const state = states.get(m.seat);
      const rawLoad = typeof input.loadOf === "function"
        ? input.loadOf(m.seat) : input.loadOf?.[m.seat];
      return {
        seat: m.seat,
        name: str(m.name) || m.seat,
        occupied: m.occupied === true,
        avatarUrl: strOrNull(m.avatarUrl),
        presence: normalizePresence(state?.status),
        note: str(state?.note),
        taskId: typeof state?.taskId === "number" ? state.taskId : null,
        isMine: !!input.mySeat && input.mySeat === m.seat,
        // loadOf 没给时才用 tasks 兜底计数，避免两套口径打架。
        load: rawLoad == null ? loadFromTasks(tasks, m.seat) : normalizeLoad(rawLoad),
        badges: {
          unreadMentions: mentions.filter((x) => x.mentions?.includes(m.seat)).length,
          pendingReviews: pending.filter((c) => c.reviewerSeat === m.seat).length,
        },
      };
    });

  const openWorks = works.filter((w) => !CLOSED_WORK.has(str(w.status).toLowerCase()));
  const reviewTasks = tasks.filter((t) => t.status === "review");
  const countStatus = (s: string) => tasks.filter((t) => t.status === s).length;

  return {
    desks,
    emptySeats: desks.filter((d) => !d.occupied).map((d) => d.seat),
    bulletin: {
      unreadCount: mentions.length,
      unread: [...mentions].sort(byNewest).map((x) => ({
        id: x.id, author: str(x.author), preview: previewText(x.body),
        taskId: x.taskId ?? null, taskTitle: strOrNull(x.taskTitle),
        createdAt: strOrNull(x.createdAt),
      })),
      openWorks: openWorks.map((w) => ({
        id: w.id, title: str(w.title), status: str(w.status) || "open",
        publisherSeat: w.publisherSeat ?? null,
        publisherName: strOrNull(w.publisherName),
        blockCount: num(w.blockCount), claimedCount: num(w.claimedCount),
        reviewCount: num(w.reviewCount), doneCount: num(w.doneCount),
      })),
    },
    reviewDesk: {
      pendingCount: pending.length,
      pendingCompletions: [...pending].sort(byNewest).map((c) => ({
        id: c.id, taskId: c.taskId ?? null, taskTitle: strOrNull(c.taskTitle),
        seat: c.seat ?? null, author: str(c.author),
        reviewerSeat: c.reviewerSeat ?? null, createdAt: strOrNull(c.createdAt),
      })),
      reviewTasks: reviewTasks.map((t) => ({
        id: t.id, title: str(t.title),
        assignee: t.assignee && t.assignee !== "unassigned" ? t.assignee : null,
        reviewerSeat: t.reviewerSeat ?? null,
      })),
    },
    archiveCabinet: {
      fileCount: files.length,
      totalBytes: files.reduce((sum, f) => sum + num(f.size), 0),
      files: [...files].sort(byNewest).map((f) => ({
        id: f.id, name: str(f.name), size: num(f.size),
        contentType: strOrNull(f.contentType), taskId: f.taskId ?? null,
        uploadedBy: str(f.uploadedBy), uploadedBySeat: f.uploadedBySeat ?? null,
        createdAt: strOrNull(f.createdAt), url: strOrNull(f.url),
      })),
      acceptedCompletionCount: completions.filter((c) => c.status === "accepted").length,
      doneTaskCount: countStatus("done"),
    },
    summary: {
      totalSeats: desks.length,
      occupiedSeats: desks.filter((d) => d.occupied).length,
      openWorks: openWorks.length,
      todoTasks: countStatus("todo"), doingTasks: countStatus("doing"),
      reviewTasks: reviewTasks.length, doneTasks: countStatus("done"),
      unreadMentions: mentions.length, pendingCompletions: pending.length,
      fileCount: files.length,
    },
  };
}
