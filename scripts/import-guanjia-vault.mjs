#!/usr/bin/env node
// 管家3.6.3 数据迁移：读 vault（默认 ~/Library/Application Support/Muse Account Desk）
// 输出 guanjia-import.json（A层原生映射 + B层无损扩展）与逐行核对报告。
// 不改原数据、不碰登录态：13个号需在新版内逐个重新登录并按 login 核对防串号。
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import crypto from "node:crypto";

const vault = process.argv[2] || path.join(os.homedir(), "Library/Application Support/Muse Account Desk");
const outDir = process.argv[3] || process.cwd();
const read = (n, d) => { try { return JSON.parse(fs.readFileSync(path.join(vault, n), "utf8")); } catch { return d; } };
// UUIDv5 确定性生成：重复导入幂等
function uuidv5(name) {
  const ns = Buffer.from("6ba7b8109dad11d180b400c04fd430c8", "hex");
  const h = crypto.createHash("sha1").update(ns).update("muse-guanjia:" + name.toLowerCase()).digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0,8)}-${x.slice(8,12)}-${x.slice(12,16)}-${x.slice(16,20)}-${x.slice(20)}`;
}
const db = read("accounts.json", null);
if (!db?.accounts) { console.error("未找到 accounts.json，请确认 vault 路径：" + vault); process.exit(1); }
const mem = read("memory.json", { projects: [] });
const accounts = db.accounts.map((a) => ({
  providerId: "muse", uuid: uuidv5(String(a.login || a.id)),
  alias: a.alias || String(a.id).padStart(2, "0") + "号", autoAlias: false,
  quotaPercent: a.weekly == null ? null : Math.round(100 - a.weekly), // 管家=已用%，叠号=剩余%
  quotaText: a.weekly == null ? null : `已使用 ${a.weekly}%`,
  quotaDetail: a.weekly == null && a.quota == null ? null : {
    planLabel: a.plan || "每周限额", planValue: a.weekly == null ? "" : `${a.weekly}%`,
    planSubtext: a.reset || null, planUsedPercent: a.weekly ?? null,
    extraLabel: a.quota == null ? null : "额外的使用额度",
    extraValue: a.quota == null ? null : `${a.quota} ${a.unit || ""}`.trim(),
    extraSubtext: a.quota == null ? null : (a.never ? "从不过期" : a.expiry || null),
    extraUsedPercent: null,
  },
  authState: "unknown", // 不伪造登录态，逐个重登后由新版刷新
  guanjia: { // B层无损扩展，旧版全部字段原样保留
    legacyId: a.id, login: a.login || "", group: a.group || "", role: a.role || "",
    pin: !!a.pin, archived: !!a.archived, paused: !!a.paused, notes: a.notes || "",
    isDesktopMain: db.desktop === a.id, plan: a.plan || "",
    weeklyUsedPercent: a.weekly ?? null, weeklyReset: a.reset || "",
    extraQuota: a.quota ?? null, extraUnit: a.unit || "", extraExpiry: a.expiry || "",
    extraNeverExpires: !!a.never, image: a.image ?? null, video: a.video ?? null,
    usageDays: a.usageDays ?? [], raw: a,
  },
}));
const byLegacy = new Map(accounts.map((a) => [a.guanjia.legacyId, a]));
const projects = (mem.projects || []).map((p) => ({
  id: p.id, name: p.name, rules: p.project || "", look: p.look || "", refs: p.refs || [],
  team: (p.team || []).map((id) => byLegacy.get(id)).filter(Boolean)
    .map((a) => ({ providerId: "muse", uuid: a.uuid })),
  sharedContext: [mem.prefs, mem.rules, p.project, p.look].filter(Boolean).join("\n").slice(0, 8000),
}));
const out = {
  format: "muse-guanjia-import", version: 1, exportedAt: new Date().toISOString(),
  accounts, projects,
  memory: { prefs: mem.prefs || "", rules: mem.rules || "", strategy: mem.strategy || "",
    activeProjectId: mem.active || null, results: mem.results || [], library: mem.library || [] },
  archive: { tasks: db.tasks || [], dispatch: read("dispatch.json", []), drafts: read("drafts.json", {}) },
};
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "guanjia-import.json"), JSON.stringify(out, null, 2));
const report = ["# 迁移核对报告", "", `账号 ${accounts.length} 个，项目 ${projects.length} 个，任务归档 ${out.archive.tasks.length} 条。`, "",
  "| 编号 | login | 别名 | 角色 | 周已用% | 视频余量 |", "|---|---|---|---|---|---|",
  ...accounts.map((a) => `| ${a.guanjia.legacyId} | ${a.guanjia.login} | ${a.alias} | ${a.guanjia.role} | ${a.guanjia.weeklyUsedPercent ?? "待核实"} | ${a.guanjia.video?.remaining ?? "-"} |`),
  "", "登录态不可迁移（Chrome profile ≠ WKWebsiteDataStore）：请在新版逐个重新登录，登录后核对识别邮箱与 login 一致，防串号。",
  "原 vault 未改动；导入失败可直接回滚到旧版。"];
fs.writeFileSync(path.join(outDir, "迁移核对报告.md"), report.join("\n"));
console.log(report.join("\n"));
