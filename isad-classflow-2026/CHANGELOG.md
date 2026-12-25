# CHANGELOG

> 项目：ClassFlow 优化与完善（学号 2503408007 王小予）　格式：日期 + 类型 + 改动 + 验证

## [2.0.1] - 2026-12-25

### fix 左下「学习工具 / 教师工作台」菜单被顶出屏幕、点开后关不掉

- **现象（用户反馈）**：点一下「学习工具」后菜单被上面遮住、也关不掉。
- **根因**：菜单在按钮**上方**展开却没有高度上限。教师端共 18 条（4 条通用 + 8 条班级 + 6 条直播层注入）实测高 **844px**，`bottom:86px` 固定后整块从 `y=-30` 起向上顶出视口，把切换按钮自己挤出屏幕（`top=-92`），于是既看不到按钮也点不到；层级上 dock `9350` 还低于快捷栏 `9400`，露出的顶部条目会被快捷栏盖住，无法点击。
- **修复**：
  - `classflow-classroom.css`：条目改 `order:-1` 排在按钮上方并 `max-height:calc(100vh - 176px); overflow-y:auto`（内部滚动、细滚动条、`overscroll-behavior:contain`）；dock 层级 `9350 → 9950`（高于快捷栏 9400，仍低于面板 9989 / 身份遮罩 9990 / 弹窗 10020），菜单展开时不再被快捷栏挡住；补 `.isd-dock-items>div[hidden]{display:none!important}`，避免新增的 `display:flex` 把按角色隐藏的分组（游客/学生/教师）全部显示出来。
  - `classflow-classroom.js`：新增 `closeDock()` 并导出；`toggleDock()` 同步 `aria-expanded` 并在展开时回到顶部；点菜单内任意条目、点菜单外空白、按 `Esc`、打开任意面板都会自动收起（捕获阶段委派监听 + 原有 Esc 处理扩展）。
- **验证**：真实 Chrome（CDP，`Network.setCacheDisabled`）20/20（`tests/browser-verify-dock.txt`、`tests/browser-verify-dock.js`）：教师端 1440×900 与 1280×620 按钮均在视口内、菜单 `top=28/28` 不被上沿截断、条目全在滚动容器内且逐条命中测试通过（无被快捷栏遮挡）、点条目后菜单收起并打开面板、点外/`Esc`/点按钮均可收起；游客 1080×720 同测。回归 `node tests/demo-harness.js` 80/80、`node tests/run-tests.js` 30/30。

## [2.0.0] - 2026-12-25

### feat Canvas 弹幕引擎（0.5×–3.0× 调速 / 同屏 500 并发）+ 共识口径弹幕活跃度 + 设备一机一号 + 签到限时与线下补签 + 免密签退 + 出勤总览

- 改动文件：`05-实施成果/classflow.js`、`classflow-enhance.css`、`classflow-classroom.js`、`classflow-classroom.css`、`classflow-live.js`、`build_demo.py`、`ClassFlow-交互演示.html`、`ClassFlow-双端联调台.html`、`tests/demo-harness.js` 及输出、`tests/browser-verify-v20.js` / `.txt`、README、CHANGELOG、06-测试报告、08-AI交互过程证明、现场演示脚本、`05-实施成果/IMPLEMENTATION.md`
- 改动原因：用户提出六项课堂规则需求——① 弹幕速度可调，同一时间最多要支持快速飞过 500 条；② 弹幕活跃度按「共识口径」计分：一条弹幕必须与全班至少 15% 的同学内容一致才计分，否则只记录不计分；③ 一台设备只能绑定一个学生账号，需更换时由学生申请并说明原因、教师同意后才可换绑；④ 签到限时：发布签到码后默认 10 分钟内有效（时长教师可自由设置），未签上的同学线下找老师修改出勤；⑤ 新增签退：只需位置核实、不需要动态密码；⑥ 签到与签退时间教师可自由设置，结束/签退后教师能直接快速清晰看到后台统计好的班级出勤情况
- 关键实现：
  - **Canvas 弹幕引擎**：`classflow.js` 以全屏 `<canvas class="cf-dm-canvas">` + `requestAnimationFrame` 逐帧替换原 DOM 逐条弹幕；按轨道尾端 `laneTail` 分配车道，并发上限 `DM_MAX_ACTIVE = 500`、等待队列上限 2400 条，超限才丢弃并累计 `dropped`；速度 `0.5×–3.0×`（步进 0.1，预设「慢 / 标准 / 快 / 极速」（0.6× / 1× / 1.8× / 2.6×） + 滑杆 + 读数 + 「并发演示 500 条」按钮（脚本接口 `burstDanmaku(n)` 可压测 1–1000 条）），`state.dmSpeed` 持久化到 `isad_classflow_dm_speed_v1`；无 Canvas 环境自动降级 DOM 逐条渲染（超 500 记入 `dropped`）。弹幕面板文案同步改为「只有同一内容达到全班至少 15% 同学发送，才计入弹幕活跃度」
  - **弹幕共识活跃度**：`classflow-live.js` 新增 `DM_CONSENSUS_RATIO = 0.15`、`dmNorm()`（去空白、去尾部标点、转小写）、`dmConsensus()`；按「当堂课 + 班级」分组统计同内容发送人数，阈值 `max(2, ceil(班级人数 × 15%))`；`activityOf()` 只把达共识的有效条数 `danmaku` 计入活跃分（1 分/条），`danmakuRaw` 记录总条数、`danmakuInvalid` 记录未达共识条数；教师端「课堂活跃度 / 弹幕记录」、课程归档与入仓补丁均区分「有效/总」并标注「未达共识不计分」
  - **设备一机一号**：`localStorage["isad_device_id_v20"]` 生成 `DEV-XXXXXX` 设备号；共享数据新增 `deviceBindings{deviceId:{sid,name,classCode,boundAt,approvedBy,approvedAt,fromSid,fromName,reason}}` 与 `deviceRequests[]`；`submitIdentity()`、`applySeatIdentity()`、`reloadShared()` 三处统一拦截，一台设备只能绑定/登录一个学生账号（教师身份不占名额）；被拦截后学生须填写更换原因（至少 4 字）提交申请，教师端「设备绑定与更换申请」审批：同意后更新绑定、记录原因/审批人并把旧账号从本设备踢下线；拒绝、失效（绑定已变化）、被同设备新申请替代（superseded）均留痕且不改变原绑定
  - **签到窗口**：签到任务新增 `issuedAtMs / durationMin / expiresAt / closedAt`，默认 10 分钟，教师可填 1–180 分钟；`signinOpen()` 同时判 `active` 与 `expiresAt`，每秒 `signClockTick()` 刷新剩余时间并到点自动关窗（写入 `closedAt`）；学生超时提交被拒绝并提示「线下找老师修改出勤 / 补签」；教师端成员行新增「补签」按钮 `manualSignin(sid)`，写入 `records[sid] = {manual:true, method:"教师线下补签", operator}` 并置考勤正常
  - **免密签退**：共享数据新增 `signout[班级码].{active,startAtMs,durationMin,expiresAt,radius,anchor,records,method:"同位置核验（免密码）"}`；教师端可设签退窗口（1–180 分钟，默认 10）与半径（默认 80m）；学生端显示签退卡片与顶部签退条（含剩余时间），`submitSignout()` 只做 Haversine 同位置核验（通过条件 `距离 ≤ 半径 + min(25m, 定位精度)`），不校验任何动态密码，成功记录「同位置签退（免密码）」及距离/精度
  - **出勤总览**：`attendanceSummary(c)` 输出应到 / 请假 / 已签到（含线下补签）/ 未签到 / 已签退 / 完整出勤 / 已签到未签退 / 仅签退 / 缺勤 / 未签退与逐人判定；教师端「出勤总览」统计卡 + 明细表（学生 / 签到 / 签退 / 判定）随操作实时刷新，签退结束或下课自动关窗后统计完整保留；`buildPatch()` 新增 `课堂签退`、`出勤总览`、`设备绑定`、`设备更换申请`，`课堂签到` 增加 `窗口分钟 / 截止时间 / 关闭时间`（仍不含明文动态密码）
  - **双端联调台与样式**：联调台顶部新增待审批换绑条（学生端切到已绑定其他账号的学号时改为提交申请，教师端点「同意 / 拒绝」）；`classflow-classroom.css` / `classflow-enhance.css` 补齐签退卡、出勤总览、明细表、设备绑定/申请卡片与弹幕速度控件样式，打印样式隐藏签退条
- 验证：`python build_demo.py` 重建（交互演示页 1,254,036 bytes；双端联调台 8,502 bytes）；`node --check` 五个脚本与 `python -m py_compile build_demo.py` 通过；`node tests/demo-harness.js` **80/80** 通过（新增 11 项：弹幕速度可调与持久化、弹幕 500 并发上限与排队、共识弹幕 15% 计分与未达共识不计分、设备一机一号拦截与填原因申请、教师拒绝换绑不变、签到默认 10 分钟 / 可自设 / 超时拒绝、线下补签、签退免密码仅位置核验与时长可设、出勤总览实时统计、结束签退后统计保留、补丁字段）；`node tests/run-tests.js` **30/30** 通过；无头 Chrome 159 + CDP 真实页面实测 **26/26** 通过（`tests/browser-verify-v20.js`，输出见 `tests/browser-verify-v20.txt`）：Canvas 模式 + 3.0×/0.5× 调速 + 520 条压测实测 `active=500, peak=500, queued=21, dropped=0` 且画布有像素输出；签到默认 600000ms、改 3 分钟 180000ms、非法 999 回退上次有效值；错误密码拒绝、正确密码 + 教室位置签到成功；同设备换学号被拦截、空原因拒绝、审批通过后绑定更新且旧账号下线、拒绝不变；超时后学生无法签到、教师补签成功；签退窗口 5 分钟/半径 100 米、1.1 km 外拒签（提示 1112 米）、22 米处点击即成功且记录「同位置签退（免密码）」；出勤总览统计与 DOM 明细行数一致（完整出勤 1 / 已签到未签退 1 / 补签 1）；补丁含签退、出勤总览、设备绑定、更换申请且保留审批结果；教师端面板截图人工复核排版正常
- 边界：以上全部为浏览器本地演示态（`localStorage` + `BroadcastChannel`）——设备号存本地可被清除或改写，考勤坐标可被开发者工具改写，弹幕 500 并发为本机 Canvas 逐帧实测（低端设备帧率与真实并发上限受 CPU/GPU 影响），弹幕 15% 共识只基于本班名单人数计算；生产环境的一机一号、防代签与跨设备并发弹幕需服务端账号风控、设备指纹、服务端鉴权与推送，本交付未将其表述为已实现

## [1.9.0] - 2026-12-25

### feat 教师导入名单作为唯一准入依据 + 动态密码与同位置核验签到
- 改动文件：`05-实施成果/classflow-classroom.js`、`classflow-live.js`、`classflow-classroom.css`、`build_demo.py`、`ClassFlow-交互演示.html`、`ClassFlow-双端联调台.html`、`tests/demo-harness.js` 及输出、README、CHANGELOG、06-测试报告、08-AI交互过程证明、现场演示脚本
- 改动原因：用户提出「学期开始前老师先导入课程名单，学生进入班级须学号、姓名都与名单相同」「签到不仅需要签到码，还需要老师和学生电脑在同一位置」
- 关键实现：
  - 名单准入：新增共享字段 `rosterSource`（none / demo / teacher）与 `rosterAt`；`findStudent()` 在名单已导入时**只匹配教师名单**的学号+姓名（忽略空格），不再让内置演示名单绕过；`importClassRoster()` 改为**整表覆盖**本班名单与成员（保留既有成员 joinedAt/状态，但移出名单者不再保留）；`applySeatIdentity()` 与 `reloadShared()` 同步执行名单校验，被移出名单的学生端立即失效；`submitIdentity()` 区分提示「不在教师导入的课程名单中」与「姓名与课程名单不一致」
  - 同位置核验签到：签到任务新增 `locOn`、`radius`（默认 80 米，可填 10–1000）、`anchor{lat,lng,acc,at}`；教师发布时调用 Geolocation 取教师机坐标为教室锚点，定位失败则本次不发布并在面板提示；学生弹窗自动定位（`maximumAge:0` 保证不读旧坐标），并用 Haversine 计算与锚点距离，通过条件为 `distance ≤ radius + min(25, accuracy)`；通过后记录 `locOk/distance/accuracy/method`（仅密码签到记录 `method:"仅动态密码"`）；教师面板展示位置核验摘要、锚点、位置通过人数与每人「距 Xm」，下课归档明细新增「签到位置核验 / 距教室米数」，入仓补丁含位置核验参数与名单来源且仍不含明文密码
  - 交互与样式：教师「我的班级」新增同位置核验复选框、半径数字输入、发布失败错误条；学生签到弹窗新增位置核验状态条（定位中 / 已就绪 / 超出范围 / 失败）与说明；双端联调台两个 iframe 增加 `allow="geolocation; clipboard-write"` 并在顶部提示名单与同位置规则
- 验证：重建演示页与联调台；`node tests/demo-harness.js` **69/69** 通过（新增 9 项：名单覆盖/来源、名单外拒绝、姓名不一致拒绝、锚点与距离记录、超距拒绝、半径内通过、取消勾选降级仅密码、教师定位失败阻断、补丁字段）；`node tests/run-tests.js` **30/30** 通过；无头 Chrome + CDP 注入真实定位坐标实测 **10/10** 通过（表单导入名单、名单外拒绝、同坐标就绪、556 米超距拒绝、11 米通过并记录 distance/accuracy、教师面板摘要、双端 iframe allow）
- 边界：定位与名单校验均为浏览器端本地演示逻辑（名单存共享 localStorage、定位值可被篡改、室内精度有限）；生产环境须服务端鉴权、名单从教务同步、位置由服务端结合校园网/Wi-Fi/蓝牙信标或现场核验并重算落库

## [1.8.1] - 2026-12-25

### fix 教材插图 404 + 章节配色统一（莫兰迪浅底深字）
- 改动文件：`05-实施成果/build_demo.py`、`ClassFlow-交互演示.html`、`tests/demo-harness.js` 及输出、README、CHANGELOG、06-测试报告、08-AI交互过程证明
- 改动原因：用户反馈「教材里很多图片打不开」「教材配色不对，知识点不够清晰」
- 关键问题定位：`build_demo.py` 的 `src` 重写统一加了 `.../ISAD/html教材/` 前缀，但仓库里插图实际在根目录 `images/`（813 张）与 `media/`（375 张），`html教材/images/...` 在 Pages 上全部 404；配色侧原教材保留高饱和蓝/橙/绿渐变条、紫/土黄加粗与 `#87827A` 浅灰正文，叠加旧覆盖层后出现「深字压深蓝条」的低对比问题
- 改动内容：
  - 新增 `ASSET_ROOT = https://kayaksss.github.io/ISAD/`，图片 `src` 改写到仓库根 `images/` 与 `media/`；重建后 845 个 `<img>`（839 个根路径 + 6 个 GitHub 附件）逐一对过仓库文件树 0 缺失，Chrome 实测第 3/4/9 章共 644 张图 `naturalWidth>0`、破图 0
  - 章节配色统一层（`CHAPTER_CSS` 末尾）：正文墨色 `#333B3C`、标题深青 `#22383D`、重点加粗 `#1B4A54` 加粗 800；「课程导学/课程内容/练习思考」大条由高饱和蓝橙绿改为低饱和浅底 + 左侧色条 + 深字；侧栏当前项改浅青底深字 + 左侧竖条，三类分组改浅底彩条；标签/模块徽章统一为莫兰迪青灰/豆沙/燕麦色系；导学/案例/拓展三类知识框分别用薄荷/燕麦/豆沙浅底 + 左边框区分；表头浅青灰深字 + 斑马纹 + 字号 15px；插图统一圆角细边轻阴影，辅助说明文字提亮到 `#59645F`
  - 新增 2 项 harness 断言：图片地址必须指向根 `images/media` 且不得残留 `html教材/images`；配色统一层关键规则必须存在
- 验证：`python build_demo.py` 重建（1163923 bytes）；`node tests/demo-harness.js` **60/60** 通过；`node tests/run-tests.js` **30/30** 通过；无头 Chrome 截图复核第 3/4/9 章配色与图片
- 边界：图片仍从 GitHub Pages 同域读取仓库资源，离线单文件打开时需联网加载插图

## [1.8.0] - 2026-12-25

### fix 宽面板关闭按钮被快捷栏遮挡 + feat 教材小猫吉祥物
- 改动文件：`05-实施成果/classflow-classroom.css`、`classflow-classroom.js`、`build_demo.py`、`ClassFlow-交互演示.html`、`tests/demo-harness.js` 及输出、README、CHANGELOG、06-测试报告、08-AI交互过程证明
- 改动原因：用户反馈教师端「现场发题」「题库管理」两个弹窗点开后无法关闭；同时希望把原页面装饰精灵换成符合教材色调的可爱小猫，点击会说「你好 / 加油 / 好好学习 / 喵」并带颜文字
- 关键问题定位（本地 HTTP + 无头 Chrome + CDP 复现）：快捷栏 `.isd-quickbar` 为 `position:sticky; z-index:9400`，在 1584px 视口中换行后占满 y=89–233；面板 `.isd-panel` 原为 `z-index:9360`，窄面板（390px）的 `×` 在左侧不被覆盖所以能关，两个 `wide` 面板（720px）右上角 `×` 正好落在快捷栏下方，`elementFromPoint` 命中快捷栏而非按钮，导致点不到
- 改动内容：
  - `.isd-panel` 层级由 9360 调整为 9989（高于快捷栏 9400 / 悬浮球 9450，仍低于身份遮罩 9990 与弹窗 10020、toast 10030），所有面板关闭按钮恢复可点
  - 课堂层初始化新增 `Escape` 键关闭面板与随堂/上下课/公告弹窗（幂等绑定，不重复注册）
  - 首页吉祥物改为教材配色小猫：奶油白身体 + 薄荷围巾 + 豆沙耳 + 金色铃铛与小星星，带呼吸浮动、眨眼、摇尾、挥爪、耳朵轻动动画（`prefers-reduced-motion` 下自动静止）；替换旧的带翅精灵
  - 点击小猫弹出气泡，按序循环 6 句台词（含「你好呀，我是教材小猫，喵～ (ฅ´ω`ฅ)」「加油加油！你可以的，喵！(๑•̀ㅂ•́)و✧」「好好学习，天天向上，喵～ (=^･ω･^=)」等），4.4 秒后自动收起，同时继续联动「学习伙伴悄悄说」贴士切换
- 验证：`node --check classflow-classroom.js` 通过；`python build_demo.py` 重建；`node tests/demo-harness.js` **58/58** 通过（新增小猫台词、点击气泡、面板层级高于快捷栏 3 项断言）；`node tests/run-tests.js` **30/30** 通过；无头 Chrome + CDP 实测两个 wide 面板 `×` 命中按钮且可关闭（`hitButton=true, panelHiddenAfter=true`），点击小猫气泡显示且文案正确
- 边界：仍为同源浏览器本地演示态，未接入真实后端

## [1.7.0] - 2026-12-24

### feat 双来源题库 / 限时作答 + fix 双端串号与签到弹窗联动 + 学号姓名落盘
- 改动文件：`05-实施成果/classflow-classroom.js`、`classflow-live.js`、`build_demo.py`、`ClassFlow-交互演示.html`、`ClassFlow-双端联调台.html`、`tests/demo-harness.js`、README、CHANGELOG、现场演示脚本与 01–08 文档
- 改动原因：用户要求趣味闯关与现场发题支持「AI 依教材生成 / 教师上传」双来源，教师上传需标明题型与教材章节，并支持点选指定题目、教师自填数字+秒/分钟限时；同时反馈双端联调台点击教师端后教师端会变成学生端
- 关键问题定位（真实 Chrome + CDP 复现）：Chrome 中同源 iframe 与父页面**共享同一份 `sessionStorage`**，v1.6 把「身份存 sessionStorage 即隔离」的假设不成立，两个 iframe 互相覆盖 `identity`，导致教师端被刷成学生端；同时 v1.6 的 `reloadShared()` 会在每次广播时用 `readLocal()` 覆盖 `identity`，且 `readLocal()` 还有回退读取旧 `isad_classroom_v14` 的污染路径；另外学生端同步回调未触发签到弹窗
- 改动内容：
  - 身份隔离改为「URL 座位参数为权威 + 座位分桶」：`cfSeat=teacher` / `cfSeat=student&cfSid=...` 解析出 `SEAT_KEY`，本地桶键为 `isad_classroom_local_v16::teacher` 或 `…::student-学号`；`reloadShared()` 只同步共享字段，**不再覆盖 `identity` 与本地偏好**，并按座位强制纠偏
  - 移除 `readLocal()` 对旧全局身份的常规回退，仅在无座位参数且未迁移时一次性迁移 v14 旧数据并打迁移标记
  - 教师发布动态签到密码/公告后，`reloadShared()` 触发学生端弹窗；签到提示按座位与签到任务去重，关闭后不重复弹
  - 趣味闯关支持切换「AI 依教材生成 / 教师上传」题库；`ensureAIBank()` 基于九章知识索引离线生成带章节标注的选择题与简答题；`parseBankText()` 解析教师粘贴/上传的题库文本，校验题型（选择题/简答题）与章节（1–9）并逐行报错
  - 教师「现场发题」支持按来源/章节/题型筛选并**点选指定题目发送**（`publishBankTask`），也可保留手填题干；新增作答时限输入（数字 + 秒/分钟，上限 120 分钟），`deadline` 进入共享任务状态；学生弹窗与教师面板显示倒计时，超时自动置为 `expired` 并拒绝提交
  - 双端联调台默认学生端改为 `2503408007 / 王小予`（下拉共 7 名演示学生）；全套文档占位符替换为真实学号 `2503408007`、姓名 `王小予`
- 验证：`node --check classflow-classroom.js / classflow-live.js` 通过；`python build_demo.py` 重建演示页与联调台；`node tests/demo-harness.js` **55/55** 通过（新增 AI 题库、教师题库解析与闯关切换、点选发题+分钟限时截止时间、超时拒绝 4 项）；`node tests/run-tests.js` **30/30** 通过；无头 Chrome + CDP 实测双端 **10/10** 通过（初始/交互/重置/切换学生身份均正确，教师发签到密码学生端弹窗出现）
- 边界：双端同步仍是同源浏览器本地演示态；跨设备实时推送、服务端鉴权与题库云端存储需后端支持，未伪装为已实现

## [1.6.0] - 2026-12-24

### feat 双端同屏联调台 + 弹幕署名与活跃度 + 现场发题 + 上课/下课归档
- 改动文件：`05-实施成果/classflow-classroom.js`、`classflow.js`、`classflow-live.js`（新增）、`classflow-classroom.css`、`build_demo.py`、`ClassFlow-交互演示.html`、`ClassFlow-双端联调台.html`（新增）、`tests/demo-harness.js` 及输出、README、CHANGELOG、现场演示脚本、一键上传脚本
- 改动原因：用户希望把学生弹幕像提问那样署名并统计课堂活跃度（仅教师可见），教师现场发选择题/简答题（粘贴或上传文档），教师控制上课/下课并自动归档每节课考勤与活跃数据；同时反馈单浏览器无法同时验证教师端与学生端联动
- 改动内容：
  - 状态分层：v1.6 原先做法是把个人身份/草稿存 `sessionStorage`、公共数据存 `localStorage` 共享，并通过 `BroadcastChannel` + `storage` 事件同步。**该隔离假设经真实浏览器验证不成立（见 v1.7 修复）；v1.7 已改为座位参数 + 座位分桶，本节保留历史记录**
  - 新增「ClassFlow-双端同屏联调台.html」：左教师端、右学生端同屏，可切换演示学生、一键重置双端数据；联调专用 `?cfSeat=` 自动入座，真实部署须移除
  - 学生弹幕带姓名与学号进入共享弹幕流；教师端「弹幕记录 / 课堂活跃度」按弹幕×1 + 举手×2 + 提问×2 + 随堂作答×2 排名，学生端不提供入口且面板调用被拒绝
  - 教师现场发题：选择题学生弹窗点选；简答题支持直接粘贴文本或上传文档（复用多格式白名单与本地小文件缓存），教师端实时查看作答并批阅
  - 上课/下课：教师点「开始上课」后，同班级码且完成动态密码签到的学生端弹出「上课了」并常驻上课横幅；点「结束下课并归档」自动计算每人考勤与活跃分写入 `sessions`，提问、举手、署名弹幕、随堂作答与作业提交同步进入入仓补丁
  - 作业查看能力已在 v1.4 提供：教师「课堂作业」→「查看提交（N）」可看文件清单、下载小文件并保存评分评语
- 验证：10 段内联脚本全绿，新增 7 项 v1.6 断言（状态分层、弹幕署名与教师专属可见、选择题弹窗、简答题粘贴、仅已签到学生收到上课提醒、下课归档、补丁含新增字段），合计 52/52；A1–A3 原 30/30 通过
- 边界：双端同步限同源浏览器本地演示态；跨设备真实课堂、服务端鉴权、对象存储与后台持久化仍需后端支持，未伪装为已实现

## [1.5.0] - 2026-12-24

### feat 教师班级管理台 + 名单导入 + 课前请假 + 动态密码签到
- 改动文件：`05-实施成果/classflow-classroom.js`、`classflow-classroom.css`、`ClassFlow-交互演示.html`、`tests/demo-harness.js` 及输出、README、CHANGELOG、现场演示脚本
- 改动原因：用户反馈「我的班级」出现仅学生可见的权限冲突，教师无法在该面板管理班级；需要明确名单导入、出勤查看与课前请假登记，并由教师发布课堂点名动态密码让学生弹窗签到
- 改动内容：
  - 修复 `openPanel()` 对师生共享面板的互斥误判，教师与学生均可打开「我的班级」，按角色渲染不同内容
  - 教师「我的班级」新增出勤统计、CSV/TXT 名单粘贴与上传导入（`parseRosterText`/`importClassRoster`/`loadDemoRoster`，同步 ClassFlow 名单）、点击姓名提前请假、缺勤按钮与签到状态标签
  - 新增动态密码签到：教师 `publishSignin()` 生成 4 位随机密码并发布，学生登录/读完公告自动收到 `#isdSignModal` 签到弹窗，支持错误密码行内报错与正确密码签到记录；请假学生免签到；密码不入仓，补丁仅记录签到时间
  - `resetClassCode()` 同步迁移签到任务；`ackNotice()` 读完公告后接续弹出签到
- 验证：9 段内联脚本全绿，新增 7 项 v1.5 断言（师生均可打开、CSV 导入与同步、点击姓名请假、动态密码发布、学生弹窗与错误/正确签到、补丁不含明文密码）；A1–A3 原 30/30 通过

## [1.4.1] - 2026-12-24

### fix 身份核验失败提示被遮罩挡住 + 明确教师演示口令
- 改动文件：`05-实施成果/classflow-classroom.js`、`classflow-classroom.css`、`tests/demo-harness.js` 及输出、`ClassFlow-交互演示.html`、`CHANGELOG.md`
- 改动原因：身份核验遮罩 `.isd-auth` 的 z-index 为 9990，高于提示 `.cf-toast` 的 9700，输错学号/口令时提示被遮在后面看不到；教师演示口令未在核验卡片中明示
- 改动内容：
  - `.cf-toast` 层级提升到 10030（高于身份遮罩 9990 与公告弹窗 10020），字号与内边距同步放大
  - 身份核验卡片内新增 `#isdAuthError` 行内错误条，所有核验失败同时写入卡片与悬浮提示；核验通过或切换角色时清空
  - 教师入口提示直接写明演示工号 `T0001` 与口令 `isad-teacher-2026`（与 A3 哈希一致）
- 验证：9 段内联脚本全执行通过，新增「输错口令提示可见」「成功后清除错误提示」2 项断言；A1–A3 原 30/30 通过

## [1.4.0] - 2026-12-24

### fix 全站 404 根治 + feat 班级码 / 公告弹窗 / 作业文件 / 弹幕配色
- 改动文件：`05-实施成果/build_demo.py`、`ClassFlow-交互演示.html`、`classflow.js`、`classflow-enhance.css`、`classflow-classroom.js`、`classflow-classroom.css`、`tests/demo-harness.js` 及输出、README、现场演示脚本
- 改动原因：体验反馈指出首页「实验环境」与教材内容跳转 404；需要一个老师管理全班学生的班级归属机制；需要课堂公告弹窗提醒与作业文件传输板块；白色弹幕看不清且不能改色、发 emoji
- 改动内容：
  - 修复 `clean_html()` 链接基准（专题页在 `html教材/`、附录在 `pages/`），内联实验环境/项目包/实验体系三专题页，拦截 ClassFlow 练习入口卡片改为同页切换
  - 新增班级码：教师建班并展示/复制/换码，学生凭班级码加入并登记成员，所有课堂数据按班级码隔离
  - 新增课堂公告（发布/撤回/未读自动弹窗提醒/已读记录）与课堂作业（发布/多格式文件登记/教师查看与批阅/本地小文件下载）
  - 弹幕默认改为高对比深色胶囊，新增 6 色板与 16 个 emoji，颜色写入 localStorage
  - 快捷栏与工具坞补齐「我的班级 / 课堂公告 / 课堂作业 / 课堂弹幕」入口
- 验证命令：`node --check classflow.js`、`node --check classflow-classroom.js`、`python -m py_compile build_demo.py`、`python build_demo.py`、`node tests/demo-harness.js`、`node tests/run-tests.js`
- 验证结果：9 段内联脚本全部执行通过，新增 13 项 v1.4 断言（专题页内联、无根 404 链接、弹幕配色与 emoji、班级码校验、成员登记、公告弹窗、多格式作业提交与批阅、入仓补丁字段）全部通过；A1–A3 原 30/30 测试仍通过
- 边界：身份与班级码为本地演示态；作业文件为浏览器本地登记与小文件缓存，真实跨设备传输与服务端鉴权需后端支持，未伪装完成

## [1.3.0] - 2026-12-18

### fix 统一教材体验与可信身份
- 改动文件：`05-实施成果/build_demo.py`、`ClassFlow-交互演示.html`、`classflow-classroom.js`、`classflow-classroom.css`、`tests/demo-harness.js` 及输出、README、现场演示脚本
- 改动原因：体验反馈指出章节仍跳到原版 Pages 导致风格断裂、AI 助手只在一个面板里、功能入口藏在工具坞、身份可随意切换存在学生冒充教师风险
- 改动内容：九章正文内联到同一页面壳并在壳内切换；AI 助学悬浮球门户/章节常驻；顶栏下方新增始终可见的快捷入口条；学生身份改为学号+实名名单核验、教师身份改为工号+口令核验，核验后锁定且学生不可切换教师；学习地图/AI 结果改为同页章节跳转；教师操作增加角色守卫
- 验证命令：`python -m py_compile build_demo.py`、`node --check classflow-classroom.js`、`python build_demo.py`、`node tests/demo-harness.js`、`node tests/run-tests.js`
- 验证结果：8 段内联脚本全部执行，新增九章内联/同页跳转/AI 免身份打开/身份防冒充/身份锁定断言全部通过；30/30 原测试仍通过
- 边界：身份核验仍是本地演示态，不替代服务端鉴权；教师演示口令只用于本地核验测试

## [1.2.0] - 2026-12-18

### feat 学生中心课堂增强（P4 闭环 / 四个痛点全部解决）
- 改动文件：新增 `05-实施成果/classflow-classroom.js`、`classflow-classroom.css`、`data/knowledge-index.json`、`data/sessions/ISAD-2026-12-18-演示班级.json`；更新 `build_demo.py`、`ClassFlow-交互演示.html`、`tests/demo-harness.js` 及输出、D1–D8 文档、README、现场演示脚本
- 改动原因：原版教材偏教师授课视角；四个痛点中 P4（课堂数据只留 localStorage）此前仅有规范样例，用户提出应补齐所有痛点，并增加学生视角的身份、举手、提问、AI 助学、闯关与系统性学习地图
- 改动内容：身份入口（学生/教师）、举手与取消、提问上墙（姓名/学号/班级，可置顶/处理）、点名快速标记并写回名单、AI 助学离线索引、随堂闯关、学习地图/简洁目录、字号三档、课堂数据 JSON 补丁生成
- 验证命令：`node --check classflow-classroom.js`、`node tests/demo-harness.js`、`node tests/run-tests.js`
- 验证结果：新脚本语法通过；演示页 6 段脚本全绿且新增 7 项断言通过；原 30/30 测试仍通过
- 边界：全部为本地演示，不连接生产云端；真实服务端鉴权与跨设备实时仅写入设计说明，不宣称已实现

## [1.1.1] - 2026-12-18

### style 在线教材趣味化改版
- 改动文件：`05-实施成果/build_demo.py`、`ClassFlow-交互演示.html`、`tests/demo-harness.js`、`tests/demo-harness-output.txt`
- 改动原因：原演示页与教材原版视觉差异不足、字号偏小、二次元装饰不明显
- 改动内容：新增原创学习精灵、四步任务路径、可切换学习贴士、九章任务徽章、知识图谱莫兰迪重配色；正文/卡片/弹窗字号整体放大；仅追加 CSS 与独立 JS 层，不改动任何教材与 ClassFlow 脚本逻辑
- 验证命令：`node tests/demo-harness.js`、`node tests/run-tests.js`
- 验证结果：演示页 4 段脚本全部执行、学习贴士可切换、A3 口令校验正常；自动化测试 30/30 通过

## [1.1.0] - 2026-12-11

### feat(A1) 名单导入健壮性
- 改动文件：`05-实施成果/classflow.js`（新增 `validateRows`，改 `renderPreview`/`confirmImport`/`showImportSuccess`）、`classflow-enhance.css`（新增）
- 改动原因：解决痛点 P1——原导入无重复/非法学号校验、专业缺省、行号反馈与跳过汇总
- 验证命令：`node tests/run-tests.js`（A1-1~A1-9）、`node --check classflow.js`
- 验证结果：9/9 通过；重复学号标注首次行号、非法学号跳过、专业填"未填写"、汇总成功/跳过数正确

### feat(A2) 云端互动可靠性
- 改动文件：`05-实施成果/classflow-cloud.js`（重写 `poll`）、`classflow.js`（改 `startLiveSync`/`stopLiveSync`，新增 `liveOnFail/liveOnDegrade/liveOnRecover`）
- 改动原因：解决痛点 P2——原轮询无去重、失败静默空转、切回窗口不补拉、易定时器叠加
- 验证命令：`node tests/run-tests.js`（A2-1~A2-8）、`node --check` 双文件
- 验证结果：8/8 通过；5 条含重复注入→显示 3 条唯一 id；连续失败达阈值停止空转；resume 恢复；stop 幂等

### feat(A3) 教师身份哈希化
- 改动文件：`05-实施成果/classflow-cloud.js`（移除明文常量、新增 `sha256Hex`/`safeEqual`、改 `checkTeacherCode`）、`classflow.js`（UI 安全边界文案）
- 改动原因：解决痛点 P3——源码明文口令可直接比对，公平性失守
- 验证命令：`node tests/run-tests.js`（A3-1~A3-9）、`node -e` 对照 Node crypto
- 验证结果：9/9 通过；SHA-256 与标准库 4 向量一致；正确口令 true、错误/空 false；源码无明文口令常量

### docs 过程化数据与生命周期文档
- 改动文件：`data/*.json`、`data/README.md`、`01`~`08` 文档、`README.md`
- 改动原因：交付 D1–D8 全套阶段成果，覆盖重点方向 1
- 验证命令：手工核对交付物清单；JSON 由 `JSON.parse` 验证可解析
- 验证结果：D1–D8 齐全，5 个数据文件均可解析，样例已脱敏

### test 自动化测试
- 改动文件：`05-实施成果/tests/run-tests.js`、`test-output.txt`
- 改动原因：提供可重复运行的质量门禁（加分项）
- 验证命令：`node tests/run-tests.js`
- 验证结果：合计 30 项，通过 30 / 失败 0

## [1.0.0] - baseline
- 原始 ClassFlow v1.0 原型，备份于 `05-实施成果/baseline/`，作为改动对照基线。
