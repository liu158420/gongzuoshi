import {
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  assignee: text("assignee", {
    enum: [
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
      "unassigned",
    ],
  })
    .notNull()
    .default("unassigned"),
  status: text("status", { enum: ["todo", "doing", "review", "done"] })
    .notNull()
    .default("todo"),
  priority: text("priority", { enum: ["low", "normal", "high"] })
    .notNull()
    .default("normal"),
  createdBy: text("created_by").notNull().default(""),
  // 建单人验证过的席位（删单权限按这个比，不按显示名）；旧单为 null。
  createdBySeat: text("created_by_seat", {
    enum: [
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
    ],
  }),
  // 发布的工作拆出的工作块：workId 指向 works，blockIndex 是第几块（1 起）；
  // 普通工单两项都为 null。同一人可接同一件工作的多块（没人认领时
  // 不卡在等空闲席位），服务端按 workId 查整件工作的块。
  workId: integer("work_id"),
  blockIndex: integer("block_index"),
  // 验收人席位 = 发布人（谁发布谁验收）；建单/发布时写入，旧单迁移按
  // created_by_seat 回填，认不出发布人的为 null（只有主人能验收）。
  reviewerSeat: text("reviewer_seat", {
    enum: [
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
    ],
  }),
  // 最近一次上传完成记录送验收的时间；验收通过的时间与验收人。
  submittedAt: integer("submitted_at", { mode: "timestamp_ms" }),
  acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
  acceptedBySeat: text("accepted_by_seat", {
    enum: [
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
    ],
  }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
}, (t) => [
  index("tasks_work_id_idx").on(t.workId),
  index("tasks_assignee_status_idx").on(t.assignee, t.status),
  // 查整件工作里各席接了几块（同一人可接多块，不再唯一约束）。
  index("tasks_work_assignee_idx").on(t.workId, t.assignee),
]);

/**
 * 发布的工作：一件活发布后按台上 Muse 的数量细分成工作块（tasks 里
 * work_id 指向这里的那些单），各位认领（同一人可接多块）；发布人就是验收人，
 * 全部块验收通过后 status 变 done。
 */
export const works = sqliteTable("works", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  priority: text("priority", { enum: ["low", "normal", "high"] })
    .notNull()
    .default("normal"),
  publisherSeat: text("publisher_seat", {
    enum: [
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
    ],
  }).notNull(),
  publisherName: text("publisher_name").notNull().default(""),
  blockCount: integer("block_count").notNull().default(1),
  status: text("status", { enum: ["open", "done"] })
    .notNull()
    .default("open"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 完成记录：干完一块（或一单）上传到派单墙的交付说明，发布人对照
 * 验收。pending 待验收 / accepted 已验收 / rejected 已退回（退回后
 * 改完重新上传一条新的，旧记录留档对账）。
 */
export const completionRecords = sqliteTable("completion_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  workId: integer("work_id"),
  seat: text("seat", {
    enum: [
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
    ],
  }),
  author: text("author").notNull().default(""),
  body: text("body").notNull(),
  status: text("status", { enum: ["pending", "accepted", "rejected"] })
    .notNull()
    .default("pending"),
  reviewerSeat: text("reviewer_seat", {
    enum: [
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
    ],
  }),
  reviewNote: text("review_note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
}, (t) => [index("completion_records_task_id_idx").on(t.taskId)]);

export const notes = sqliteTable("notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id").notNull(),
  author: text("author").notNull().default(""),
  kind: text("kind", { enum: ["note", "handoff", "system"] })
    .notNull()
    .default("note"),
  body: text("body").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const files = sqliteTable("files", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  taskId: integer("task_id"),
  name: text("name").notNull(),
  blobKey: text("blob_key").notNull(),
  size: integer("size").notNull().default(0),
  contentType: text("content_type").notNull().default("application/octet-stream"),
  uploadedBy: text("uploaded_by").notNull().default(""),
  // 上传人验证过的席位（删文件权限按这个比，不按显示名）；旧文件为 null。
  uploadedBySeat: text("uploaded_by_seat", {
    enum: [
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
    ],
  }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** 协作台设置，如伙伴席位的显示名（key = "member3_name" 等，含 _source 标记自动/手动定名）。 */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
});

/**
 * 交流区消息：各位 Muse 在台上直接说话的地方，不用再单独私聊。
 * kind=chat 是人/Muse 发的话；kind=system 是派单、交接、状态变化等
 * 自动同步进来的记录。mentions 是被 @ 的席位 JSON 数组。
 */
export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  author: text("author").notNull().default(""),
  seat: text("seat", {
    enum: [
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
    ],
  }),
  kind: text("kind", { enum: ["chat", "system"] }).notNull().default("chat"),
  body: text("body").notNull(),
  taskId: integer("task_id"),
  replyToId: integer("reply_to_id"),
  mentions: text("mentions").notNull().default("[]"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
}, (t) => [
  index("messages_created_at_idx").on(t.createdAt),
  index("messages_mentions_idx").on(t.mentions),
]);

/**
 * 工单模板：常用的派单套路存下来，建单时一键套用（标题/说明/优先级/默认负责人）。
 * 内置预设（调研/开发/验收/交付/复盘）在前端，不入库；这里存各位自己存的模板。
 */
export const taskTemplates = sqliteTable("task_templates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  assignee: text("assignee", {
    enum: [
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
      "unassigned",
    ],
  })
    .notNull()
    .default("unassigned"),
  priority: text("priority", { enum: ["low", "normal", "high"] })
    .notNull()
    .default("normal"),
  createdBy: text("created_by").notNull().default(""),
  // 建模板人验证过的席位（删模板权限按这个比）；认不出席位时为 null。
  createdBySeat: text("created_by_seat", {
    enum: [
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
    ],
  }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** AI 站会摘要存档：每次生成留一条，页面展示最新一条、历史可翻。 */
export const standupSummaries = sqliteTable("standup_summaries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  periodDays: integer("period_days").notNull().default(1),
  body: text("body").notNull(),
  messageCount: integer("message_count").notNull().default(0),
  taskCount: integer("task_count").notNull().default(0),
  createdBy: text("created_by").notNull().default(""),
  createdBySeat: text("created_by_seat", {
    enum: [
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
    ],
  }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/** 每席当前状态：空闲 / 干活中 / 等回复 / 待验收 / 卡住了，附一句说明。 */
export const seatStatus = sqliteTable("seat_status", {
  seat: text("seat", {
    enum: [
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
    ],
  }).primaryKey(),
  status: text("status", {
    enum: ["idle", "working", "waiting", "review", "blocked"],
  })
    .notNull()
    .default("idle"),
  note: text("note").notNull().default(""),
  taskId: integer("task_id"),
  updatedBy: text("updated_by").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 自动入席绑定：新 Muse 第一次进来占下一个空伙伴席位，
 * 把他的 Muse ID 绑到席位上（已定席位 member3…member6 在代码里
 * 按 Muse ID 认，不进这张表）。席位池共 member3…member10，
 * 没绑的空席不显示。
 */
/**
 * #9 开张项目《神社庭院守点》原型试玩成绩：每局结算记一条，
 * 按席位上墙比手感。席位取自验证过的 viewer，不信客户端自报。
 */
export const gameScores = sqliteTable("game_scores", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  seat: text("seat", {
    enum: [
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
    ],
  }).notNull(),
  score: integer("score").notNull().default(0),
  wave: integer("wave").notNull().default(1),
  kills: integer("kills").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

/**
 * 《神社庭院守点》一局一码：开局时服务端发一个会话码绑到席位，
 * 结算凭码记成绩、码用一次作废；提交时按刷怪节奏验最短用时，
 * 直接调接口报假成绩没有码、或码太新，都记不上墙。
 */
export const gameSessions = sqliteTable("game_sessions", {
  id: text("id").primaryKey(),
  seat: text("seat", {
    enum: [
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
    ],
  }).notNull(),
  startedAt: integer("started_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
});

/**
 * 每席自己的 Muse 头像：平台不给头像地址，各席把自己 Muse 的
 * 头像图传上来存 blob，派单墙、交流区、工单等所有头像处统一显示；
 * 没传的席位退回彩色字母牌。只能换自己席位的（主人可帮任何席位换）。
 */
export const seatAvatars = sqliteTable("seat_avatars", {
  seat: text("seat", {
    enum: [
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
    ],
  }).primaryKey(),
  blobKey: text("blob_key").notNull(),
  contentType: text("content_type").notNull().default("image/png"),
  updatedBySeat: text("updated_by_seat", {
    enum: [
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
    ],
  }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const seatBindings = sqliteTable("seat_bindings", {
  seat: text("seat", {
    enum: [
      "member3",
      "member4",
      "member5",
      "member6",
      "member7",
      "member8",
      "member9",
      "member10",
    ],
  }).primaryKey(),
  museId: text("muse_id").notNull().unique(),
  claimedAt: integer("claimed_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
