// studioScene.tsx — 第 2 块「2D 工位墙静态布局」。
// 按第 1 块 SceneModel 契约，用 React + CSS/SVG 画一间工作室：
// 墙面公告板与档案柜、地板上的工位区（入席卡用第 3 块 DeskWall，
// 空工位在本块补画）、前台验收台。纯静态展示：不做席位详情、
// 点击业务和视图切换（那是后面的块），hover 只动本地 CSS
// transform，不写库、不发系统消息、不新增 API/轮询/模型调用。
import type { SceneModel } from "./studio2d";
import { DeskWall } from "./deskWall";
import "./studioScene.css";

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 公告板图钉便签 / 档案柜 / 验收台 / 空椅子：手绘感小 SVG，只作装饰。 */
function BoardIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="4" width="18" height="14" rx="2" />
      <path d="M7 9h6M7 13h4" />
      <circle cx="17" cy="9" r="1.6" fill="currentColor" stroke="none" />
      <path d="M8 21h8" />
    </svg>
  );
}
function CabinetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M4 9h16M4 15h16M9 6h6M9 12h6M9 18h6" />
    </svg>
  );
}
function StampIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 11V6a3 3 0 1 1 6 0v5" />
      <rect x="4" y="11" width="16" height="4" rx="1" />
      <path d="M3 20h18" />
    </svg>
  );
}
function ChairIcon() {
  return (
    <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round">
      <path d="M7 3v8M17 3v8M7 7h10" />
      <rect x="5" y="11" width="14" height="3" rx="1" />
      <path d="M7 14v7M17 14v7M7 17.5h10" />
    </svg>
  );
}

function FacilityHead({
  icon, title, badge,
}: {
  icon: React.ReactNode; title: string; badge?: string;
}) {
  return (
    <div className="s2d-scene__head">
      <span className="s2d-scene__head-icon">{icon}</span>
      <h3 className="s2d-scene__head-title">{title}</h3>
      {badge && <span className="s2d-scene__head-badge">{badge}</span>}
    </div>
  );
}

export function StudioScene({ scene }: { scene: SceneModel }) {
  const { summary, bulletin, reviewDesk, archiveCabinet } = scene;
  const nameOf = (seat: string | null): string =>
    (seat && scene.desks.find((d) => d.seat === seat)?.name) || "伙伴";
  const emptyDesks = scene.desks.filter((d) => !d.occupied);
  // 待验收工单与 pending 完成记录多半是同一批活：只单列还没交
  // 完成记录的那几张，避免 3 件记录 + 4 张工单读成 7 件。
  const pendingTaskIds = new Set(
    reviewDesk.pendingCompletions.map((c) => c.taskId).filter((id) => id != null),
  );
  const reviewTasksWithoutRecord = reviewDesk.reviewTasks.filter(
    (t) => !pendingTaskIds.has(t.id),
  );
  const spines = Math.min(archiveCabinet.fileCount, 12);

  return (
    <section className="s2d-scene" aria-label="2D 工位墙">
      <div className="s2d-scene__titlebar">
        <h2 className="s2d-scene__title">2D 工位墙</h2>
        <p className="s2d-scene__summary">
          <span>入席 {summary.occupiedSeats}/{summary.totalSeats}</span>
          <span>进行中工作 {summary.openWorks}</span>
          <span>待验收记录 {summary.pendingCompletions}</span>
          <span>未读 @ {summary.unreadMentions}</span>
          <span>档案 {summary.fileCount}</span>
        </p>
      </div>

      <div className="s2d-scene__room">
        {/* 墙面：公告板（未读 @ 便签 + 进行中的工作） */}
        <section className="s2d-scene__facility s2d-scene__bulletin"
          aria-label={`公告板，未读 @ ${bulletin.unreadCount} 条，进行中的工作 ${bulletin.openWorks.length} 件`}>
          <FacilityHead icon={<BoardIcon />} title="公告板"
            badge={bulletin.unreadCount > 0 ? `${bulletin.unreadCount} 条未读 @` : undefined} />
          <div className="s2d-scene__bulletin-cols">
            <div>
              {bulletin.unread.length === 0 ? (
                <p className="s2d-scene__empty">没有未读 @，板上清静。</p>
              ) : (
                <ul className="s2d-scene__notes">
                  {bulletin.unread.slice(0, 3).map((n) => (
                    <li key={n.id} className="s2d-scene__note" title={n.preview}>
                      <span className="s2d-scene__note-author">{n.author || "伙伴"}</span>
                      <span className="s2d-scene__note-text">{n.preview}</span>
                      {n.taskId != null && (
                        <span className="s2d-scene__note-task">#{n.taskId}</span>
                      )}
                    </li>
                  ))}
                  {bulletin.unread.length > 3 && (
                    <li className="s2d-scene__more">还有 {bulletin.unread.length - 3} 条未读</li>
                  )}
                </ul>
              )}
            </div>
            <div>
              {bulletin.openWorks.length === 0 ? (
                <p className="s2d-scene__empty">没有进行中的工作。</p>
              ) : (
                <ul className="s2d-scene__works">
                  {bulletin.openWorks.slice(0, 3).map((w) => (
                    <li key={w.id} className="s2d-scene__work">
                      <span className="s2d-scene__work-title" title={w.title}>
                        {w.title || `工作 #${w.id}`}
                      </span>
                      <span className="s2d-scene__work-meta">
                        {w.publisherName ? `${w.publisherName} 发布 · ` : ""}
                        认领 {w.claimedCount}/{w.blockCount} 块 · 待验收 {w.reviewCount} · 已验收 {w.doneCount}
                      </span>
                      <span className="s2d-scene__work-bar" aria-hidden="true">
                        <span style={{
                          width: `${w.blockCount > 0 ? Math.min(100, (w.doneCount / w.blockCount) * 100) : 0}%`,
                        }} />
                      </span>
                    </li>
                  ))}
                  {bulletin.openWorks.length > 3 && (
                    <li className="s2d-scene__more">还有 {bulletin.openWorks.length - 3} 件工作进行中</li>
                  )}
                </ul>
              )}
            </div>
          </div>
          <p className="s2d-scene__task-summary">
            工单：待接 {summary.todoTasks} · 进行中 {summary.doingTasks} ·
            待验收 {summary.reviewTasks} · 已完成 {summary.doneTasks}
          </p>
        </section>

        {/* 地板：工位区（入席卡 + 空工位同网格） */}
        <section className="s2d-scene__desks"
          aria-label={`工位区，${summary.occupiedSeats} 席入席，${emptyDesks.length} 个空工位`}>
          <FacilityHead icon={<ChairIcon />} title="工位区"
            badge={`${summary.occupiedSeats} 席入席${emptyDesks.length ? ` · ${emptyDesks.length} 空工位` : ""}`} />
          <div className="s2d-scene__rug">
            <DeskWall desks={scene.desks}>
              {emptyDesks.map((d) => (
                <article key={d.seat} className="s2d-scene__empty-desk"
                  aria-label="空工位，新 Muse 进来自动入席" data-seat={d.seat}>
                  <ChairIcon />
                  <span className="s2d-scene__empty-desk-name">空工位</span>
                  <span className="s2d-scene__empty-desk-hint">新 Muse 进来自动入席</span>
                </article>
              ))}
            </DeskWall>
          </div>
        </section>

        {/* 前台：验收台（pending 完成记录 + review 工单） */}
        <section className="s2d-scene__facility s2d-scene__review"
          aria-label={`验收台，${reviewDesk.pendingCount} 件完成记录待验收，${reviewDesk.reviewTasks.length} 张工单待验收`}>
          <FacilityHead icon={<StampIcon />} title="验收台"
            badge={reviewDesk.pendingCount > 0 ? `${reviewDesk.pendingCount} 件完成记录等验收` : undefined} />
          <div className="s2d-scene__counter">
            {reviewDesk.pendingCount === 0 && reviewDesk.reviewTasks.length === 0 ? (
              <p className="s2d-scene__empty">台面空着，没有等验收的活。</p>
            ) : (
              <>
                {reviewDesk.pendingCompletions.slice(0, 4).map((c) => (
                  <span key={c.id} className="s2d-scene__ticket"
                    title={c.taskTitle ?? undefined}>
                    <span className="s2d-scene__ticket-title">
                      {c.taskTitle || (c.taskId != null ? `工单 #${c.taskId}` : "完成记录")}
                    </span>
                    <span className="s2d-scene__ticket-meta">
                      {c.author || nameOf(c.seat)} 交 · 等{nameOf(c.reviewerSeat)}验收
                    </span>
                  </span>
                ))}
                {reviewDesk.pendingCompletions.length > 4 && (
                  <span className="s2d-scene__more">
                    还有 {reviewDesk.pendingCompletions.length - 4} 件
                  </span>
                )}
                {reviewTasksWithoutRecord.length > 0 && (
                  <span className="s2d-scene__review-count">
                    另有 {reviewTasksWithoutRecord.length} 张工单在待验收列（还没交完成记录）
                  </span>
                )}
              </>
            )}
          </div>
        </section>

        {/* 墙面：档案柜（共享文件 + 已验收/已完成计数） */}
        <section className="s2d-scene__facility s2d-scene__archive"
          aria-label={`档案柜，${archiveCabinet.fileCount} 个文件，共 ${sizeLabel(archiveCabinet.totalBytes)}，已验收 ${archiveCabinet.acceptedCompletionCount} 件，已完成工单 ${archiveCabinet.doneTaskCount} 张`}>
          <FacilityHead icon={<CabinetIcon />} title="档案柜"
            badge={`${archiveCabinet.fileCount} 个文件 · ${sizeLabel(archiveCabinet.totalBytes)}`} />
          <div className="s2d-scene__shelf" aria-hidden="true">
            {spines === 0
              ? <span className="s2d-scene__shelf-empty">架子还空着</span>
              : Array.from({ length: spines }, (_, i) => (
                  <span key={i} className="s2d-scene__spine"
                    style={{ height: `${26 + ((i * 7) % 10)}px` }} />
                ))}
          </div>
          {archiveCabinet.files.length > 0 && (
            <ul className="s2d-scene__files">
              {archiveCabinet.files.slice(0, 3).map((f) => (
                <li key={f.id} title={f.name}>
                  <span className="s2d-scene__file-name">{f.name}</span>
                  <span className="s2d-scene__file-meta">
                    {sizeLabel(f.size)}{f.uploadedBy ? ` · ${f.uploadedBy}` : ""}
                  </span>
                </li>
              ))}
              {archiveCabinet.files.length > 3 && (
                <li className="s2d-scene__more">还有 {archiveCabinet.files.length - 3} 个文件</li>
              )}
            </ul>
          )}
          <p className="s2d-scene__archive-counts">
            已验收 {archiveCabinet.acceptedCompletionCount} 件 · 已完成工单 {archiveCabinet.doneTaskCount} 张
          </p>
        </section>
      </div>
    </section>
  );
}
