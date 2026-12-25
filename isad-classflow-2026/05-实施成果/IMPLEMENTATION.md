# 05 · 实施成果与关键实现说明

> 项目：面向真实课堂的 ClassFlow 系统优化与完善
> 学号：2503408007　姓名：王小予
> 对应阶段：阶段五（系统实施）

## 1. 成果文件

| 文件 | 作用 |
| --- | --- |
| `classflow.js` | 改进版 v1.1：A1 校验/高亮/汇总、A2 同步调度 |
| `classflow-cloud.js` | 改进版 v1.1：A2 可靠性 poll、A3 哈希鉴权 |
| `classflow-enhance.css` | A1 校验高亮增量样式（原 style.css 之后引入） |
| `baseline/` | 原始 v1.0 代码副本，供 diff 对照 |
| `tests/run-tests.js` | 30 项自动化测试脚本 |
| `tests/test-output.txt` | 实测运行输出（30/30 通过） |

## 2. 关键实现说明

### A1 名单导入健壮性
- 新增纯函数 `validateRows(rows, mapping, hasHeader)`：以 `SID_RE=/^\d{8,12}$/` 校验学号格式，用 `seen` 字典记录学号首次出现的**源文件行号**，输出逐行 `{line, msgs, skip}` 诊断。
- `renderPreview()` 调用校验器，在预览表新增"校验"列，问题行加 `cf-row-invalid`/`cf-row-warn` 类高亮；列映射下拉变更时保留当前选择并重算（`overrideMapping`）。
- `confirmImport()` 跳过 `skip=true` 的行，专业为空填"未填写"，`showImportSuccess()` 显示"成功 N 行 / 跳过 M 行"及缺省填充数。

### A2 云端互动可靠性
- `classflow-cloud.js:poll()` 重写：`running` 互斥防并发/定时器叠加；`fails` 连续失败计数达 `maxFails` 自动 stop 并回调 `onDegrade`；成功即清零并 `onRecover`；返回停止函数附 `stop/run/resume/isStopped/getFails`。
- `classflow.js:startLiveSync()`：以 `lastDm/lastQ` 最大 id 水位 + `seenDm/seenQ` 集合双重去重；注入 `onFail/onRecover/onDegrade` 回调给出降级提示；`visibilitychange` 监听在窗口可见时 `resume()` 补拉；`stopLiveSync()` 同步解绑监听避免重复绑定。

### A3 教师身份改进
- `classflow-cloud.js` 移除 `CFG.teacherCode` 明文常量，改为 `teacherSalt` + `teacherHash`（加盐摘要）。
- 新增纯 JS `sha256Hex()`（UTF-8 编码 + 标准 K 常量 + 定长 `safeEqual` 比较），`checkTeacherCode()` 做不可逆比对。
- UI 文案明确"演示级角色区分、非服务端鉴权"的安全边界；源码与控制台均不出现明文口令。

## 3. 与 v1.0 的兼容性

- 通过 `window.ClassFlow` / `window.ClassFlowCloud` 全局对象保持接口兼容，未改动 `index.html` 与各章页面的调用方式。
- 新增 CSS 独立成文件，不修改原 `style.css`。
- 云端 8 个方法签名保持不变；`poll()` 返回值仍为函数（向后兼容），仅附加方法。
- 回归用例 REG-1~REG-4 验证名单解析、列映射、JSON 生成与云端 8 接口均正常。

## 4. 实测证据

```
$ node --check classflow.js        → 通过
$ node --check classflow-cloud.js  → 通过
$ node tests/run-tests.js          → 合计 30 项：通过 30 / 失败 0
```

SHA-256 实现与 Node `crypto` 标准库在 4 组向量（含中文）上逐字节一致；教师哈希校验正确口令 true、错误/空口令 false；源码检索无明文口令常量。

## 5. 过程化课堂数据入仓

`../data/` 目录提供名单、弹幕、题目、答卷及单次课快照的 JSON 样例与字段规范（路径、格式、字段、频率、冲突处理、隐私边界见该文件 README）。

## 6. v1.2 学生中心增强实现

| 文件 | 作用 |
| --- | --- |
| `classflow-classroom.js` | 身份入口、举手/取消、提问上墙、点名快速标记、AI 助学检索、随堂闯关、入仓补丁生成 |
| `classflow-classroom.css` | 增强层样式与 A-/A/A+ 字号三档 |
| `ClassFlow-交互演示.html` | 由 `build_demo.py` 内联 6 段脚本 + 6 层样式生成的单文件成果 |
| `../data/knowledge-index.json` | 构建期从九章正文抽取的标题/小节/术语索引，供 AI 助手离线检索 |
| `../data/sessions/ISAD-2026-12-18-演示班级.json` | v1.2 课堂数据补丁样例 |

### 关键实现点

- **只读复用**：通过 `ClassFlow.getRoster()` 读取名单，写回仍使用 `isad_classflow_roster_v1`，不改动 v1.1 源码。
- **身份去重**：举手按学号在"未处理"状态下去重；提问带姓名/学号/班级，教师可置顶与标记处理。
- **离线 AI**：`build_knowledge_index()` 抽取九章 `h1 / h3 / .term[data-def]`，`searchKnowledge()` 用 2-gram 匹配返回 Top 3 与章节链接；无网络请求。
- **入仓补丁**：`buildPatch()` 汇总名单、考勤变更、举手、提问、测评与字段口径，生成 `data/sessions/*.json` 文本；仅下载，人工确认脱敏后提交，不自动写云端。

### v1.2 实测证据

```
$ node --check classflow-classroom.js        → 通过
$ node tests/demo-harness.js                 → 6 段脚本全 OK，新增 7 项断言 OK
$ node tests/run-tests.js                    → 30/30 通过（A1/A2/A3 未回归）
```

## 7. v2.0 课堂规则增强实现（弹幕 500 并发 / 共识活跃度 / 设备绑定 / 签到窗口 / 免密签退 / 出勤总览）

| 文件 | 作用 |
| --- | --- |
| `classflow.js` | Canvas 弹幕引擎（500 并发、队列、0.5×–3.0× 调速、DOM 降级）、压测与统计接口 |
| `classflow-enhance.css` | 弹幕画布覆盖层、速度滑杆 / 预设 / 压测按钮样式 |
| `classflow-classroom.js` | 设备绑定与换绑审批、签到限时窗口、教师线下补签、免密签退、出勤总览、补丁扩展 |
| `classflow-classroom.css` | 设备申请卡、出勤总览卡与明细表、签退卡 / 顶部签退条样式 |
| `classflow-live.js` | 弹幕 15% 共识活跃度、签退与有效弹幕归档、补丁 / 面板口径 |
| `build_demo.py` | 双端联调台顶部待审批条与换绑申请流程 |
| `tests/demo-harness.js` | 演示页可运行性断言（v2.0 新增 11 项，合计 80/80） |
| `tests/browser-verify-v20.js` / `.txt` | 无头 Chrome 159 + CDP 真实页面验证脚本与输出（26/26） |

### 关键实现点

- **Canvas 弹幕引擎**：`dmEnsureLayer()` 建全屏 `<canvas class="cf-dm-canvas">`；`dmLaneLayout()` 按画布高度与行高划分轨道并用 `laneTail` 记录每条轨道最后一枚弹幕的尾部位置，避免同轨重叠；`dmSpawnNext()` 每帧在 `active.length < DM_MAX_ACTIVE(500)` 且队列非空时放行；`dmTick()` 以 `dt × 速度 × 基准像素/秒` 推进并回收出屏弹幕；队列上限 `DM_QUEUE_LIMIT(2400)`，溢出计入 `dropped`。`state.dmSpeed` 夹在 0.5–3.0 并写入 `isad_classflow_dm_speed_v1`；无 2D 上下文时 `dmShootDom()` 逐条生成 DOM 弹幕，超 500 直接丢弃计数。
- **共识活跃度**：`dmNorm(text)` 去首尾与内部空白、去尾部标点、转小写；`dmConsensusOf()` 以 `inLesson` 同节课 + 同班级过滤弹幕后按归一内容计数，阈值 `max(2, ceil(班级人数 × 0.15))`；`activityOf(sid, lesson, cons)` 中 `danmaku` 只累计达阈值的条数，另存 `danmakuRaw`（总条数）与 `danmakuInvalid`（未达共识条数），活跃分公式弹幕部分只取有效条数。
- **设备一机一号**：`deviceId()` 首次生成 `DEV-XXXXXX`；`deviceBlocking(sid)` 判断本机是否已绑定其他学号；`submitIdentity()`、`applySeatIdentity()` 在入座前拦截，`reloadShared()` 在同步时再次校验并把旧账号踢下线；`createDeviceRequest()` 校验原因 ≥4 字、同设备已有 pending 时同目标复用 / 异目标置 `superseded`；`approveDeviceChange()` 仅教师可调，校验设备当前绑定是否仍为申请时的 `fromSid`（否则置 `invalid`），通过后写 `deviceBindings` 并保留原因与审批人。
- **签到窗口与补签**：`publishSignin()` 记录 `issuedAtMs / durationMin / expiresAt`；`signinOpen(t)` = `t.active && Date.now() <= t.expiresAt`；`signClockTick()` 每秒刷新各剩余时间节点，到点把 `active` 置 false 并写 `closedAt`；`manualSignin(sid)` 由教师调用，写 `records[sid] = {manual:true, method:"教师线下补签", operator, time, name, classCode}` 并恢复考勤正常。
- **免密签退**：`publishSignout()` 取教室锚点（优先沿用当前签到任务的锚点，否则现场定位）写入 `signout[班级码]`；`submitSignout()` 不读取任何密码输入，只调用 `locateOnce()` 后以 `distanceM()` 比对 `radius + min(25, accuracy)`；成功记录 `locOk / distance / accuracy / method:"同位置签退（免密码）"`。
- **出勤总览**：`attendanceSummary(c)` 一次遍历成员输出计数与逐人 `state`（请假 / 完整出勤 / 已签到未签退 / 已签到 / 仅签退 / 未签到）；教师端 `renderClass()` 渲染统计卡与 `.isd-att-table` 明细；`signoutPublished` 区分「已签到」与「已签到未签退」；`buildPatch()` 汇总 `课堂签退`、`出勤总览`、`设备绑定`、`设备更换申请`。
- **双端联调台**：`build_demo.py` 注入 `renderPendingBar()` 与 `decideReq()`，每 1.5 秒刷新待审批条；学生端 `switchStudent()` 检测到目标学号被本机其他账号占用时改为调用 `requestDeviceChangeFor()` 提交申请。

### v2.0 实测证据

```
$ python build_demo.py                       → 交互演示页 1,254,036 bytes；双端联调台 8,502 bytes
$ node tests/demo-harness.js                 → 80/80 通过（v2.0 新增 11 项）
$ node tests/run-tests.js                    → 30/30 通过（A1/A2/A3 未回归）
$ node tests/browser-verify-v20.js           → 26/26 通过（无头 Chrome 159 + CDP）
```

真实 Chrome 关键实测值：Canvas 模式 520 条压测 `active=500, peak=500, queued=21, dropped=0`、画布条带非透明像素 >9000；签到窗口 10 分钟 = 600000ms、3 分钟 = 180000ms、999 非法值回退 180000ms；错误密码拒绝、正确密码 + 教室位置内签到 `distance=0`；设备换绑拦截 → 原因必填 → 教师同意后绑定更新为 2503408001 并记录原因/审批人 → 拒绝申请不改绑定；签到超时拒签 → 教师补签 `manual:true, method:"教师线下补签"`；签退 1.1 km 外拒签（提示 1112 米）、22 米处点击即成功（`method:"同位置签退（免密码）"`，`distance:22`）；出勤总览 `完整出勤 1 / 已签到未签退 1 / 线下补签 1` 且页面明细行数与应到一致；补丁含审批结果。
