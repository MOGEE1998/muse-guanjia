// 项目看板 UI：复用叠号 wx-pools/wx-note 样式零新 CSS；数据 localStorage 持久化
// （后续可迁 Rust storage 进快照，见 README-整合说明）。账号额度来自叠号快照。
import {
  addCard, applyTemplate, BOARD_TEMPLATES, emptyBoard, groupPlan, localAgentPayload,
  moveCard, quotaRanked, validateLocalSettings,
  type Board, type BoardCard, type CardStatus, type QuotaAccount, type TemplateKey,
} from "./board";

const KEY = "guanjia.board.v1";
export function loadBoard(): Board {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const b = JSON.parse(raw) as Board; if (b.v === 1) return { ...emptyBoard(), ...b, settings: { ...emptyBoard().settings, ...b.settings } }; }
  } catch { /* 损坏则重置 */ }
  return emptyBoard();
}
const saveBoard = (b: Board) => localStorage.setItem(KEY, JSON.stringify(b));

interface SnapAccount {
  providerId: string; uuid: string; alias: string;
  quotaPercent: number | null; authState: string;
  quotaDetail?: { extraUsedPercent: number | null } | null;
}
export const toQuotaAccounts = (accounts: SnapAccount[]): QuotaAccount[] =>
  accounts.filter((a) => a.providerId === "muse").map((a) => ({
    id: a.uuid, label: a.alias || a.uuid.slice(0, 8),
    ready: a.authState !== "logged_out",
    weeklyLeft: a.quotaPercent,
    extraLeft: a.quotaDetail?.extraUsedPercent != null ? 100 - a.quotaDetail.extraUsedPercent : null,
  }));

const COLS: [CardStatus, string][] = [["todo", "待办"], ["doing", "进行中"], ["review", "待验收"], ["done", "已完成"]];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function cardHtml(c: BoardCard, accounts: QuotaAccount[]): string {
  const who = c.assignee === "local" ? "本机Agent" : accounts.find((a) => a.id === c.assignee)?.label ?? (c.assignee ? c.assignee.slice(0, 8) : "未指派");
  const btn = (act: string, label: string, primary = false) =>
    `<button class="wx-pill-btn ${primary ? "primary" : ""}" data-board-act="${act}" data-board-id="${c.id}" type="button">${label}</button>`;
  const acts =
    c.status === "todo" ? btn("doing", "开始", true) + btn("auto", "额度选号") + btn("local", "派本机") :
    c.status === "doing" ? btn("review", "提交验收", true) :
    c.status === "review" ? btn("done", "验收通过", true) + btn("reject", "打回") : "";
  return `<div class="wx-note-card">
    <div class="wx-note-card-top"><span class="wx-note-title">${esc(c.title)}</span>
    <span class="wx-note-tag">${esc(who)}${c.role ? " · " + esc(c.role) : ""}${c.waiting ? " · 等额度" : ""}</span></div>
    ${c.desc ? `<div class="wx-note-preview">${esc(c.desc)}</div>` : ""}
    ${c.acceptance ? `<div class="wx-note-preview">验收标准：${esc(c.acceptance)}</div>` : ""}
    ${c.result ? `<div class="wx-note-preview">提交结果：${esc(c.result)}</div>` : ""}
    ${c.rejectReason && c.status === "doing" ? `<div class="wx-note-preview">打回原因：${esc(c.rejectReason)}（第 ${c.hops} 次）</div>` : ""}
    <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">${acts}${btn("delete", "删除")}</div></div>`;
}

export function renderBoardTab(accounts: SnapAccount[], query: string): string {
  const b = loadBoard();
  const qa = toQuotaAccounts(accounts);
  const q = query.trim().toLowerCase();
  const cards = q ? b.cards.filter((c) => (c.title + c.desc).toLowerCase().includes(q)) : b.cards;
  const quota = quotaRanked(qa).slice(0, 13).map((a) =>
    `<span class="wx-note-tag">${esc(a.label)} · 可派发${a.weeklyLeft != null ? " · 余 " + a.weeklyLeft + "%" : ""}</span>`).join(" ");
  const cols = COLS.map(([k, label]) => {
    const list = cards.filter((c) => c.status === k);
    return `<div style="min-width:0"><div class="wx-pools-title" style="font-size:14px">${label}（${list.length}）</div>
      ${list.map((c) => cardHtml(c, qa)).join("") || `<div class="wx-empty-text">暂无</div>`}</div>`;
  }).join("");
  const tpl = (Object.keys(BOARD_TEMPLATES) as TemplateKey[]).map((k) =>
    `<button class="wx-pill-btn" data-board-template="${k}" type="button">${BOARD_TEMPLATES[k].name}一键组队</button>`).join("");
  return `<div class="wx-pools-col">
    <div class="wx-pools-head-card"><div>
      <div class="wx-pools-title">项目看板</div>
      <div class="wx-pools-sub">决策者派活、成员汇报、验收门禁：进行中 → 提交结果 → 待验收 → 通过才完成，打回必须写原因。</div>
    </div><button id="board-settings-btn" class="wx-pill-btn" type="button">本机桥设置</button></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0">${tpl}</div>
    <div class="wx-note-card"><div class="wx-note-title">群聊派活</div>
      <div class="wx-note-preview">@all 全员并行，@角色 按额度选号；全局规则与项目资料自动注入。生成计划后在群聊确认分派。</div>
      <textarea id="board-group-text" class="wx-search-input" style="width:100%;min-height:56px;margin-top:8px" placeholder="例：@脚本 @视频 写第五集五镜并出关键帧提示词"></textarea>
      <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
        <select id="board-group-mode"><option value="parallel">并行派活</option><option value="roundtable">圆桌接力</option></select>
        <button id="board-group-btn" class="wx-pill-btn primary" type="button">生成派活计划</button></div>
      <div id="board-group-out" class="wx-note-preview"></div></div>
    <div class="wx-note-card"><div class="wx-note-title">新建卡片</div>
      <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
        <input id="board-new-title" class="wx-search-input" style="flex:1" placeholder="标题" maxlength="120" />
        <select id="board-new-role"><option value="">不限角色</option>${["脚本", "素材", "视频", "监控", "写作"].map((r) => `<option>${r}</option>`).join("")}</select>
        <button id="board-add-btn" class="wx-pill-btn primary" type="button">建卡</button></div></div>
    <div style="display:grid;grid-template-columns:1fr;gap:14px;margin-top:12px">${cols}</div>
    <div class="wx-note-preview" style="margin-top:12px">额度总览（Muse 账号）：${quota || "暂无可用账号，先登录并同步额度"}</div>
  </div>`;
}

export function bindBoardTab(accounts: SnapAccount[], rerender: () => void): void {
  const qa = () => toQuotaAccounts(accounts);
  const act = (fn: (b: Board) => void) => {
    const b = loadBoard();
    try { fn(b); saveBoard(b); rerender(); } catch (e) { alert(e instanceof Error ? e.message : String(e)); }
  };
  document.querySelector("#board-add-btn")?.addEventListener("click", () => {
    const title = (document.querySelector<HTMLInputElement>("#board-new-title")?.value ?? "").trim();
    const role = document.querySelector<HTMLSelectElement>("#board-new-role")?.value ?? "";
    act((b) => { addCard(b, { title, role: role as BoardCard["role"] }); });
  });
  document.querySelectorAll<HTMLElement>("[data-board-act]").forEach((el) =>
    el.addEventListener("click", () => {
      const id = Number(el.dataset.boardId), a = el.dataset.boardAct!;
      act((b) => {
        const c = b.cards.find((x) => x.id === id); if (!c) return;
        if (a === "delete") { b.cards = b.cards.filter((x) => x.id !== id); return; }
        if (a === "auto") {
          const pick = quotaRanked(qa(), c.role || undefined)[0];
          if (!pick) throw new Error("没有可用账号（额度见底/未同步），卡片保持等待。");
          c.assignee = pick.id; c.waiting = false; return;
        }
        if (a === "local") {
          if (!b.settings.tailscaleHost) throw new Error("先在「本机桥设置」里填 Tailscale 地址。");
          c.assignee = "local"; moveCard(b, c, "doing");
          alert("已派本机，任务包：\n" + JSON.stringify(localAgentPayload(b, c), null, 2)); return;
        }
        if (a === "review") { const r = prompt("提交验收结果（必填）："); if (r) moveCard(b, c, "review", { result: r }); return; }
        if (a === "reject") { const r = prompt("打回原因（必填）："); if (r) moveCard(b, c, "doing", { reason: r }); return; }
        moveCard(b, c, a as CardStatus);
      });
    }));
  document.querySelectorAll<HTMLElement>("[data-board-template]").forEach((el) =>
    el.addEventListener("click", () => {
      try {
        const { template, assign } = applyTemplate(qa(), el.dataset.boardTemplate as TemplateKey);
        alert(`${template}组队完成：\n` + assign.map((x) => `${x.label}（${x.role}）→ ${qa().find((a) => a.id === x.accountId)?.label ?? x.accountId}`).join("\n"));
      } catch (e) { alert(e instanceof Error ? e.message : String(e)); }
    }));
  document.querySelector("#board-group-btn")?.addEventListener("click", () => {
    const text = document.querySelector<HTMLTextAreaElement>("#board-group-text")?.value ?? "";
    const mode = document.querySelector<HTMLSelectElement>("#board-group-mode")?.value as "parallel" | "roundtable";
    const out = document.querySelector<HTMLElement>("#board-group-out");
    try {
      const plan = groupPlan(qa(), loadBoard().settings, { text, mode });
      if (out) out.textContent = `计划（${plan.mode}，上限 ${plan.maxHops} 跳）：` +
        plan.jobs.map((j) => `\n· ${qa().find((a) => a.id === j.accountId)?.label ?? j.accountId}（${j.why}）`).join("");
    } catch (e) { if (out) out.textContent = e instanceof Error ? e.message : String(e); }
  });
  document.querySelector("#board-settings-btn")?.addEventListener("click", () => {
    const b = loadBoard();
    const host = prompt("本机 Tailscale 地址（MagicDNS 名或 100.x，不带协议）：", b.settings.tailscaleHost);
    if (host === null) return;
    const port = prompt("本机 agent 端口：", String(b.settings.tailscalePort || ""));
    if (port === null) return;
    const rules = prompt("全局规则（派活自动注入，可空）：", b.settings.globalRules);
    if (rules === null) return;
    const ctx = prompt("项目/定妆资料（派活自动注入，可空）：", b.settings.projectContext);
    if (ctx === null) return;
    act((bb) => { bb.settings = validateLocalSettings({ ...bb.settings, tailscaleHost: host, tailscalePort: Number(port) || 0, globalRules: rules, projectContext: ctx }); });
  });
}
