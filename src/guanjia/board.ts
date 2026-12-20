// Muse管家独有逻辑移植：项目看板 + 验收门禁 + 角色模板 + 额度感知调度 + 本机agent桥。
// 来源：管家 3.7 orchestrate.js（原创逻辑），移植为纯 TS，不依赖 JXA/Chrome。
// 账号/额度/群聊发送复用叠号（Apache-2.0）已有能力，本模块只做编排决策与状态机。

export type CardStatus = "todo" | "doing" | "review" | "done" | "cancelled";
export type BoardRole = "脚本" | "素材" | "视频" | "监控" | "写作";
export const BOARD_ROLES: BoardRole[] = ["脚本", "素材", "视频", "监控", "写作"];

export interface BoardCard {
  id: number; title: string; desc: string; acceptance: string;
  status: CardStatus; assignee: string; role: BoardRole | "";
  hops: number; result: string; rejectReason: string; waiting: boolean;
  history: { at: string; text: string }[]; created: string; updated: string;
}
export interface BoardSettings {
  tailscaleHost: string; tailscalePort: number; localAgentName: string; maxHops: number;
  globalRules: string; projectContext: string;
}
export interface Board { v: 1; next: number; cards: BoardCard[]; settings: BoardSettings }

export const emptyBoard = (): Board => ({
  v: 1, next: 1, cards: [],
  settings: { tailscaleHost: "", tailscalePort: 0, localAgentName: "本机Agent", maxHops: 3, globalRules: "", projectContext: "" },
});

const iso = () => new Date().toISOString();
const clean = (s: unknown, n: number) => String(s ?? "").trim().slice(0, n);
function ensure(ok: unknown, msg: string): asserts ok { if (!ok) throw new Error(msg); }
const PRIVATE_RE = /(密码|验证码|密钥|password|api[_-]?key|secret|token\s*[:=])/i;
export const hasPrivateText = (s: string) => PRIVATE_RE.test(s);

function log(c: BoardCard, text: string) {
  c.history = [...c.history, { at: iso(), text }].slice(-30); c.updated = iso();
}

export function addCard(b: Board, r: Partial<BoardCard> & { title: string }): BoardCard {
  const title = clean(r.title, 120); ensure(title, "卡片标题不能为空。");
  const c: BoardCard = {
    id: b.next++, title, desc: clean(r.desc, 2000), acceptance: clean(r.acceptance, 600),
    status: "todo", assignee: r.assignee ?? "", role: BOARD_ROLES.includes(r.role as BoardRole) ? (r.role as BoardRole) : "",
    hops: 0, result: "", rejectReason: "", waiting: false, history: [], created: iso(), updated: iso(),
  };
  ensure(!hasPrivateText(c.title + c.desc + c.acceptance), "请勿在卡片里放密码、验证码或密钥。");
  log(c, "创建" + (c.assignee ? `，指派 ${c.assignee === "local" ? b.settings.localAgentName : c.assignee}` : ""));
  b.cards.push(c); return c;
}

const TRANSITIONS: Record<CardStatus, CardStatus[]> = {
  todo: ["doing", "cancelled"], doing: ["review", "todo", "cancelled"],
  review: ["done", "doing"], done: [], cancelled: ["todo"],
};
/** 验收门禁：无结果不能提交、未验收不能完成、打回必须写原因且限次。 */
export function moveCard(b: Board, c: BoardCard, to: CardStatus, r: { result?: string; reason?: string } = {}): BoardCard {
  const from = c.status;
  ensure(TRANSITIONS[from].includes(to), `卡片不能从「${from}」直接到「${to}」。`);
  if (to === "review") { ensure(r.result?.trim(), "提交验收必须附实际结果。"); c.result = clean(r.result, 16000); }
  if (to === "done") ensure(from === "review", "验收门禁：必须先提交验收（review）才能完成。");
  if (to === "doing" && from === "review") {
    ensure(r.reason?.trim(), "打回必须写明原因。");
    c.rejectReason = clean(r.reason, 600); c.hops += 1;
    ensure(c.hops <= b.settings.maxHops * 2, "打回次数过多，请决策者介入拆分任务。");
  }
  c.status = to;
  log(c, `${from} → ${to}` + (to === "doing" && c.rejectReason ? `（打回：${c.rejectReason}）` : ""));
  return c;
}

// ---- 额度感知调度：输入叠号已有账号额度快照，输出排序/选号 ----
export interface QuotaAccount {
  id: string; label: string; role?: string; ready: boolean;
  weeklyLeft?: number | null; extraLeft?: number | null; busy?: boolean; paused?: boolean;
}
export function quotaRanked(accounts: QuotaAccount[], role?: string): QuotaAccount[] {
  return accounts
    .filter((a) => a.ready && !a.busy && !a.paused && (a.weeklyLeft == null || a.weeklyLeft > 0))
    .sort((x, y) =>
      Number(y.role === role) - Number(x.role === role) ||
      (y.weeklyLeft ?? 50) - (x.weeklyLeft ?? 50) ||
      (y.extraLeft ?? 0) - (x.extraLeft ?? 0));
}
export const pickByQuota = (accounts: QuotaAccount[], role?: string) => quotaRanked(accounts, role)[0] ?? null;

// ---- 角色模板一键组队 ----
export const BOARD_TEMPLATES = {
  content: { name: "内容团队", slots: [
    { role: "脚本" as BoardRole, label: "剧情/剧本" }, { role: "素材" as BoardRole, label: "关键帧/素材" },
    { role: "视频" as BoardRole, label: "视频制作" }, { role: "写作" as BoardRole, label: "文案/发布" }] },
  dev: { name: "开发团队", slots: [
    { role: "脚本" as BoardRole, label: "方案/拆解" }, { role: "写作" as BoardRole, label: "编码实现" },
    { role: "监控" as BoardRole, label: "测试/验收" }] },
  research: { name: "调研团队", slots: [
    { role: "写作" as BoardRole, label: "资料搜集" }, { role: "脚本" as BoardRole, label: "分析归纳" },
    { role: "监控" as BoardRole, label: "事实核查" }] },
} as const;
export type TemplateKey = keyof typeof BOARD_TEMPLATES;

export function applyTemplate(accounts: QuotaAccount[], key: TemplateKey) {
  const t = BOARD_TEMPLATES[key]; ensure(t, "未知角色模板。");
  const ranked = quotaRanked(accounts);
  ensure(ranked.length >= t.slots.length, `可用账号不足 ${t.slots.length} 个（当前 ${ranked.length}），请先同步额度。`);
  const used = new Set<string>();
  const assign = t.slots.map((slot) => {
    const a = ranked.find((x) => !used.has(x.id) && x.role === slot.role) ?? ranked.find((x) => !used.has(x.id))!;
    used.add(a.id); return { accountId: a.id, role: slot.role, label: slot.label };
  });
  return { template: t.name, assign };
}

// ---- 群聊派活规划：@all/@编号/@角色，生成派发计划（发送走叠号群聊编排）----
export interface DispatchJob { accountId: string; role: string; text: string; why: string }
export function groupPlan(
  accounts: QuotaAccount[], settings: BoardSettings,
  r: { text: string; mode?: "parallel" | "roundtable"; maxHops?: number; acceptance?: string },
): { mode: string; maxHops: number; jobs: DispatchJob[] } {
  const txt = clean(r.text, 3400); ensure(txt, "请写下要派的活。");
  ensure(!hasPrivateText(txt), "请勿在派活内容里放密码、验证码或密钥。");
  const mode = r.mode === "roundtable" ? "roundtable" : "parallel";
  const maxHops = Math.max(1, Math.min(6, Number(r.maxHops) || settings.maxHops || 3));
  const ids: string[] = [];
  if (/@all\b|@全部/.test(txt)) ids.push(...quotaRanked(accounts).map((a) => a.id));
  else {
    const re = /@([A-Za-z0-9_-]+|脚本|素材|视频|监控|写作)/g; let m: RegExpExecArray | null;
    while ((m = re.exec(txt))) {
      if ((BOARD_ROLES as string[]).includes(m[1])) {
        const role = m[1];
        const pick = quotaRanked(accounts, role).find((x) => x.role === role && !ids.includes(x.id));
        ensure(pick, `没有可用的「${role}」角色账号，请先同步额度或用角色模板组队。`);
        ids.push(pick.id);
      } else {
        const key = m[1]; const a = accounts.find((x) => x.id === key || x.label === key);
        ensure(a, `@${key} 不是可用账号。`);
        if (!ids.includes(a.id)) ids.push(a.id);
      }
    }
  }
  const body = txt.replace(/@(?:all|全部|[A-Za-z0-9_-]+|脚本|素材|视频|监控|写作)\s*/g, "").trim();
  ensure(body, "去掉 @成员 后没有任务内容。");
  let targets = ids.length ? ids : quotaRanked(accounts).slice(0, mode === "roundtable" ? maxHops : 3).map((a) => a.id);
  ensure(targets.length, "没有可用账号，请先登录并同步额度。");
  if (mode === "roundtable") targets = targets.slice(0, maxHops);
  const ctx = [settings.globalRules, settings.projectContext].filter(Boolean).join("\n");
  ensure(!hasPrivateText(ctx), "请检查全局规则/项目资料。");
  const jobs = targets.map((id, i) => {
    const a = accounts.find((x) => x.id === id)!;
    const head = mode === "roundtable"
      ? `你是圆桌接力第 ${i + 1}/${targets.length} 棒。只完成你这一棒；不要替下一棒做决定，不要联络其他账号。`
      : `你与另外 ${targets.length - 1} 个账号并行处理同一需求，独立完成，不要联络其他账号。`;
    return {
      accountId: id, role: a.role || "写作",
      text: head + "\n需求：" + body + (r.acceptance ? "\n验收标准：" + clean(r.acceptance, 600) : "") + (ctx ? "\n全局规则与项目资料：\n" + ctx : ""),
      why: (mode === "roundtable" ? `圆桌第 ${i + 1} 棒` : "并行派活") + " · 额度感知选号",
    };
  });
  return { mode, maxHops, jobs };
}

// ---- 本机 agent 桥（Tailscale）----
export function localAgentPayload(b: Board, c: BoardCard) {
  return {
    cardId: c.id, title: c.title, desc: c.desc, acceptance: c.acceptance,
    agent: b.settings.localAgentName, host: b.settings.tailscaleHost, port: b.settings.tailscalePort,
    callback: "通过管家看板「本机结果回传」提交 result，卡片进入待验收；不要直接标记完成。",
  };
}
export function validateLocalSettings(s: BoardSettings): BoardSettings {
  const host = clean(s.tailscaleHost, 120), port = Number(s.tailscalePort) || 0;
  ensure(!host || /^[a-zA-Z0-9.-]+$/.test(host), "Tailscale 地址只填 MagicDNS 名或 100.x 地址，不带协议和路径。");
  ensure(port === 0 || (port > 0 && port < 65536), "端口不合法。");
  return { ...s, tailscaleHost: host, tailscalePort: port,
    localAgentName: clean(s.localAgentName, 30) || "本机Agent",
    maxHops: Math.max(1, Math.min(6, Number(s.maxHops) || 3)) };
}
