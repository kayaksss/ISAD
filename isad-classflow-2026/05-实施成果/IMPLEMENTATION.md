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
