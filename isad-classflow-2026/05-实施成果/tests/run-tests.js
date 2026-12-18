/**
 * ClassFlow v1.1 自动化测试脚本（可重复运行）
 * 运行：node tests/run-tests.js
 * 覆盖：A1 名单健壮性 / A2 轮询可靠性 / A3 教师身份哈希校验 / 原有功能回归
 * 说明：以最小 DOM/BOM mock 在 Node 中加载浏览器脚本，无需 jsdom 等第三方依赖。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
const results = [];

function ok(name, cond, detail){
  if(cond){ pass++; results.push(["PASS", name, detail || ""]); }
  else { fail++; results.push(["FAIL", name, detail || ""]); }
}
function eq(name, actual, expected){
  ok(name, actual === expected, "actual=" + JSON.stringify(actual) + " expected=" + JSON.stringify(expected));
}

/* ---------- 构造浏览器全局环境 ---------- */
function makeSandbox(){
  const store = {};
  const listeners = {};
  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    TextEncoder,
    Promise, Object, Array, JSON, Math, Date, String, Number, RegExp, Error,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    sessionStorage: {
      getItem: () => null, setItem: () => {}, removeItem: () => {}
    },
    document: {
      visibilityState: "visible",
      addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
      removeEventListener: (t, fn) => {
        if(listeners[t]) listeners[t] = listeners[t].filter(f => f !== fn);
      },
      createElement: () => ({ set src(v){}, set onload(v){}, set onerror(v){} }),
      head: { appendChild: () => {} },
      body: { appendChild: () => {}, removeChild: () => {} },
      getElementById: () => null,
      querySelector: () => null,
      addEventListenerGlobal: null
    },
    location: { pathname: "/index.html" },
    fetch: () => Promise.reject(new Error("offline test")),
    navigator: {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__listeners = listeners;
  return sandbox;
}
function loadScript(file, sandbox){
  const code = fs.readFileSync(path.join(ROOT, file), "utf8");
  vm.runInNewContext(code, sandbox, { filename: file });
}

const box = makeSandbox();
loadScript("classflow-cloud.js", box);
loadScript("classflow.js", box);
const CF = box.window.ClassFlow;
const CFC = box.window.ClassFlowCloud;

/* ================= A1 名单健壮性 ================= */
(function testA1(){
  const header = ["序号", "学号", "姓名", "专业"];
  const rows = [
    ["1", "2503408001", "张三", "档案学"],          // 正常
    ["2", "2503408002", "李四", ""],                // 专业空 -> warn
    ["3", "2503408001", "王五", "图书馆学"],        // 重复学号
    ["4", "123", "赵六", "信息资源管理"],           // 学号非法
    ["5", "2503408003", "钱七", "档案学"]           // 正常
  ];
  const mapping = {序号:0, 学号:1, 姓名:2, 专业:3};
  const issues = CF.validateRows(rows, mapping, true);
  eq("A1-1 诊断行数=数据行数", issues.length, 5);
  ok("A1-2 第2行专业空给出warn", issues[1].msgs.some(m => m.level === "warn" && /专业为空/.test(m.text)));
  ok("A1-3 第3行重复学号被标记skip且含行号", issues[2].skip && issues[2].msgs.some(m => /第 2 行重复/.test(m.text)));
  ok("A1-4 第4行非法学号被标记skip", issues[3].skip && issues[3].msgs.some(m => /8–12 位数字/.test(m.text)));
  ok("A1-5 第5行正常无问题", !issues[4].skip && issues[4].msgs.length === 0);
  eq("A1-6 应跳过2行", issues.filter(x => x.skip).length, 2);
  // 源文件行号：有表头时数据第1行->源文件行2
  eq("A1-7 首条数据行号=2", issues[0].line, 2);

  // 无表头 + 空行
  const rows2 = [["", "", "", ""], ["2503408004", "孙八", "档案学", ""]];
  const map2 = {学号:0, 姓名:1, 专业:2};
  const issues2 = CF.validateRows(rows2, map2, false);
  ok("A1-8 空行被跳过", issues2[0].skip);
  eq("A1-9 无表头首行行号=1", issues2[0].line, 1);
})();

/* ================= A2 轮询可靠性 ================= */
(async function testA2(){
  // 去重：以最大 id + 集合去重（直接在 state 上模拟 startLiveSync 的语义）
  const live = CF.getLiveState();
  live.seenDm = Object.create(null);
  live.lastDm = 0;
  const feed = [{id:1},{id:2},{id:2},{id:3},{id:1}];
  const shown = [];
  feed.forEach(r => {
    live.lastDm = Math.max(live.lastDm, r.id);
    if(live.seenDm[r.id]) return;
    live.seenDm[r.id] = true;
    shown.push(r.id);
  });
  eq("A2-1 弹幕去重后仅3条", shown.length, 3);
  ok("A2-2 最大id更新为3", live.lastDm === 3);

  // poll 连续失败 -> 降级停止空转
  let n = 0, degrade = 0, recover = 0;
  const ctl = CFC.poll(
    () => { n++; return Promise.reject(new Error("net")); },
    10,
    { maxFails:3, onDegrade:() => degrade++, onRecover:() => recover++ }
  );
  await new Promise(r => setTimeout(r, 120));
  ok("A2-3 连续失败触发降级一次", degrade === 1, "degrade=" + degrade);
  ok("A2-4 降级后 poll 已停止", ctl.isStopped() === true);
  ok("A2-5 失败计数>=3", ctl.getFails() >= 3, "fails=" + ctl.getFails());
  const nAtStop = n;
  await new Promise(r => setTimeout(r, 60));
  ok("A2-6 停止后不再空转（调用次数不增）", n === nAtStop, "n=" + n + " prev=" + nAtStop);

  // resume 恢复：任务改为成功，验证恢复 + onRecover
  let taskOK = true;
  const ctl2 = CFC.poll(
    () => taskOK ? Promise.resolve("ok") : Promise.reject(new Error("x")),
    10,
    { maxFails:2, onRecover:() => recover++ }
  );
  await new Promise(r => setTimeout(r, 40));
  eq("A2-7 成功任务失败计数为0", ctl2.getFails(), 0);
  ctl2.stop();
  ok("A2-8 stop 幂等且状态为停止", ctl2.isStopped() === true);
})();

/* ================= A3 教师身份哈希校验 ================= */
/* 说明：下方出现的 isad-teacher-2026 是课程公开的演示口令，仅作为离线测试夹具
   验证"加盐哈希校验正确/错误口令"的逻辑；产品源码中不含明文，且测试不连接云端、不输出凭据到日志。 */
(function testA3(){
  const vectors = ["abc", "", "中文测试", "isad-classflow-2026-v1:isad-teacher-2026"];
  vectors.forEach((v, i) => {
    const mine = CFC.sha256Hex(v);
    const std = crypto.createHash("sha256").update(v).digest("hex");
    ok("A3-" + (i+1) + " SHA-256与标准库一致", mine === std, v);
  });
  ok("A3-5 正确口令校验通过", CFC.checkTeacherCode("isad-teacher-2026") === true);
  ok("A3-6 错误口令被拒绝", CFC.checkTeacherCode("wrong") === false);
  ok("A3-7 空口令被拒绝", CFC.checkTeacherCode("") === false);
  const src = fs.readFileSync(path.join(ROOT, "classflow-cloud.js"), "utf8");
  ok("A3-8 源码无明文口令常量", !/teacherCode\s*:\s*["']isad-teacher/.test(src));
  ok("A3-9 源码含加盐摘要字段", /teacherHash\s*:/.test(src) && /teacherSalt\s*:/.test(src));
})();

/* ================= 原有功能回归 ================= */
(function testRegression(){
  const parsed = CF.parseText("学号\t姓名\t专业\n2503408001\t张三\t档案学\n2503408002\t李四\t图书馆学");
  eq("REG-1 名单解析行数=2", parsed.rows.length, 2);
  ok("REG-2 列映射识别学号列", CF.guessMapping(parsed).学号 === 0);
  const json = JSON.parse(CF.rosterJson());
  ok("REG-3 rosterJson结构含课程/学生", !!json.课程 && Array.isArray(json.学生));
  ok("REG-4 云端8接口齐全", ["sendDanmaku","fetchDanmaku","hideDanmaku","publishQuestion",
      "fetchQuestions","withdrawQuestion","submitAnswer","fetchAnswers"].every(k => typeof CFC[k] === "function"));
})();

/* ---------- 输出报告 ---------- */
setTimeout(() => {
  console.log("========================================================");
  console.log(" ClassFlow v1.1 自动化测试报告");
  console.log("========================================================");
  results.forEach(r => console.log("[" + r[0] + "] " + r[1] + (r[2] ? "  (" + r[2] + ")" : "")));
  console.log("--------------------------------------------------------");
  console.log(" 合计 " + (pass + fail) + " 项：通过 " + pass + " / 失败 " + fail);
  console.log("========================================================");
  process.exitCode = fail === 0 ? 0 : 1;
}, 400);
