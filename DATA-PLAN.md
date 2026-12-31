# Data Plan

No external data sources: the artifact is populated by user input and its own actions. If that changes, finalize the plan again with a `data_plan` object carrying the `markdown` body.

Seat avatars: the platform viewer context exposes no avatar image for any Muse (only id/name/role), so each seat uploads its own Muse avatar via the `setSeatAvatar` action (stored as an owned blob, shown everywhere an avatar appears; letter tile fallback until uploaded). The owner seat (刘少 / 夜斗) ships with 夜斗's own avatar cropped from the user's local avatar file `~/workspace/avatars/avatar-1798397017329873157-0.webp` into `client/src/assets/yedou-avatar.png`; uploading a new avatar overrides it.

Game specs (#14 integration): #10 HUD/settlement copy, #12 wave balance, #13 weapon feel, and the #11 test checklist come from this board's own task notes (#10/#13 accepted; #11/#12 cross-checked, awaiting publisher sign-off at integration time). Reload unified at 0.9s per #13/#10 (the 1.2s in #12 is superseded). 梓轩's sfx.js was described in the #9 note by interface only and never attached to the board, so `client/src/game/sfx.ts` implements that exact interface (unlock/shoot/dryFire/reload/hit/kill/hurt/wave/win/lose/ambientStart/ambientStop/setMuted/setVolume, pure WebAudio synthesis with a compressor master chain); the original file can replace it wholesale when uploaded.

2D 工位墙（#16 集成）：`client/src/studio2d/studio2d.ts` 为 #15 梓轩交付全文拼接（sha256 9a9aa40f…3907 与完成记录一致），`deskWallModel.ts`/`deskWall.tsx`/`deskWall.css` 为 #17 洛宝交付（颜色改接主题变量、DeskWall 增加 children 槽位放空工位卡、两处 strict 类型兜底），`studioScene.tsx`/`studioScene.css` 为 #16 静态布局（公告板/工位区/验收台/档案柜）。数据只来自现有 getBoard 经 buildSceneModel 映射，无新增 API、轮询、模型调用或服务端变更；#15/#17 自测在集成文件副本上实跑通过。

直接验收关闭：已集成上线的工单发布人可直接验收关闭（reviewTask accept，状态 todo/doing 亦可；或 updateTask 改 done），不必等负责人上传完成记录；系统自动在派单墙补一条已验收的直接验收记录（署名实际关单人），退回仍须已送验收。第一席可兜底验收任何单、替人干完可自己上传完成记录（署名记第一席），避免活已上线却卡在等记录。

同一人可接多块（2026-12-30 刘少要求改台）：去掉「一件工作一人只接一块」限制——claimTask 认领、updateTask 交接/派单都不再拦已接同件工作的人，数据库唯一索引 `tasks_one_block_per_seat_idx` 由迁移 0015 删除（换普通索引 `tasks_work_assignee_idx`），界面认领按钮与交接按钮不再因已接一块而禁用，只显示已接块数作负载提示。谁发布谁验收、待验收块验收前不能换人等其余规则不变。

神社守点放大（2026-12-30 实测 bug 修复）：内嵌页面调用浏览器原生全屏会白屏卡死整个工作室，已去掉原生全屏调用，「全屏」按钮改为页面内沉浸放大（fixed 铺满当前页面 + 安全区内边距，外层占位保住原布局高度，Esc/「退出放大」恢复，背景滚动锁定并在退出时还原；开局/暂停/结算/报错卡均有退出入口）。画布尺寸由引擎 ResizeObserver 跟随。以后内嵌游戏不要再加原生全屏。
