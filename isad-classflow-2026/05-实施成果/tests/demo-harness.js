/* 演示页可运行性验证：用最小 DOM 执行演示页内联的六段脚本 */
var fs = require("fs");
var path = require("path");
var HTML = path.join(__dirname, "..", "ClassFlow-交互演示.html");
var html = fs.readFileSync(HTML, "utf8");
var scripts = [];
var re = /<script>([\s\S]*?)<\/script>/g;
var m;
while ((m = re.exec(html)) !== null) scripts.push(m[1]);
console.log("提取脚本段数:", scripts.length, "| 各段长度:", scripts.map(function(s){return s.length;}).join(","));

var listeners = {};
function El(){
  this.children = []; this.childNodes = []; this.style = {}; this.attrs = {}; this.dataset = {};
  this.parentNode = null;
  this.classList = { add:function(){}, remove:function(){}, toggle:function(){}, contains:function(){return false;} };
  this.innerHTML = ""; this.textContent = ""; this.value = ""; this.hidden = false;
}
El.prototype.appendChild = function(c){ this.children.push(c); c.parentNode = this; return c; };
El.prototype.replaceChild = function(n, o){
  var i = this.children.indexOf(o);
  if(i >= 0) this.children[i] = n; else this.children.push(n);
  n.parentNode = this; return o;
};
El.prototype.setAttribute = function(k,v){ this.attrs[k] = v; return this; };
El.prototype.getAttribute = function(k){ return this.attrs[k] || null; };
El.prototype.addEventListener = function(t,f){ (listeners[t] = listeners[t] || []).push(f); };
El.prototype.querySelector = function(){ var x = new El(); x.parentNode = this; return x; };
El.prototype.querySelectorAll = function(){ return []; };
El.prototype.scrollIntoView = function(){};
El.prototype.closest = function(){ return null; };
El.prototype.focus = function(){};
El.prototype.remove = function(){};
El.prototype.cloneNode = function(){ return new El(); };
El.prototype.insertAdjacentHTML = function(){};

var body = new El(); var head = new El();
var elCache = {};
/* 只有被真实 appendChild 到 body 的元素才算存在，模拟真实 DOM 查询 */
function cachedEl(id){
  var found = body.children.filter(function(c){ return c.id === id; })[0];
  if(found) return found;
  /* cfDock 必须由 initDock 真实创建，未创建前返回 null 以正确走初始化分支 */
  if(id === "cfDock") return null;
  if(!elCache[id]){ elCache[id] = new El(); elCache[id].id = id; }
  return elCache[id];
}
global.document = {
  body: body, head: head,
  createElement: function(){ return new El(); },
  getElementById: function(id){ return cachedEl(id); },
  querySelector: function(){ return new El(); },
  querySelectorAll: function(){ return []; },
  addEventListener: function(t,f){ (listeners[t] = listeners[t] || []).push(f); },
  createTextNode: function(){ return new El(); }
};
var store = {};
global.localStorage = {
  getItem: function(k){ return Object.prototype.hasOwnProperty.call(store,k) ? store[k] : null; },
  setItem: function(k,v){ store[k] = String(v); },
  removeItem: function(k){ delete store[k]; }
};
var sess = {};
global.sessionStorage = {
  getItem: function(k){ return sess[k] || null; },
  setItem: function(k,v){ sess[k] = String(v); },
  removeItem: function(k){ delete sess[k]; }
};
global.window = global;
global.addEventListener = function(t,f){ (listeners[t] = listeners[t] || []).push(f); };
/* 模拟浏览器定位：GEO.lat/lng 可在用例中移动学生位置，GEO.mode="fail" 模拟拒绝授权 */
var GEO = { lat: 30.2741, lng: 120.1551, acc: 12, mode: "ok" };
/* Node 21+ 内置 navigator 为只读访问器，须用 defineProperty 覆盖 */
Object.defineProperty(global, "navigator", {
  configurable: true, writable: true,
  value: {
    userAgent: "node",
    geolocation: {
      getCurrentPosition: function(ok, err){
        if(GEO.mode === "fail"){ if(err) err({ code:1, message:"denied" }); return; }
        ok({ coords:{ latitude:GEO.lat, longitude:GEO.lng, accuracy:GEO.acc } });
      }
    }
  }
});
global.location = { hash: "", href: "file:///demo" };
if (typeof global.TextEncoder === "undefined") global.TextEncoder = require("util").TextEncoder;
global.fetch = function(){ return Promise.reject(new Error("offline")); };
global.setInterval = function(){ return 0; };
global.clearInterval = global.clearInterval || function(){};
global.setTimeout = global.setTimeout || function(f){ return 0; };
global.XMLHttpRequest = function(){};

var ok = true;
scripts.forEach(function(s, i){
  try { (0, eval)(s); console.log("  脚本段" + i + " 执行 OK"); }
  catch(e){ ok = false; console.log("  脚本段" + i + " 失败: " + e.message); }
});
function assert(name, cond){ console.log((cond ? "OK   " : "FAIL ") + name); if(!cond) ok = false; }
assert("WorkBuddyCloud mock 已注册", !!(global.WorkBuddyCloud && global.WorkBuddyCloud.createWorkBuddyCloud));
assert("ClassFlowCloud 已加载", !!global.ClassFlowCloud);
assert("ClassFlow 已加载", !!global.ClassFlow);
assert("DOMContentLoaded 监听器已注册", (listeners.DOMContentLoaded || []).length >= 1);
try {
  (listeners.DOMContentLoaded || []).forEach(function(f){ f(); });
  console.log("OK   触发 DOMContentLoaded 无异常");
} catch(e){ ok = false; console.log("FAIL DOMContentLoaded 抛错: " + e.message); }
assert("悬浮条 cfDock 已注入 body", body.children.some(function(c){ return c.id === "cfDock"; }));
assert("学习伙伴趣味模块已加载", !!(global.ISADFun && global.ISADFun.nextTip));
assert("学习贴士可切换", (function(){
  var el = document.getElementById("dtText"); var before = el.textContent;
  global.ISADFun.nextTip(); return el.textContent !== before && el.textContent.length > 0;
})());
assert("教材小猫台词含问候/加油/好好学习/喵与颜文字", (function(){
  var lines = (global.ISADFun && global.ISADFun.catLines) || [];
  var all = lines.join("\n");
  return lines.length >= 4 && all.indexOf("你好") > -1 && all.indexOf("加油") > -1 &&
    all.indexOf("好好学习") > -1 && all.indexOf("喵") > -1 && /[ฅω｀´•̀ᴗฅ๑و✧]/.test(all);
})());
assert("点击教材小猫会弹出气泡说话", (function(){
  if(!global.ISADFun || !global.ISADFun.catSay) return false;
  var said = global.ISADFun.catSay();
  var bubble = document.getElementById("catBubble");
  return !!said && bubble.textContent === said && bubble.className.indexOf("show") > -1;
})());
assert("教材图片指向仓库根 images/media，不再误指 html教材 子路径", (function(){
  var bad = (html.match(/html(?:%E6%95%99%E6%9D%90|教材)\/(?:images|media)\//g) || []).length;
  var root = (html.match(/kayaksss\.github\.io\/ISAD\/images\//g) || []).length;
  var media = (html.match(/kayaksss\.github\.io\/ISAD\/media\//g) || []).length;
  return bad === 0 && root > 500 && media > 50;
})());
assert("章节配色统一层已注入（莫兰迪浅底 + 深字高对比）", (function(){
  return html.indexOf("教材章节配色统一") > -1 && html.indexOf("#isdChapterBody h2.part") > -1 &&
    html.indexOf("side .navpart") > -1 && html.indexOf("#isdChapterBody th{background:#E5EEEC") > -1;
})());
assert("面板层级高于快捷栏，宽面板关闭按钮不被遮挡", (function(){
  var q = /\.isd-quickbar\{[^}]*z-index:(\d+)/.exec(html);
  var p = /\.isd-panel\{[^}]*z-index:(\d+)/.exec(html);
  return !!q && !!p && Number(p[1]) > Number(q[1]) && Number(p[1]) < 9990;
})());
assert("教材知识索引已生成", Array.isArray(global.ISAD_KNOWLEDGE_INDEX) && global.ISAD_KNOWLEDGE_INDEX.length === 9);
assert("九章正文已内联到同一页面壳", !!(global.ISAD_CHAPTERS && Object.keys(global.ISAD_CHAPTERS).length === 9 &&
  Object.keys(global.ISAD_CHAPTERS).every(function(k){ return global.ISAD_CHAPTERS[k] && global.ISAD_CHAPTERS[k].length > 100; })));
assert("教材壳章节切换模块已加载", !!(global.ISADView && global.ISADView.showChapter && global.ISADView.showHome));
assert("课堂增强模块已加载", !!global.ISADClassroom);
assert("AI 助学检索可用", !!(global.ISADClassroom && global.ISADClassroom.searchKnowledge("RAG").length > 0));
assert("AI 助学无需身份即可打开", !!(global.ISADClassroom && global.ISADClassroom.openPanel("isdAIPanel")));
assert("学习地图无需身份即可打开", !!(global.ISADClassroom && global.ISADClassroom.openPanel("isdMapPanel")));
assert("学生学号不能进入教师端", (function(){
  global.ISADClassroom.pickRole("teacher");
  document.getElementById("isdName").value = "张三";
  document.getElementById("isdSid").value = "2503408001";
  document.getElementById("isdCode").value = "isad-teacher-2026";
  return global.ISADClassroom.submitIdentity() === false;
})());
assert("错误教师口令被拒绝且提示可见(卡片内错误条+高层级toast)", (function(){
  document.getElementById("isdSid").value = "T0001";
  document.getElementById("isdCode").value = "wrong";
  var rejected = global.ISADClassroom.submitIdentity() === false;
  var err = document.getElementById("isdAuthError");
  var tip = document.getElementById("isdToast");
  var zToast = (html.match(/\.cf-toast\{z-index:(\d+)/) || [])[1];
  var zAuth = (html.match(/\.isd-auth\{position:fixed;inset:0;z-index:(\d+)/) || [])[1];
  return rejected && html.indexOf('id="isdAuthError"') > -1 &&
    Number(zToast) > Number(zAuth) && err.hidden === false &&
    err.textContent.indexOf("核验未通过") > -1 && tip.textContent.indexOf("校验失败") > -1;
})());
assert("学生学号+实名核验通过", (function(){
  global.ISADClassroom.pickRole("student");
  document.getElementById("isdName").value = "张三";
  document.getElementById("isdSid").value = "2503408001";
  return global.ISADClassroom.submitIdentity() === true;
})());
assert("学生身份锁定不可切换为教师", (function(){
  var before = global.ISADClassroom._state().identity.role;
  var picked = global.ISADClassroom.pickRole("teacher");
  var switched = global.ISADClassroom.switchRole();
  return before === "student" && picked === false && switched === false &&
    global.ISADClassroom._state().identity.role === "student";
})());
assert("教师工号+口令核验通过并清除错误提示", (function(){
  var st = global.ISADClassroom._state();
  st.identity = null;
  global.ISADClassroom.pickRole("teacher");
  document.getElementById("isdName").value = "演示教师";
  document.getElementById("isdSid").value = "T0001";
  document.getElementById("isdCode").value = "isad-teacher-2026";
  var passed = global.ISADClassroom.submitIdentity() === true &&
    global.ISADClassroom._state().identity.role === "teacher";
  var err = document.getElementById("isdAuthError");
  return passed && err.hidden === true && err.textContent === "";
})());
assert("随堂闯关可作答", (function(){
  global.ISADClassroom.answerQuiz(0);
  return global.ISADClassroom._state().quiz.answered === 1;
})());
assert("课堂数据补丁可生成", (function(){
  var p = global.ISADClassroom.buildPatch();
  return !!(p && p.字段口径 && p.字段口径.length > 0 && p.文件 && p.身份核验.indexOf("工号") > -1);
})());
assert("A3 正确口令通过", !!(global.ClassFlowCloud && global.ClassFlowCloud.checkTeacherCode("isad-teacher-2026")));
assert("A3 错误口令拒绝", !(global.ClassFlowCloud && global.ClassFlowCloud.checkTeacherCode("wrong")));

/* ===== v1.4 新增：无 404 内联专题页 / 班级码 / 公告弹窗 / 作业文件 / 弹幕配色 ===== */
var C = global.ISADClassroom;
function setField(id, v){ var n = document.getElementById(id); if(n) n.value = v; }
function loginTeacher(){
  C._state().identity = null;
  C.pickRole("teacher");
  setField("isdName", "演示教师"); setField("isdSid", "T0001"); setField("isdCode", "isad-teacher-2026");
  return C.submitIdentity();
}
/* v2.0：一台设备只绑定一个学生账号。helper 在本机已绑定其他账号时，
   走真实流程：学生填写原因提交更换申请 → 教师同意 → 再用新账号登录。 */
function submitStudent(name, sid, code){
  C._state().identity = null;
  C.pickRole("student");
  setField("isdName", name); setField("isdSid", sid); setField("isdClassCode", code || "ISAD-2026");
  if(C.submitIdentity()) return true;
  var err = document.getElementById("isdAuthError").textContent || "";
  if(err.indexOf("已绑定") < 0 || String(code || "ISAD-2026") !== "ISAD-2026") return false;
  setField("isdDeviceReason", "自动化测试：原账号为同学误用，现换回本人账号");
  var req = C.requestDeviceChange();
  if(!req) return false;
  if(!loginTeacher()) return false;
  if(!C.approveDeviceChange(req.id)) return false;
  C._state().identity = null;
  C.pickRole("student");
  setField("isdName", name); setField("isdSid", sid); setField("isdClassCode", code || "ISAD-2026");
  return C.submitIdentity();
}
function loginStudent(code){ return submitStudent("张三", "2503408001", code); }
assert("三个教材专题页已内联进统一壳", !!(global.ISAD_PAGES &&
  ["lab","packs","redesign"].every(function(k){ return global.ISAD_PAGES[k] && global.ISAD_PAGES[k].length > 300; })));
assert("壳内切换到实验环境专题页", (function(){
  global.ISADView.showPage("lab");
  return global.ISADView.current === "page:lab";
})());
assert("页面不再含仓库根 404 教材链接", html.indexOf('href="https://kayaksss.github.io/ISAD/课程实验环境.html"') < 0 &&
  html.indexOf('href="https://kayaksss.github.io/ISAD/../pages/appendix.html"') < 0);
assert("弹幕高对比颜色可设置", (function(){
  return global.ClassFlow.setDanmakuColor("#7D4E49") && global.ClassFlow.getDanmakuColor() === "#7D4E49";
})());
assert("弹幕颜色板与 emoji 面板已内置", html.indexOf('id="cfDmColor"') > -1 &&
  html.indexOf('id="cfDmEmoji"') > -1 && html.indexOf('data-dm-emoji=') > -1 && html.indexOf('"🎉"') > -1);
assert("弹幕入口可打开", C.openDanmakuPanel() === true);
assert("错误班级码时学生被拒绝", (function(){
  return loginStudent("WRONG-CODE") === false;
})());
assert("学生凭班级码加入并登记到本班成员", (function(){
  if(!loginStudent("ISAD-2026")) return false;
  var cls = C._state().classes["ISAD-2026"];
  return C._state().identity.classCode === "ISAD-2026" && cls &&
    cls.members.some(function(m){ return m.sid === "2503408001" && m.name === "张三"; });
})());
assert("教师身份自动绑定同一班级码", (function(){
  return loginTeacher() && C._state().identity.classCode === "ISAD-2026";
})());
assert("教师发布公告，学生登录后自动弹窗提醒", (function(){
  setField("isdNoticeTitle", "第 3 章课前预习"); setField("isdNoticeBody", "请完成用例图预习并带问题进课堂。");
  if(!C.publishNotice()) return false;
  if(!loginStudent("ISAD-2026")) return false;
  var modal = document.getElementById("isdNoticeModal");
  return modal.hidden === false && document.getElementById("isdNoticeModalTitle").textContent === "第 3 章课前预习";
})());
assert("学生确认公告后未读数归零", (function(){
  C.ackNotice();
  return C.countUnread() === 0;
})());
assert("教师发布作业并支持多格式文件提交与批阅", (function(){
  if(!loginTeacher()) return false;
  setField("isdAssignTitle", "第 3 章用例图练习"); setField("isdAssignDesc", "提交分析文档"); setField("isdAssignDue", "2026-12-30");
  if(!C.publishAssignment()) return false;
  var a = C._state().assignments[0];
  if(!loginStudent("ISAD-2026")) return false;
  var input = document.getElementById("isdFile_" + a.id);
  input.files = [
    { name:"用例分析.docx", size:2048 },
    { name:"diagram.png", size:4096 },
    { name:"main.py", size:512 },
    { name:"lecture.mp4", size:1048576 },
    { name:"virus.exe", size:1024 }
  ];
  setField("isdNote_" + a.id, "已完成第 3 章练习");
  if(!C.submitAssignment(a.id)) return false;
  var sub = C._state().submissions[0];
  var kinds = (sub.files || []).map(function(f){ return f.kind; }).join(",");
  if(kinds !== "word,image,code,video") return false;
  if(!loginTeacher()) return false;
  setField("isdGrade_" + sub.id, "95"); setField("isdComment_" + sub.id, "分析清晰");
  return C.gradeSubmission(sub.id) && C._state().submissions[0].grade === "95";
})());
assert("入仓补丁包含班级码、公告与作业提交", (function(){
  var p = C.buildPatch();
  return !!(p.班级码 === "ISAD-2026" && p.课堂公告.length > 0 && p.课堂作业.length > 0 && p.作业提交.length > 0);
})());

/* ===== v1.5 新增：教师班级管理 / 名单导入 / 课前请假 / 动态密码签到 ===== */
var SIGN_CODE = "";
assert("教师可打开我的班级并看到名单导入与签到发布入口", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  var b = document.getElementById("isdClassBody").innerHTML;
  return b.indexOf("导入课程名单") > -1 && b.indexOf("发布动态签到密码") > -1 &&
    b.indexOf("点击") > -1 && html.indexOf('id="isdSignModal"') > -1;
})());
assert("学生同样可打开我的班级（权限互斥已修复）", (function(){
  if(!loginStudent("ISAD-2026")) return false;
  if(!C.openPanel("isdClassPanel")) return false;
  return document.getElementById("isdClassBody").innerHTML.indexOf("仅教师身份可见") < 0 &&
    document.getElementById("isdClassBody").innerHTML.indexOf("你所在的班级") > -1;
})());
assert("教师粘贴 CSV 导入课程名单并同步 ClassFlow 名单", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  setField("isdRosterText", "序号,学号,姓名,专业\n1,2503408001,张三,信息资源管理\n2,2503408002,李四,图书馆学\n3,2503408011,周敏,档案学\n4,2503408005,孙七,数据科学");
  if(!C.importClassRoster()) return false;
  var ms = C._state().classes["ISAD-2026"].members || [];
  var roster = global.ClassFlow.getRoster();
  return ms.length >= 3 && roster.学生.some(function(s){ return String(s.学号) === "2503408011"; }) &&
    C._state().rosterSource === "teacher";
})());
assert("教师点击学生姓名可提前登记请假并更新出勤统计", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  if(!C.setAttendance("2503408002", "请假")) return false;
  return C._state().attendance["2503408002"].status === "请假" &&
    document.getElementById("isdClassBody").innerHTML.indexOf("免签到") > -1;
})());
assert("教师发布动态签到密码，学生登录即收到签到弹窗", (function(){
  if(!loginTeacher()) return false;
  if(!C.publishSignin()) return false;
  SIGN_CODE = C._state().signin["ISAD-2026"].code;
  if(!/^\d{4}$/.test(SIGN_CODE)) return false;
  if(!loginStudent("ISAD-2026")) return false;
  return document.getElementById("isdSignModal").hidden === false &&
    document.getElementById("isdSignMeta").textContent.indexOf("ISAD-2026") > -1;
})());
assert("学生输错签到密码弹窗内报错，输对密码完成签到", (function(){
  setField("isdSignInput", "0000");
  if(C.submitSignin() !== false ||
    document.getElementById("isdSignError").textContent.indexOf("密码不正确") < 0) return false;
  setField("isdSignInput", SIGN_CODE);
  var ok = C.submitSignin() === true;
  var rec = C._state().signin["ISAD-2026"].records["2503408001"];
  return ok && document.getElementById("isdSignModal").hidden === true && !!rec;
})());
assert("入仓补丁包含课堂签到记录且不含明文动态密码", (function(){
  var p = C.buildPatch();
  var txt = JSON.stringify(p);
  return p.课堂签到.length > 0 && txt.indexOf(SIGN_CODE) < 0 &&
    Object.keys(p.课堂签到[0].签到记录 || {}).length > 0;
})());

/* ===== v1.8 新增：教师导入名单为唯一准入依据 / 动态密码 + 同位置核验签到 ===== */
function loginNamed(name, sid, code){ return submitStudent(name, sid, code || "ISAD-2026"); }
assert("教师导入的名单覆盖本班成员，并标记为唯一准入依据", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  var st = C._state();
  var body = document.getElementById("isdClassBody").innerHTML;
  return st.rosterSource === "teacher" && !!st.rosterAt && st.roster.length === 4 &&
    st.classes["ISAD-2026"].members.length === 4 &&
    body.indexOf("已由教师导入") > -1 && body.indexOf("导入并覆盖本班名单") > -1;
})());
assert("名单外学生即使学号格式正确也被拒绝进入班级", (function(){
  C._state().identity = null;
  C.pickRole("student");
  setField("isdName", "王小予"); setField("isdSid", "2503408007"); setField("isdClassCode", "ISAD-2026");
  var rejected = C.submitIdentity() === false;
  var err = document.getElementById("isdAuthError").textContent;
  return rejected && err.indexOf("不在教师导入的课程名单中") > -1 && C._state().identity === null;
})());
assert("学号在名单中但姓名不一致同样核验失败", (function(){
  setField("isdName", "张三丰"); setField("isdSid", "2503408001");
  var rejected = C.submitIdentity() === false;
  var err = document.getElementById("isdAuthError").textContent;
  return rejected && err.indexOf("姓名与课程名单不一致") > -1;
})());
assert("签到任务记录位置核验参数、教师机锚点与学生实测距离", (function(){
  if(!loginTeacher()) return false;
  var t = C._state().signin["ISAD-2026"];
  var rec = t && t.records ? t.records["2503408001"] : null;
  C.openPanel("isdClassPanel");
  var body = document.getElementById("isdClassBody").innerHTML;
  return !!(t && t.locOn === true && t.radius === 80 && t.anchor &&
    Math.abs(t.anchor.lat - 30.2741) < 0.0002 && Math.abs(t.anchor.lng - 120.1551) < 0.0002 &&
    rec && rec.locOk === true && rec.distance === 0 && rec.method === "动态密码+同位置核验" &&
    body.indexOf("位置核验") > -1 && body.indexOf("教室锚点") > -1);
})());
assert("同位置核验：学生距教室超出半径时签到被拒绝", (function(){
  if(!loginNamed("周敏", "2503408011", "ISAD-2026")) return false;
  GEO.lat = 30.2791;   /* 向北约 556 米，超出 80 米半径 */
  if(!C.openSigninModal()) return false;
  setField("isdSignInput", SIGN_CODE);
  var res = C.submitSignin();
  var err = document.getElementById("isdSignError").textContent;
  var rec = C._state().signin["ISAD-2026"].records["2503408011"];
  return res === false && !rec && err.indexOf("位置核验未通过") > -1 &&
    document.getElementById("isdSignLocText").textContent.indexOf("超出") > -1;
})());
assert("同位置核验：学生在教室半径内可完成签到并记录距离", (function(){
  GEO.lat = 30.2742;   /* 距教师机约 11 米 */
  if(!loginNamed("孙七", "2503408005", "ISAD-2026")) return false;
  if(!C.openSigninModal()) return false;
  setField("isdSignInput", SIGN_CODE);
  var res = C.submitSignin();
  var rec = C._state().signin["ISAD-2026"].records["2503408005"];
  return res === true && !!rec && rec.locOk === true && rec.distance >= 8 && rec.distance <= 20 &&
    C._state().signin["ISAD-2026"].records["2503408011"] === undefined;
})());
assert("教师取消勾选同位置核验可降级为仅密码签到，远端学生也能签", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  var cb = document.getElementById("isdSignLocOn");
  cb.checked = false;
  if(!C.publishSignin()) return false;
  var t = C._state().signin["ISAD-2026"];
  var newCode = t.code;
  if(t.locOn !== false || t.anchor !== null || !/^\d{4}$/.test(newCode)) return false;
  GEO.lat = 30.2891;   /* 远端约 1.7 公里 */
  if(!loginNamed("周敏", "2503408011", "ISAD-2026")) return false;
  if(!C.openSigninModal()) return false;
  setField("isdSignInput", newCode);
  var res = C.submitSignin();
  var rec = C._state().signin["ISAD-2026"].records["2503408011"];
  return res === true && !!rec && rec.locOk === false && rec.method === "仅动态密码" &&
    document.getElementById("isdSignLocBox").hidden === true;
})());
assert("教师机定位失败时阻断位置核验签到发布并提示原因", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  var before = C._state().signin["ISAD-2026"].code;
  document.getElementById("isdSignLocOn").checked = true;
  GEO.mode = "fail";
  var res = C.publishSignin();
  GEO.mode = "ok";
  var err = document.getElementById("isdSignLocError").textContent;
  return res === false && err.indexOf("无法获取教师机位置") > -1 &&
    C._state().signin["ISAD-2026"].code === before;
})());
assert("入仓补丁含名单来源、位置核验参数与签到距离，且仍不含明文密码", (function(){
  var p = C.buildPatch();
  var sign = p.课堂签到[0] || {};
  var rec = (sign.签到记录 || {})["2503408001"] || {};
  return p.名单来源 === "教师导入" && !!p.名单导入时间 &&
    typeof sign.位置核验 === "string" && rec.locOk === true && rec.distance === 0 &&
    JSON.stringify(p).indexOf(SIGN_CODE) < 0;
})());

/* ===== v1.6 新增：状态分层 / 双端同步底座 / 弹幕署名 / 活跃度 / 现场发题 / 上课下课 ===== */
var L = global.ISADLive;
assert("实时联动模块已加载", !!L && typeof L.sendDanmaku === "function");
assert("共享数据不含身份、本端身份独立存储（双端座位桶隔离）", (function(){
  var shared = JSON.parse(localStorage.getItem("isad_classroom_shared_v16") || "{}");
  var local = JSON.parse(sessionStorage.getItem("isad_classroom_local_v16") || "{}");
  return !shared.identity && !!local.identity && !!shared.signin && !!shared.submissions;
})());
assert("学生弹幕带姓名与学号，教师端活跃度可见而学生端被拒绝", (function(){
  if(!loginStudent("ISAD-2026")) return false;
  if(!L.sendDanmaku("需求规格说明书我明白了💡", "#2F4F58")) return false;
  var rec = C._state().danmaku[0];
  if(!rec || rec.name !== "张三" || rec.sid !== "2503408001") return false;
  C.raiseHand();
  if(!loginTeacher()) return false;
  L.renderActivity(); L.renderDanmakuLog();
  var act = document.getElementById("isdActivityBody").innerHTML;
  var dm = document.getElementById("isdDmBody").innerHTML;
  if(act.indexOf("活跃分") < 0 || dm.indexOf("2503408001") < 0) return false;
  if(!loginStudent("ISAD-2026")) return false;
  return C.openPanel("isdActivityPanel") === false && C.openPanel("isdDmPanel") === false;
})());
assert("教师发布选择题，学生端弹窗点选并提交", (function(){
  if(!loginTeacher()) return false;
  setField("isdLiveType", "choice"); setField("isdLiveStem", "需求分析的核心产出？");
  setField("isdOpt_A", "需求规格说明书"); setField("isdOpt_B", "项目计划书");
  setField("isdOpt_C", "测试报告"); setField("isdOpt_D", "用户手册");
  setField("isdLiveAnswer", "1");
  if(!L.publishTask()) return false;
  if(!loginStudent("ISAD-2026")) return false;
  if(!L.openTaskModal() || document.getElementById("isdTaskModal").hidden !== false) return false;
  if(!L.submitTaskChoice(0)) return false;
  var a = C._state().taskAnswers[0];
  return a && a.sid === "2503408001" && a.choice === 0 && a.choiceLabel.indexOf("需求规格说明书") > -1;
})());
assert("教师发布简答题，学生粘贴文本提交", (function(){
  if(!loginTeacher()) return false;
  setField("isdLiveType", "short"); setField("isdLiveStem", "简述可行性四维度");
  if(!L.publishTask()) return false;
  if(!loginStudent("ISAD-2026")) return false;
  if(!L.openTaskModal()) return false;
  setField("isdTaskText", "技术、经济、操作、法律/隐私四维度。");
  return L.submitTaskShort() === true &&
    C._state().taskAnswers[0].text.indexOf("技术") > -1;
})());
assert("教师上课仅已签到学生收到提醒，下课自动归档考勤与活跃度", (function(){
  if(!loginTeacher()) return false;
  if(!L.startLesson()) return false;
  if(!loginStudent("ISAD-2026")) return false;
  if(!L.maybeShowLessonModal() || document.getElementById("isdLessonModal").hidden !== false) return false;
  /* 未签到的李四不应收到上课提醒 */
  if(!loginNamed("李四", "2503408002", "ISAD-2026")) return false;
  if(L.maybeShowLessonModal() !== false) return false;
  /* 李四发一条与张三完全相同的弹幕：同内容 2 人（全班 4 人 × 15% → 至少 2 人）达成共识，才计入活跃度 */
  if(!L.sendDanmaku("需求规格说明书我明白了💡", "#2F4F58")) return false;
  if(!loginTeacher()) return false;
  if(!L.endLesson()) return false;
  var arc = C._state().sessions[0];
  return !!(arc && arc.考勤明细.length > 0 && arc.活跃度明细.length > 0 &&
    arc.汇总.danmaku >= 2 && arc.汇总.hands >= 1 && arc.汇总.signin >= 1);
})());
assert("入仓补丁包含署名弹幕、随堂作答与每节课归档", (function(){
  var p = C.buildPatch();
  return !!(p.课堂弹幕.length > 0 && p.随堂作答.length > 0 && p.每节课归档.length > 0 && p.当前课堂);
})());

/* ===== v1.7 新增：AI / 教师双来源题库 / 点选题库发题 / 教师自填限时 ===== */
assert("AI 题库依教材知识索引生成并标注章节与来源", (function(){
  var ai = C.ensureAIBank(true);
  return !!(ai.length >= 9 && ai.every(function(q){
    return q.source === "ai" && q.chapter >= 1 && q.chapter <= 9 && q.stem &&
      (q.type === "choice" || q.type === "short");
  }));
})());
assert("教师上传题库解析标明题型与章节，趣味闯关可切换来源", (function(){
  var txt = "题型,章节,题干,选项,答案,解析\n" +
    "选择题,3,需求规格说明书的作用？,定义可验证需求;指导设计测试;替代教师点名,1,见第3章\n" +
    "简答题,5,简述模块化的价值,,高内聚低耦合;便于维护,见第5章";
  var r = C.parseBankText(txt);
  if(r.items.length !== 2 || r.errors.length) return false;
  if(!(r.items[0].type === "choice" && r.items[0].chapter === 3 && r.items[0].answer === 0)) return false;
  if(!(r.items[1].type === "short" && r.items[1].chapter === 5)) return false;
  C._state().questionBank.teacher = r.items;
  C.setQuizSource("teacher");
  return C.quizBank().length === 2;
})());
assert("教师点选题库指定题目，自填数字与分钟单位成为作答截止时间", (function(){
  if(!loginTeacher()) return false;
  setField("isdTaskLimitNum", "2"); setField("isdTaskLimitUnit", "min");
  var q = C._state().questionBank.teacher[0];
  if(!L.publishBankTask(q.id)) return false;
  var t = C._state().liveTask;
  return !!(t && t.source === "teacher" && t.chapter === 3 && t.limitSec === 120 &&
    t.deadline - Date.parse(t.startedAt) >= 119000);
})());
assert("作答超时后自动截止且拒绝提交", (function(){
  if(!loginStudent("ISAD-2026")) return false;
  C._state().liveTask.deadline = Date.now() - 5000;
  L.openTaskModal();
  return C._state().liveTask.status === "expired" && L.submitTaskChoice(0) === false;
})());

/* ===== v2.0 新增：弹幕速度与 500 并发 / 共识活跃度 / 设备绑定 / 签到窗口 / 补签 / 签退 / 出勤总览 ===== */
var CF = global.ClassFlow;
assert("弹幕速度可调（0.5×–3.0×）并持久化记忆", (function(){
  CF.openDanmaku();
  var s1 = CF.setDanmakuSpeed(2.4) && CF.getDanmakuSpeed() === 2.4 &&
    localStorage.getItem("isad_classflow_dm_speed_v1") === "2.4";
  var s2 = CF.setDanmakuSpeed(99) && CF.getDanmakuSpeed() === 3;
  var s3 = CF.setDanmakuSpeed(0.1) && CF.getDanmakuSpeed() === 0.5;
  CF.setDanmakuSpeed(1.8);
  return s1 && s2 && s3 &&
    document.getElementById("cfDmSpeedText").textContent.indexOf("1.8×") === 0;
})());
assert("弹幕支持同一时间快速飞过 500 条（上限 500 并发 + 超量排队/限流）", (function(){
  CF.clearDanmaku();
  var pushed = CF.burstDanmaku(500, "压测弹幕");
  var st = CF.getDanmakuStats();
  var pushed2 = CF.burstDanmaku(20, "超量弹幕");
  var st2 = CF.getDanmakuStats();
  var okBurst = pushed === 500 && st.maxActive === 500 && st.active <= 500 &&
    (st.mode === "dom" ? (st.peak === 500 && st.active === 500 && st2.dropped === 20 && pushed2 === 0)
                       : (st.queued === 500 && st2.queued >= 520 && pushed2 === 20));
  CF.clearDanmaku();
  return okBurst;
})());
assert("弹幕活跃度只计“同内容达全班 15% 同学发送”的共识弹幕，未达共识不计分", (function(){
  if(!loginNamed("张三", "2503408001", "ISAD-2026")) return false;
  L.sendDanmaku("这是一条只有我一个人发的弹幕", "#2F4F58");
  if(!loginNamed("李四", "2503408002", "ISAD-2026")) return false;
  L.sendDanmaku("RAG 先检索再生成", "#2F4F58");
  if(!loginNamed("周敏", "2503408011", "ISAD-2026")) return false;
  L.sendDanmaku("RAG 先检索再生成", "#2F4F58");
  var cons = L.dmConsensus(null);
  var g1 = cons.groups[L.dmNorm("这是一条只有我一个人发的弹幕")];
  var g2 = cons.groups[L.dmNorm("RAG 先检索再生成")];
  var aZhang = L.activityOf("2503408001", null);
  var aLi = L.activityOf("2503408002", null);
  if(!loginTeacher()) return false;
  L.renderActivity(); L.renderDanmakuLog();
  var act = document.getElementById("isdActivityBody").innerHTML;
  var log = document.getElementById("isdDmBody").innerHTML;
  return cons.threshold === 2 && cons.classSize === 4 && (g1 && g1.ok === false) &&
    (g2 && g2.ok === true && g2.count === 2) && aZhang.danmakuInvalid >= 1 && aZhang.danmaku >= 1 &&
    aLi.danmaku >= 1 && act.indexOf("15%") > -1 && act.indexOf("共识") > -1 &&
    log.indexOf("未达共识") > -1 && log.indexOf("计入活跃度") > -1;
})());
assert("一台设备只能绑定一个学生账号：拦截其他账号并可填写原因申请换绑", (function(){
  var st = C._state();
  if(!loginNamed("张三", "2503408001", "ISAD-2026")) return false;
  var bind = C.deviceBinding();
  if(!bind || bind.sid !== "2503408001") return false;
  st.identity = null; C.pickRole("student");
  setField("isdName", "周敏"); setField("isdSid", "2503408011"); setField("isdClassCode", "ISAD-2026");
  var blocked = C.submitIdentity() === false;
  var err = document.getElementById("isdAuthError").textContent;
  /* 未填原因不能提交申请 */
  setField("isdDeviceReason", "");
  var noReason = C.requestDeviceChange() === null;
  var pending0 = C.pendingDeviceRequests().filter(function(r){ return r.deviceId === C.deviceId(); }).length;
  /* 填写原因后提交申请；教师未同意前仍被拦截、绑定不变 */
  setField("isdDeviceReason", "原账号是同学误登，现换回本人账号");
  var req = C.requestDeviceChange();
  if(!req || req.status !== "pending" || req.reason.indexOf("同学误登") < 0) return false;
  st.identity = null; C.pickRole("student");
  setField("isdName", "周敏"); setField("isdSid", "2503408011"); setField("isdClassCode", "ISAD-2026");
  var stillBlocked = C.submitIdentity() === false;
  var stillSame = C.deviceBinding().sid === "2503408001";
  /* 未以教师身份不能审批 */
  st.identity = null;
  var studentCannot = C.approveDeviceChange(req.id) === false;
  if(!loginTeacher()) return false;
  C.openPanel("isdClassPanel");
  var panelShows = document.getElementById("isdClassBody").innerHTML.indexOf("设备绑定与更换申请") > -1;
  var approved = C.approveDeviceChange(req.id);
  return blocked && err.indexOf("已绑定") > -1 && noReason && pending0 === 0 &&
    stillBlocked && stillSame && studentCannot && panelShows && approved &&
    C.deviceBinding().sid === "2503408011";
})());
assert("教师拒绝设备更换申请后原绑定保持不变", (function(){
  var st = C._state();
  st.identity = null; C.pickRole("student");
  setField("isdName", "孙七"); setField("isdSid", "2503408005"); setField("isdClassCode", "ISAD-2026");
  if(C.submitIdentity() !== false) return false;
  setField("isdDeviceReason", "测试：想换成孙七账号");
  var req = C.requestDeviceChange();
  if(!req) return false;
  if(!loginTeacher()) return false;
  var rejected = C.rejectDeviceChange(req.id);
  var rec = C._state().deviceRequests.filter(function(r){ return r.id === req.id; })[0];
  return rejected && rec && rec.status === "rejected" && C.deviceBinding().sid === "2503408011" &&
    C.pendingDeviceRequests().length === 0;
})());
assert("签到窗口默认 10 分钟、教师可自设，超时后拒绝签到并提示线下找老师补签", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  setField("isdSignDuration", "3");
  if(!C.publishSignin()) return false;
  var t = C._state().signin["ISAD-2026"];
  var okSet = t.durationMin === 3 && (t.expiresAt - t.issuedAtMs) === 180000;
  setField("isdSignDuration", "10");
  if(!C.publishSignin()) return false;
  t = C._state().signin["ISAD-2026"];
  var okDefault = t.durationMin === 10 && (t.expiresAt - t.issuedAtMs) === 600000;
  var body = document.getElementById("isdClassBody").innerHTML;
  /* 清理孙七的旧签到记录，模拟“这次没签上” */
  delete C._state().signin["ISAD-2026"].records["2503408005"];
  C._save();
  if(!loginNamed("孙七", "2503408005", "ISAD-2026")) return false;
  if(!C.openSigninModal()) return false;
  var winTxt = document.getElementById("isdSignWindow").textContent;
  C._state().signin["ISAD-2026"].expiresAt = Date.now() - 1000;   /* 模拟窗口已过 */
  setField("isdSignInput", C._state().signin["ISAD-2026"].code);
  var res = C.submitSignin();
  var rec = C._state().signin["ISAD-2026"].records["2503408005"];
  var toastTxt = document.getElementById("isdToast").textContent;
  return okSet && okDefault && body.indexOf("签到窗口") > -1 && winTxt.indexOf("10 分钟") > -1 &&
    res === false && !rec && toastTxt.indexOf("签到窗口已关闭") > -1 &&
    document.getElementById("isdSignModal").hidden === true;
})());
assert("未签上的同学由教师线下补签修改出勤，并计入出勤总览", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  var before = C.attendanceSummary(C._state().classes["ISAD-2026"]);
  var ok = C.manualSignin("2503408005");
  var rec = C._state().signin["ISAD-2026"].records["2503408005"];
  var after = C.attendanceSummary(C._state().classes["ISAD-2026"]);
  var body = document.getElementById("isdClassBody").innerHTML;
  return ok && rec && rec.manual === true && rec.method === "教师线下补签" &&
    after.manual === before.manual + 1 && after.signed === before.signed + 1 &&
    body.indexOf("出勤总览") > -1 && body.indexOf("（补签 " + after.manual + "）") > -1;
})());
assert("签退只做同位置核验、不需要动态密码，签退时长可自由设置", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  setField("isdOutDuration", "7"); setField("isdOutRadius", "80");
  if(!C.publishSignout()) return false;
  var o = C._state().signout["ISAD-2026"];
  var okSet = !!(o && o.active && o.durationMin === 7 && (o.expiresAt - o.startAtMs) === 420000 &&
    o.anchor && o.method.indexOf("免密码") > -1);
  if(!okSet) return false;
  if(!loginNamed("张三", "2503408001", "ISAD-2026")) return false;
  var anc = C._state().signout["ISAD-2026"].anchor;
  GEO.lat = anc.lat + 0.015; GEO.lng = anc.lng;   /* 远离教室约 1.7 公里 */
  var far = C.submitSignout();
  var recFar = C._state().signout["ISAD-2026"].records["2503408001"];
  GEO.lat = anc.lat + 0.0001;                     /* 回到教室约 11 米，仅点击签退即可 */
  var near = C.submitSignout();
  var rec = C._state().signout["ISAD-2026"].records["2503408001"];
  return far === false && !recFar && near === true && !!rec && rec.locOk === true &&
    rec.method === "同位置签退（免密码）" && rec.distance >= 8 && rec.distance <= 20 &&
    document.getElementById("isdClassBody").innerHTML.indexOf("签退成功") > -1;
})());
assert("教师端一屏出勤总览实时统计签到/补签/签退/完整出勤/请假", (function(){
  if(!loginTeacher() || !C.openPanel("isdClassPanel")) return false;
  var sum = C.attendanceSummary(C._state().classes["ISAD-2026"]);
  var body = document.getElementById("isdClassBody").innerHTML;
  return sum.total === 4 && sum.manual >= 1 && sum.signedOut >= 1 && sum.full >= 1 &&
    sum.leave >= 1 && sum.signoutPublished === true &&
    body.indexOf("出勤总览") > -1 && body.indexOf("完整出勤") > -1 &&
    body.indexOf("教师线下补签") > -1 && body.indexOf("已签退") > -1 &&
    body.indexOf("未签退") > -1 && body.indexOf("设备绑定与更换申请") > -1;
})());
assert("教师结束签退后窗口关闭，但后台出勤统计完整保留", (function(){
  if(!loginTeacher()) return false;
  if(!C.closeSignout()) return false;
  var o = C._state().signout["ISAD-2026"];
  var sum = C.attendanceSummary(C._state().classes["ISAD-2026"]);
  return o.active === false && sum.signedOut >= 1 && sum.manual >= 1 && sum.full >= 1;
})());
assert("入仓补丁包含签退、出勤总览、设备绑定与更换申请、弹幕共识口径", (function(){
  if(!loginTeacher()) return false;
  var p = C.buildPatch();
  var signoutOk = p.课堂签退.length > 0 && p.课堂签退[0].签退记录["2503408001"] &&
    p.课堂签退[0].核验方式.indexOf("同位置核验") > -1 && p.课堂签退[0].核验方式.indexOf("免动态密码") > -1 &&
    p.课堂签退[0].窗口分钟 === 7;
  var att = p.出勤总览 && p.出勤总览["已签退"] >= 1 && p.出勤总览["线下补签"] >= 1;
  var dev = p.设备绑定.length >= 1 && p.设备更换申请.length >= 2;
  var fields = JSON.stringify(p.字段口径);
  return !!(signoutOk && att && dev && fields.indexOf("签退") > -1 &&
    fields.indexOf("设备绑定") > -1 && fields.indexOf("15%") > -1);
})());

/* 验证 mock 云端数据库链路 */
if (global.WorkBuddyCloud && global.WorkBuddyCloud.createWorkBuddyCloud){
  var client = global.WorkBuddyCloud.createWorkBuddyCloud({});
  console.log("  mock client database 接口:", !!(client.database && client.database.from) ? "OK" : "FAIL");
}
console.log("==== 演示页可运行性:", ok ? "全部通过" : "存在失败", "====");
process.exit(ok ? 0 : 1);
