# data/ · 过程化课堂数据规范

本目录把课堂上产生的数据以**可阅读、可版本化、可追溯**的文本形式纳入仓库管理，对应考题重点方向 1。

## 文件与字段口径

| 文件 | 内容 | 关键字段 |
| --- | --- | --- |
| `roster.json` | 名单与考勤状态 | 学号(脱敏)、姓名、专业、状态、备注、更新时间 |
| `danmaku.json` | 弹幕归档 | id、room、content、nickname、visible、created_at |
| `questions.json` | 随堂题 | id、room、stem、options、answer_index、published、updated_at |
| `answers.json` | 答卷与统计快照 | question_id、display_name、choice、created_at、统计快照 |
| `sessions/*.json` | 单次课过程快照 | 课程、班级、名单、考勤变更、举手、提问、随堂测评、字段口径、隐私处理 |
| `knowledge-index.json` | AI 助学助手离线索引 | no、title、summary、sections、terms、url（由 `build_demo.py` 从九章正文自动生成） |

所有课堂记录均含课程/班级与 ISO 8601 时间戳，保证可追溯。`knowledge-index.json` 为教材内容索引，不含学生个人信息。

### v1.2 新增会话样例

`data/sessions/ISAD-2026-12-18-演示班级.json` 展示学生中心增强产生的完整字段：名单、考勤变更、举手记录、提问记录、随堂测评与隐私处理说明。该文件由"生成入仓补丁"界面的结构人工整理；页面不会自动写仓库或生产云端。

## 提交频率与冲突处理

- 名单：每次考勤变更 ≤ 1 分钟内提交；弹幕/题目/答卷：每节课结束归档到 `sessions/`。
- 冲突：以自增 `id` 追加写；同名文件用 Contents API 的 `sha` 做乐观并发更新（`getOnlineSha` → `putOnline` 携带 sha）。

## 隐私边界

- 样例中的学号、姓名均已脱敏；真实名单遵循最小必要原则，不输入公共 AI 服务。
- `answers.json` 中不含学生真实身份；`questions.json` 的 `answer_index` 仅存在于受控仓库，学生端云端列级不可读，保障考核公平。
- 提交物中不含 PAT、云端密钥等任何凭据。
