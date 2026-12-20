// 派单与送达确认（截图 jimmy/MuseHub 教训落地）：
// 只有在对方对话里真实看到消息，才算已送达；发送接口返回成功 ≠ 送达。
// 未确认 → 标未送达并可重发；派单可取消、可查状态；任务清单逐项打勾计进度。
import type { DispatchJob } from "./board";

export type DeliveryState =
  | "queued"            // 已派单，未发送
  | "sent_unconfirmed"  // 已发出，未在对方对话中看到（不得报送达）
  | "delivered_seen"    // 已在对方对话中看到原文/回执，确认送达
  | "undelivered"       // 超时未看到，标未送达
  | "cancelled";        // 决策者取消

export interface ChecklistItem { text: string; done: boolean }
export interface DispatchOrder {
  id: string; cardId?: number; accountId: string; role: string; text: string;
  state: DeliveryState; attempts: number; createdAt: string; updatedAt: string;
  sentAt?: string; seenAt?: string; seenEvidence?: string; cancelReason?: string;
  checklist: ChecklistItem[];
}
const iso = () => new Date().toISOString();
let seq = 0;

export function createOrders(jobs: DispatchJob[], cardId?: number, checklist: string[] = []): DispatchOrder[] {
  return jobs.map((j) => ({
    id: `ord-${Date.now()}-${++seq}`, cardId, accountId: j.accountId, role: j.role, text: j.text,
    state: "queued", attempts: 0, createdAt: iso(), updatedAt: iso(),
    checklist: checklist.map((text) => ({ text, done: false })),
  }));
}
/** 发送动作完成只进 sent_unconfirmed，绝不直接 delivered。 */
export function markSent(o: DispatchOrder): DispatchOrder {
  if (o.state === "cancelled" || o.state === "delivered_seen") return o;
  o.state = "sent_unconfirmed"; o.attempts += 1; o.sentAt = iso(); o.updatedAt = iso(); return o;
}
/** 唯一确认送达入口：必须带在对方对话中看到的证据（消息id/原文摘录/回执）。 */
export function confirmSeen(o: DispatchOrder, evidence: string): DispatchOrder {
  if (!evidence.trim()) throw new Error("送达确认必须附证据：在对方对话中看到的消息标识或原文。");
  if (o.state === "cancelled") throw new Error("已取消的派单不能确认送达。");
  o.state = "delivered_seen"; o.seenAt = iso(); o.seenEvidence = evidence.trim().slice(0, 500); o.updatedAt = iso(); return o;
}
/** 超时扫描：sent_unconfirmed 超过 timeoutMs 未看到 → undelivered，可重发。 */
export function sweepUndelivered(orders: DispatchOrder[], timeoutMs = 120_000, now = Date.now()): DispatchOrder[] {
  const hit: DispatchOrder[] = [];
  for (const o of orders) {
    if (o.state === "sent_unconfirmed" && o.sentAt && now - Date.parse(o.sentAt) > timeoutMs) {
      o.state = "undelivered"; o.updatedAt = iso(); hit.push(o);
    }
  }
  return hit;
}
export const canRetry = (o: DispatchOrder) => o.state === "undelivered" || o.state === "sent_unconfirmed";
export function cancelOrder(o: DispatchOrder, reason = ""): DispatchOrder {
  if (o.state === "delivered_seen") throw new Error("已确认送达的派单不能取消，只能另行通知对方。");
  o.state = "cancelled"; o.cancelReason = reason.slice(0, 300); o.updatedAt = iso(); return o;
}
export function checkItem(o: DispatchOrder, index: number, done = true): DispatchOrder {
  const item = o.checklist[index]; if (!item) throw new Error("任务清单项不存在。");
  item.done = done; o.updatedAt = iso(); return o;
}
/** 进度如 5/5；board done 验收要求清单全勾（无清单时以送达+结果为准）。 */
export const progress = (o: DispatchOrder) =>
  `${o.checklist.filter((i) => i.done).length}/${o.checklist.length}`;
export const boardDoneReady = (o: DispatchOrder) =>
  o.state === "delivered_seen" && o.checklist.every((i) => i.done);
export function orderStatus(o: DispatchOrder): string {
  const label: Record<DeliveryState, string> = {
    queued: "已派单未发送", sent_unconfirmed: "已发送·未确认送达（对方对话未看到）",
    delivered_seen: "已送达（对方对话已看到）", undelivered: "未送达（超时未看到，可重发）", cancelled: "已取消",
  };
  return `${o.id} → ${o.accountId}：${label[o.state]}，尝试 ${o.attempts} 次，清单 ${progress(o)}`;
}
