# Muse管家 Next（叠号 fork）整合说明

三合一：**叠号骨头层**（账号隔离沙箱、Muse 协议直连、群聊编排、代理、加密同步、MCP、桌面操控）
+ **管家独有逻辑**（项目看板验收、角色组队、额度感知调度、全局规则/项目/定妆注入、本机桥）
+ **截图 jimmy/MuseHub 协作模式**（拉群开黑、决策者派活验收、任务清单、真实送达确认）。
基于叠号 v0.9.5（Apache-2.0，见 LICENSE/NOTICE），版本 4.0.0。

## 已落地
1. **品牌**：应用名 Muse管家（tauri.conf/package/窗口标题/托盘/前端文案中英），图标换老图标黑色版全尺寸（icns/ico/png/android/ios），logo SVG 同步。内部协议标识 `diehao-desktop`、localStorage 前缀保留（改了会断桌面操控/丢偏好）。
2. **项目看板**（顶栏新标签，`src/guanjia/board.ts`+`board-ui.ts`）：四列看板、建卡、验收门禁（无结果不能提交、未验收不能完成、打回写原因限次）、额度选号、派本机、删除；数据 localStorage `guanjia.board.v1`（后续迁 Rust storage）。
3. **群聊派活规划**：@all/@账号/@角色、并行/圆桌接力 max_hops 1–6 防死循环、全局规则与项目/定妆资料自动注入；发送走叠号已有群聊编排，不另造通道。
4. **角色模板一键组队**：内容/开发/调研三队，按叠号快照额度（quotaPercent=剩余%）排序占位，避开掉线/用尽账号。
5. **本机 agent 桥**：Tailscale 地址/端口/名称配置（校验格式）、任务包派发、结果回传进待验收。决策者给本机 agent 派活验收走同一看板门禁。
6. **派单与真实送达确认**（`src/guanjia/dispatch.ts`）：状态机 queued→sent_unconfirmed→delivered_seen/undelivered/cancelled。**发送成功≠送达**：只有 `confirmSeen(证据)`（在对方对话看到消息标识/原文）才标已送达；超时未看到自动标未送达可重发；派单可取消（已送达不可取消）、可查状态；任务清单逐项打勾计进度（如 5/5），清单全勾+已送达才可 board done。
7. **删账号全清**：复用叠号 `remove_account`——删账号记录、群成员/memberRoles/threadBindings、commander 顺延、pending_cleanup 清隔离目录（Cookie/登录态/头像/缓存）、清 cookie 缓存与身份提示。管家侧看板卡片指派该账号时需决策者改派（卡片保留不丢）。
8. **数据迁移**：`scripts/import-guanjia-vault.mjs` 读旧 vault 输出 `guanjia-import.json`（A 层原生映射：别名/额度方向换算 weekly已用%→quotaPercent剩余%/项目 sharedContext 含定妆；B 层 `guanjia` 扩展无损保留 login/角色/视频余量/usageDays/原始字段）+ 逐行核对报告。UUIDv5 确定性生成，重复导入幂等。**登录态不可迁移**（Chrome profile ≠ WKWebsiteDataStore），13 个号逐个重新登录并按 login 核对防串号；原 vault 不改动，可回滚。
9. **瘦身**：删 website(4.7M)+docs 截图(6.8M)+原作者社群/赞助图，仓库 21M→8.7M（-59%）；其他 AI 平台协议保留（源码约 0.5M，删了省得少、维护面代价在说明里标注）。dist 前端 3.2M（pdf worker 占 1.27M，后续可按需懒加载）。

## 构建（macOS）
```bash
npm ci
npm run build            # 前端（tsc + vite）
npm run tauri build      # 打包 .app/.dmg（需 Rust 工具链 + Xcode CLT）
node scripts/import-guanjia-vault.mjs   # 迁移旧数据，生成 guanjia-import.json + 核对报告
```

## 验证（云端 Linux，2026-12-20）
- `npm ci` 成功；`tsc --noEmit` 通过；`npm run build` 前端构建成功（dist 3.2M）。
- 编排单测通过：验收门禁拦截、无结果拦截、打回计数、@角色选号、模板组队、发送后 sent_unconfirmed 不误报、超时标未送达、确认送达需证据、清单 2/2 后 boardDoneReady、派单取消。
- Rust `cargo check` 未跑：云端无 cargo 工具链；Tauri 打包需在 Mac 验证。前端改动未新增 Rust 命令，Rust 侧仅品牌文案替换。

## 与 3.7 的差异
3.7 是 JXA 架构硬塞编排层（无协议直连/隔离容器/代理/同步）；Next 以叠号为新主体，骨头层全现成，管家逻辑移植为 TS 模块。旧版数据经迁移脚本导入，登录态需重登。

## 后续路线
- 看板数据迁 Rust storage 进快照（多端同步）；派单送达确认接群聊消息回执自动核对（在对方对话中匹配消息标识）；本机桥自动推送执行（本机 agent 提供 HTTP 接口后）；pdf worker 懒加载瘦身；更新源/社群入口指向自有服务；验收通过后删原版（验收前不删）。
