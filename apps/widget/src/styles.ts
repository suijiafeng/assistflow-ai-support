export default `
.quick-pop { position: absolute; bottom: calc(100% - 1px); left: 14px; max-width: min(360px, calc(100% - 28px));
  background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.08);
  padding: 6px; display: flex; flex-direction: column; z-index: 6; }
.quick-pop button { background: none; border: none; border-radius: 6px; color: #334155; cursor: pointer;
  font-size: 14px; padding: 8px 10px; text-align: left; font-family: inherit; }
.quick-pop button:hover { background: #f1f5f9; }

.afw { position: fixed; right: 20px; bottom: 128px; z-index: 2147483000;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
  color: #243230; color-scheme: light; -webkit-font-smoothing: antialiased;
  /* 主题色变量：data-theme 传入后由行内样式覆盖 */
  --afw-brand: #0f766e; --afw-brand-rgb: 15, 118, 110; --afw-brand-soft: #e6f7f5; }
.afw, .afw *, .afw *::before, .afw *::after { box-sizing: border-box; }
.afw button { font-family: inherit; }
.afw button:focus-visible { outline: 2px solid var(--afw-brand); outline-offset: 3px; }
.afw .head button:focus-visible { outline-color: #fff; }
.fab { width: 48px; height: 48px; border-radius: 50%; border: none; cursor: pointer;
  background: var(--afw-brand); color: #fff; font-size: 22px; touch-action: none;
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 1px 2px rgba(0,0,0,.16);
  transition: background 150ms ease-out, left .22s ease, top .22s ease; }
.fab:hover { filter: brightness(0.92); }
.fab:active { transform: scale(.98); }
/* 拖动中：关闭位移过渡（跟手），松手后过渡生效产生吸附动画 */
.fab.dragging { transition: none; cursor: grabbing; }
.fab.dragging:hover, .fab.dragging:active { transform: none; }
.fab { position: relative; }
.fab-badge { position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 6px;
  border-radius: 12px; background: #ef4444; color: #fff; font-size: 12px; font-weight: 700; line-height: 18px;
  text-align: center; box-shadow: 0 0 0 2px #fff; }
/* 访客消息发送状态 / 失败重试 */
.msg-status { font-size: 12px; color: #6b7674; margin: 6px 2px 0; text-align: right; }
.msg-status.failed { color: #ef4444; }
.retry-link { margin-left: 6px; border: none; background: none; color: var(--afw-brand); font-size: 12px;
  cursor: pointer; padding: 0; text-decoration: underline; }
.backdrop { position: fixed; inset: 0; z-index: 2147483001; border: 0; padding: 0; cursor: default;
  background: rgba(24,24,27,.4);
  animation: afw-fade .15s ease-out; touch-action: none; }
@keyframes afw-fade { from { opacity: 0; } to { opacity: 1; } }
/* 面板：桌面端为右下角浮窗（无遮罩，宿主页面保持可用；移动端全屏见 .afw.mobile 覆盖） */
.panel { position: fixed; inset: auto 20px 24px auto; margin: 0;
  width: min(480px, calc(100vw - 40px)); height: min(600px, calc(100dvh - 120px));
  background: #fff; border: 1px solid #dce3e1; border-radius: 16px;
  box-shadow: 0 1px 2px rgba(0,0,0,.04), 0 12px 28px rgba(0,0,0,.1);
  display: flex; flex-direction: column; overflow: hidden; z-index: 2147483002;
  animation: afw-pop .15s ease-out; }
@keyframes afw-pop { from { opacity: 0; } to { opacity: 1; } }
/* 窗口边缘/角落的拉伸手柄（移动端全屏时不渲染） */
.rs { position: absolute; z-index: 9; touch-action: none; background: transparent; }
.rs-n { top: 0; left: 14px; right: 14px; height: 6px; cursor: ns-resize; }
.rs-s { bottom: 0; left: 14px; right: 14px; height: 6px; cursor: ns-resize; }
.rs-e { top: 14px; bottom: 14px; right: 0; width: 6px; cursor: ew-resize; }
.rs-w { top: 14px; bottom: 14px; left: 0; width: 6px; cursor: ew-resize; }
.rs-ne { top: 0; right: 0; width: 14px; height: 14px; cursor: nesw-resize; }
.rs-nw { top: 0; left: 0; width: 14px; height: 14px; cursor: nwse-resize; }
.rs-se { bottom: 0; right: 0; width: 14px; height: 14px; cursor: nwse-resize; }
.rs-sw { bottom: 0; left: 0; width: 14px; height: 14px; cursor: nesw-resize; }
.head { background: #162422; color: #fff; padding: 16px 14px 16px 18px; flex-shrink: 0;
  font-weight: 600; display: flex; justify-content: space-between; align-items: center;
  cursor: grab; touch-action: none; user-select: none; }
.panel.dragging .head { cursor: grabbing; }
.panel.dragging { box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 16px 32px rgba(0,0,0,.12); }
.head .title { display: flex; align-items: center; gap: 10px; min-width: 0; }
.logo { width: 36px; height: 36px; border-radius: 10px; background: var(--afw-brand); color: #fff; flex-shrink: 0;
  display: inline-flex; align-items: center; justify-content: center; }
.title-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.title-name { font-size: 16px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 状态文字直接表达连接与接待状态，不再附加装饰圆点 */
.head .sub { font-size: 12px; line-height: 1.4; font-weight: 400; display: block; color: #c0ceca; }
.head .sub.busy { color: #fbbf24; }
.head .sub.unavailable { color: #fda4af; }
.x { background: transparent; border: none; color: #fff; font-size: 22px; cursor: pointer; line-height: 1;
  width: 36px; height: 36px; border-radius: 8px; flex-shrink: 0; transition: background .15s; }
.x:hover { background: rgba(255,255,255,.12); }
.list-wrap { position: relative; flex: 1; display: flex; min-height: 0; }
.list { flex: 1; min-width: 0; overflow-y: auto; padding: 8px 18px 18px; background: #fff; scroll-behavior: smooth; overscroll-behavior: contain; }

.row { display: flex; flex-direction: row; align-items: flex-start; gap: 8px; margin: 20px 0; }
.row:last-child { margin-bottom: 0; }
.row.customer { flex-direction: row-reverse; }
.row.system { justify-content: center; }
.avatar { flex-shrink: 0; width: 28px; height: 28px; border-radius: 6px; display: flex;
  align-items: center; justify-content: center; font-size: 12px; font-weight: 600;
  color: #fff; background: #788783; }
.avatar.customer { background: var(--afw-brand); }
.avatar.ai { background: var(--afw-brand-soft); color: var(--afw-brand); }
.avatar.agent { background: var(--afw-brand); }
.col { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; max-width: calc(100% - 44px); }
.row.customer .col { align-items: flex-end; }
.meta { font-size: 12px; color: #667470; margin: 0 2px 6px; line-height: 1.4; }
.bubble { position: relative; max-width: 100%; padding: 11px 14px; border-radius: 12px; font-size: 16px;
  line-height: 1.6; word-break: break-word; }
.customer .bubble { background: var(--afw-brand); color: #fff; border-top-right-radius: 4px; }
.ai .bubble, .agent .bubble { background: #f3f6f5; color: #243230; border-top-left-radius: 4px; }
.system .bubble { background: #f3f6f5; color: #52635f; font-size: 12px; border-radius: 8px; box-shadow: none; padding: 7px 10px; }
.bubble a { color: var(--afw-brand); text-decoration: underline; word-break: break-all; }
.customer .bubble a { color: rgba(255,255,255,.85); }
.time { font-size: 12px; color: #75817e; margin: 6px 2px 0; font-variant-numeric: tabular-nums; }
.row.customer .time { text-align: right; }
.typing-dots { display: inline-flex; gap: 4px; align-items: center; padding: 2px 0; }
.typing-dots i { width: 6px; height: 6px; border-radius: 50%; background: #94a3b8; display: inline-block;
  animation: afw-blink 1.2s infinite ease-in-out; }
.typing-dots i:nth-child(2) { animation-delay: .2s; }
.typing-dots i:nth-child(3) { animation-delay: .4s; }
@keyframes afw-blink { 0%, 80%, 100% { opacity: .35; } 40% { opacity: 1; } }
.to-bottom { position: absolute; right: 14px; bottom: 14px; width: 32px; height: 32px; border-radius: 6px;
  border: 1px solid #e2e8f0; background: #fff; color: var(--afw-brand); font-size: 16px; cursor: pointer;
  box-shadow: 0 1px 2px rgba(0,0,0,.06); display: flex; align-items: center; justify-content: center;
  transition: background 150ms ease-out, opacity 150ms ease-out; }
.to-bottom:hover { background: #f1f5f9; }
.handoff-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px;
  margin: 0; padding: 10px 12px; border-radius: 8px; background: var(--afw-brand-soft); color: var(--afw-brand); font-size: 14px; line-height: 1.5; }
.handoff-bar button { border: 1px solid var(--afw-brand); background: #fff; color: var(--afw-brand); border-radius: 8px;
  padding: 6px 10px; font-size: 14px; cursor: pointer; white-space: nowrap; }
.handoff-bar button:disabled { opacity: .5; cursor: not-allowed; }
.handoff-bar.save-warning { background: #fff7ed; color: #9a3412; }
@media (prefers-reduced-motion: reduce) {
  /* 「正在输入」不再闪烁：三个点按深浅静态排开，仍看得出是输入中 */
  .typing-dots i { animation: none; }
  .typing-dots i:nth-child(1) { opacity: .4; }
  .typing-dots i:nth-child(2) { opacity: .7; }
}
.composer-area { position: relative; display: flex; flex-direction: column; gap: 8px; flex-shrink: 0;
  padding: 12px 14px 14px; border-top: 1px solid #edf1ef; background: #fff; }
.composer { margin: 0; border: 1px solid #dce3e1; border-radius: 12px; container-type: inline-size;
  background: #f8faf9; transition: border-color .2s, box-shadow .2s, background .2s; }
.composer:focus-within { background: #fff; border-color: var(--afw-brand); box-shadow: 0 0 0 3px rgba(var(--afw-brand-rgb),.12); }
textarea { box-sizing: border-box; display: block; width: 100%; min-height: 64px; max-height: 120px; resize: none;
  border: 0; border-radius: 12px; padding: 12px 14px 8px; font-size: 16px; line-height: 1.5; color: #243230;
  outline: none; font-family: inherit; background: transparent; }
textarea::placeholder { color: #75817e; }
/* 移动端输入框 16px：避免 iOS Safari 聚焦时自动缩放页面 */
@media (max-width: 640px) {
  textarea { font-size: 16px; }
}
.composer-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 10px 10px; }
.send { border: none; background: var(--afw-brand); color: #fff; border-radius: 8px;
  min-width: 80px; min-height: 38px; padding: 0 16px; flex-shrink: 0; font-size: 14px; font-weight: 600;
  cursor: pointer; transition: opacity .15s, transform .1s; }
.send:hover:not(:disabled) { opacity: .92; }
.send:active:not(:disabled) { transform: scale(.97); }
.send:disabled { background: #e1e9e6; color: #74827d; cursor: not-allowed; }
.txt { white-space: pre-wrap; }
/* Markdown 渲染（AI/客服消息）：容器不再 pre-wrap，由块级元素控制排版 */
.txt .md { white-space: normal; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md-p { margin: 6px 0; }
.md-h { font-weight: 600; margin: 8px 0 4px; }
.md-h1 { font-size: 18px; } .md-h2, .md-h3, .md-h4, .md-h5, .md-h6 { font-size: 16px; }
.md-list { margin: 6px 0; padding-left: 20px; }
.md-list li { margin: 2px 0; }
.md-code { background: rgba(0,0,0,.06); border-radius: 4px; padding: 2px 4px; font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.md-pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 10px;
  overflow-x: auto; margin: 6px 0; }
.md-pre code { background: none; padding: 0; font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.imgs { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.imgs img { width: 140px; max-width: 100%; height: 104px; aspect-ratio: 140 / 104; object-fit: contain; display: block; background: #eef1ef; }
.image-link { display: block; max-width: 100%; overflow: hidden; border-radius: 8px; }
.toolbar { display: flex; align-items: center; gap: 2px; min-width: 0; }
.tool { background: transparent; border: none; font-size: 18px; cursor: pointer; line-height: 1; color: #6c6f72;
  width: 34px; height: 34px; padding: 0; flex-shrink: 0; border-radius: 8px; transition: background .15s;
  display: flex; align-items: center; justify-content: center; }
.tool:hover, .tool.active { background: var(--afw-brand-soft); color: var(--afw-brand); }
.tool.handoff-tool { flex: none; width: auto; padding: 4px 8px; font-size: 13px; color: #52635f; }
.tool.handoff-tool:hover:not(:disabled) { color: var(--afw-brand); }
.tool.handoff-tool:disabled { opacity: .55; cursor: not-allowed; }
.key-hint { margin-left: auto; color: #75817e; font-size: 12px; white-space: nowrap; }
@container (max-width: 380px) { .key-hint { display: none; } }
.cooldown-bar { margin: 0; padding: 8px 12px; font-size: 14px; line-height: 1.4;
  color: #92400e; background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; }
.key-invalid-bar { margin: 4px 0; padding: 10px 12px; font-size: 14px; line-height: 1.5;
  color: #dc2626; background: #fef2f2; border: 1px solid #fef2f2; border-radius: 8px; }
.quick-questions { margin: 16px 0; }
.quick-questions h2 { margin: 0 0 8px; font-size: 16px; line-height: 1.5; font-weight: 600; }
.quick-questions button { display: block; width: 100%; min-height: 46px; padding: 10px 0; cursor: pointer;
  text-align: left; font-size: 14px; line-height: 1.5; color: #33443f; background: transparent; border: 0; border-bottom: 1px solid #e6ebe9; }
.quick-questions button:hover, .quick-questions button:focus-visible { color: var(--afw-brand); background: var(--afw-brand-soft); }
.previews { display: flex; gap: 8px; padding: 8px 10px 0; flex-wrap: wrap; }
.thumb { position: relative; }
.thumb img { width: 52px; height: 52px; aspect-ratio: 1 / 1; object-fit: cover; border-radius: 8px; border: 1px solid #e2e8f0; background: #eef1ef; display: block; }
.thumb button { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; border-radius: 50%;
  border: none; background: #64748b; color: #fff; font-size: 12px; line-height: 1; cursor: pointer; }
.emoji-pop { position: absolute; bottom: calc(100% - 1px); right: 14px; left: 14px;
  box-shadow: 0 8px 30px rgba(0,0,0,.18); border-radius: 12px; overflow: hidden; background: #fff;
  z-index: 5; border: 1px solid #e2e8f0; }
.ep { display: flex; flex-direction: column; }
.ep-tabs { display: flex; border-bottom: 1px solid #e2e8f0; padding: 4px 6px 0; gap: 2px; }
.ep-tab { background: none; border: none; cursor: pointer; font-size: 13px; padding: 6px 8px; color: #334155;
  border-radius: 8px 8px 0 0; line-height: 1; border-bottom: 2px solid transparent; transition: background 150ms ease-out; }
.ep-tab:hover { background: #f8fafc; }
.ep-tab.active { border-bottom-color: var(--afw-brand); background: var(--afw-brand-soft); }
.ep-grid { display: grid; grid-template-columns: repeat(8, 1fr); padding: 6px; gap: 2px;
  max-height: 220px; overflow-y: auto; }
.ep-btn { background: none; border: none; cursor: pointer; font-size: 20px; padding: 4px;
  border-radius: 8px; line-height: 1; transition: background .1s; text-align: center; }
.ep-btn:hover { background: var(--afw-brand-soft); }

/* 窄屏（≤600px）：略收窄面板，留出边距 */
.afw.narrow .panel { width: min(420px, calc(100vw - 24px)); }
.afw.narrow .col { max-width: calc(100% - 40px); }

/* 移动端（≤480px 或矮屏）：全屏面板 */
.afw.mobile { right: 0; bottom: 0; }
.afw.mobile .fab { position: fixed; right: 18px; bottom: calc(44px + env(safe-area-inset-bottom, 0px)); }
.afw.mobile .panel {
  /* 浮窗的 1px 边框在全屏时会把面板撑到 100vw + 2px，出现横向溢出：全屏去掉边框并按 border-box 计算 */
  position: fixed; inset: 0; width: 100%; height: 100dvh; border: 0; border-radius: 0; bottom: 0; box-sizing: border-box;
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
.afw.mobile .head { padding-top: calc(14px + env(safe-area-inset-top, 0px)); }
.afw.mobile .list { padding-left: 14px; padding-right: 14px; }
.afw.mobile .col { max-width: calc(100% - 38px); }
.afw.mobile .composer-area { padding: 10px 12px 12px; }
.afw.mobile .key-hint { display: none; }
.afw.mobile .tool { height: 36px; }
.afw.mobile .tool:not(.handoff-tool) { width: 36px; }
.afw.mobile .quick-pop { left: 12px; right: 12px; max-width: none; }
.afw.mobile .handoff-bar { align-items: flex-start; flex-wrap: wrap; }
.agent-card { width: 100%; margin-top: 4px; padding: 14px; border: 1px solid #d5e0dc; border-radius: 10px; background: #fff; color: #243230; overflow-wrap: anywhere; }
.bubble + .agent-card { margin-top: 10px; }
.agent-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.agent-card-status { flex-shrink: 0; padding: 3px 7px; border-radius: 5px; font-size: 12px; line-height: 1.4; color: #57645f; }
.agent-card--pending .agent-card-status { color: #94600a; background: #fff6e4; }
.agent-card--error .agent-card-status { color: #b42318; background: #fff0ed; }
.agent-card-title { font-size: 16px; line-height: 1.5; font-weight: 500; margin: 0; }
.agent-card p { margin: 0; font-size: 14px; line-height: 1.7; }
.agent-card-summary { color: #52635f; }
.agent-demo { display: inline-block; padding: 4px 0; font-size: 12px; color: #94600a; margin-top: 7px; }
.agent-card .agent-card-hint { margin-top: 8px; font-size: 12px; color: #667470; }
.agent-card .agent-card-error { color: #b42318; padding: 9px 10px; background: #fff0ed; border-radius: 6px; margin-top: 10px; }
.agent-card-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #edf1ef; }
.agent-card-actions button { min-height: 38px; border: 1px solid #d5e0dc; color: #33443f; background: #fff; border-radius: 7px; padding: 7px 12px; font-size: 14px; cursor: pointer; }
.agent-card-actions .primary { border: 0; background: var(--afw-brand); color: #fff; }
.agent-card-actions button:disabled { opacity: .55; cursor: not-allowed; }
.csat-card { margin: 18px 0 4px; padding: 14px 16px; border: 1px solid #d5e0dc; border-radius: 10px;
  background: #f8faf9; color: #243230; }
.csat-card--done { background: #f8faf9; border-color: #dce3e1; }
.csat-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }
.csat-head strong { font-size: 14px; font-weight: 600; color: #1b2a28; line-height: 1.5; }
.csat-time { font-size: 12px; color: #667470; font-variant-numeric: tabular-nums; flex-shrink: 0; }
.csat-stars-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.csat-stars { display: inline-flex; align-items: center; gap: 2px; }
.csat-star { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0;
  border: 0; border-radius: 8px; background: transparent; color: #b8c4c0; cursor: pointer;
  transition: color .12s ease, background .12s ease, transform .1s ease; }
.csat-star:hover:not(:disabled) { background: rgba(217, 119, 6, .08); transform: scale(1.06); }
.csat-star.on { color: #d97706; }
.csat-star:disabled { opacity: .55; cursor: not-allowed; }
.csat-label { font-size: 13px; color: #667470; font-variant-numeric: tabular-nums; }
.csat-label.picked { color: #92400e; font-weight: 500; }
.csat-extra { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.csat-textarea { width: 100%; min-height: 56px; max-height: 110px; padding: 8px 10px; resize: vertical;
  border: 1px solid #d5e0dc; border-radius: 8px; background: #fff; color: #243230;
  font-family: inherit; font-size: 14px; line-height: 1.5; outline: none; }
.csat-textarea:focus { border-color: var(--afw-brand); box-shadow: 0 0 0 3px rgba(var(--afw-brand-rgb),.12); }
.csat-error { margin: 0; padding: 7px 10px; border-radius: 6px; background: #fff0ed; color: #b42318; font-size: 13px; line-height: 1.5; }
.csat-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.csat-count { font-size: 12px; color: #667470; font-variant-numeric: tabular-nums; }
.csat-submit { min-height: 36px; padding: 0 16px; border: 0; border-radius: 8px;
  background: var(--afw-brand); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer;
  transition: opacity .15s ease; }
.csat-submit:hover:not(:disabled) { opacity: .92; }
.csat-submit:disabled { opacity: .55; cursor: not-allowed; }
.csat-summary { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.csat-stars-static { display: inline-flex; align-items: center; gap: 2px; }
.csat-star-glyph { display: inline-flex; color: #c4cfcb; }
.csat-star-glyph.on { color: #d97706; }
.csat-star-glyph svg { width: 16px; height: 16px; }
.csat-score-text { font-size: 13px; font-weight: 500; color: #33443f; font-variant-numeric: tabular-nums; }
.csat-comment-text { margin: 10px 0 0; padding: 8px 10px; border-radius: 6px; background: #fff; border: 1px solid #e2eae7;
  font-size: 13px; line-height: 1.6; color: #33443f; white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .csat-textarea { font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) {
  .csat-star { transition: none; }
  .csat-star:hover:not(:disabled) { transform: none; }
}
`;
