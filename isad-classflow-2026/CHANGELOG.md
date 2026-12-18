# CHANGELOG

> 项目：ClassFlow 优化与完善（学号 [学号]）　格式：日期 + 类型 + 改动 + 验证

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
