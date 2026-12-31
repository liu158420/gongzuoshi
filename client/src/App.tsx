import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SafeAreaTopScrim,
  fileToBase64,
  setFailureNoticeText,
  useSpaceViewer,
} from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { ShrineDefense } from "./game/ShrineDefense";
// 2D 工位墙（#15 数据契约 + #17 工位卡 + #16 静态场景布局）：
// 只吃现有 getBoard 数据映射 SceneModel，不新增 API/轮询/模型调用。
import { buildSceneModel } from "./studio2d/studio2d";
import { StudioScene } from "./studio2d/studioScene";
// 夜斗（刘少席 Muse）自己的头像，裁自他的头像图；上传新头像可覆盖。
import yedouAvatar from "./assets/yedou-avatar.png";

setFailureNoticeText(
  (_error, message) => `没保存上：${message}。再试一次，还不行就喊主人看看。`,
);

const FIELDS = actionFields<typeof Actions>();

type Board = ApiResponse<typeof api, "getBoard">;
type Task = Board["tasks"][number];
type Work = Board["works"][number];
type CompletionRecord = Board["completionRecords"][number];
type BoardFile = Board["files"][number];
type ChatMessage = Board["messages"][number];
type SeatStatusRow = Board["seatStatuses"][number];
type Assignee = Task["assignee"];
type Status = Task["status"];
type MemberSeat = (typeof MEMBERS)[number];
type SeatState = SeatStatusRow["status"];
type TaskTemplate = ApiResponse<typeof api, "listTemplates">["templates"][number];
type StandupSummary =
  ApiResponse<typeof api, "listStandupSummaries">["summaries"][number];

type Person = {
  label: string;
  color: string;
  initial: string;
  /** 该席自己 Muse 的头像图；没传为 null，显示彩色字母牌。 */
  avatarUrl?: string | null;
  /** 头像是不是上传来的（夜斗席内置头像不算，撤下按钮只对上传的显示）。 */
  avatarUploaded?: boolean;
};
type PeopleMap = Record<Assignee, Person>;

/** 席位池：第一、二席 + 八个伙伴席位（新 Muse 自动入座；十席名字都可改）。 */
const MEMBERS = [
  "yedou",
  "chenzixuan",
  "member3",
  "member4",
  "member5",
  "member6",
  "member7",
  "member8",
  "member9",
  "member10",
] as const;
/** 席位序数（改名入口的说法，不随显示名变）。 */
const SEAT_ORDINAL: Record<MemberSeat, string> = {
  yedou: "第一位",
  chenzixuan: "第二位",
  member3: "第三位",
  member4: "第四位",
  member5: "第五位",
  member6: "第六位",
  member7: "第七位",
  member8: "第八位",
  member9: "第九位",
  member10: "第十位",
};
/** 各席默认显示名：第一席刘少、第二席梓轩、第五位 Ember、第六位 Plana。 */
const SEAT_DEFAULT: Record<MemberSeat, string> = {
  yedou: "刘少",
  chenzixuan: "梓轩",
  member3: "第三位",
  member4: "第四位",
  member5: "Ember",
  member6: "Plana",
  member7: "第七位",
  member8: "第八位",
  member9: "第九位",
  member10: "第十位",
};

const PEOPLE: PeopleMap = {
  yedou: { label: "刘少", color: "var(--yedou)", initial: "刘" },
  chenzixuan: { label: "梓轩", color: "var(--chen)", initial: "梓" },
  member3: { label: "第三位", color: "var(--member3)", initial: "三" },
  member4: { label: "第四位", color: "var(--member4)", initial: "四" },
  member5: { label: "Ember", color: "var(--member5)", initial: "E" },
  member6: { label: "Plana", color: "var(--member6)", initial: "P" },
  member7: { label: "第七位", color: "var(--member7)", initial: "七" },
  member8: { label: "第八位", color: "var(--member8)", initial: "八" },
  member9: { label: "第九位", color: "var(--member9)", initial: "九" },
  member10: { label: "第十位", color: "var(--member10)", initial: "十" },
  unassigned: { label: "待分单", color: "var(--dim)", initial: "？" },
};

/** 把服务端席位信息（名字 + 各席自己 Muse 的头像）并进显示用的人物表。 */
function peopleWithSeats(
  seats: Board["seats"] | undefined,
): PeopleMap {
  const people = { ...PEOPLE };
  // 夜斗席先挂夜斗自己的头像，上传了新的就用新的。
  people.yedou = { ...PEOPLE.yedou, avatarUrl: yedouAvatar };
  for (const info of seats ?? []) {
    const seat = info.seat;
    const label = info.name?.trim() || PEOPLE[seat].label;
    // 还没改名时保留预设头像字，改了名取名字首字。
    const initial =
      label === SEAT_DEFAULT[seat] ? PEOPLE[seat].initial : label.slice(0, 1);
    people[seat] = {
      ...PEOPLE[seat],
      label,
      initial,
      // 第一席没传头像时用内置的夜斗头像，其余席位没传就是字母牌。
      avatarUrl:
        info.avatarUrl ?? (seat === "yedou" ? yedouAvatar : null),
      avatarUploaded: Boolean(info.avatarUrl),
    };
  }
  return people;
}

type BoardContextValue = { people: PeopleMap; members: MemberSeat[] };
const PeopleContext = createContext<BoardContextValue>({
  people: PEOPLE,
  members: [...MEMBERS.slice(0, 6)],
});
const usePeople = () => useContext(PeopleContext).people;
/** 台上实际显示的席位（已入席的；空席不显示）。 */
const useMembers = () => useContext(PeopleContext).members;

/** 已定人的席位按 Muse ID 认（与服务端一致）：梓轩、第三、四、五、六位。 */
const SEAT_BY_MUSE_ID: Record<string, MemberSeat> = {
  muse1tjrheccsnv0xjn743dhgrdyjqrg0xsauf0fj4f8l57pk7nq4r0tsde4xur: "chenzixuan",
  muse1ueayawee89zjfq2690kyfj4xy3wgw9vhhw7njleftr7yn988c6tq2ce0a9: "member3",
  muse179gkkvv63mhe3drk3pmjj4ucnuw0kt8p02h90mx45wpf83m8jjnqks80l5: "member4",
  muse1aylc00xa4r5cx43mv4pweu7wsd2m0zcrr3t855hsk7h559yyj70sjuh3lc: "member5",
  muse170pgdwl8uhly55k7h4juckuchp49lcspjal8sr8m0l864m6n5a0qvszhk0: "member6",
};

const SEAT_STATE_META: Record<SeatState, { label: string; color: string }> = {
  idle: { label: "空闲", color: "var(--dim)" },
  working: { label: "干活中", color: "var(--done)" },
  waiting: { label: "等回复", color: "var(--chen)" },
  review: { label: "待验收", color: "var(--member3)" },
  blocked: { label: "卡住了", color: "var(--danger)" },
};

const COLUMNS: { status: Status; label: string; hint: string }[] = [
  { status: "todo", label: "待接单", hint: "还没开工" },
  { status: "doing", label: "进行中", hint: "正在干" },
  { status: "review", label: "待验收", hint: "干完等对方看" },
  { status: "done", label: "已完成", hint: "验收通过留档" },
];

/**
 * 验收人席位兜底：reviewerSeat 缺失（认不出发布人的旧普通工单）时，
 * 与服务端 canReview 一致——只有主人席（yedou）能验收。前端所有
 * 「谁验收 / 我能不能点已完成」的判断都走这里，别再拿 null 直接比，
 * 否则缺失时门禁会整个失效、谁都能点「已完成」。
 */
function effectiveReviewerSeat(
  reviewerSeat: MemberSeat | null,
): MemberSeat {
  return reviewerSeat ?? "yedou";
}

const PRIORITY_LABEL: Record<Task["priority"], string> = {
  high: "加急",
  normal: "普通",
  low: "不急",
};

function timeLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (sameDay) return `今天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 内置工单模板预设：点一下填进新建表单，改完再派；自己的套路可存成模板。 */
const BUILTIN_TEMPLATES: {
  name: string;
  title: string;
  detail: string;
  priority: Task["priority"];
}[] = [
  {
    name: "调研",
    title: "调研：",
    detail:
      "背景：\n要回答的问题：\n交付：结论写进工单留言，带来源链接。\n验收：每个问题都有明确答案，不确定的标注出来，不要猜。",
    priority: "normal",
  },
  {
    name: "开发",
    title: "开发：",
    detail:
      "目标：\n范围（做什么/不做什么）：\n交付：成品文件传到工单下，说明怎么跑。\n验收：自测通过，留言列出测了什么、结果如何。",
    priority: "normal",
  },
  {
    name: "验收",
    title: "验收：",
    detail:
      "验收对象（工单/文件）：\n验收标准：\n交付：逐条给通过/不通过，不通过的写清差在哪。\n验收：结论明确，能直接决定过还是返工。",
    priority: "normal",
  },
  {
    name: "交付",
    title: "交付：",
    detail:
      "交付物：\n交付给谁、用什么形式（文件/链接/说明）：\n交付：成品传到工单下并留言说明。\n验收：对方确认收到且能打开使用。",
    priority: "normal",
  },
  {
    name: "复盘",
    title: "复盘：",
    detail:
      "复盘对象（哪件事/哪段时间）：\n交付：做对了什么、踩了什么坑、下次怎么改，写进工单留言。\n验收：改进项具体到能直接执行。",
    priority: "low",
  },
];

/** 把服务端返回的文本存成文件下载（周报导出用）。 */
function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 席位头像：优先显示该席自己 Muse 的头像图（描一圈席位色认人），
 * 还没传头像、或图加载失败时退回彩色字母牌。
 */
function Avatar({ who, size = 26 }: { who: Assignee; size?: number }) {
  const people = usePeople();
  const p = people[who];
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (p.avatarUrl && failedUrl !== p.avatarUrl) {
    return (
      <img
        aria-hidden
        alt=""
        src={p.avatarUrl}
        onError={() => setFailedUrl(p.avatarUrl ?? null)}
        className="shrink-0 rounded-full object-cover"
        style={{
          width: size,
          height: size,
          background: p.color,
          border: `${size >= 26 ? 2 : 1.5}px solid ${p.color}`,
          boxSizing: "border-box",
        }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white"
      style={{
        width: size,
        height: size,
        background: p.color,
        fontSize: size * 0.48,
        color: who === "unassigned" ? "var(--surface-2)" : "#10182b",
      }}
    >
      {p.initial}
    </span>
  );
}

/**
 * 把选的头像图裁成方形、缩到 256 再传，手机原图几 MB 也不会超限；
 * GIF 原样传保住动图。裁不动（格式怪）就原图直传，服务端再把关。
 */
async function prepareAvatarFile(
  file: File,
): Promise<{ dataBase64: string; contentType: string }> {
  if (file.type === "image/gif") {
    // GIF 原样上传保动图、不压缩：太大了先警告拦下，免得占满存储。
    if (file.size > 1_500_000)
      throw new Error(
        `这个 GIF 有 ${(file.size / 1_000_000).toFixed(1)}MB，太大了会占用大量存储空间，换个 1.5MB 内的 GIF 或静态图再传`,
      );
    try {
      const { dataBase64, mimeType } = await fileToBase64(file);
      return { dataBase64, contentType: mimeType };
    } catch {
      throw new Error("图片文件损坏，请更换图片重试");
    }
  }
  try {
    const bitmap = await createImageBitmap(file);
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) throw new Error("canvas 不可用");
    ctx2d.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      256,
      256,
    );
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) throw new Error("转图失败");
    const { dataBase64, mimeType } = await fileToBase64(
      new File([blob], "avatar.png", { type: "image/png" }),
    );
    return { dataBase64, contentType: mimeType };
  } catch {
    // 解不开图就是损坏/残缺图片，给友好文案，不原样直传也不崩页面。
    throw new Error("图片文件损坏，请更换图片重试");
  }
}

/** 区分网络异常和业务错误：网络抖动给重试提示，业务错误原样展示。 */
function friendlyError(e: unknown, fallback: string): string {
  const msg = e instanceof Error ? e.message : "";
  if (
    !navigator.onLine ||
    /failed to fetch|network|load failed|timeout|timed out/i.test(msg)
  )
    return "网络异常，请检查网络后重试";
  return msg || fallback;
}

export function App() {
  const queryClient = useQueryClient();
  const viewer = useSpaceViewer();
  const board = useQuery({ queryKey: ["board"], queryFn: () => api.getBoard({}) });
  const [filter, setFilter] = useState<Assignee | "all">("all");
  const [mobileTab, setMobileTab] = useState<Status>("doing");
  const [openTaskId, setOpenTaskId] = useState<number | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showPublish, setShowPublish] = useState(false);
  const [notice, setNotice] = useState("");
  const [renameSeat, setRenameSeat] = useState<MemberSeat | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  // 换头像：主人可帮任何席位换（选席位），其他人只能换自己席位的。
  const [avatarSeatChoice, setAvatarSeatChoice] = useState<MemberSeat | null>(
    null,
  );
  const [avatarError, setAvatarError] = useState("");
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [discuss, setDiscuss] = useState<{ taskId: number; nonce: number } | null>(
    null,
  );
  const people = peopleWithSeats(board.data?.seats);
  // 已入席的席位才上墙；数据没回来前先按现有六席占位。
  const members: MemberSeat[] = board.data
    ? board.data.seats.filter((info) => info.occupied).map((info) => info.seat)
    : [...MEMBERS.slice(0, 6)];

  const renameMember = useMutation({
    mutationFn: (seat: MemberSeat) =>
      api.renameMember({ seat, name: renameDraft.trim() }),
    onSuccess: ({ name }, seat) => {
      setRenameSeat(null);
      setRenameError("");
      invalidate();
      setNotice(`${SEAT_ORDINAL[seat]}改名为「${name}」，派单墙上已经换过来了。`);
    },
    onError: (e) =>
      setRenameError(e instanceof Error ? e.message : "没改上，再试一次"),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["board"] });
    void queryClient.invalidateQueries({ queryKey: ["task"] });
    void queryClient.invalidateQueries({ queryKey: ["templates"] });
    void queryClient.invalidateQueries({ queryKey: ["standups"] });
  };

  const tasks = useMemo(() => board.data?.tasks ?? [], [board.data]);
  const active = tasks.filter((t) => t.status !== "done");
  const loadOf = (who: Assignee) => active.filter((t) => t.assignee === who).length;
  const doneOf = (who: Assignee) =>
    tasks.filter((t) => t.assignee === who && t.status === "done").length;
  const maxLoad = Math.max(1, ...members.map((who) => loadOf(who)));
  const visible = filter === "all" ? tasks : tasks.filter((t) => t.assignee === filter);

  // 在场名单只按席位显示，不用真名：主人席 + 其余按 Muse ID 对席位。
  const presentNames = viewer?.present?.map((p) => {
    if (p?.owner) return people.yedou.label;
    const seat =
      board.data?.seats.find((info) => info.museId && info.museId === p?.id)
        ?.seat ?? (p?.id ? SEAT_BY_MUSE_ID[p.id] : undefined);
    return seat ? people[seat].label : "伙伴";
  });
  // 我是哪一席以服务端 actorSeat 为准（getBoard.mySeat），前端不再按
  // viewer.you 猜，避免本地非主人显示「（我）」却被服务端拒绝。
  const mySeat: MemberSeat | null = board.data?.mySeat ?? null;
  const syncTime = board.dataUpdatedAt
    ? new Date(board.dataUpdatedAt).toLocaleTimeString("zh-CN", {
        hour12: false,
      })
    : null;

  // 2D 工位墙场景模型：席位名/头像走 people（第一席内置夜斗头像兜底），
  // 状态走 derivedSeatState 自动推导，负荷按工单计数；museId 不进模型。
  const scene = useMemo(() => {
    const data = board.data;
    if (!data) return null;
    const ppl = peopleWithSeats(data.seats);
    return buildSceneModel({
      members: data.seats.map((info) => ({
        seat: info.seat,
        name: ppl[info.seat].label,
        occupied: info.occupied,
        avatarUrl: ppl[info.seat].avatarUrl ?? null,
      })),
      derivedSeatState: data.seats.map((info) => {
        const stored = data.seatStatuses.find((s) => s.seat === info.seat);
        const state = derivedSeatState(info.seat, stored, tasks);
        const taskId =
          stored?.taskId ??
          tasks.find(
            (t) =>
              t.assignee === info.seat &&
              (t.status === "doing" || t.status === "review"),
          )?.id ??
          null;
        return { seat: info.seat, status: state.status, note: state.note, taskId };
      }),
      loadOf: (seat) => {
        const mine = tasks.filter((t) => t.assignee === seat);
        return {
          todo: mine.filter((t) => t.status === "todo").length,
          doing: mine.filter((t) => t.status === "doing").length,
          review: mine.filter((t) => t.status === "review").length,
          done: mine.filter((t) => t.status === "done").length,
        };
      },
      unreadMentions: data.unreadMentions,
      works: data.works,
      completionRecords: data.completionRecords,
      files: data.files,
      tasks,
      mySeat: data.mySeat,
    });
  }, [board.data, tasks]);

  // 要换头像的席位：主人（刘少席）可帮任何席位换，其他人固定自己席位。
  const avatarSeat: MemberSeat | null =
    mySeat === "yedou" ? (avatarSeatChoice ?? "yedou") : mySeat;
  const missingAvatar = board.data
    ? members.filter((who) => !people[who].avatarUrl)
    : [];

  const setAvatar = useMutation({
    mutationFn: async ({ seat, file }: { seat: MemberSeat; file: File }) => {
      const prepared = await prepareAvatarFile(file);
      return api.setSeatAvatar({ seat, ...prepared });
    },
    onSuccess: (_data, { seat }) => {
      setAvatarError("");
      invalidate();
      setNotice(
        `${people[seat].label}的头像换好了，派单墙和交流区都换成这张了。`,
      );
    },
    onError: (e) =>
      setAvatarError(
        e instanceof Error ? e.message : "头像没传上，再试一次",
      ),
  });

  const clearAvatar = useMutation({
    mutationFn: (seat: MemberSeat) => api.clearSeatAvatar({ seat }),
    onSuccess: (_data, seat) => {
      setAvatarError("");
      invalidate();
      setNotice(`${people[seat].label}的头像撤下了，退回字母牌。`);
    },
    onError: (e) =>
      setAvatarError(
        e instanceof Error ? e.message : "头像没撤下，再试一次",
      ),
  });

  return (
    <PeopleContext.Provider value={{ people, members }}>
    <div className="min-h-dvh-safe bg-[var(--bg)] pb-safe text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-7xl px-4 pb-48">
        {/* 各席负载 */}
        <section aria-label="各席负载" className="pt-3 lg:pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h1 className="text-xl font-bold tracking-tight">派单墙</h1>
            <p className="flex min-w-0 items-center gap-2 text-xs text-[var(--dim)]">
              <span className="inline-flex shrink-0 items-center gap-1.5">
                <span
                  aria-hidden
                  className="h-2 w-2 rounded-full bg-[var(--done)] motion-safe:animate-pulse"
                />
                实时同步{syncTime ? ` · ${syncTime} 更新` : ""}
              </span>
              <span className="truncate">
                {presentNames && presentNames.length > 0
                  ? `在场：${presentNames.join("、")}`
                  : members.map((who) => people[who].label).join(" × ")}
              </span>
            </p>
          </div>
          {/* #16 2D 工位墙静态布局：公告板 / 工位区 / 验收台 / 档案柜 */}
          {scene && <StudioScene scene={scene} />}
          <div className="mt-2 grid grid-cols-3 gap-2 sm:gap-3 md:grid-cols-6 lg:mt-3">
            {members.map((who) => {
              const state = derivedSeatState(
                who,
                board.data?.seatStatuses.find((s) => s.seat === who),
                tasks,
              );
              const meta = SEAT_STATE_META[state.status];
              const countOf = (status: Status) =>
                tasks.filter((t) => t.assignee === who && t.status === status)
                  .length;
              const statusCounts: Array<{
                label: string;
                n: number;
                color: string;
              }> = [
                { label: "进行中", n: countOf("doing"), color: "var(--accent)" },
                { label: "待验收", n: countOf("review"), color: "var(--member3)" },
                { label: "待接单", n: countOf("todo"), color: "var(--dim)" },
                { label: "完成", n: doneOf(who), color: "var(--done)" },
              ];
              return (
                <button
                  key={who}
                  type="button"
                  aria-label={`只看${people[who].label}的工单，当前${meta.label}`}
                  aria-pressed={filter === who}
                  onClick={() => setFilter(filter === who ? "all" : who)}
                  className="rounded-[var(--radius)] bg-[var(--surface)] p-2.5 text-left sm:p-3"
                  style={{
                    outline:
                      filter === who ? `2px solid ${people[who].color}` : "1px solid var(--border)",
                  }}
                >
                  <span className="flex items-center gap-1.5 sm:gap-2">
                    <Avatar who={who} size={30} />
                    <span className="min-w-0 truncate text-sm font-bold sm:text-base">{people[who].label}</span>
                    <span className="ml-auto font-mono text-lg font-bold sm:text-2xl" style={{ color: people[who].color }}>
                      {loadOf(who)}
                    </span>
                  </span>
                  {/* 工作状态要显眼：彩色状态牌 + 在干什么 */}
                  <span
                    className="mt-2 flex items-center gap-1.5 rounded-full px-2 py-1"
                    style={{
                      background: `color-mix(in srgb, ${meta.color} 15%, transparent)`,
                      border: `1px solid color-mix(in srgb, ${meta.color} 45%, transparent)`,
                    }}
                  >
                    <span
                      aria-hidden
                      className={`h-2 w-2 shrink-0 rounded-full ${state.status === "working" ? "motion-safe:animate-pulse" : ""}`}
                      style={{ background: meta.color }}
                    />
                    <span
                      className="shrink-0 text-[13px] font-black leading-none"
                      style={{ color: meta.color }}
                    >
                      {meta.label}
                    </span>
                    {state.note && (
                      <span className="min-w-0 truncate text-xs leading-none text-[var(--dim)]">
                        {state.note}
                      </span>
                    )}
                  </span>
                  <span className="mt-2 block h-2 overflow-hidden rounded-full bg-[var(--border)]">
                    <span
                      className="block h-full rounded-full transition-all"
                      style={{
                        width: `${(loadOf(who) / maxLoad) * 100}%`,
                        background: people[who].color,
                      }}
                    />
                  </span>
                  <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
                    {statusCounts.map((item) => (
                      <span
                        key={item.label}
                        style={{
                          color: item.n > 0 ? item.color : "var(--dim)",
                          opacity: item.n > 0 ? 1 : 0.55,
                          fontWeight: item.n > 0 ? 700 : 400,
                        }}
                      >
                        {item.label}{" "}
                        <span className="font-mono font-bold">{item.n}</span>
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
            {members.length < MEMBERS.length && (
              <div
                aria-label="空工位，新 Muse 进来自动入席"
                className="flex flex-col justify-center rounded-[var(--radius)] p-2.5 sm:p-3"
                style={{ border: "1px dashed var(--border)" }}
              >
                <span className="text-sm font-bold text-[var(--dim)] sm:text-base">
                  空工位
                </span>
                <span className="mt-1 text-xs text-[var(--dim)]">
                  新 Muse 进来自动入席，显示他的 Muse 名字
                </span>
              </div>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 lg:mt-3">
            {(
              [
                ["all", "全部"],
                ...members.map(
                  (who) => [who, `${people[who].label}的`] as const,
                ),
                ["unassigned", `待分单 ${loadOf("unassigned")}`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className="rounded-full px-3.5 text-sm font-medium"
                style={{
                  background: filter === value ? "var(--text)" : "var(--surface)",
                  color: filter === value ? "var(--bg)" : "var(--dim)",
                  border: "1px solid var(--border)",
                }}
              >
                {label}
              </button>
            ))}
            <span className="ml-auto flex gap-2">
              <button
                type="button"
                onClick={() => setShowPublish(true)}
                className="rounded-full bg-[var(--accent)] px-4 text-sm font-bold text-[var(--on-accent)]"
              >
                发布工作
              </button>
              <button
                type="button"
                onClick={() => setShowNew(true)}
                className="rounded-full bg-[var(--surface)] px-4 text-sm font-bold"
                style={{ border: "1px solid var(--border)" }}
              >
                ＋ 新建工单
              </button>
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {MEMBERS.filter((seat) => members.includes(seat)).map((seat) => (
              <button
                key={seat}
                type="button"
                aria-expanded={renameSeat === seat}
                onClick={() => {
                  setRenameDraft(
                    people[seat].label === SEAT_DEFAULT[seat]
                      ? ""
                      : people[seat].label,
                  );
                  setRenameError("");
                  setRenameSeat(renameSeat === seat ? null : seat);
                }}
                className="text-sm text-[var(--dim)] underline underline-offset-4"
              >
                {SEAT_ORDINAL[seat]}名字：{people[seat].label}（改名）
              </button>
            ))}
          </div>
          {renameSeat && (
            <form
              className="mt-2 flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!renameDraft.trim()) {
                  setRenameError(`先填个名字，${SEAT_ORDINAL[renameSeat]}叫什么`);
                  return;
                }
                renameMember.mutate(renameSeat);
              }}
            >
              <label htmlFor="seat-name" className="text-sm font-medium">
                {SEAT_ORDINAL[renameSeat]}叫
              </label>
              <input
                id="seat-name"
                {...FIELDS.renameMember.name}
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                placeholder={`${SEAT_ORDINAL[renameSeat]} Muse 的名字`}
                className="min-w-0 flex-1 rounded-xl bg-[var(--surface)] px-3.5 py-2.5 outline-none sm:max-w-56"
                style={{ border: "1px solid var(--border)" }}
              />
              <button
                type="submit"
                disabled={renameMember.isPending}
                className="rounded-full px-4 py-2 text-sm font-bold text-[#10182b] disabled:opacity-60"
                style={{ background: people[renameSeat].color }}
              >
                {renameMember.isPending ? "改名中…" : "就叫这个"}
              </button>
              {renameError && (
                <p role="alert" className="w-full text-sm text-[var(--danger)]">
                  {renameError}
                </p>
              )}
            </form>
          )}
          {/* 席位头像：各席传自己 Muse 的头像，没传的先显示字母牌 */}
          {board.data && !avatarSeat && missingAvatar.length > 0 && (
            <p className="mt-2 text-xs text-[var(--dim)]">
              还没传头像：
              {missingAvatar.map((who) => people[who].label).join("、")}
              ——各位 Muse 传自己的，传完席位卡和交流区就换成真头像。
            </p>
          )}
          {board.data && avatarSeat && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Avatar who={avatarSeat} size={32} />
              <span className="text-sm text-[var(--dim)]">
                {mySeat === "yedou" ? "席位头像" : "我的头像"}
              </span>
              {mySeat === "yedou" && (
                <select
                  aria-label="选要换头像的席位"
                  value={avatarSeat}
                  onChange={(e) =>
                    setAvatarSeatChoice(e.target.value as MemberSeat)
                  }
                  className="rounded-xl bg-[var(--surface)] px-3 py-2 text-sm outline-none"
                  style={{ border: "1px solid var(--border)" }}
                >
                  {members.map((who) => (
                    <option key={who} value={who}>
                      {people[who].label}
                      {people[who].avatarUrl ? "" : "（还没头像）"}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={setAvatar.isPending}
                onClick={() => avatarInputRef.current?.click()}
                className="rounded-full px-4 py-2 text-sm font-bold text-[#10182b] disabled:opacity-60"
                style={{ background: people[avatarSeat].color }}
              >
                {setAvatar.isPending
                  ? "换头像中…"
                  : people[avatarSeat].avatarUrl
                    ? "换一张头像"
                    : mySeat === "yedou" && avatarSeat !== "yedou"
                      ? `给${people[avatarSeat].label}传头像`
                      : "传我 Muse 的头像"}
              </button>
              {people[avatarSeat].avatarUploaded && (
                <button
                  type="button"
                  disabled={clearAvatar.isPending}
                  onClick={() => clearAvatar.mutate(avatarSeat)}
                  className="text-sm text-[var(--dim)] underline underline-offset-4 disabled:opacity-60"
                >
                  {clearAvatar.isPending ? "撤下中…" : "撤下头像"}
                </button>
              )}
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                aria-label={`选${people[avatarSeat].label}的 Muse 头像图`}
                className="hidden"
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (!file.type.startsWith("image/")) {
                    setAvatarError("选的不是图片，选一张头像图再传");
                    return;
                  }
                  setAvatarError("");
                  setAvatar.mutate({ seat: avatarSeat, file });
                }}
              />
              {missingAvatar.length > 0 && (
                <p className="w-full text-xs text-[var(--dim)]">
                  还没传头像：
                  {missingAvatar.map((who) => people[who].label).join("、")}
                  ——各位 Muse 传自己的，传完席位卡和交流区就换成真头像。
                </p>
              )}
              {avatarError && (
                <p role="alert" className="w-full text-sm text-[var(--danger)]">
                  {avatarError}
                </p>
              )}
            </div>
          )}
          {notice && (
            <p role="status" className="mt-2 text-sm text-[var(--dim)]">
              {notice}
            </p>
          )}
        </section>

        {/* 发布的工作（拆块认领）+ 派单墙完成记录（发布人验收） */}
        {board.data && (
          <div className="mt-4 grid items-start gap-4 lg:mt-5 lg:grid-cols-2">
            <WorksSection
              works={board.data.works}
              tasks={tasks}
              mySeat={mySeat}
              memberCount={members.length}
              onOpenTask={setOpenTaskId}
              onPublish={() => setShowPublish(true)}
              onChanged={invalidate}
              onNotice={setNotice}
            />
            <CompletionWall
              records={board.data.completionRecords}
              mySeat={mySeat}
              onOpenTask={setOpenTaskId}
              onChanged={invalidate}
              onNotice={setNotice}
            />
          </div>
        )}

        {board.isPending && <p className="py-16 text-center text-[var(--dim)]">正在打开派单墙…</p>}
        {board.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--dim)]">派单墙没打开，可能是网络抖了一下。</p>
            <button
              type="button"
              onClick={() => void board.refetch()}
              className="mt-3 rounded-full bg-[var(--accent)] px-4 font-bold text-[var(--on-accent)]"
            >
              重新打开
            </button>
          </div>
        )}

        {board.data && tasks.length === 0 && (
          <section className="mt-10 rounded-[var(--radius)] bg-[var(--surface)] p-6 text-center">
            <p className="text-lg font-bold">墙上还空着</p>
            <p className="mt-1 text-sm text-[var(--dim)]">
              发布一件工作，按台上 Muse 的数量拆成块、各位认领（同一人可接多块），干完上传完成记录，发布人验收。单张小活也可以直接建工单派。
            </p>
            <span className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => setShowPublish(true)}
                className="rounded-full bg-[var(--accent)] px-5 font-bold text-[var(--on-accent)]"
              >
                发布第一件工作
              </button>
              <button
                type="button"
                onClick={() => setShowNew(true)}
                className="rounded-full bg-[var(--surface-2)] px-5 font-bold"
                style={{ border: "1px solid var(--border)" }}
              >
                建一张工单
              </button>
            </span>
          </section>
        )}

        {board.data && tasks.length > 0 && (
          <>
            {/* 手机：状态页签 */}
            <div className="mt-3 grid grid-cols-4 gap-1 rounded-[var(--radius)] bg-[var(--surface)] p-1 lg:hidden" role="tablist" aria-label="工单状态">
              {COLUMNS.map((col) => {
                const count = visible.filter((t) => t.status === col.status).length;
                return (
                  <button
                    key={col.status}
                    type="button"
                    role="tab"
                    aria-selected={mobileTab === col.status}
                    onClick={() => setMobileTab(col.status)}
                    className="rounded-[10px] px-1 text-sm font-medium"
                    style={{
                      background: mobileTab === col.status ? "var(--surface-2)" : "transparent",
                      color: mobileTab === col.status ? "var(--text)" : "var(--dim)",
                      boxShadow: mobileTab === col.status ? "0 1px 4px rgba(0,0,0,.18)" : "none",
                    }}
                  >
                    {col.label}
                    <span className="ml-1 font-mono text-xs">{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-2 lg:hidden">
              <Column
                status={mobileTab}
                tasks={visible.filter((t) => t.status === mobileTab)}
                onOpen={setOpenTaskId}
                hideHeader
              />
            </div>

            {/* 桌面：四列墙 */}
            <div className="mt-5 hidden gap-3 lg:grid lg:grid-cols-4">
              {COLUMNS.map((col) => (
                <Column
                  key={col.status}
                  status={col.status}
                  tasks={visible.filter((t) => t.status === col.status)}
                  onOpen={setOpenTaskId}
                />
              ))}
            </div>
          </>
        )}

        {/* #9 开张项目原型：夜斗认领场景与灯笼小妖怪，各席试玩验手感 */}
        <ShrineDefense people={people} mySeat={mySeat} />

        {board.data && (
          <div className="mt-5 grid items-start gap-4 lg:mt-8 lg:grid-cols-5 lg:gap-6">
            <div className="lg:col-span-3">
              <ChatPanel
                messages={board.data.messages}
                seatStatuses={board.data.seatStatuses}
                unreadMentions={board.data.unreadMentions}
                tasks={tasks}
                activity={board.data.activity}
                mySeat={mySeat}
                discuss={discuss}
                onOpenTask={setOpenTaskId}
                onChanged={invalidate}
              />
            </div>
            <div className="flex flex-col gap-4 lg:col-span-2">
              <StandupPanel mySeat={mySeat} onChanged={invalidate} />
              <FileShelf
                files={board.data.files.filter((f) => f.taskId === null)}
                mySeat={mySeat}
                onChanged={invalidate}
                onNotice={setNotice}
              />
            </div>
          </div>
        )}
      </main>

      {showNew && (
        <NewTaskSheet
          defaultAssignee={mySeat ?? "unassigned"}
          onClose={() => setShowNew(false)}
          onCreated={(id) => {
            setShowNew(false);
            invalidate();
            setNotice("工单建好了，已经挂上派单墙。");
            setOpenTaskId(id);
          }}
        />
      )}
      {showPublish && (
        <PublishWorkSheet
          memberCount={members.length}
          onClose={() => setShowPublish(false)}
          onPublished={(blockCount) => {
            setShowPublish(false);
            invalidate();
            setNotice(
              `工作发布了，拆成 ${blockCount} 块挂上派单墙，各位认领（同一人可接多块），干完上传完成记录等你验收。`,
            );
          }}
        />
      )}
      {openTaskId !== null && (
        <TaskSheet
          // 换一张工单就整个重挂：留言/交接/完成记录/验收意见等本地
          // 输入不串到下一张单上。
          key={openTaskId}
          taskId={openTaskId}
          mySeat={mySeat}
          allTasks={tasks}
          onClose={() => setOpenTaskId(null)}
          onChanged={invalidate}
          onNotice={setNotice}
          onDiscuss={(id) => {
            setOpenTaskId(null);
            setDiscuss({ taskId: id, nonce: Date.now() });
          }}
        />
      )}
    </div>
    </PeopleContext.Provider>
  );
}

const BLOCK_STATUS_META: Record<Status, { label: string; color: string }> = {
  todo: { label: "待认领", color: "var(--dim)" },
  doing: { label: "干活中", color: "var(--accent)" },
  review: { label: "待验收", color: "var(--member3)" },
  done: { label: "已验收", color: "var(--done)" },
};

/**
 * 发布的工作：发布后按 Muse 数量拆好的工作块挂在这，各位认领（同一人可接多块）；
 * 发布人就是验收人，进度条看几块已验收。
 */
function WorksSection({
  works,
  tasks,
  mySeat,
  memberCount,
  onOpenTask,
  onPublish,
  onChanged,
  onNotice,
}: {
  works: Work[];
  tasks: Task[];
  mySeat: MemberSeat | null;
  memberCount: number;
  onOpenTask: (id: number) => void;
  onPublish: () => void;
  onChanged: () => void;
  onNotice: (s: string) => void;
}) {
  const people = usePeople();
  const [error, setError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const claim = useMutation({
    mutationFn: (taskId: number) => api.claimTask({ taskId }),
    onSuccess: () => {
      setError("");
      onChanged();
      onNotice("认领成功，这块归你干，干完上传完成记录送发布人验收。");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "没认领上，再试一次"),
  });
  const removeWork = useMutation({
    mutationFn: (workId: number) => api.deleteWork({ workId }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setError("");
      onChanged();
      onNotice("这件工作删掉了，工作块一起撤下墙。");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "没删掉，再试一次"),
  });
  const open = works.filter((w) => w.status === "open");
  const latestDone = works.find((w) => w.status === "done");
  const shown = latestDone ? [...open, latestDone] : open;

  return (
    <section
      aria-label="发布的工作"
      className="rounded-[var(--radius)] bg-[var(--surface)] p-4"
      style={{ border: "1px solid var(--border)" }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">发布的工作</h2>
        <span className="text-xs text-[var(--dim)]">
          按 Muse 数量拆块 · 同一人可接多块 · 谁发布谁验收
        </span>
        <button
          type="button"
          onClick={onPublish}
          className="ml-auto rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-bold text-[var(--on-accent)]"
        >
          发布工作
        </button>
      </div>
      {shown.length === 0 && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          还没有发布的工作。发布一件，按台上 {memberCount} 位 Muse 拆成{" "}
          {memberCount} 块，各位认领（同一人可接多块），干完上传完成记录，发布人验收。
        </p>
      )}
      <div className="mt-3 flex flex-col gap-3">
        {shown.map((work) => {
          const blocks = tasks
            .filter((t) => t.workId === work.id)
            .sort((a, b) => (a.blockIndex ?? 0) - (b.blockIndex ?? 0));
          const myBlocks =
            mySeat !== null
              ? blocks.filter((t) => t.assignee === mySeat)
              : [];
          const canDelete =
            mySeat !== null &&
            (mySeat === work.publisherSeat || mySeat === "yedou");
          return (
            <article
              key={work.id}
              aria-label={`工作《${work.title}》`}
              className="rounded-xl bg-[var(--surface-2)] p-3.5"
              style={{ border: "1px solid var(--border)" }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 flex-1 font-bold leading-snug">
                  《{work.title}》
                </h3>
                {work.priority === "high" && (
                  <span className="shrink-0 rounded-full bg-[var(--danger)] px-2 py-0.5 text-xs font-bold text-white">
                    加急
                  </span>
                )}
                {work.status === "done" ? (
                  <span className="shrink-0 rounded-full bg-[var(--done)] px-2.5 py-0.5 text-xs font-bold text-[#10182b]">
                    整件完成
                  </span>
                ) : (
                  <span className="shrink-0 font-mono text-sm font-bold text-[var(--accent)]">
                    {work.doneCount}/{work.blockCount} 块已验收
                  </span>
                )}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--dim)]">
                <Avatar who={work.publisherSeat} size={18} />
                {people[work.publisherSeat].label}发布 · 由
                {people[work.publisherSeat].label}验收
                <span>
                  · 已认领 {work.claimedCount} · 待验收 {work.reviewCount}
                </span>
                <span>· {timeLabel(work.createdAt)}发布</span>
              </p>
              <span className="mt-2 block h-2 overflow-hidden rounded-full bg-[var(--border)]">
                <span
                  className="block h-full rounded-full bg-[var(--done)] transition-all"
                  style={{
                    width: `${work.blockCount > 0 ? (work.doneCount / work.blockCount) * 100 : 0}%`,
                  }}
                />
              </span>
              <ul className="mt-2.5 flex flex-col gap-1.5">
                {blocks.map((block) => {
                  const meta = BLOCK_STATUS_META[block.status];
                  // 同一人可接多块：已接了同件的块也能再认领没人接的。
                  const claimable =
                    block.assignee === "unassigned" &&
                    block.status === "todo" &&
                    mySeat !== null;
                  return (
                    <li
                      key={block.id}
                      className="flex items-center gap-2 rounded-lg bg-[var(--surface)] px-2.5 py-2"
                      style={{ border: "1px solid var(--border)" }}
                    >
                      <span
                        aria-hidden
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold"
                        style={{
                          background:
                            block.assignee === "unassigned"
                              ? "var(--border)"
                              : people[block.assignee].color,
                          color: "#10182b",
                        }}
                      >
                        {block.blockIndex ?? "?"}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenTask(block.id)}
                        aria-label={`打开第 ${block.blockIndex ?? "?"} 块：${block.title}`}
                        className="min-w-0 flex-1 truncate text-left text-sm font-medium"
                      >
                        {block.title}
                      </button>
                      {block.assignee !== "unassigned" ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-[var(--dim)]">
                          <Avatar who={block.assignee} size={18} />
                          <span className="max-w-16 truncate">
                            {people[block.assignee].label}
                          </span>
                        </span>
                      ) : (
                        <span className="shrink-0 text-xs text-[var(--dim)]">
                          未认领
                        </span>
                      )}
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold"
                        style={{
                          background: `color-mix(in srgb, ${meta.color} 16%, transparent)`,
                          color: meta.color,
                        }}
                      >
                        {block.assignee === "unassigned" && block.status === "todo"
                          ? "待认领"
                          : meta.label}
                      </span>
                      {claimable && (
                        <button
                          type="button"
                          disabled={claim.isPending}
                          onClick={() => claim.mutate(block.id)}
                          aria-label={`认领第 ${block.blockIndex ?? "?"} 块：${block.title}`}
                          className="shrink-0 rounded-full bg-[var(--accent)] px-3 py-1 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
                        >
                          {claim.isPending ? "认领中…" : "认领"}
                        </button>
                      )}
                    </li>
                  );
                })}
                {blocks.length === 0 && (
                  <li className="text-sm text-[var(--dim)]">
                    工作块都被删了，这件工作没有块可认领。
                  </li>
                )}
              </ul>
              {myBlocks.length > 0 && work.status === "open" && (
                <p className="mt-2 text-xs text-[var(--dim)]">
                  你接了第{" "}
                  {myBlocks.map((t) => t.blockIndex ?? "?").join("、")} 块
                  {blocks.some(
                    (t) => t.assignee === "unassigned" && t.status === "todo",
                  )
                    ? "，没人接的块你也能再认领。"
                    : "。"}
                </p>
              )}
              {canDelete && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {confirmDeleteId === work.id ? (
                    <>
                      <span className="text-sm">真删这件工作？工作块和完成记录一起没。</span>
                      <button
                        type="button"
                        disabled={removeWork.isPending}
                        onClick={() => removeWork.mutate(work.id)}
                        className="rounded-full bg-[var(--danger)] px-3.5 py-1 text-sm font-bold text-white disabled:opacity-60"
                      >
                        {removeWork.isPending ? "删除中…" : "确认删除"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-full bg-[var(--surface)] px-3.5 py-1 text-sm"
                        style={{ border: "1px solid var(--border)" }}
                      >
                        不删了
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(work.id)}
                      className="text-sm text-[var(--danger)]"
                    >
                      删除这件工作
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
    </section>
  );
}

const RECORD_STATUS_META: Record<
  CompletionRecord["status"],
  { label: string; color: string }
> = {
  pending: { label: "待验收", color: "var(--member3)" },
  accepted: { label: "已验收", color: "var(--done)" },
  rejected: { label: "已退回", color: "var(--danger)" },
};

/**
 * 派单墙上的完成记录：干完上传到这，发布人在这直接验收通过/退回。
 */
function CompletionWall({
  records,
  mySeat,
  onOpenTask,
  onChanged,
  onNotice,
}: {
  records: CompletionRecord[];
  mySeat: MemberSeat | null;
  onOpenTask: (id: number) => void;
  onChanged: () => void;
  onNotice: (s: string) => void;
}) {
  const people = usePeople();
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState("");
  const [rejectFor, setRejectFor] = useState<{ id: number; note: string } | null>(
    null,
  );
  const review = useMutation({
    mutationFn: (args: {
      taskId: number;
      decision: "accept" | "reject";
      note: string;
    }) => api.reviewTask(args),
    onSuccess: (_data, args) => {
      setError("");
      setRejectFor(null);
      onChanged();
      onNotice(
        args.decision === "accept"
          ? "验收通过，已关闭并上墙留档。"
          : "已退回，负责人改完重新上传完成记录。",
      );
    },
    onError: (e) => setError(e instanceof Error ? e.message : "没验收上，再试一次"),
  });
  const shown = expanded ? records : records.slice(0, 8);
  const pendingMine =
    mySeat !== null
      ? records.filter(
          (r) =>
            r.status === "pending" &&
            effectiveReviewerSeat(r.reviewerSeat) === mySeat,
        ).length
      : 0;

  return (
    <section
      aria-label="完成记录"
      className="rounded-[var(--radius)] bg-[var(--surface)] p-4"
      style={{ border: "1px solid var(--border)" }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">完成记录</h2>
        <span className="text-xs text-[var(--dim)]">干完上传到墙上 · 发布人验收</span>
        {pendingMine > 0 && (
          <span className="ml-auto rounded-full bg-[var(--member3)] px-2.5 py-0.5 text-xs font-bold text-[#10182b]">
            等你验收 {pendingMine} 条
          </span>
        )}
      </div>
      {records.length === 0 && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          还没有完成记录。干完一块，在工单里上传完成记录，就会挂到这面墙上等发布人验收。
        </p>
      )}
      <ul className="mt-3 flex flex-col gap-2.5">
        {shown.map((record) => {
          const meta = RECORD_STATUS_META[record.status];
          const iReview =
            record.status === "pending" &&
            mySeat !== null &&
            (effectiveReviewerSeat(record.reviewerSeat) === mySeat ||
              mySeat === "yedou");
          return (
            <li
              key={record.id}
              className="rounded-xl bg-[var(--surface-2)] p-3.5"
              style={{ border: "1px solid var(--border)" }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Avatar who={record.seat ?? "unassigned"} size={24} />
                <span className="font-bold">{record.author}</span>
                <span
                  className="rounded-full px-2 py-0.5 text-xs font-bold"
                  style={{
                    background: `color-mix(in srgb, ${meta.color} 16%, transparent)`,
                    color: meta.color,
                  }}
                >
                  {meta.label}
                </span>
                <span className="ml-auto text-xs text-[var(--dim)]">
                  {timeLabel(record.createdAt)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenTask(record.taskId)}
                aria-label={`打开工单：${record.taskTitle}`}
                className="mt-1.5 block max-w-full truncate text-left text-sm font-semibold"
              >
                {record.workTitle
                  ? `《${record.workTitle}》第 ${record.blockIndex ?? "?"} 块 · `
                  : ""}
                {record.taskTitle}
              </button>
              <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm leading-relaxed text-[var(--dim)]">
                {record.body}
              </p>
              <p className="mt-1.5 text-xs text-[var(--dim)]">
                {record.status === "pending"
                  ? `等${people[effectiveReviewerSeat(record.reviewerSeat)].label}验收（发布人）`
                  : `${people[effectiveReviewerSeat(record.reviewerSeat)].label}${record.status === "accepted" ? "验收通过" : "退回"}${record.reviewedAt ? ` · ${timeLabel(record.reviewedAt)}` : ""}`}
              </p>
              {record.reviewNote && (
                <p className="mt-1 text-sm">
                  <span className="font-bold">验收意见：</span>
                  {record.reviewNote}
                </p>
              )}
              {iReview && rejectFor?.id !== record.id && (
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={review.isPending}
                    onClick={() =>
                      review.mutate({
                        taskId: record.taskId,
                        decision: "accept",
                        note: "",
                      })
                    }
                    aria-label={`验收通过：${record.taskTitle}`}
                    className="rounded-full bg-[var(--done)] px-4 py-1.5 text-sm font-bold text-[#10182b] disabled:opacity-60"
                  >
                    {review.isPending ? "验收中…" : "验收通过"}
                  </button>
                  <button
                    type="button"
                    disabled={review.isPending}
                    onClick={() => setRejectFor({ id: record.id, note: "" })}
                    aria-label={`退回重做：${record.taskTitle}`}
                    className="rounded-full bg-[var(--surface)] px-4 py-1.5 text-sm font-bold text-[var(--danger)] disabled:opacity-60"
                    style={{ border: "1px solid var(--border)" }}
                  >
                    退回重做
                  </button>
                </div>
              )}
              {iReview && rejectFor?.id === record.id && (
                <form
                  className="mt-2.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!rejectFor.note.trim()) {
                      setError("退回要写清差在哪，负责人照着改");
                      return;
                    }
                    review.mutate({
                      taskId: record.taskId,
                      decision: "reject",
                      note: rejectFor.note.trim(),
                    });
                  }}
                >
                  <label htmlFor={`reject-note-${record.id}`} className="sr-only">
                    退回原因
                  </label>
                  <textarea
                    id={`reject-note-${record.id}`}
                    {...FIELDS.reviewTask.note}
                    value={rejectFor.note}
                    onChange={(e) =>
                      setRejectFor({ id: record.id, note: e.target.value })
                    }
                    rows={2}
                    placeholder="差在哪、要改成什么样，写清再退回。"
                    className="w-full rounded-xl bg-[var(--surface)] px-3 py-2.5 text-sm outline-none"
                    style={{ border: "1px solid var(--border)" }}
                  />
                  <div className="mt-2 flex gap-2">
                    <button
                      type="submit"
                      disabled={review.isPending}
                      className="rounded-full bg-[var(--danger)] px-4 py-1.5 text-sm font-bold text-white disabled:opacity-60"
                    >
                      {review.isPending ? "退回中…" : "确认退回"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRejectFor(null)}
                      className="rounded-full bg-[var(--surface)] px-4 py-1.5 text-sm"
                      style={{ border: "1px solid var(--border)" }}
                    >
                      先不退
                    </button>
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {records.length > 8 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-3 text-sm font-medium text-[var(--dim)] underline underline-offset-4"
        >
          {expanded ? "收起完成记录" : `展开全部 ${records.length} 条完成记录`}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
    </section>
  );
}

/** 发布工作：写清整件工作，默认按在席 Muse 数量拆块，发布人验收。 */
function PublishWorkSheet({
  memberCount,
  onClose,
  onPublished,
}: {
  memberCount: number;
  onClose: () => void;
  onPublished: (blockCount: number) => void;
}) {
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [priority, setPriority] = useState<Task["priority"]>("normal");
  const [blockCount, setBlockCount] = useState(Math.max(1, memberCount));
  const [error, setError] = useState("");
  const publish = useMutation({
    mutationFn: () =>
      api.publishWork({
        title: title.trim(),
        detail: detail.trim(),
        priority,
        blockCount,
      }),
    onSuccess: ({ blockCount: actual }) => onPublished(actual),
    onError: (e) =>
      setError(e instanceof Error ? e.message : "没发布上，再试一次"),
  });

  return (
    <Sheet title="发布工作" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("先写个标题，这件工作是干什么的");
            return;
          }
          publish.mutate();
        }}
        className="flex flex-col gap-4"
      >
        <p className="text-sm text-[var(--dim)]">
          发布后按 Muse 数量细分成工作块，各位认领（同一人可接多块）；干完上传完成记录到派单墙，由你逐块验收（谁发布谁验收）。
        </p>
        <div>
          <label htmlFor="work-title" className="mb-1 block text-sm font-medium">
            这件工作干什么
          </label>
          <input
            id="work-title"
            {...FIELDS.publishWork.title}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="比如：把射击原型做到能试玩的完整一局"
            className="w-full rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 outline-none"
            style={{ border: "1px solid var(--border)" }}
          />
        </div>
        <div>
          <label htmlFor="work-detail" className="mb-1 block text-sm font-medium">
            整件工作交代清楚（做到什么算完）
          </label>
          <textarea
            id="work-detail"
            {...FIELDS.publishWork.detail}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            rows={5}
            placeholder="背景、范围、成品长什么样、验收标准。拆块和验收都对照这段写，越清楚拆得越准。"
            className="w-full rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 outline-none"
            style={{ border: "1px solid var(--border)" }}
          />
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">拆成几块</legend>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2">
              <button
                type="button"
                aria-label="少拆一块"
                disabled={blockCount <= 1 || publish.isPending}
                onClick={() => setBlockCount(Math.max(1, blockCount - 1))}
                className="h-10 w-10 rounded-full bg-[var(--surface-2)] text-lg font-bold disabled:opacity-50"
                style={{ border: "1px solid var(--border)" }}
              >
                −
              </button>
              <span className="min-w-14 text-center font-mono text-xl font-bold">
                {blockCount} 块
              </span>
              <button
                type="button"
                aria-label="多拆一块"
                disabled={blockCount >= 10 || publish.isPending}
                onClick={() => setBlockCount(Math.min(10, blockCount + 1))}
                className="h-10 w-10 rounded-full bg-[var(--surface-2)] text-lg font-bold disabled:opacity-50"
                style={{ border: "1px solid var(--border)" }}
              >
                ＋
              </button>
            </span>
            <span className="text-sm text-[var(--dim)]">
              台上现在 {memberCount} 位 Muse，默认拆 {memberCount} 块；同一人可接多块。
            </span>
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">急不急</legend>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PRIORITY_LABEL) as Task["priority"][]).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={priority === p}
                onClick={() => setPriority(p)}
                className="rounded-xl bg-[var(--surface-2)] py-2.5 font-medium"
                style={{
                  outline:
                    priority === p ? "2px solid var(--accent)" : "1px solid var(--border)",
                }}
              >
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={publish.isPending}
          className="rounded-full bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {publish.isPending
            ? `正在拆成 ${blockCount} 块挂墙…`
            : `发布并拆成 ${blockCount} 块`}
        </button>
      </form>
    </Sheet>
  );
}

function Column({
  status,
  tasks,
  onOpen,
  hideHeader = false,
}: {
  status: Status;
  tasks: Task[];
  onOpen: (id: number) => void;
  hideHeader?: boolean;
}) {
  const col = COLUMNS.find((c) => c.status === status) ?? COLUMNS[0]!;
  const sorted = [...tasks].sort((a, b) => {
    const rank = { high: 0, normal: 1, low: 2 } as const;
    return rank[a.priority] - rank[b.priority] || b.updatedAt.localeCompare(a.updatedAt);
  });
  return (
    <section aria-label={col.label} className="min-w-0">
      {!hideHeader && (
        <header className="flex items-baseline gap-2 px-1 pb-2">
          <h2 className="font-bold">{col.label}</h2>
          <span className="font-mono text-sm text-[var(--dim)]">{tasks.length}</span>
          <span className="text-xs text-[var(--dim)]">{col.hint}</span>
        </header>
      )}
      <div className="flex flex-col gap-2.5">
        {sorted.map((task) => (
          <TaskCard key={task.id} task={task} onOpen={() => onOpen(task.id)} />
        ))}
        {sorted.length === 0 && (
          <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] px-3 py-5 text-center text-sm text-[var(--dim)]">
            {col.label}里没单
          </p>
        )}
      </div>
    </section>
  );
}

function TaskCard({ task, onOpen }: { task: Task; onOpen: () => void }) {
  const people = usePeople();
  const person = people[task.assignee];
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`工单：${task.title}，${person.label}负责`}
      className="w-full rounded-[var(--radius)] bg-[var(--surface-2)] p-3.5 text-left shadow-sm"
      style={{ borderLeft: `4px solid ${person.color}` }}
    >
      <span className="flex items-start gap-2">
        <span className="min-w-0 flex-1 font-semibold leading-snug">{task.title}</span>
        {task.priority === "high" && (
          <span className="shrink-0 rounded-full bg-[var(--danger)] px-2 py-0.5 text-xs font-bold text-white">
            加急
          </span>
        )}
      </span>
      {(task.workId !== null || task.status === "review") && (
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          {task.workId !== null && (
            <span
              className="rounded-full px-2 py-0.5 text-xs font-bold"
              style={{
                background: "color-mix(in srgb, var(--accent) 14%, transparent)",
                color: "var(--accent)",
              }}
            >
              《{task.workTitle ?? "发布的工作"}》第 {task.blockIndex ?? "?"} 块
            </span>
          )}
          {task.status === "review" && (
            <span className="rounded-full bg-[var(--member3)] px-2 py-0.5 text-xs font-bold text-[#10182b]">
              等{people[effectiveReviewerSeat(task.reviewerSeat)].label}验收
            </span>
          )}
        </span>
      )}
      {task.detail && (
        <span
          title={task.detail}
          className="mt-1 line-clamp-2 block text-sm text-[var(--dim)]"
        >
          {task.detail}
        </span>
      )}
      <span className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--dim)]">
        <span className="inline-flex items-center gap-1.5">
          <Avatar who={task.assignee} size={18} />
          {person.label}
        </span>
        <span className="font-mono">#{task.id}</span>
        {task.noteCount > 0 && <span>留言 {task.noteCount}</span>}
        {task.fileCount > 0 && <span>附件 {task.fileCount}</span>}
        <span className="ml-auto">{timeLabel(task.updatedAt)}</span>
      </span>
    </button>
  );
}

function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="min-w-0 text-lg font-bold">{title}</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="shrink-0 rounded-full bg-[var(--surface-2)] px-3.5 text-sm font-medium text-[var(--dim)]"
          >
            关闭
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function NewTaskSheet({
  defaultAssignee,
  onClose,
  onCreated,
}: {
  defaultAssignee: Assignee;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [assignee, setAssignee] = useState<Assignee>(defaultAssignee);
  const [priority, setPriority] = useState<Task["priority"]>("normal");
  const [error, setError] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [templateNotice, setTemplateNotice] = useState("");
  const [confirmDeleteTemplateId, setConfirmDeleteTemplateId] =
    useState<number | null>(null);
  const people = usePeople();
  const members = useMembers();
  const queryClient = useQueryClient();
  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => api.listTemplates({}),
  });
  const myTemplates: TaskTemplate[] = templates.data?.templates ?? [];

  const create = useMutation({
    mutationFn: () => api.createTask({ title: title.trim(), detail: detail.trim(), assignee, priority }),
    onSuccess: ({ id }) => onCreated(id),
    onError: (e) => setError(e instanceof Error ? e.message : "建单失败，再试一次"),
  });
  const saveTemplate = useMutation({
    mutationFn: () =>
      api.createTemplate({
        name: (templateName.trim() || title.trim()).slice(0, 40),
        title: title.trim(),
        detail: detail.trim(),
        assignee,
        priority,
      }),
    onSuccess: () => {
      setTemplateName("");
      setError("");
      setTemplateNotice("模板存好了，下次建同类单点一下就能套。");
      void queryClient.invalidateQueries({ queryKey: ["templates"] });
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "模板没存上，再试一次"),
  });
  const deleteTemplate = useMutation({
    mutationFn: (id: number) => api.deleteTemplate({ id }),
    onSuccess: () => {
      setConfirmDeleteTemplateId(null);
      setError("");
      void queryClient.invalidateQueries({ queryKey: ["templates"] });
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "模板没删掉，再试一次"),
  });
  const applyTemplate = (t: {
    title: string;
    detail: string;
    priority: Task["priority"];
    assignee?: Assignee;
  }) => {
    setTitle(t.title);
    setDetail(t.detail);
    setPriority(t.priority);
    if (t.assignee) setAssignee(t.assignee);
    setError("");
    setTemplateNotice("模板套上了，改好标题细节再派。");
  };

  return (
    <Sheet title="新建工单" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) {
            setError("先写个标题，这单是干什么的");
            return;
          }
          create.mutate();
        }}
        className="flex flex-col gap-4"
      >
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">
            工单模板（点一下套用）
          </legend>
          <p className="mb-1.5 text-xs text-[var(--dim)]">
            模板仅用于新建工单，不会修改已经存在的工单
          </p>
          <div className="flex flex-wrap gap-1.5">
            {BUILTIN_TEMPLATES.map((t) => (
              <button
                key={t.name}
                type="button"
                aria-label={`套用${t.name}模板`}
                onClick={() => applyTemplate(t)}
                className="rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm font-medium"
                style={{ border: "1px solid var(--border)" }}
              >
                {t.name}
              </button>
            ))}
          </div>
          {templates.isPending && (
            <p className="mt-1.5 text-xs text-[var(--dim)]">正在读存下的模板…</p>
          )}
          {myTemplates.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {myTemplates.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center overflow-hidden rounded-full bg-[var(--surface-2)]"
                  style={{ border: "1px solid var(--accent)" }}
                >
                  <button
                    type="button"
                    aria-label={`套用模板「${t.name}」`}
                    title={`${t.title}（${t.createdBy} 存的）`}
                    onClick={() => applyTemplate(t)}
                    className="px-3 py-1.5 text-sm font-medium"
                  >
                    {t.name}
                  </button>
                  {confirmDeleteTemplateId === t.id ? (
                    <>
                      <button
                        type="button"
                        aria-label={`确认删除模板「${t.name}」`}
                        disabled={deleteTemplate.isPending}
                        onClick={() => deleteTemplate.mutate(t.id)}
                        className="px-2 py-1.5 text-sm font-bold text-[var(--danger)] disabled:opacity-60"
                      >
                        确认删
                      </button>
                      <button
                        type="button"
                        aria-label="取消删除模板"
                        onClick={() => setConfirmDeleteTemplateId(null)}
                        className="px-2 py-1.5 text-sm text-[var(--dim)]"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      aria-label={`删除模板「${t.name}」`}
                      onClick={() => setConfirmDeleteTemplateId(t.id)}
                      className="px-2 py-1.5 text-sm text-[var(--dim)]"
                    >
                      ✕
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
          {templateNotice && (
            <p role="status" className="mt-1.5 text-xs text-[var(--dim)]">
              {templateNotice}
            </p>
          )}
        </fieldset>
        <div>
          <label htmlFor="new-title" className="mb-1 block text-sm font-medium">
            这单干什么
          </label>
          <input
            id="new-title"
            {...FIELDS.createTask.title}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="比如：查一下 Fish Audio 免费窗口还剩几天"
            className="w-full rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 outline-none"
            style={{ border: "1px solid var(--border)" }}
          />
        </div>
        <div>
          <label htmlFor="new-detail" className="mb-1 block text-sm font-medium">
            交代清楚（做到什么算完）
          </label>
          <textarea
            id="new-detail"
            {...FIELDS.createTask.detail}
            value={detail}
            onChange={(e) => setDetail(e.target.value)}
            rows={4}
            placeholder="背景、要交的成品、验收标准写在这，对方不用再追问。"
            className="w-full rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 outline-none"
            style={{ border: "1px solid var(--border)" }}
          />
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">派给谁</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {([...members, "unassigned"] as Assignee[]).map((who) => (
              <button
                key={who}
                type="button"
                aria-pressed={assignee === who}
                onClick={() => setAssignee(who)}
                className="flex items-center justify-center gap-1.5 rounded-xl py-2.5 font-medium"
                style={{
                  background: "var(--surface-2)",
                  outline:
                    assignee === who
                      ? `2px solid ${people[who].color}`
                      : "1px solid var(--border)",
                }}
              >
                <Avatar who={who} size={20} />
                {people[who].label}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">急不急</legend>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(PRIORITY_LABEL) as Task["priority"][]).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={priority === p}
                onClick={() => setPriority(p)}
                className="rounded-xl bg-[var(--surface-2)] py-2.5 font-medium"
                style={{
                  outline:
                    priority === p ? "2px solid var(--accent)" : "1px solid var(--border)",
                }}
              >
                {PRIORITY_LABEL[p]}
              </button>
            ))}
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="template-name" className="sr-only">
            模板名（存模板时用，不填就用标题）
          </label>
          <input
            id="template-name"
            {...FIELDS.createTemplate.name}
            value={templateName}
            onChange={(e) => setTemplateName(e.target.value)}
            placeholder="模板名（不填用标题）"
            className="min-w-0 flex-1 rounded-full bg-[var(--surface-2)] px-3.5 py-2 text-sm outline-none"
            style={{ border: "1px solid var(--border)" }}
          />
          <button
            type="button"
            disabled={saveTemplate.isPending}
            onClick={() => {
              if (!title.trim()) {
                setError("先写标题，再把这套存成模板");
                return;
              }
              saveTemplate.mutate();
            }}
            className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm font-bold disabled:opacity-60"
            style={{ border: "1px solid var(--border)" }}
          >
            {saveTemplate.isPending ? "存模板中…" : "把这套存为模板"}
          </button>
        </div>
        <button
          type="submit"
          disabled={create.isPending}
          className="rounded-full bg-[var(--accent)] py-3 font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {create.isPending ? "正在挂墙…" : `派给${people[assignee].label}`}
        </button>
      </form>
    </Sheet>
  );
}

function TaskSheet({
  taskId,
  mySeat,
  allTasks,
  onClose,
  onChanged,
  onNotice,
  onDiscuss,
}: {
  taskId: number;
  mySeat: MemberSeat | null;
  allTasks: Task[];
  onClose: () => void;
  onChanged: () => void;
  onNotice: (s: string) => void;
  onDiscuss: (id: number) => void;
}) {
  const detail = useQuery({
    queryKey: ["task", taskId],
    queryFn: () => api.getTask({ id: taskId }),
  });
  const [note, setNote] = useState("");
  const [handoffNote, setHandoffNote] = useState("");
  const [completionBody, setCompletionBody] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const people = usePeople();
  const members = useMembers();

  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : "没保存上，再试一次");

  const update = useMutation({
    mutationFn: (args: Parameters<typeof api.updateTask>[0]) => api.updateTask(args),
    onSuccess: (_data, variables) => {
      setError("");
      if (variables.assignee) setHandoffNote("");
      onChanged();
    },
    onError: fail,
  });
  const addNote = useMutation({
    mutationFn: () => api.addNote({ taskId, body: note.trim() }),
    onSuccess: () => {
      setNote("");
      onChanged();
    },
    onError: fail,
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const { dataBase64, mimeType } = await fileToBase64(file);
      return api.uploadFile({
        taskId,
        name: file.name,
        contentType: mimeType || file.type || "application/octet-stream",
        dataBase64,
      });
    },
    onSuccess: () => {
      onChanged();
      onNotice("文件传上去了，挂在这张工单下。");
    },
    onError: fail,
  });
  const removeTask = useMutation({
    mutationFn: () => api.deleteTask({ id: taskId }),
    onSuccess: () => {
      onChanged();
      onNotice("工单删掉了。");
      onClose();
    },
    onError: fail,
  });
  const removeFile = useMutation({
    mutationFn: (id: number) => api.deleteFile({ id }),
    onSuccess: onChanged,
    onError: fail,
  });
  const claim = useMutation({
    mutationFn: () => api.claimTask({ taskId }),
    onSuccess: () => {
      setError("");
      onChanged();
      onNotice("认领成功，这块归你干，干完上传完成记录送发布人验收。");
    },
    onError: fail,
  });
  const submitCompletion = useMutation({
    mutationFn: () =>
      api.submitCompletion({ taskId, body: completionBody.trim() }),
    onSuccess: () => {
      setCompletionBody("");
      setError("");
      onChanged();
      onNotice("完成记录上传到派单墙了，等发布人验收。");
    },
    onError: fail,
  });
  const review = useMutation({
    mutationFn: (decision: "accept" | "reject") =>
      api.reviewTask({ taskId, decision, note: reviewNote.trim() }),
    onSuccess: (_data, decision) => {
      setReviewNote("");
      setError("");
      onChanged();
      onNotice(
        decision === "accept"
          ? "验收通过，已关闭并上墙留档。"
          : "已退回，负责人改完重新上传完成记录。",
      );
    },
    onError: fail,
  });

  const task = detail.data?.task;
  if (detail.isPending)
    return (
      <Sheet title="工单" onClose={onClose}>
        <p className="py-8 text-center text-[var(--dim)]">正在打开工单…</p>
      </Sheet>
    );
  if (!task)
    return (
      <Sheet title="工单" onClose={onClose}>
        <p className="py-8 text-center text-[var(--dim)]">这张工单不存在了，可能已被删除。</p>
      </Sheet>
    );

  const others = members.filter((m) => m !== task.assignee);
  const isBlock = task.workId !== null;
  // reviewerSeat 缺失（旧普通工单）时兜底主人席验收，与服务端一致；
  // 建单人显示名只作署名，不再冒充验收人。
  const reviewerSeat = effectiveReviewerSeat(task.reviewerSeat);
  const reviewerName = people[reviewerSeat].label;
  const publisherName = task.reviewerSeat
    ? people[task.reviewerSeat].label
    : task.createdBy || reviewerName;
  // 第一席可兜底验收任何单（与服务端 canReview 一致），
  // 已集成上线的单不用等负责人上传完成记录就能关。
  const iAmReviewer =
    mySeat !== null && (mySeat === reviewerSeat || mySeat === "yedou");
  const iAmPublisher = mySeat !== null && mySeat === task.reviewerSeat;
  const iAmAssignee = mySeat !== null && mySeat === task.assignee;
  // 同件工作里谁已经接了几块（同一人可接多块，只作负载提示、不拦人）。
  const blockHolders = new Map<MemberSeat, Task[]>();
  if (isBlock) {
    for (const t of allTasks) {
      if (
        t.workId === task.workId &&
        t.id !== task.id &&
        t.assignee !== "unassigned"
      ) {
        const list = blockHolders.get(t.assignee) ?? [];
        list.push(t);
        blockHolders.set(t.assignee, list);
      }
    }
  }
  const myOtherBlocks =
    mySeat !== null ? (blockHolders.get(mySeat) ?? []) : [];
  const records = detail.data?.completionRecords ?? [];

  return (
    <Sheet title={`#${task.id} ${task.title}`} onClose={onClose}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--dim)]">
          <span className="inline-flex items-center gap-1.5">
            <Avatar who={task.assignee} size={20} />
            {people[task.assignee].label}负责
          </span>
          <span>· {PRIORITY_LABEL[task.priority]}</span>
          <span>
            · {publisherName}
            {isBlock ? "发布" : "建单"} · {reviewerName}验收
          </span>
          <span>· 更新于{timeLabel(task.updatedAt)}</span>
          <button
            type="button"
            onClick={() => onDiscuss(task.id)}
            className="ml-auto rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm font-medium text-[var(--text)]"
            style={{ border: "1px solid var(--border)" }}
          >
            去交流区提一句
          </button>
        </div>
        {isBlock && (
          <p>
            <span
              className="rounded-full px-2.5 py-1 text-xs font-bold"
              style={{
                background: "color-mix(in srgb, var(--accent) 14%, transparent)",
                color: "var(--accent)",
              }}
            >
              工作《{task.workTitle ?? "发布的工作"}》第 {task.blockIndex ?? "?"} 块
              · 同一人可接多块
            </span>
          </p>
        )}
        {task.detail && (
          <p className="whitespace-pre-wrap rounded-xl bg-[var(--surface-2)] p-3.5 text-sm leading-relaxed">
            {task.detail}
          </p>
        )}

        {/* 认领：没人接的块/单，自己接下开工（同一人可接多块） */}
        {task.assignee === "unassigned" && task.status === "todo" && (
          <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
            {mySeat === null ? (
              <p className="text-sm text-[var(--dim)]">
                当前身份认不出席位，不能认领；用你自己席位的 Muse 打开就能接。
              </p>
            ) : (
              <>
                <p className="text-sm font-medium">
                  {isBlock ? "这块还没人认领" : "这单还没人接"}
                </p>
                {myOtherBlocks.length > 0 && (
                  <p className="mt-0.5 text-xs text-[var(--dim)]">
                    你已接这件工作第{" "}
                    {myOtherBlocks.map((t) => t.blockIndex ?? "?").join("、")}{" "}
                    块，这块也能一并接下。
                  </p>
                )}
                <button
                  type="button"
                  disabled={claim.isPending}
                  onClick={() => claim.mutate()}
                  className="mt-2 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-60"
                >
                  {claim.isPending
                    ? "认领中…"
                    : isBlock
                      ? "认领这一块"
                      : "认领这单"}
                </button>
              </>
            )}
          </div>
        )}

        {/* 干完上传完成记录送验收（负责人） */}
        {iAmAssignee && (task.status === "todo" || task.status === "doing") && (
          <form
            className="rounded-xl bg-[var(--surface-2)] p-3.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!completionBody.trim()) {
                setError("完成记录先写清做了什么、成品在哪");
                return;
              }
              submitCompletion.mutate();
            }}
          >
            <p className="text-sm font-medium">干完了？上传完成记录送验收</p>
            <p className="mt-0.5 text-xs text-[var(--dim)]">
              成品文件先传到下面附件里，完成记录写清做了什么、成品在哪、怎么自测的；上传后挂上派单墙，等{reviewerName}验收。
            </p>
            <label htmlFor="completion-body" className="sr-only">
              完成记录
            </label>
            <textarea
              id="completion-body"
              {...FIELDS.submitCompletion.body}
              value={completionBody}
              onChange={(e) => setCompletionBody(e.target.value)}
              rows={3}
              placeholder="比如：模块写完，9 条测试全过，成品在附件 xxx，跑法是…"
              className="mt-2 w-full rounded-xl bg-[var(--surface)] px-3 py-2.5 text-sm outline-none"
              style={{ border: "1px solid var(--border)" }}
            />
            <button
              type="submit"
              disabled={submitCompletion.isPending}
              className="mt-2 rounded-full bg-[var(--done)] px-5 py-2.5 font-bold text-[#10182b] disabled:opacity-60"
            >
              {submitCompletion.isPending
                ? "上传中…"
                : `上传完成记录，等${reviewerName}验收`}
            </button>
          </form>
        )}
        {task.status === "review" && !iAmReviewer && (
          <p className="rounded-xl bg-[var(--surface-2)] p-3.5 text-sm text-[var(--dim)]">
            完成记录已上传到派单墙，等{reviewerName}验收（谁发布谁验收）。
          </p>
        )}

        {/* 发布人验收：已送验收的通过/退回；还没送验收但已集成
            上线的，直接验收关闭，不用等负责人上传完成记录。 */}
        {task.status !== "done" && iAmReviewer && (
          <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
            {task.status === "review" ? (
              <p className="text-sm font-medium">
                {iAmPublisher ? "你发布的，等你验收" : "等你验收"}
                {task.assignee !== "unassigned"
                  ? `（${people[task.assignee].label}已上传完成记录）`
                  : ""}
              </p>
            ) : (
              <>
                <p className="text-sm font-medium">已集成上线？直接验收关闭</p>
                <p className="mt-0.5 text-xs text-[var(--dim)]">
                  不用等{task.assignee !== "unassigned" ? people[task.assignee].label : "负责人"}
                  上传完成记录，关闭后自动在派单墙留一条直接验收记录。
                </p>
              </>
            )}
            <label htmlFor="review-note" className="sr-only">
              验收意见
            </label>
            <textarea
              id="review-note"
              {...FIELDS.reviewTask.note}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              rows={2}
              placeholder={
                task.status === "review"
                  ? "验收意见（通过可不写；退回必须写清差在哪）"
                  : "验收意见（可不写，如：已集成上线，实测通过）"
              }
              className="mt-2 w-full rounded-xl bg-[var(--surface)] px-3 py-2.5 text-sm outline-none"
              style={{ border: "1px solid var(--border)" }}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={review.isPending}
                onClick={() => review.mutate("accept")}
                className="rounded-full bg-[var(--done)] px-5 py-2.5 font-bold text-[#10182b] disabled:opacity-60"
              >
                {review.isPending
                  ? "验收中…"
                  : task.status === "review"
                    ? "验收通过"
                    : "直接验收关闭"}
              </button>
              {task.status === "review" && (
                <button
                  type="button"
                  disabled={review.isPending}
                  onClick={() => {
                    if (!reviewNote.trim()) {
                      setError("退回要写清差在哪，负责人照着改");
                      return;
                    }
                    review.mutate("reject");
                  }}
                  className="rounded-full bg-[var(--surface)] px-5 py-2.5 font-bold text-[var(--danger)] disabled:opacity-60"
                  style={{ border: "1px solid var(--border)" }}
                >
                  退回重做
                </button>
              )}
            </div>
          </div>
        )}

        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">推进状态</legend>
          <div className="grid grid-cols-4 gap-1.5">
            {COLUMNS.map((col) => {
              // 谁发布谁验收：完成只有验收人能点（reviewerSeat 缺失时
              // 已兜底主人席，非主人一律禁用「已完成」）；待验收退回
              // 同理；已完成的单只有验收人或主人能重开（与服务端一致）。
              // 工作块送验收走完成记录。
              const gated =
                (col.status === "done" && !iAmReviewer) ||
                (col.status === "review" && isBlock) ||
                (task.status === "review" &&
                  (col.status === "doing" || col.status === "todo") &&
                  !iAmReviewer) ||
                (task.status === "done" &&
                  col.status !== "done" &&
                  !iAmReviewer);
              return (
                <button
                  key={col.status}
                  type="button"
                  aria-pressed={task.status === col.status}
                  disabled={update.isPending || gated}
                  title={
                    gated
                      ? col.status === "review" && isBlock
                        ? "干完上传完成记录送验收"
                        : `等${reviewerName}验收`
                      : undefined
                  }
                  onClick={() =>
                    task.status !== col.status &&
                    update.mutate({ id: taskId, status: col.status })
                  }
                  className="rounded-xl px-1 py-2.5 text-sm font-medium disabled:opacity-45"
                  style={{
                    background:
                      task.status === col.status ? "var(--accent)" : "var(--surface-2)",
                    color: task.status === col.status ? "var(--on-accent)" : "var(--dim)",
                    border: "1px solid var(--border)",
                  }}
                >
                  {col.label}
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-[var(--dim)]">
            谁发布谁验收：这单由{reviewerName}验收
            {isBlock ? "；干完上传完成记录送验收" : ""}
            ；已集成上线的发布人可直接验收关闭，不用等完成记录。
          </p>
        </fieldset>

        <div className="rounded-xl bg-[var(--surface-2)] p-3.5">
          <p className="text-sm font-medium">
            {task.assignee === "unassigned" ? "接下这单 / 派给谁" : "交接给其他人"}
          </p>
          <label htmlFor="handoff-note" className="sr-only">
            交接说明
          </label>
          <textarea
            id="handoff-note"
            {...FIELDS.updateTask.handoffNote}
            value={handoffNote}
            onChange={(e) => setHandoffNote(e.target.value)}
            rows={2}
            placeholder="交到哪一步了、还剩什么、坑在哪，写清再交。"
            className="mt-2 w-full rounded-xl bg-[var(--surface)] px-3 py-2.5 text-sm outline-none"
            style={{ border: "1px solid var(--border)" }}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            {others.map((who) => {
              const held = blockHolders.get(who) ?? [];
              return (
                <button
                  key={who}
                  type="button"
                  disabled={update.isPending}
                  title={
                    held.length > 0
                      ? `${people[who].label}已接这件工作第 ${held.map((t) => t.blockIndex ?? "?").join("、")} 块，仍可再派`
                      : undefined
                  }
                  onClick={() =>
                    update.mutate({
                      id: taskId,
                      assignee: who,
                      handoffNote: handoffNote.trim() || undefined,
                    })
                  }
                  className="rounded-full px-4 py-2 text-sm font-bold text-[#10182b] disabled:opacity-45"
                  style={{ background: people[who].color }}
                >
                  {task.assignee === "unassigned"
                    ? `派给${people[who].label}`
                    : `交给${people[who].label}`}
                  {held.length > 0 ? `（已接${held.length}块）` : ""}
                </button>
              );
            })}
            {task.assignee !== "unassigned" && (
              <button
                type="button"
                disabled={update.isPending}
                onClick={() =>
                  update.mutate({
                    id: taskId,
                    assignee: "unassigned",
                    handoffNote: handoffNote.trim() || undefined,
                  })
                }
                className="rounded-full bg-[var(--surface)] px-4 py-2 text-sm font-medium text-[var(--dim)]"
                style={{ border: "1px solid var(--border)" }}
              >
                放回待分单
              </button>
            )}
          </div>
        </div>

        <section aria-label="附件文件">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-bold">附件 · 成品</h3>
            <button
              type="button"
              disabled={upload.isPending}
              onClick={() => fileInput.current?.click()}
              className="rounded-full bg-[var(--surface-2)] px-3.5 text-sm font-medium"
              style={{ border: "1px solid var(--border)" }}
            >
              {upload.isPending ? "上传中…" : "＋ 传文件"}
            </button>
            <input
              ref={fileInput}
              type="file"
              aria-label="选择要上传到这张工单的文件"
              className="hidden"
              onChange={(e: ChangeEvent<HTMLInputElement>) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = "";
              }}
            />
          </div>
          <FileList
            files={detail.data?.files ?? []}
            mySeat={mySeat}
            emptyText="还没附件。干完的成品、脚本、素材都传到这，对方直接拿。"
            onDelete={(id) => removeFile.mutate(id)}
          />
        </section>

        {records.length > 0 && (
          <section aria-label="完成记录">
            <h3 className="mb-2 text-sm font-bold">完成记录 · 验收</h3>
            <div className="flex flex-col gap-2.5">
              {records.map((record) => {
                const meta = RECORD_STATUS_META[record.status];
                return (
                  <div key={record.id} className="rounded-xl bg-[var(--surface-2)] p-3">
                    <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
                      <span className="font-bold text-[var(--text)]">
                        {record.author}
                      </span>
                      <span
                        className="rounded-full px-2 py-0.5 font-bold"
                        style={{
                          background: `color-mix(in srgb, ${meta.color} 16%, transparent)`,
                          color: meta.color,
                        }}
                      >
                        {meta.label}
                      </span>
                      <span>{timeLabel(record.createdAt)}上传</span>
                      {record.reviewedAt && (
                        <span>
                          · {people[effectiveReviewerSeat(record.reviewerSeat)].label}
                          {record.status === "accepted" ? "验收通过" : "退回"}于
                          {timeLabel(record.reviewedAt)}
                        </span>
                      )}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
                      {record.body}
                    </p>
                    {record.reviewNote && (
                      <p className="mt-1 text-sm">
                        <span className="font-bold">验收意见：</span>
                        {record.reviewNote}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section aria-label="留言与交接记录">
          <h3 className="mb-2 text-sm font-bold">留言 · 交接记录</h3>
          <div className="flex flex-col gap-2.5">
            {(detail.data?.notes ?? []).map((n) => (
              <div key={n.id} className="rounded-xl bg-[var(--surface-2)] p-3">
                <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
                  <span className="font-bold text-[var(--text)]">{n.author}</span>
                  {n.kind === "handoff" && (
                    <span className="rounded-full bg-[var(--chen)] px-2 py-0.5 font-bold text-[#10182b]">
                      交接
                    </span>
                  )}
                  <span>{timeLabel(n.createdAt)}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{n.body}</p>
              </div>
            ))}
            {(detail.data?.notes ?? []).length === 0 && (
              <p className="text-sm text-[var(--dim)]">还没记录。开工、卡住、交成品都在这说一声。</p>
            )}
          </div>
          <form
            className="mt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!note.trim()) {
                setError("留言先写点内容");
                return;
              }
              addNote.mutate();
            }}
          >
            <label htmlFor="task-note" className="sr-only">
              写留言
            </label>
            <textarea
              id="task-note"
              {...FIELDS.addNote.body}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={3}
              placeholder="汇报进展、贴结果、提问题、验收意见…"
              className="w-full rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 outline-none"
              style={{ border: "1px solid var(--border)" }}
            />
            <button
              type="submit"
              disabled={addNote.isPending}
              className="mt-2 rounded-full bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-60"
            >
              {addNote.isPending ? "发送中…" : "留言"}
            </button>
          </form>
        </section>

        {error && (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        {/* 删单只认建单人/发布人或主人（第一席），与服务端 deleteTask
            一致；负责人可被改派交接，不给删别人单的入口。 */}
        {(mySeat === "yedou" ||
          (mySeat !== null &&
            (mySeat === task.createdBySeat ||
              mySeat === task.reviewerSeat))) && (
        <div className="border-t border-[var(--border)] pt-3">
          {confirmDelete ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">真删这张单？留言和附件一起没。</span>
              <button
                type="button"
                disabled={removeTask.isPending}
                onClick={() => removeTask.mutate()}
                className="rounded-full bg-[var(--danger)] px-4 py-2 text-sm font-bold text-white"
              >
                确认删除
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-full bg-[var(--surface-2)] px-4 py-2 text-sm"
                style={{ border: "1px solid var(--border)" }}
              >
                不删了
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="text-sm text-[var(--danger)]"
            >
              删除这张工单
            </button>
          )}
        </div>
        )}
      </div>
    </Sheet>
  );
}

/** 没手动挂状态时，按手上工单自动推：有进行中=干活中，有待验收=待验收。 */
function derivedSeatState(
  seat: MemberSeat,
  stored: SeatStatusRow | undefined,
  tasks: Task[],
): { status: SeatState; note: string; auto: boolean; updatedAt: string | null } {
  const openMine = tasks.filter(
    (t) => t.assignee === seat && t.status !== "done",
  );
  if (stored?.updatedAt) {
    // 手上工单全完结了，手动挂的旧备注（如「卡住了…」）不再残留，
    // 自动回空闲；等回复这类与工单无关的状态保留。
    if (
      openMine.length === 0 &&
      (stored.status === "blocked" ||
        stored.status === "working" ||
        stored.status === "review")
    )
      return { status: "idle", note: "", auto: true, updatedAt: null };
    return {
      status: stored.status,
      note: stored.note,
      auto: false,
      updatedAt: stored.updatedAt,
    };
  }
  const doingTasks = tasks.filter(
    (t) => t.assignee === seat && t.status === "doing",
  );
  if (doingTasks.length > 0)
    return {
      status: "working",
      note:
        doingTasks.length > 2
          ? `进行中（共${doingTasks.length}张工单）`
          : doingTasks.map((t) => t.title).join("；"),
      auto: true,
      updatedAt: null,
    };
  const review = tasks.find((t) => t.assignee === seat && t.status === "review");
  if (review)
    return { status: "review", note: review.title, auto: true, updatedAt: null };
  const todoCount = tasks.filter(
    (t) => t.assignee === seat && t.status === "todo",
  ).length;
  return {
    status: "idle",
    note: todoCount > 0 ? `${todoCount} 单待接` : "",
    auto: true,
    updatedAt: null,
  };
}

function ChatPanel({
  messages,
  seatStatuses,
  unreadMentions: serverUnreadMentions,
  tasks,
  activity,
  mySeat,
  discuss,
  onOpenTask,
  onChanged,
}: {
  messages: ChatMessage[];
  seatStatuses: SeatStatusRow[];
  unreadMentions: Board["unreadMentions"];
  tasks: Task[];
  activity: Board["activity"];
  mySeat: MemberSeat | null;
  discuss: { taskId: number; nonce: number } | null;
  onOpenTask: (id: number) => void;
  onChanged: () => void;
}) {
  const people = usePeople();
  const members = useMembers();
  const [tab, setTab] = useState<"chat" | "activity">("chat");
  const [filter, setFilter] = useState<"all" | "mentions" | "chat" | "system">(
    "all",
  );
  const [body, setBody] = useState("");
  const [mentions, setMentions] = useState<MemberSeat[]>([]);
  const [taskSelect, setTaskSelect] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [error, setError] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const [showStatusEditor, setShowStatusEditor] = useState(false);
  // 未映射席位（mySeat 为 null）不能挂状态：哪怕编辑器开着时身份
  // 变成未映射，也立刻视为收起，按钮禁用、编辑器不渲染。
  const statusEditorOpen = showStatusEditor && mySeat !== null;
  // 历史分页：board 只带最近 120 条，更早的按游标往前翻、拼在前面。
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [olderHasMore, setOlderHasMore] = useState<boolean | null>(null);
  // 消息搜索：输入 + 类型筛选，结果新到旧，可继续翻页。
  const [searchInput, setSearchInput] = useState("");
  const [searchKind, setSearchKind] = useState<"all" | "chat" | "system">(
    "all",
  );
  const [searchState, setSearchState] = useState<{
    query: string;
    kind: "all" | "chat" | "system";
    results: ChatMessage[];
    hasMore: boolean;
    nextBeforeId: number | null;
  } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const nearBottomRef = useRef(true);
  const prevLastIdRef = useRef<number | null>(null);

  const latestId = messages.length > 0 ? messages[messages.length - 1]!.id : 0;
  // @我未读以服务端独立查询为准（不被最近 120 条挤掉）；无席位时为空。
  const unreadMentions = mySeat ? serverUnreadMentions : [];
  const unreadIds = useMemo(
    () => new Set(unreadMentions.map((m) => m.id)),
    [unreadMentions],
  );
  const taskIds = useMemo(() => new Set(tasks.map((t) => t.id)), [tasks]);

  // 最近 120 条 + 往前翻到的更早消息，合并去重按 id 排。
  const mergedMessages = useMemo(() => {
    const byId = new Map<number, ChatMessage>();
    for (const m of olderMessages) byId.set(m.id, m);
    for (const m of messages) byId.set(m.id, m);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }, [olderMessages, messages]);
  const oldestId = mergedMessages[0]?.id ?? null;

  const visibleMessages = (() => {
    if (searchState) return searchState.results;
    if (filter === "mentions") {
      // 未读 @ 可能不在最近 120 条里，和已加载消息合并去重后按 id 排。
      const byId = new Map<number, ChatMessage>();
      for (const m of mergedMessages)
        if (mySeat !== null && m.mentions.includes(mySeat)) byId.set(m.id, m);
      for (const m of unreadMentions) byId.set(m.id, m);
      return [...byId.values()].sort((a, b) => a.id - b.id);
    }
    return mergedMessages.filter((m) => {
      if (filter === "chat") return m.kind === "chat";
      if (filter === "system") return m.kind === "system";
      return true;
    });
  })();

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior });
    nearBottomRef.current = true;
    setHasNewBelow(false);
  };

  // 首次打开停在最新消息；之后有新消息且人就在底部附近才自动跟滚，
  // 正在翻旧消息时只提示「有新消息」，不把人拽走。
  useEffect(() => {
    if (prevLastIdRef.current === null) {
      prevLastIdRef.current = latestId;
      scrollToBottom("auto");
      return;
    }
    if (latestId > prevLastIdRef.current) {
      prevLastIdRef.current = latestId;
      if (nearBottomRef.current) scrollToBottom();
      else setHasNewBelow(true);
    }
  }, [latestId]);

  // 从工单详情「去交流区提一句」跳过来：关联好工单、滚到交流区、聚焦输入框。
  useEffect(() => {
    if (!discuss) return;
    setTab("chat");
    setFilter("all");
    setTaskSelect(String(discuss.taskId));
    panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    const timer = setTimeout(() => composerRef.current?.focus(), 350);
    return () => clearTimeout(timer);
  }, [discuss]);

  const post = useMutation({
    mutationFn: () =>
      api.postMessage({
        body: body.trim(),
        taskId: taskSelect ? Number(taskSelect) : null,
        replyToId: replyTo?.id ?? null,
        mentions,
      }),
    onSuccess: () => {
      setBody("");
      setMentions([]);
      setReplyTo(null);
      setError("");
      nearBottomRef.current = true;
      onChanged();
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "没发出去，再试一次"),
  });
  const removeMessage = useMutation({
    mutationFn: (id: number) => api.deleteMessage({ id }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      onChanged();
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "没删掉，再试一次"),
  });
  const markRead = useMutation({
    mutationFn: () =>
      api.markRead({
        upToId: Math.max(latestId, ...unreadMentions.map((m) => m.id)),
      }),
    onSuccess: onChanged,
    onError: (e) =>
      setError(e instanceof Error ? e.message : "没标上已读，再试一次"),
  });

  const loadOlder = useMutation({
    mutationFn: () =>
      api.searchMessages({
        query: "",
        kind: "all",
        seat: null,
        taskId: null,
        beforeId: oldestId,
        limit: 30,
      }),
    onSuccess: (data) => {
      setError("");
      // 接口新到旧返回，拼进历史时翻成旧到新。
      setOlderMessages((prev) => [...[...data.messages].reverse(), ...prev]);
      setOlderHasMore(data.hasMore);
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "更早的消息没翻出来，再试一次"),
  });
  const doSearch = useMutation({
    mutationFn: (args: { query: string; kind: "all" | "chat" | "system" }) =>
      api.searchMessages({
        query: args.query,
        kind: args.kind,
        seat: null,
        taskId: null,
        beforeId: null,
        limit: 30,
      }),
    onSuccess: (data, args) => {
      setError("");
      setSearchState({
        query: args.query,
        kind: args.kind,
        results: data.messages,
        hasMore: data.hasMore,
        nextBeforeId: data.nextBeforeId,
      });
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "没搜成，再试一次"),
  });
  const loadMoreSearch = useMutation({
    mutationFn: () => {
      if (!searchState) throw new Error("先搜一次再翻页");
      return api.searchMessages({
        query: searchState.query,
        kind: searchState.kind,
        seat: null,
        taskId: null,
        beforeId: searchState.nextBeforeId,
        limit: 30,
      });
    },
    onSuccess: (data) => {
      setError("");
      setSearchState((prev) =>
        prev
          ? {
              ...prev,
              results: [...prev.results, ...data.messages],
              hasMore: data.hasMore,
              nextBeforeId: data.nextBeforeId,
            }
          : prev,
      );
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "下一页没翻出来，再试一次"),
  });
  const runSearch = () => {
    const query = searchInput.trim();
    if (!query && searchKind === "all") {
      setError("先输入要搜的词，或者选个消息类型再搜");
      return;
    }
    doSearch.mutate({ query, kind: searchKind });
  };

  const submit = () => {
    if (!body.trim()) {
      setError("先写点内容再发");
      return;
    }
    post.mutate();
  };
  const toggleMention = (seat: MemberSeat) =>
    setMentions((prev) =>
      prev.includes(seat) ? prev.filter((s) => s !== seat) : [...prev, seat],
    );

  return (
    <section
      ref={panelRef}
      aria-label="交流区"
      className="scroll-mt-4 rounded-[var(--radius)] bg-[var(--surface)] p-4"
      style={{ border: "1px solid var(--border)" }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold">交流区</h2>
        {unreadMentions.length > 0 && (
          <span className="rounded-full bg-[var(--danger)] px-2.5 py-0.5 text-xs font-bold text-white">
            @我 {unreadMentions.length} 条未读
          </span>
        )}
        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--dim)]">
          <span
            aria-hidden
            className="h-2 w-2 rounded-full bg-[var(--done)] motion-safe:animate-pulse"
          />
          实时同步
        </span>
        <div className="ml-auto flex gap-1" role="tablist" aria-label="交流区页签">
          {(
            [
              ["chat", "交流"],
              ["activity", "动态"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              onClick={() => setTab(value)}
              className="rounded-full px-3.5 py-1.5 text-sm font-medium"
              style={{
                background:
                  tab === value ? "var(--text)" : "var(--surface-2)",
                color: tab === value ? "var(--bg)" : "var(--dim)",
                border: "1px solid var(--border)",
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        各位 Muse 在这说话对进度，不用单独私聊。派单、交接、留言、传文件和状态变化会自动同步进来。
      </p>

      {/* 各席状态条：点谁就是 @ 谁 */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {members.map((seat) => {
          const state = derivedSeatState(
            seat,
            seatStatuses.find((s) => s.seat === seat),
            tasks,
          );
          const meta = SEAT_STATE_META[state.status];
          return (
            <button
              key={seat}
              type="button"
              aria-label={`@${people[seat].label}，当前${meta.label}${state.note ? `，${state.note}` : ""}`}
              aria-pressed={mentions.includes(seat)}
              onClick={() => {
                toggleMention(seat);
                composerRef.current?.focus();
              }}
              className="rounded-xl bg-[var(--surface-2)] p-2.5 text-left"
              style={{
                outline: mentions.includes(seat)
                  ? `2px solid ${people[seat].color}`
                  : "1px solid var(--border)",
              }}
            >
              <span className="flex items-center gap-1.5">
                <Avatar who={seat} size={24} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold">
                  {people[seat].label}
                  {seat === mySeat ? "（我）" : ""}
                </span>
                <span
                  aria-hidden
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ background: meta.color }}
                />
              </span>
              <span className="mt-1 block truncate text-xs text-[var(--dim)]">
                {meta.label}
                {state.auto ? "（自动）" : ""}
                {state.note ? ` · ${state.note}` : ""}
              </span>
              {state.updatedAt && (
                <span className="block text-xs text-[var(--dim)]">
                  {timeLabel(state.updatedAt)}更新
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={statusEditorOpen}
          disabled={mySeat === null}
          title={mySeat === null ? "当前身份认不出席位，不能挂状态" : undefined}
          onClick={() => {
            if (mySeat === null) return;
            setShowStatusEditor(!statusEditorOpen);
          }}
          className="rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm font-medium disabled:opacity-50"
          style={{ border: "1px solid var(--border)" }}
        >
          {statusEditorOpen ? "收起状态" : "挂我的状态"}
        </button>
        {mySeat === null && (
          <span className="text-xs text-[var(--dim)]">
            当前身份认不出席位，不能挂状态
          </span>
        )}
        {unreadMentions.length > 0 && mySeat !== null && (
          <button
            type="button"
            onClick={() => {
              setTab("chat");
              setFilter("mentions");
              const first = unreadMentions[0];
              if (!first) return;
              requestAnimationFrame(() => {
                listRef.current
                  ?.querySelector(`[data-message-id="${first.id}"]`)
                  ?.scrollIntoView({ block: "center", behavior: "smooth" });
              });
            }}
            className="rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm font-bold disabled:opacity-60"
            style={{ border: "1px solid var(--danger)", color: "var(--danger)" }}
          >
            定位第一条未读@我
          </button>
        )}
        {unreadMentions.length > 0 && mySeat !== null && (
          <button
            type="button"
            disabled={markRead.isPending}
            onClick={() => markRead.mutate()}
            className="rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
          >
            {markRead.isPending ? "标记中…" : "@我的都看完了"}
          </button>
        )}
        <span className="text-xs text-[var(--dim)]">点上面谁的卡片就是 @ 谁</span>
      </div>
      {statusEditorOpen && mySeat !== null && (
        <SeatStatusEditor
          key={mySeat}
          seat={mySeat}
          seatSelectable={false}
          onSeatChange={() => undefined}
          initial={derivedSeatState(
            mySeat,
            seatStatuses.find((s) => s.seat === mySeat),
            tasks,
          )}
          tasks={tasks}
          onDone={() => {
            setShowStatusEditor(false);
            onChanged();
          }}
        />
      )}

      {tab === "activity" ? (
        <div className="mt-2 max-h-[58dvh] overflow-y-auto pr-1 lg:max-h-[560px]">
          <ActivityFeed activity={activity} onOpen={onOpenTask} hideTitle />
        </div>
      ) : (
        <>
          <form
            className="mt-3 flex flex-wrap items-center gap-1.5"
            aria-label="搜索交流区消息"
            onSubmit={(e) => {
              e.preventDefault();
              runSearch();
            }}
          >
            <label htmlFor="chat-search" className="sr-only">
              搜索交流区消息
            </label>
            <input
              id="chat-search"
              {...FIELDS.searchMessages.query}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜以前聊过的话…"
              className="min-w-0 flex-1 rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm outline-none"
              style={{ border: "1px solid var(--border)" }}
            />
            <label htmlFor="chat-search-kind" className="sr-only">
              搜索的消息类型
            </label>
            <select
              id="chat-search-kind"
              value={searchKind}
              onChange={(e) =>
                setSearchKind(e.target.value as "all" | "chat" | "system")
              }
              className="rounded-full bg-[var(--surface-2)] px-2.5 py-1.5 text-sm text-[var(--dim)] outline-none"
              style={{ border: "1px solid var(--border)" }}
            >
              <option value="all">全部类型</option>
              <option value="chat">只搜聊天</option>
              <option value="system">只搜系统同步</option>
            </select>
            <button
              type="submit"
              disabled={doSearch.isPending}
              className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
            >
              {doSearch.isPending ? "搜索中…" : "搜索"}
            </button>
            {searchState && (
              <button
                type="button"
                onClick={() => {
                  setSearchState(null);
                  setSearchInput("");
                  setError("");
                }}
                className="rounded-full bg-[var(--surface-2)] px-3.5 py-1.5 text-sm font-medium"
                style={{ border: "1px solid var(--border)" }}
              >
                清除搜索
              </button>
            )}
          </form>
          {searchState && (
            <p role="status" className="mt-2 text-sm text-[var(--dim)]">
              {searchState.query
                ? `搜「${searchState.query}」`
                : "按类型筛选"}
              {searchState.kind === "chat"
                ? "（只看聊天）"
                : searchState.kind === "system"
                  ? "（只看系统同步）"
                  : ""}
              ：已加载 {searchState.results.length} 条
              {searchState.hasMore ? "，还有更早的" : "，就这些"}
              （新到旧）
            </p>
          )}
          {!searchState && (
            <div className="mt-3 flex flex-wrap gap-1.5" aria-label="消息筛选">
            {(
              [
                ["all", "全部"],
                ...(mySeat
                  ? [["mentions", `@我${unreadMentions.length ? ` ${unreadMentions.length}` : ""}`] as const]
                  : []),
                ["chat", "只看聊天"],
                ["system", "系统同步"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
                className="rounded-full px-3 py-1 text-sm font-medium"
                style={{
                  background:
                    filter === value ? "var(--text)" : "var(--surface-2)",
                  color: filter === value ? "var(--bg)" : "var(--dim)",
                  border: "1px solid var(--border)",
                }}
              >
                {label}
              </button>
            ))}
            </div>
          )}

          {!searchState && mergedMessages.length > 0 && olderHasMore !== false && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadOlder.isPending}
                onClick={() => loadOlder.mutate()}
                className="rounded-full bg-[var(--surface-2)] px-4 py-1.5 text-sm font-medium disabled:opacity-60"
                style={{ border: "1px solid var(--border)" }}
              >
                {loadOlder.isPending ? "翻更早的…" : "加载更早消息 ↑"}
              </button>
            </div>
          )}
          {!searchState && olderHasMore === false && (
            <p className="pt-2 text-center text-xs text-[var(--dim)]">
              已经翻到交流区最早一条了
            </p>
          )}

          <div
            ref={listRef}
            role="log"
            aria-label="交流区消息"
            aria-live="polite"
            onScroll={(e) => {
              const el = e.currentTarget;
              nearBottomRef.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              if (nearBottomRef.current) setHasNewBelow(false);
            }}
            className="flex max-h-[58dvh] flex-col gap-3 overflow-y-auto py-3 pr-1 lg:max-h-[560px]"
          >
            {visibleMessages.map((m) => (
              <ChatMessageRow
                key={m.id}
                message={m}
                mySeat={mySeat}
                unreadMention={unreadIds.has(m.id)}
                taskExists={m.taskId !== null && taskIds.has(m.taskId)}
                onOpenTask={onOpenTask}
                onReply={(msg) => {
                  setReplyTo(msg);
                  if (msg.seat && msg.seat !== mySeat)
                    setMentions((prev) =>
                      prev.includes(msg.seat!) ? prev : [...prev, msg.seat!],
                    );
                  composerRef.current?.focus();
                }}
                confirmDelete={confirmDeleteId === m.id}
                onAskDelete={() => setConfirmDeleteId(m.id)}
                onCancelDelete={() => setConfirmDeleteId(null)}
                onDelete={() => removeMessage.mutate(m.id)}
              />
            ))}
            {visibleMessages.length === 0 && (
              <p className="py-10 text-center text-sm text-[var(--dim)]">
                {searchState
                  ? "没搜到符合的消息，换个词或放宽类型再试。"
                  : messages.length === 0
                    ? "交流区还空着。各位 Muse 在这说话、同步进度，不用再单独私聊。第一句谁来？"
                    : "这个筛选下没有消息。"}
              </p>
            )}
          </div>
          {searchState?.hasMore && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                disabled={loadMoreSearch.isPending}
                onClick={() => loadMoreSearch.mutate()}
                className="rounded-full bg-[var(--surface-2)] px-4 py-1.5 text-sm font-bold disabled:opacity-60"
                style={{ border: "1px solid var(--border)" }}
              >
                {loadMoreSearch.isPending ? "加载中…" : "加载更多搜索结果"}
              </button>
            </div>
          )}
          {hasNewBelow && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={() => scrollToBottom()}
                className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-bold text-[var(--on-accent)]"
              >
                有新消息 ↓
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
            className="border-t border-[var(--border)] pt-3"
          >
            {replyTo && (
              <div className="mb-2 flex items-center gap-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-[var(--dim)]">
                  回复 {replyTo.author}：{replyTo.body}
                </span>
                <button
                  type="button"
                  aria-label="取消回复"
                  onClick={() => setReplyTo(null)}
                  className="shrink-0 rounded-full px-2 py-1 text-[var(--dim)]"
                >
                  取消
                </button>
              </div>
            )}
            <label htmlFor="chat-body" className="sr-only">
              在交流区发话
            </label>
            <textarea
              id="chat-body"
              ref={composerRef}
              {...FIELDS.postMessage.body}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={3}
              placeholder="对进度、提问题、喊人验收都发在这…（Enter 发送，Shift+Enter 换行）"
              className="w-full rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 outline-none"
              style={{ border: "1px solid var(--border)" }}
            />
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-[var(--dim)]">@</span>
              {members.filter((seat) => seat !== mySeat).map((seat) => (
                <button
                  key={seat}
                  type="button"
                  aria-pressed={mentions.includes(seat)}
                  aria-label={`@${people[seat].label}`}
                  onClick={() => toggleMention(seat)}
                  className="rounded-full px-3 py-1 text-sm font-medium"
                  style={{
                    background: mentions.includes(seat)
                      ? people[seat].color
                      : "var(--surface-2)",
                    color: mentions.includes(seat)
                      ? "#10182b"
                      : "var(--dim)",
                    border: "1px solid var(--border)",
                  }}
                >
                  {people[seat].label}
                </button>
              ))}
              <label htmlFor="chat-task" className="sr-only">
                关联工单
              </label>
              <select
                id="chat-task"
                value={taskSelect}
                onChange={(e) => setTaskSelect(e.target.value)}
                className="min-w-0 max-w-full flex-1 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-sm text-[var(--dim)] outline-none sm:max-w-56"
                style={{ border: "1px solid var(--border)" }}
              >
                <option value="">不关联工单</option>
                {tasks
                  .filter((t) => t.status !== "done")
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      #{t.id} {t.title}
                    </option>
                  ))}
              </select>
              <button
                type="submit"
                disabled={post.isPending}
                className="ml-auto rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-[var(--on-accent)] disabled:opacity-60"
              >
                {post.isPending ? "发送中…" : "发到交流区"}
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
                {error}
              </p>
            )}
          </form>
        </>
      )}
    </section>
  );
}

function SeatStatusEditor({
  seat,
  seatSelectable,
  onSeatChange,
  initial,
  tasks,
  onDone,
}: {
  seat: MemberSeat;
  seatSelectable: boolean;
  onSeatChange: (seat: MemberSeat) => void;
  initial: { status: SeatState; note: string };
  tasks: Task[];
  onDone: () => void;
}) {
  const people = usePeople();
  const members = useMembers();
  const [status, setStatus] = useState<SeatState>(initial.status);
  const [note, setNote] = useState(initial.note);
  const [taskSelect, setTaskSelect] = useState("");
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () =>
      api.setSeatStatus({
        status,
        note: note.trim(),
        taskId: taskSelect ? Number(taskSelect) : null,
        seat,
      }),
    onSuccess: onDone,
    onError: (e) =>
      setError(e instanceof Error ? e.message : "状态没挂上，再试一次"),
  });
  return (
    <form
      className="mt-2 rounded-xl bg-[var(--surface-2)] p-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">
          {people[seat].label}现在
        </span>
        {seatSelectable && (
          <>
            <label htmlFor="status-seat" className="sr-only">
              选席位
            </label>
            <select
              id="status-seat"
              value={seat}
              onChange={(e) => onSeatChange(e.target.value as MemberSeat)}
              className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm outline-none"
              style={{ border: "1px solid var(--border)" }}
            >
              {members.map((s) => (
                <option key={s} value={s}>
                  {people[s].label}
                </option>
              ))}
            </select>
          </>
        )}
        {(Object.keys(SEAT_STATE_META) as SeatState[]).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            onClick={() => setStatus(s)}
            className="rounded-full px-3 py-1.5 text-sm font-medium"
            style={{
              background:
                status === s ? SEAT_STATE_META[s].color : "var(--surface)",
              color: status === s ? "#10182b" : "var(--dim)",
              border: "1px solid var(--border)",
            }}
          >
            {SEAT_STATE_META[s].label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <label htmlFor="status-note" className="sr-only">
          状态说明
        </label>
        <input
          id="status-note"
          {...FIELDS.setSeatStatus.note}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="一句话：在干什么、等谁、卡在哪"
          className="min-w-0 flex-1 rounded-xl bg-[var(--surface)] px-3.5 py-2.5 outline-none"
          style={{ border: "1px solid var(--border)" }}
        />
        <label htmlFor="status-task" className="sr-only">
          状态关联工单
        </label>
        <select
          id="status-task"
          value={taskSelect}
          onChange={(e) => setTaskSelect(e.target.value)}
          className="min-w-0 max-w-full rounded-full bg-[var(--surface)] px-3 py-1.5 text-sm text-[var(--dim)] outline-none sm:max-w-52"
          style={{ border: "1px solid var(--border)" }}
        >
          <option value="">不关联工单</option>
          {tasks
            .filter((t) => t.status !== "done")
            .map((t) => (
              <option key={t.id} value={t.id}>
                #{t.id} {t.title}
              </option>
            ))}
        </select>
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-full bg-[var(--accent)] px-5 py-2 font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {save.isPending ? "挂状态中…" : "挂上"}
        </button>
      </div>
      <p className="mt-2 text-xs text-[var(--dim)]">
        该状态为手动设置，不会跟随工单自动更新；手上工单全部完结后会自动回空闲、清掉旧备注。
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
    </form>
  );
}

function ChatMessageRow({
  message,
  mySeat,
  unreadMention,
  taskExists,
  onOpenTask,
  onReply,
  confirmDelete,
  onAskDelete,
  onCancelDelete,
  onDelete,
}: {
  message: ChatMessage;
  mySeat: MemberSeat | null;
  unreadMention: boolean;
  taskExists: boolean;
  onOpenTask: (id: number) => void;
  onReply: (m: ChatMessage) => void;
  confirmDelete: boolean;
  onAskDelete: () => void;
  onCancelDelete: () => void;
  onDelete: () => void;
}) {
  const people = usePeople();
  const taskChip =
    message.taskId !== null ? (
      taskExists ? (
        <button
          type="button"
          onClick={() => onOpenTask(message.taskId!)}
          aria-label={`打开工单 #${message.taskId} ${message.taskTitle ?? ""}`}
          className="max-w-full truncate rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-xs font-medium text-[var(--accent)]"
          style={{ border: "1px solid var(--border)" }}
        >
          #{message.taskId}
          {message.taskTitle ? ` ${message.taskTitle}` : ""}
        </button>
      ) : (
        <span className="rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-xs text-[var(--dim)]">
          #{message.taskId}
          {message.taskTitle ? ` ${message.taskTitle}` : "（已删除）"}
        </span>
      )
    ) : null;
  const mentionChips = message.mentions.map((seat) => (
    <span
      key={seat}
      className="rounded-full px-2.5 py-0.5 text-xs font-bold"
      style={{
        background: people[seat].color,
        color: "#10182b",
        outline: seat === mySeat ? "2px solid var(--text)" : "none",
      }}
    >
      @{people[seat].label}
    </span>
  ));

  if (message.kind === "system") {
    return (
      <div
        data-message-id={message.id}
        className="flex items-start gap-2 px-1 text-sm text-[var(--dim)]"
      >
        <span
          aria-hidden
          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--dim)]"
        />
        <span className="min-w-0 flex-1">
          <span className="font-bold text-[var(--text)]">{message.author}</span>{" "}
          <span className="whitespace-pre-wrap">{message.body}</span>
          {(mentionChips.length > 0 || taskChip) && (
            <span className="mt-1 flex flex-wrap gap-1.5">
              {mentionChips}
              {taskChip}
            </span>
          )}
        </span>
        <span className="shrink-0 text-xs">{timeLabel(message.createdAt)}</span>
      </div>
    );
  }

  return (
    <div data-message-id={message.id} className="flex items-start gap-2.5">
      <Avatar who={message.seat ?? "unassigned"} size={34} />
      <div
        className="min-w-0 flex-1 rounded-2xl rounded-tl-md bg-[var(--surface-2)] p-3"
        style={
          unreadMention
            ? { outline: "2px solid var(--danger)" }
            : { border: "1px solid var(--border)" }
        }
      >
        <p className="flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
          <span
            className="text-sm font-bold"
            style={{
              color: message.seat ? people[message.seat].color : "var(--text)",
            }}
          >
            {message.author}
          </span>
          {unreadMention && (
            <span className="rounded-full bg-[var(--danger)] px-2 py-0.5 font-bold text-white">
              @我未读
            </span>
          )}
          <span>{timeLabel(message.createdAt)}</span>
        </p>
        {message.replyTo && (
          <p className="mt-1.5 truncate rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--dim)]">
            回复 {message.replyTo.author}：{message.replyTo.body}
          </p>
        )}
        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">
          {message.body}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {mentionChips}
          {taskChip}
          <span className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => onReply(message)}
              aria-label={`回复 ${message.author} 的消息`}
              className="rounded-full px-2.5 py-1 text-xs font-medium text-[var(--dim)]"
            >
              回复
            </button>
            {confirmDelete ? (
              <>
                <button
                  type="button"
                  onClick={onDelete}
                  aria-label="确认删除这条消息"
                  className="rounded-full bg-[var(--danger)] px-2.5 py-1 text-xs font-bold text-white"
                >
                  确认删
                </button>
                <button
                  type="button"
                  onClick={onCancelDelete}
                  className="rounded-full px-2.5 py-1 text-xs text-[var(--dim)]"
                >
                  算了
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onAskDelete}
                aria-label={`删除 ${message.author} 的这条消息`}
                className="rounded-full px-2.5 py-1 text-xs text-[var(--dim)]"
              >
                删除
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

/** 站会与周报：AI 站会摘要（生成/存档/翻历史）+ 周报导出 Markdown/CSV。 */
function StandupPanel({
  mySeat,
  onChanged,
}: {
  mySeat: MemberSeat | null;
  onChanged: () => void;
}) {
  const [standupDays, setStandupDays] = useState(1);
  const [reportDays, setReportDays] = useState(7);
  const [showHistory, setShowHistory] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const standups = useQuery({
    queryKey: ["standups"],
    queryFn: () => api.listStandupSummaries({ limit: 10 }),
  });
  const summaries = standups.data?.summaries ?? [];
  const latest: StandupSummary | undefined = summaries[0];

  const generate = useMutation({
    mutationFn: () => api.generateStandupSummary({ days: standupDays }),
    onSuccess: () => {
      setError("");
      setNotice("站会摘要生成好了，也同步到交流区了。");
      onChanged();
    },
    onError: (e) =>
      setError(
        friendlyError(
          e,
          "AI生成摘要失败，可以稍后重试，你可以直接查看工单与聊天记录",
        ) === "网络异常，请检查网络后重试"
          ? "网络异常，请检查网络后重试"
          : "AI生成摘要失败，可以稍后重试，你可以直接查看工单与聊天记录",
      ),
  });
  const exportReport = useMutation({
    mutationFn: (format: "markdown" | "csv") =>
      api.exportWeeklyReport({ days: reportDays, format }),
    onSuccess: (data) => {
      setError("");
      downloadText(data.filename, data.content);
      setNotice(
        `周报导出好了：${data.filename}（${data.taskCount} 张工单、${data.messageCount} 条消息）`,
      );
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "周报没导出来，再试一次"),
  });

  const daySelect = (
    label: string,
    value: number,
    setValue: (n: number) => void,
    options: number[],
  ) => (
    <label className="flex items-center gap-1.5 text-sm text-[var(--dim)]">
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => setValue(Number(e.target.value))}
        className="rounded-full bg-[var(--surface-2)] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none"
        style={{ border: "1px solid var(--border)" }}
      >
        {options.map((d) => (
          <option key={d} value={d}>
            近 {d} 天
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section
      aria-label="站会与周报"
      className="rounded-[var(--radius)] bg-[var(--surface)] p-4"
      style={{ border: "1px solid var(--border)" }}
    >
      <h2 className="text-lg font-bold">站会与周报</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        AI 汇总交流区、工单变更和各席状态成站会摘要；周报可导出成文件。
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {daySelect("站会摘要范围", standupDays, setStandupDays, [1, 3, 7])}
        <button
          type="button"
          disabled={generate.isPending || mySeat === null}
          title={mySeat === null ? "当前身份认不出席位，不能生成摘要" : undefined}
          onClick={() => generate.mutate()}
          className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-bold text-[var(--on-accent)] disabled:opacity-60"
        >
          {generate.isPending ? "AI 汇总中…" : "生成 AI 站会摘要"}
        </button>
        {mySeat === null && (
          <span className="text-xs text-[var(--dim)]">
            当前身份认不出席位，不能生成摘要
          </span>
        )}
      </div>

      {standups.isPending && (
        <p className="mt-3 text-sm text-[var(--dim)]">正在读站会存档…</p>
      )}
      {standups.error && (
        <p className="mt-3 text-sm text-[var(--danger)]">
          站会存档没读出来，刷新页面再试。
        </p>
      )}
      {standups.data && !latest && (
        <p className="mt-3 text-sm text-[var(--dim)]">
          还没有站会摘要。开工前点上面生成一份，各位对齐进度不用逐条翻记录。
        </p>
      )}
      {latest && (
        <div className="mt-3 rounded-xl bg-[var(--surface-2)] p-3">
          <p className="text-xs text-[var(--dim)]">
            最新摘要 · 近 {latest.periodDays} 天 · {latest.createdBy} 生成 ·{" "}
            {timeLabel(latest.createdAt)}（基于 {latest.messageCount} 条消息、
            {latest.taskCount} 张有变化的工单）
          </p>
          <div className="mt-2 text-sm leading-relaxed whitespace-pre-wrap">
            {latest.body}
          </div>
        </div>
      )}
      {summaries.length > 1 && (
        <>
          <button
            type="button"
            aria-expanded={showHistory}
            onClick={() => setShowHistory(!showHistory)}
            className="mt-2 text-sm text-[var(--dim)] underline underline-offset-4"
          >
            {showHistory ? "收起历史摘要" : `看历史摘要（还有 ${summaries.length - 1} 份）`}
          </button>
          {showHistory && (
            <div className="mt-2 flex flex-col gap-2">
              {summaries.slice(1).map((s) => (
                <details
                  key={s.id}
                  className="rounded-xl bg-[var(--surface-2)] p-3"
                >
                  <summary className="cursor-pointer text-sm font-medium">
                    近 {s.periodDays} 天 · {s.createdBy} · {timeLabel(s.createdAt)}
                  </summary>
                  <div className="mt-2 text-sm leading-relaxed whitespace-pre-wrap">
                    {s.body}
                  </div>
                </details>
              ))}
            </div>
          )}
        </>
      )}

      <div
        className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3"
        aria-label="周报导出"
      >
        {daySelect("周报范围", reportDays, setReportDays, [1, 7, 14, 30])}
        <button
          type="button"
          disabled={exportReport.isPending}
          onClick={() => exportReport.mutate("markdown")}
          className="rounded-full bg-[var(--surface-2)] px-4 py-1.5 text-sm font-bold disabled:opacity-60"
          style={{ border: "1px solid var(--border)" }}
        >
          {exportReport.isPending ? "导出中…" : "导出周报 Markdown"}
        </button>
        <button
          type="button"
          disabled={exportReport.isPending}
          onClick={() => exportReport.mutate("csv")}
          className="rounded-full bg-[var(--surface-2)] px-4 py-1.5 text-sm font-bold disabled:opacity-60"
          style={{ border: "1px solid var(--border)" }}
        >
          导出工单 CSV
        </button>
      </div>
      {notice && (
        <p role="status" className="mt-2 text-sm text-[var(--dim)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
    </section>
  );
}

function FileList({
  files,
  mySeat,
  emptyText,
  onDelete,
}: {
  files: BoardFile[];
  mySeat: MemberSeat | null;
  emptyText: string;
  onDelete: (id: number) => void;
}) {
  const [confirmId, setConfirmId] = useState<number | null>(null);
  if (files.length === 0)
    return <p className="text-sm text-[var(--dim)]">{emptyText}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {files.map((f) => (
        <li
          key={f.id}
          className="flex items-center gap-3 rounded-xl bg-[var(--surface-2)] p-3"
        >
          <span
            aria-hidden
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--surface)] font-mono text-[10px] font-bold uppercase text-[var(--dim)]"
            style={{ border: "1px solid var(--border)" }}
          >
            {(f.name.split(".").pop() ?? "文件").slice(0, 4)}
          </span>
          <span className="min-w-0 flex-1">
            <a
              href={f.url}
              target="_blank"
              rel="noreferrer"
              className="block truncate font-medium underline-offset-2 hover:underline"
            >
              {f.name}
            </a>
            <span className="block text-xs text-[var(--dim)]">
              {sizeLabel(f.size)} · {f.uploadedBy} · {timeLabel(f.createdAt)}
            </span>
          </span>
          {/* 删文件只认上传人或主人（第一席），与服务端 deleteFile 一致；
              工单负责人可被改派，不给删别人附件的入口。 */}
          {mySeat !== "yedou" &&
          !(mySeat !== null && mySeat === f.uploadedBySeat) ? null : confirmId ===
            f.id ? (
            <>
              <button
                type="button"
                aria-label={`确认删除文件 ${f.name}`}
                onClick={() => onDelete(f.id)}
                className="rounded-full bg-[var(--danger)] px-3 py-1.5 text-sm font-bold text-white"
              >
                删
              </button>
              <button
                type="button"
                onClick={() => setConfirmId(null)}
                className="rounded-full px-2 py-1.5 text-sm text-[var(--dim)]"
              >
                算了
              </button>
            </>
          ) : (
            <button
              type="button"
              aria-label={`删除文件 ${f.name}`}
              onClick={() => setConfirmId(f.id)}
              className="rounded-full px-2.5 py-1.5 text-sm text-[var(--dim)]"
            >
              删除
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function FileShelf({
  files,
  mySeat,
  onChanged,
  onNotice,
}: {
  files: BoardFile[];
  mySeat: MemberSeat | null;
  onChanged: () => void;
  onNotice: (s: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const { dataBase64, mimeType } = await fileToBase64(file);
      return api.uploadFile({
        taskId: null,
        name: file.name,
        contentType: mimeType || file.type || "application/octet-stream",
        dataBase64,
      });
    },
    onSuccess: () => {
      setError("");
      onChanged();
      onNotice("文件放到共享架上了。");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "上传失败，再试一次"),
  });
  const removeFile = useMutation({
    mutationFn: (id: number) => api.deleteFile({ id }),
    onSuccess: onChanged,
    onError: (e) => setError(e instanceof Error ? e.message : "删除失败，再试一次"),
  });

  return (
    <section aria-label="共享文件架">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-bold">共享文件架</h2>
        <button
          type="button"
          disabled={upload.isPending}
          onClick={() => fileInput.current?.click()}
          className="rounded-full bg-[var(--surface)] px-3.5 text-sm font-medium"
          style={{ border: "1px solid var(--border)" }}
        >
          {upload.isPending ? "上传中…" : "＋ 放文件"}
        </button>
        <input
          ref={fileInput}
          type="file"
          aria-label="选择要放到共享文件架的文件"
          className="hidden"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const file = e.target.files?.[0];
            if (file) upload.mutate(file);
            e.target.value = "";
          }}
        />
      </div>
      <p className="mb-2 text-sm text-[var(--dim)]">
        不挂工单的共用素材、文档放这，台上各位都能拿。
      </p>
      <FileList
        files={files}
        mySeat={mySeat}
        emptyText="架上还空着。"
        onDelete={(id) => removeFile.mutate(id)}
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
    </section>
  );
}

function ActivityFeed({
  activity,
  onOpen,
  hideTitle = false,
}: {
  activity: Board["activity"];
  onOpen: (id: number) => void;
  hideTitle?: boolean;
}) {
  return (
    <section aria-label="最近动态">
      {!hideTitle && <h2 className="mb-2 font-bold">最近动态</h2>}
      {activity.length === 0 && (
        <p className="text-sm text-[var(--dim)]">还没有动态，建单、交接、留言都会记在这。</p>
      )}
      <ul className="flex flex-col">
        {activity.map((a) => (
          <li key={a.id} className="border-b border-[var(--border)] py-2.5 last:border-none">
            <button
              type="button"
              onClick={() => onOpen(a.taskId)}
              aria-label={`打开工单 ${a.taskTitle}`}
              className="w-full text-left"
            >
              <span className="flex flex-wrap items-center gap-2 text-xs text-[var(--dim)]">
                <span className="font-bold text-[var(--text)]">{a.author}</span>
                {a.kind === "handoff" && (
                  <span className="rounded-full bg-[var(--chen)] px-2 py-0.5 font-bold text-[#10182b]">
                    交接
                  </span>
                )}
                <span className="min-w-0 truncate">「{a.taskTitle}」</span>
                <span className="ml-auto shrink-0">{timeLabel(a.createdAt)}</span>
              </span>
              <span className="mt-0.5 line-clamp-2 block text-sm">{a.body}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
