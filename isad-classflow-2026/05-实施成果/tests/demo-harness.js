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
  this.classList = { add:function(){}, remove:function(){}, toggle:function(){}, contains:function(){return false;} };
  this.innerHTML = ""; this.textContent = ""; this.value = ""; this.hidden = false;
}
El.prototype.appendChild = function(c){ this.children.push(c); return c; };
El.prototype.setAttribute = function(k,v){ this.attrs[k] = v; return this; };
El.prototype.getAttribute = function(k){ return this.attrs[k] || null; };
El.prototype.addEventListener = function(t,f){ (listeners[t] = listeners[t] || []).push(f); };
El.prototype.querySelector = function(){ return null; };
El.prototype.querySelectorAll = function(){ return []; };
El.prototype.scrollIntoView = function(){};
El.prototype.closest = function(){ return null; };
El.prototype.focus = function(){};
El.prototype.remove = function(){};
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
global.navigator = { userAgent: "node" };
global.location = { hash: "", href: "file:///demo" };
if (typeof global.TextEncoder === "undefined") global.TextEncoder = require("util").TextEncoder;
global.fetch = function(){ return Promise.reject(new Error("offline")); };
global.setInterval = global.setInterval || function(){ return 0; };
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
assert("错误教师口令被拒绝", (function(){
  document.getElementById("isdSid").value = "T0001";
  document.getElementById("isdCode").value = "wrong";
  return global.ISADClassroom.submitIdentity() === false;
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
assert("教师工号+口令核验通过", (function(){
  var st = global.ISADClassroom._state();
  st.identity = null;
  global.ISADClassroom.pickRole("teacher");
  document.getElementById("isdName").value = "演示教师";
  document.getElementById("isdSid").value = "T0001";
  document.getElementById("isdCode").value = "isad-teacher-2026";
  return global.ISADClassroom.submitIdentity() === true &&
    global.ISADClassroom._state().identity.role === "teacher";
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

/* 验证 mock 云端数据库链路 */
if (global.WorkBuddyCloud && global.WorkBuddyCloud.createWorkBuddyCloud){
  var client = global.WorkBuddyCloud.createWorkBuddyCloud({});
  console.log("  mock client database 接口:", !!(client.database && client.database.from) ? "OK" : "FAIL");
}
console.log("==== 演示页可运行性:", ok ? "全部通过" : "存在失败", "====");
process.exit(ok ? 0 : 1);
