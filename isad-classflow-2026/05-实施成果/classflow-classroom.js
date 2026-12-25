/* ===========================================================
   ClassFlow v1.7 · 学生中心课堂增强层
   班级码 / 身份可信核验 / 常驻 AI 助学 / 教材壳内章节
   举手 / 高能提问 / 双来源题库 / 随堂闯关 / 考勤 / 公告弹窗 / 作业与文件登记
   弹幕颜色与 emoji 入口 / 过程化数据入仓
   v1.7 状态分层：课堂公共数据存 localStorage + BroadcastChannel（双端实时同步）；
   身份与本地偏好按「座位桶」隔离（同源 iframe 实测共享 sessionStorage，
   因此双端联调时以 URL 座位参数为准并按 seat 分桶，绝不跨端覆盖身份）
   依赖：window.ClassFlow、window.ISAD_KNOWLEDGE_INDEX、window.ISAD_CHAPTERS、window.ISAD_PAGES
   边界：全部为本地演示态；文件上传仅做浏览器本地登记与缓存，不连接生产云端或服务端鉴权
   =========================================================== */
(function(){
  "use strict";

  var KEY = "isad_classroom_v14";
  var SHARED_KEY = "isad_classroom_shared_v16";
  var LOCAL_KEY  = "isad_classroom_local_v16";
  var LEGACY_KEY = "isad_classroom_v14";
  var MIGRATED_KEY = "isad_classroom_migrated_v17";
  var CHANNEL    = "isad-classflow-v16";
  var SHARED_FIELDS = ["version","classes","roster","rosterSource","rosterAt","attendance","hands","questions",
    "notices","assignments","submissions","readNotices","signin","signout","danmaku",
    "lesson","liveTask","taskAnswers","sessions","questionBank","patchCount",
    "deviceBindings","deviceRequests"];
  var SESSION_FIELDS = ["identity","draftRole","draftCode","classCode","quiz","quizSource","chapter"];
  var ROSTER_KEY = "isad_classflow_roster_v1";
  var DEVICE_KEY = "isad_device_id_v20";
  var SIGNIN_DEFAULT_MIN = 10;      /* 签到窗口默认 10 分钟，教师可自由设置 1–180 分钟 */
  var SIGNOUT_DEFAULT_MIN = 10;     /* 签退窗口默认 10 分钟，教师可自由设置 1–180 分钟 */
  var SIGN_MIN_MIN = 1, SIGN_MAX_MIN = 180;
  var COURSE = "信息系统分析与设计";
  var CLASS_NAME = "信息资源管理专业 2024 级 1 班";
  var DEMO_CLASS_CODE = "ISAD-2026";
  var TEACHER_CODE = "isad-teacher-2026";

  /* 座位参数：双端联调台用 URL 指定身份。Chrome 中同源 iframe 与父页面共享同一份
     sessionStorage，所以身份必须按 seat 分桶，且同步共享数据时绝不覆盖本端身份。 */
  function parseSeat(){
    try {
      var q = new URLSearchParams((window.location && window.location.search) || "");
      var seat = q.get("cfSeat");
      if(seat === "teacher") return { seat:"teacher", key:"teacher", sid:"T0001", cls:DEMO_CLASS_CODE };
      if(seat === "student"){
        var sid = q.get("cfSid") || "2503408007";
        return { seat:"student", key:"student-" + sid, sid:sid,
          cls:(q.get("cfClass") || DEMO_CLASS_CODE).toUpperCase() };
      }
    } catch(e){}
    return null;
  }
  var SEAT_INFO = parseSeat();
  var SEAT_KEY = SEAT_INFO ? SEAT_INFO.key : "";
  function localKey(){ return SEAT_KEY ? LOCAL_KEY + "::" + SEAT_KEY : LOCAL_KEY; }

  /* ---------- 设备绑定：一台设备只能绑定一个学生账号 ----------
     设备标识存 localStorage（同一浏览器/设备共享，跨标签页稳定），绑定关系存共享课堂数据。
     换绑必须由学生填写原因提交申请，教师同意后才更新绑定；教师身份不占用学生绑定名额。 */
  var DEVICE_CACHE = "";
  var pendingDraft = null;   /* 被拦截的登录意图 { sid, name, classCode }，用于提交更换申请 */
  function deviceId(){
    if(DEVICE_CACHE) return DEVICE_CACHE;
    var v = safeGet(localStorage, DEVICE_KEY);
    if(!v || !/^DEV-[A-Z0-9]{6,}$/.test(v)){
      v = "DEV-" + Math.random().toString(36).slice(2, 8).toUpperCase();
      while(v.length < 10) v += "0";
      safeSet(localStorage, DEVICE_KEY, v);
    }
    DEVICE_CACHE = v;
    return v;
  }
  function deviceBinding(){ return (state.deviceBindings || {})[deviceId()] || null; }
  function deviceBlocking(sid){
    var b = deviceBinding();
    return (b && String(b.sid) !== String(sid)) ? b : null;
  }
  function bindDevice(sid, name, cc){
    if(!state.deviceBindings) state.deviceBindings = {};
    var d = deviceId(), cur = state.deviceBindings[d];
    if(cur && String(cur.sid) !== String(sid)) return false;   /* 不允许静默换绑 */
    if(!cur){
      state.deviceBindings[d] = { deviceId:d, sid:String(sid), name:name, classCode:cc || "", boundAt:now() };
    } else if(cc && cur.classCode !== cc){
      cur.classCode = cc;
    }
    return true;
  }
  function showDeviceReqBox(on, metaText){
    var box = el("isdDeviceReqBox");
    if(box) hidden(box, !on);
    var meta = el("isdDeviceReqMeta");
    if(meta && metaText) meta.innerHTML = metaText;
    var stateEl = el("isdDeviceReqState");
    if(stateEl && on){
      var pending = pendingDeviceRequests().filter(function(r){ return r.deviceId === deviceId(); })[0];
      stateEl.textContent = pending
        ? ("已提交申请（" + (pending.time || "").slice(11,19) + "），等待教师同意：申请更换为 " +
           pending.toName + "（" + pending.toSid + "），原因：" + pending.reason)
        : "";
    }
  }
  function pendingDeviceRequests(){
    return (state.deviceRequests || []).filter(function(r){ return r && r.status === "pending"; });
  }
  function renderDeviceReqBox(){
    var cur = deviceBinding();
    if(!cur || !pendingDraft || String(pendingDraft.sid) === String(cur.sid)){
      showDeviceReqBox(false, "");
      return;
    }
    showDeviceReqBox(true,
      '当前设备已绑定：<b>' + esc(cur.name) + '（' + esc(cur.sid) + '）</b>　→　申请更换为：<b>' +
      esc(pendingDraft.name) + '（' + esc(pendingDraft.sid) + '）</b>');
  }
  /* 学生提交更换绑定申请（必须有原因）；toSid 必须是课程名单内的学生 */
  function createDeviceRequest(sid, name, cc, reason){
    reason = String(reason == null ? "" : reason).trim();
    if(reason.length < 4){ toast("请填写更换原因（至少 4 个字），说明为什么要更换绑定账号", "warn"); return null; }
    var cur = deviceBinding();
    if(!cur){ toast("当前设备尚未绑定账号，无需申请更换", "warn"); return null; }
    if(String(cur.sid) === String(sid)){ toast("当前设备已绑定该账号，无需更换", "warn"); return null; }
    if(!state.deviceRequests) state.deviceRequests = [];
    var exist = state.deviceRequests.filter(function(r){
      return r.status === "pending" && r.deviceId === deviceId();
    })[0];
    if(exist){
      if(String(exist.toSid) === String(sid)) return exist;
      exist.status = "superseded"; exist.decidedAt = now(); exist.note = "被同一设备的新申请替代";
    }
    var req = { id:uid("dr"), deviceId:deviceId(), fromSid:String(cur.sid), fromName:cur.name,
      toSid:String(sid), toName:String(name), classCode:cc || DEMO_CLASS_CODE,
      reason:reason.slice(0, 200), time:now(), status:"pending" };
    state.deviceRequests.unshift(req);
    if(state.deviceRequests.length > 80) state.deviceRequests.length = 80;
    save(); refreshAll();
    return req;
  }
  function requestDeviceChange(reason){
    if(typeof reason !== "string") reason = val("isdDeviceReason");
    if(!pendingDraft || !pendingDraft.sid){
      toast("请先用要更换的学号与姓名点击核验，系统确认本设备已绑定其他账号后再提交申请", "warn");
      return null;
    }
    var req = createDeviceRequest(pendingDraft.sid, pendingDraft.name, pendingDraft.classCode, reason);
    if(req){
      toast("更换绑定申请已提交，等待教师同意");
      pendingDraft = null;
      renderAuth();
    }
    return req;
  }
  function requestDeviceChangeFor(sid, name, cc, reason){
    return createDeviceRequest(sid, name, cc, reason);
  }
  function approveDeviceChange(reqId){
    if(!requireRole("teacher", "审批设备更换申请")) return false;
    var list = state.deviceRequests || [], req = null, i;
    for(i = 0; i < list.length; i++){ if(list[i].id === reqId){ req = list[i]; break; } }
    if(!req || req.status !== "pending"){ toast("该申请不存在或已处理", "warn"); return false; }
    if(!state.deviceBindings) state.deviceBindings = {};
    var cur = state.deviceBindings[req.deviceId];
    if(cur && String(cur.sid) !== String(req.fromSid)){
      req.status = "invalid"; req.decidedAt = now(); req.note = "设备绑定已变化，申请失效";
      save(); refreshAll();
      toast("申请已失效：该设备当前绑定账号与申请时不一致", "warn"); return false;
    }
    state.deviceBindings[req.deviceId] = { deviceId:req.deviceId, sid:req.toSid, name:req.toName,
      classCode:req.classCode || (cur && cur.classCode) || "", boundAt:now(),
      approvedBy:(state.identity && state.identity.name) || "教师", approvedAt:now(),
      fromSid:req.fromSid, fromName:req.fromName, reason:req.reason };
    req.status = "approved"; req.decidedAt = now();
    req.decidedBy = (state.identity && state.identity.name) || "教师";
    /* 若本端当前正以旧账号在线（同一设备），立即下线 */
    if(state.identity && state.identity.role === "student" && String(state.identity.sid) === String(req.fromSid)){
      state.identity = null; state.draftRole = "student"; state.draftCode = "";
    }
    save(); refreshAll();
    if(window.ISADLive) window.ISADLive.onExternalSync();
    toast("已同意更换：本设备绑定账号由 " + req.fromName + " 更换为 " + req.toName + "（" + req.toSid + "），请用新账号重新登录");
    return true;
  }
  function rejectDeviceChange(reqId){
    if(!requireRole("teacher", "审批设备更换申请")) return false;
    var list = state.deviceRequests || [], req = null, i;
    for(i = 0; i < list.length; i++){ if(list[i].id === reqId){ req = list[i]; break; } }
    if(!req || req.status !== "pending"){ toast("该申请不存在或已处理", "warn"); return false; }
    req.status = "rejected"; req.decidedAt = now();
    req.decidedBy = (state.identity && state.identity.name) || "教师";
    save(); refreshAll();
    toast("已拒绝 " + req.toName + " 的更换绑定申请，本设备原绑定账号保持不变");
    return true;
  }

  /* 演示名单：学生身份必须经学号 + 实名 + 班级码三重核验；教师身份必须工号 + 口令 */
  var DEMO_STUDENTS = [
    { sid:"2503408007", name:"王小予", major:"信息资源管理" },
    { sid:"2503408001", name:"张三", major:"信息资源管理" },
    { sid:"2503408002", name:"李四", major:"未填写" },
    { sid:"2503408005", name:"孙七", major:"数据科学" },
    { sid:"2503408006", name:"钱八", major:"信息资源管理" },
    { sid:"2503408011", name:"周敏", major:"图书馆学" },
    { sid:"2503408012", name:"吴桐", major:"档案学" }
  ];

  /* 允许的作业文件类型：Word / PDF / PPT / 音频 / 视频 / 文本 / 代码 / 图片 / 压缩包 */
  var ALLOW_EXT = ("doc docx pdf ppt pptx pps ppsx mp3 wav m4a aac ogg flac mp4 mov webm avi mkv " +
    "txt md markdown csv json xml py js ts jsx tsx java c cpp cc h hpp cs go rs php rb sql sh bat html css scss " +
    "png jpg jpeg gif webp bmp svg zip rar 7z").split(" ");
  var KIND_MAP = {
    word:"doc docx", pdf:"pdf", ppt:"ppt pptx pps ppsx", audio:"mp3 wav m4a aac ogg flac",
    video:"mp4 mov webm avi mkv", text:"txt md markdown csv", code:"json xml py js ts jsx tsx java c cpp cc h hpp cs go rs php rb sql sh bat html css scss",
    image:"png jpg jpeg gif webp bmp svg", archive:"zip rar 7z"
  };
  var KIND_LABEL = { word:"Word", pdf:"PDF", ppt:"PPT", audio:"音频", video:"视频",
    text:"文本", code:"代码", image:"图片", archive:"压缩包", other:"文件" };
  var MAX_INLINE = 180 * 1024;   /* ≤180KB 的文件保存 dataUrl，支持本地下载预览 */
  var MAX_TEXT_PREVIEW = 60 * 1024;
  var TEXT_EXT = ("txt md markdown csv json xml py js ts jsx tsx java c cpp cc h hpp cs go rs php rb sql sh bat html css scss").split(" ");

  var QUIZ = [
    { stem:"需求分析阶段的核心产出是什么？", options:["需求规格说明书","项目计划书","测试报告","用户手册"], answer:0,
      exp:"需求规格说明书把模糊期望转成可验证规格，是后续设计与测试的共同输入。" },
    { stem:"下面哪一项不属于可行性分析的四个常规维度？", options:["技术可行性","经济可行性","操作可行性","审美可行性"], answer:3,
      exp:"教材采用技术、经济、操作、法律/隐私四维度；审美不是独立的常规可行性维度。" },
    { stem:"RAG（检索增强生成）的核心思路是？", options:["先检索相关知识，再让模型基于证据生成","只靠模型参数记忆回答","把全部知识写进一句提示词","关闭检索以提高速度"], answer:0,
      exp:"RAG 先从知识库取回相关片段，再让模型基于证据生成，能降低幻觉并便于溯源。" },
    { stem:"“需求 ID → 测试用例”追踪矩阵主要解决什么问题？", options:["让界面更好看","证明每条需求都被后续设计/测试覆盖","减少代码行数","替代教师点名"], answer:1,
      exp:"RTM 把需求、设计、测试串成可审计的证据链，是过程化考核的关键材料。" }
  ];

  var HOT_WORDS = ["什么是智能体","需求规格说明书","RAG 原理","可行性四维度","RTM"];
  var PUBLIC_PANELS = { isdAIPanel:1, isdMapPanel:1, isdQuizPanel:1 };
  var TEACHER_PANELS = { isdAttPanel:1, isdHandPanel:1, isdQWallPanel:1, isdPatchPanel:1,
    isdClassPanel:1, isdNoticePanel:1, isdAssignPanel:1, isdSubPanel:1 };
  var STUDENT_PANELS = { isdAskPanel:1, isdClassPanel:1, isdNoticeStuPanel:1, isdAssignStuPanel:1 };

  function now(){
    try { return new Date().toISOString(); } catch(e){ return ""; }
  }
  function uid(prefix){ return (prefix || "id") + Date.now() + Math.floor(Math.random() * 10000); }
  function esc(s){
    return String(s == null ? "" : s)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  }
  function sizeText(n){
    n = Number(n) || 0;
    if(n < 1024) return n + " B";
    if(n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(2) + " MB";
  }
  function kindOf(ext){
    for(var k in KIND_MAP){
      if((" " + KIND_MAP[k] + " ").indexOf(" " + ext + " ") > -1) return k;
    }
    return "other";
  }
  function fresh(){
    return {
      version:"2.0", identity:null, draftRole:"student", draftCode:"", classCode:DEMO_CLASS_CODE,
      classes: makeDefaultClasses(), roster:[], rosterSource:"none", rosterAt:"",
      attendance:{}, hands:[], questions:[],
      notices:[], assignments:[], submissions:[], readNotices:[], signin:{}, signout:{},
      danmaku:[], lesson:null, liveTask:null, taskAnswers:[], sessions:[],
      questionBank:{ ai:[], teacher:[] },
      deviceBindings:{}, deviceRequests:[],
      quiz:{ idx:0, picked:null, correct:0, answered:0 }, quizSource:"ai", patchCount:0, chapter:0
    };
  }
  function makeDefaultClasses(){
    var c = {};
    c[DEMO_CLASS_CODE] = {
      code:DEMO_CLASS_CODE, teacherSid:"T0001", teacherName:"演示教师",
      course:COURSE, className:CLASS_NAME, createdAt:now(), members:[]
    };
    return c;
  }
  function safeGet(storage, k){ try { return storage ? storage.getItem(k) : null; } catch(e){ return null; } }
  function safeSet(storage, k, v){ try { if(!storage) return false; storage.setItem(k, String(v)); return true; } catch(e){ return false; } }
  function readShared(){
    var raw = safeGet(localStorage, SHARED_KEY), d = null;
    try { d = raw ? JSON.parse(raw) : null; } catch(e){ d = null; }
    if(!d || typeof d !== "object"){
      var old = safeGet(localStorage, LEGACY_KEY);
      try { if(old) d = JSON.parse(old); } catch(e){}
    }
    var base = fresh();
    if(!d || typeof d !== "object") return base;
    SHARED_FIELDS.forEach(function(k){ if(d[k] === undefined) d[k] = base[k]; });
    /* 旧数据迁移：已有名单但无来源字段的，视为教师导入名单 */
    if(d.rosterSource === "none" && d.roster && d.roster.length) d.rosterSource = "teacher";
    if(!d.classes || !Object.keys(d.classes).length) d.classes = makeDefaultClasses();
    return d;
  }
  function readLocal(){
    var raw = safeGet(sessionStorage, localKey()), d = null;
    try { d = raw ? JSON.parse(raw) : null; } catch(e){ d = null; }
    /* 仅普通单页做一次旧 v14 身份迁移；双端座位模式绝不读取全局旧身份 */
    if(!d && !SEAT_INFO && !safeGet(localStorage, MIGRATED_KEY)){
      var old = safeGet(localStorage, LEGACY_KEY);
      if(old){ try { var o = JSON.parse(old); d = {}; SESSION_FIELDS.forEach(function(k){ d[k] = o[k]; }); } catch(e){} }
      safeSet(localStorage, MIGRATED_KEY, "1");
    }
    var base = fresh();
    if(!d || typeof d !== "object") return base;
    SESSION_FIELDS.forEach(function(k){ if(d[k] === undefined) d[k] = base[k]; });
    return d;
  }
  function load(){
    var s = readShared(), l = readLocal(), out = {};
    SHARED_FIELDS.forEach(function(k){ out[k] = s[k]; });
    SESSION_FIELDS.forEach(function(k){ out[k] = l[k]; });
    return out;
  }
  var state = load();
  var bc = null;
  try { if(typeof BroadcastChannel === "function") bc = new BroadcastChannel(CHANNEL); } catch(e){}
  function broadcast(){
    if(!bc) return;
    try { bc.postMessage({ type:"sync", seat:uid("seat"), at:now() }); } catch(e){}
  }
  function save(){
    var shared = {}, local = {};
    SHARED_FIELDS.forEach(function(k){ shared[k] = state[k]; });
    SESSION_FIELDS.forEach(function(k){ local[k] = state[k]; });
    var ok1 = safeSet(localStorage, SHARED_KEY, JSON.stringify(shared));
    var ok2 = safeSet(sessionStorage, localKey(), JSON.stringify(local));
    broadcast();
    return ok1 && ok2;
  }
  function reloadShared(){
    var s = readShared();
    SHARED_FIELDS.forEach(function(k){ state[k] = s[k]; });
    /* 关键修复：身份与本地偏好绝不随共享广播被别端覆盖 */
    if(SEAT_INFO) applySeatIdentity(SEAT_INFO);
    /* 教师更新课程名单后，已被移出名单的学生端同步失效 */
    if(role() === "student" && rosterLocked() && !rosterMatch(state.identity.sid, state.identity.name)){
      state.identity = null; state.draftRole = "student";
      save(); refreshAll();
      authError("你已不在本班课程名单中，请联系授课教师");
      return true;
    }
    /* 教师同意设备换绑后，仍以旧账号在线于本设备的会话立即失效 */
    if(role() === "student"){
      var db = deviceBinding();
      if(db && String(db.sid) !== String(state.identity.sid)){
        var newName = db.name, newSid = db.sid;
        state.identity = null; state.draftRole = "student"; state.draftCode = "";
        save(); refreshAll();
        authError("本设备绑定账号已由教师更换为 " + newName + "（" + newSid + "），请用新账号重新登录");
        return true;
      }
    }
    if(window.ISADLive) window.ISADLive.onExternalSync();
    refreshAll();
    /* 教师发布公告或动态签到密码时，本班学生端实时弹窗 */
    if(role() === "student" && !maybeShowNoticeModal()) maybeShowSigninModal();
    return true;
  }
  function resetDemo(){
    try { localStorage.removeItem(SHARED_KEY); localStorage.removeItem(LEGACY_KEY);
      sessionStorage.removeItem(localKey()); sessionStorage.removeItem(LOCAL_KEY); } catch(e){}
    pendingDraft = null;
    state = fresh();
    if(SEAT_INFO) applySeatIdentity(SEAT_INFO);
    save(); refreshAll();
    if(window.ISADLive && window.ISADLive.onExternalSync) window.ISADLive.onExternalSync();
    return true;
  }
  function toast(msg, level){
    if(window.ClassFlow && window.ClassFlow.__toast){ window.ClassFlow.__toast(msg, level); return; }
    var t = document.getElementById("isdToast");
    if(t){ t.textContent = msg; t.className = "cf-toast show " + (level || ""); setTimeout(function(){ t.className = "cf-toast"; }, 2600); }
  }
  /* 身份核验失败：除悬浮提示外，在核验卡片内直接显示醒目错误条，避免被遮罩层级挡住 */
  function authError(msg){
    var box = el("isdAuthError");
    if(box){ box.textContent = "核验未通过：" + msg; box.hidden = false; }
    toast(msg, "warn");
    return false;
  }
  function clearAuthError(){
    var box = el("isdAuthError");
    if(box){ box.textContent = ""; box.hidden = true; }
  }
  function el(id){ return document.getElementById(id); }
  function hidden(node, on){ if(node) node.hidden = !!on; }
  function val(id){ var n = el(id); return n && n.value ? String(n.value).trim() : ""; }
  function setVal(id, v){ var n = el(id); if(n) n.value = v; }
  function role(){ return state.identity ? state.identity.role : ""; }
  function myClass(){ return state.identity && state.identity.classCode ? state.classes[state.identity.classCode] : null; }
  function requireRole(want, what){
    if(role() !== want){ toast(what + "仅" + (want === "teacher" ? "教师" : "学生") + "身份可用", "warn"); return false; }
    return true;
  }
  function inClass(rec){
    var code = state.identity && state.identity.classCode;
    return !code || !rec || rec.classCode === code;
  }
  function cls(list){ return (list || []).filter(inClass); }

  /* ---------- 可信身份 + 班级码 ---------- */
  function normalizeName(s){ return String(s == null ? "" : s).replace(/[\s\u3000]+/g, ""); }
  function rosterRows(){ return Array.isArray(state.roster) ? state.roster : []; }
  /* 教师导入 / 装载演示名单后，课程名单即为唯一准入依据 */
  function rosterLocked(){
    return (state.rosterSource === "teacher" || state.rosterSource === "demo") && rosterRows().length > 0;
  }
  function rosterMatch(sid, name, rows){
    rows = rows || rosterRows();
    var s = String(sid == null ? "" : sid).trim(), nm = normalizeName(name);
    for(var i=0;i<rows.length;i++){
      if(String(rows[i].学号).trim() === s && normalizeName(rows[i].姓名) === nm){
        return { sid:s, name:normalizeName(rows[i].姓名),
          major:rows[i].专业 || rows[i].major || "未填写" };
      }
    }
    return null;
  }
  function rosterHasSid(sid, rows){
    rows = rows || rosterRows();
    var s = String(sid == null ? "" : sid).trim();
    for(var i=0;i<rows.length;i++){ if(String(rows[i].学号).trim() === s) return true; }
    return false;
  }
  function rosterBySid(sid, rows){
    rows = rows || rosterRows();
    var s = String(sid == null ? "" : sid).trim();
    for(var i=0;i<rows.length;i++){ if(String(rows[i].学号).trim() === s) return rows[i]; }
    return null;
  }
  /* state.roster 是课堂共享数据中的权威名单；不再被 ClassFlow 本地旧名单反向覆盖 */
  function syncRoster(){
    if(!Array.isArray(state.roster)) state.roster = [];
    return state.roster;
  }
  function findStudent(sid, name){
    var i;
    if(rosterLocked()){
      return rosterMatch(sid, name);
    }
    /* 教师尚未导入名单：仅演示回退为内置示例名单 */
    for(i=0;i<DEMO_STUDENTS.length;i++){
      if(DEMO_STUDENTS[i].sid === sid && DEMO_STUDENTS[i].name === normalizeName(name)) return DEMO_STUDENTS[i];
    }
    return rosterMatch(sid, name);
  }
  function checkTeacherCode(code){
    if(window.ClassFlowCloud && window.ClassFlowCloud.checkTeacherCode) return !!window.ClassFlowCloud.checkTeacherCode(code);
    return code === TEACHER_CODE;
  }
  function newClassCode(sid){
    var tail = String(sid || "").replace(/\D/g, "").slice(-4) || "0001";
    var code = "ISAD-" + tail + "-" + Math.floor(10 + Math.random() * 89);
    var guard = 0;
    while(state.classes[code] && guard++ < 20) code = "ISAD-" + tail + "-" + Math.floor(10 + Math.random() * 89);
    return code;
  }
  function renderAuth(){
    var root = el("isdAuth");
    if(root) hidden(root, !!state.identity);
    var sBtn = el("isdRoleStudent"), tBtn = el("isdRoleTeacher");
    if(sBtn) sBtn.className = "isd-role" + (state.draftRole === "student" ? " on" : "");
    if(tBtn) tBtn.className = "isd-role" + (state.draftRole === "teacher" ? " on" : "");
    var nameInput = el("isdName");
    if(nameInput && !nameInput.value) nameInput.value = state.draftRole === "teacher" ? "演示教师" : "王小予";
    var sidInput = el("isdSid");
    if(sidInput && !sidInput.value) sidInput.value = state.draftRole === "teacher" ? "T0001" : "2503408007";
    var codeWrap = el("isdCodeWrap");
    if(codeWrap) hidden(codeWrap, state.draftRole !== "teacher");
    var classWrap = el("isdClassCodeWrap");
    if(classWrap) hidden(classWrap, state.draftRole !== "student");
    var classInput = el("isdClassCode");
    if(classInput && !classInput.value) classInput.value = state.classCode || DEMO_CLASS_CODE;
    var ownClassWrap = el("isdOwnClassWrap");
    if(ownClassWrap) hidden(ownClassWrap, state.draftRole !== "teacher");
    var ownClassInput = el("isdOwnClass");
    if(ownClassInput && !ownClassInput.value) ownClassInput.value = val("isdClass") || CLASS_NAME;
    var codeInput = el("isdCode");
    if(codeInput) codeInput.value = state.draftCode || "";
    var hint = el("isdAuthHint");
    if(hint){
      hint.textContent = state.draftRole === "teacher"
        ? "教师入口：工号 T0001 + 演示口令 isad-teacher-2026，核验通过后自动创建/绑定班级码，可先导入学期课程名单。"
        : "学生入口：学号 + 姓名（须与教师导入的课程名单完全一致）+ 班级码（演示班级码 ISAD-2026）；核验后身份锁定。";
    }
    var lock = el("isdLockNote");
    if(lock) hidden(lock, !state.identity);
    var devTag = el("isdDeviceId");
    if(devTag) devTag.textContent = deviceId();
    renderDeviceReqBox();
  }
  function pickRole(next){
    if(state.identity){ toast("身份已锁定；学生不可切换为教师，教师退出需再次确认", "warn"); return false; }
    clearAuthError();
    state.draftRole = next;
    save(); renderAuth(); return true;
  }
  function submitIdentity(){
    if(state.identity){ return authError("已完成身份认证，无需重复提交"); }
    var name = val("isdName"), sid = val("isdSid"), code = val("isdCode");
    var joinCode = (val("isdClassCode") || state.classCode || DEMO_CLASS_CODE).toUpperCase();
    if(!name){ return authError("请填写实名后再进入课堂"); }
    var course = val("isdCourse") || COURSE;
    var className = val("isdClass") || CLASS_NAME;
    if(state.draftRole === "student"){
      if(/^T\d{3,5}$/i.test(sid)){
        return authError("教师工号不能用于学生身份；请使用教师入口并通过口令验证");
      }
      if(!/^\d{8,12}$/.test(sid)){ return authError("学号需为 8–12 位数字"); }
      var hit = findStudent(sid, name);
      if(!hit){
        if(rosterLocked()){
          if(rosterHasSid(sid)){
            return authError("姓名与课程名单不一致：学号 " + sid + " 在教师导入的名单中，但姓名不匹配，请填写与名单完全一致的姓名");
          }
          return authError("学号 " + sid + " 不在教师导入的课程名单中，无法加入班级，请联系授课教师核对名单");
        }
        return authError("学号与实名未匹配课程名单，学生身份核验失败");
      }
      var realName = hit.name || normalizeName(name);
      var realMajor = hit.major || hit.专业 || "未填写";
      var clsObj = state.classes[joinCode];
      if(!clsObj){ return authError("班级码 " + esc(joinCode) + " 不存在，请向授课教师确认班级码"); }
      /* 一台设备只能绑定一个学生账号；换绑须先提交申请并经教师同意 */
      var blocked = deviceBlocking(sid);
      if(blocked){
        pendingDraft = { sid:sid, name:realName, classCode:joinCode };
        renderAuth();
        return authError("本设备已绑定账号 " + blocked.name + "（" + blocked.sid + "）。一台设备仅能绑定一个学生账号；如需更换，请在下方填写更换原因向教师提交申请，教师同意后才生效。");
      }
      pendingDraft = null;
      /* 防止同一学号冒充加入多个班级 */
      var other = null;
      for(var ck in state.classes){
        var c = state.classes[ck];
        if(ck !== joinCode && c.members && c.members.some(function(m){ return m.sid === sid; })) other = c;
      }
      if(other){ return authError("该学号已加入「" + other.className + "」，如需转班请联系教师"); }
      var already = clsObj.members && clsObj.members.some(function(m){ return m.sid === sid; });
      if(!already){
        if(!clsObj.members) clsObj.members = [];
        clsObj.members.push({ sid:sid, name:realName, major:realMajor, joinedAt:now(), status:"正常" });
      }
      if(!bindDevice(sid, realName, joinCode)){
        return authError("本设备已绑定账号，更换绑定需教师同意后生效");
      }
      state.classCode = joinCode;
      state.identity = { role:"student", name:realName, sid:sid, major:realMajor,
        course:clsObj.course || course, className:clsObj.className || className,
        teacherName:clsObj.teacherName || "授课教师", classCode:joinCode, time:now(), locked:true, deviceId:deviceId() };
    } else {
      if(/^\d{8,12}$/.test(sid)){
        return authError("学生学号不能进入教师端；请使用工号与教师口令");
      }
      if(!/^T\d{3,5}$/i.test(sid)){ return authError("教师工号格式应为 T0001 形式"); }
      if(!code || !checkTeacherCode(code)){ return authError("教师工号或口令校验失败，教师身份未授予"); }
      var mine = null;
      for(var k in state.classes){
        if(String(state.classes[k].teacherSid).toUpperCase() === sid.toUpperCase()){ mine = state.classes[k]; break; }
      }
      if(!mine){
        var nc = newClassCode(sid);
        mine = { code:nc, teacherSid:sid.toUpperCase(), teacherName:name, course:course,
          className:val("isdOwnClass") || className, createdAt:now(), members:[] };
        state.classes[nc] = mine;
      } else {
        mine.teacherName = name;
      }
      state.classCode = mine.code;
      state.identity = { role:"teacher", name:name, sid:sid.toUpperCase(), course:mine.course,
        className:mine.className, teacherName:name, classCode:mine.code, time:now(), locked:true };
    }
    clearAuthError();
    pendingDraft = null;
    showDeviceReqBox(false, "");
    state.draftCode = code;
    state.patchCount++;
    save(); renderIdentity(); renderAuth(); refreshAll();
    toast((role() === "teacher" ? "教师" : "学生") + "身份核验通过：" + name + " · 班级码 " + state.identity.classCode);
    if(role() === "student" && !maybeShowNoticeModal()) maybeShowSigninModal();
    return true;
  }
  function showAuth(){
    if(state.identity){ toast("身份已锁定，请联系教师处理", "warn"); return false; }
    hidden(el("isdAuth"), false); renderAuth(); return true;
  }
  function switchRole(){
    if(!state.identity){ state.draftRole = "student"; renderAuth(); return true; }
    if(role() !== "teacher"){ toast("学生身份已锁定，不能自行切换为教师", "warn"); return false; }
    if(window.confirm && !window.confirm("教师退出后将清除本机身份，确认退出？")) return false;
    state.identity = null; state.draftRole = "student"; state.draftCode = "";
    save(); renderIdentity(); renderAuth(); refreshAll(); toast("教师已退出，请重新验证身份"); return true;
  }
  function renderIdentity(){
    var chip = el("isdIdentityChip");
    if(chip){
      var id = state.identity;
      chip.textContent = id ? (id.role === "teacher" ? "教师 · " : "学生 · ") + id.name + " · " + id.classCode : "未验证身份";
      chip.className = "isd-chip" + (id && id.role === "teacher" ? " teacher" : "");
      chip.setAttribute("title", "身份已锁定，班级码 " + (id ? id.classCode : "未加入"));
      chip.onclick = null;
    }
    var label = el("isdDockLabel");
    if(label) label.textContent = role() === "teacher" ? "教师工作台" : "学习工具";
    var studentOnly = el("isdDockStudent"), teacherOnly = el("isdDockTeacher"), guestOnly = el("isdDockGuest");
    if(studentOnly) hidden(studentOnly, role() !== "student");
    if(teacherOnly) hidden(teacherOnly, role() !== "teacher");
    if(guestOnly) hidden(guestOnly, !!state.identity);
    renderQuick();
  }
  function copyClassCode(){
    var code = myClass() ? myClass().code : (state.identity && state.identity.classCode);
    if(!code){ toast("尚未加入班级", "warn"); return false; }
    try {
      if(navigator && navigator.clipboard && navigator.clipboard.writeText){
        navigator.clipboard.writeText(code);
      }
    } catch(e){}
    renderClass();
    toast("班级码 " + code + " 已复制，可发给学生加入");
    return true;
  }
  function resetClassCode(){
    if(!requireRole("teacher", "更换班级码")) return false;
    var c = myClass();
    if(!c){ toast("未找到当前班级", "warn"); return false; }
    var old = c.code, freshCode = newClassCode(state.identity.sid);
    c.code = freshCode;
    state.classes[freshCode] = c;
    delete state.classes[old];
    ["notices","assignments","submissions","hands","questions"].forEach(function(key){
      (state[key] || []).forEach(function(r){ if(r.classCode === old) r.classCode = freshCode; });
    });
    for(var sid in state.attendance){
      if(state.attendance[sid] && state.attendance[sid].classCode === old) state.attendance[sid].classCode = freshCode;
    }
    if(state.signin && state.signin[old]){
      state.signin[freshCode] = state.signin[old];
      delete state.signin[old];
    }
    if(state.signout && state.signout[old]){
      state.signout[freshCode] = state.signout[old];
      delete state.signout[old];
    }
    Object.keys(state.deviceBindings || {}).forEach(function(k){
      var b = state.deviceBindings[k];
      if(b && b.classCode === old) b.classCode = freshCode;
    });
    state.classCode = freshCode;
    state.identity.classCode = freshCode;
    save(); renderIdentity(); renderClass(); refreshAll();
    toast("已更换班级码为 " + freshCode + "，旧班级码失效");
    return true;
  }

  /* ---------- 常驻可见：快捷栏 + AI 悬浮球 ---------- */
  function renderQuick(){
    var guest = el("isdQuickGuest"), stu = el("isdQuickStudent"), tea = el("isdQuickTeacher");
    if(guest) hidden(guest, !!state.identity);
    if(stu) hidden(stu, role() !== "student");
    if(tea) hidden(tea, role() !== "teacher");
    var nowEl = el("isdChapterNow");
    var loc = state.chapter ? "第 " + state.chapter + " 章" : "教材门户";
    if(nowEl) nowEl.textContent = loc + (state.identity && state.identity.classCode ? " · " + state.identity.classCode : "");
    var stat = el("isdQuickStats");
    var unread = countUnread();
    if(stat) stat.textContent = "举手 " + cls(state.hands).length + " · 提问 " + cls(state.questions).length +
      " · 公告 " + (unread ? unread + " 未读" : cls(state.notices).length) +
      " · 作业 " + cls(state.assignments).length + " · 闯关 " + state.quiz.correct + "/" + state.quiz.answered;
  }
  function onChapter(n){
    state.chapter = n || 0; save(); renderQuick();
  }
  function toggleAIBubble(){ openPanel("isdAIPanel"); }
  function openDanmakuPanel(){
    if(window.ClassFlow && window.ClassFlow.openDanmaku){
      window.ClassFlow.openDanmaku();
      toast("弹幕支持自选深色与 emoji；在弹幕面板颜色板/表情栏中选择");
      return true;
    }
    toast("ClassFlow 弹幕模块未就绪", "warn"); return false;
  }

  /* ---------- 面板开关 ---------- */
  function closePanels(){
    ["isdAIPanel","isdMapPanel","isdQuizPanel","isdHandPanel","isdAskPanel","isdQWallPanel",
     "isdAttPanel","isdPatchPanel","isdClassPanel","isdNoticePanel","isdNoticeStuPanel",
     "isdAssignPanel","isdAssignStuPanel","isdSubPanel",
     "isdActivityPanel","isdDmPanel","isdLiveTaskPanel","isdLessonPanel","isdSessionPanel","isdBankPanel"].forEach(function(id){
      hidden(el(id), true);
    });
  }
  function openPanel(id){
    if(PUBLIC_PANELS[id]){
      /* AI 助学 / 学习地图 / 随堂闯关面向所有读者，无需身份 */
    } else if(!state.identity){
      renderAuth(); toast("该功能需先完成课堂身份验证", "warn"); return false;
    } else if(TEACHER_PANELS[id] && !STUDENT_PANELS[id] && role() !== "teacher"){
      toast("该面板仅教师身份可见", "warn"); return false;
    } else if(STUDENT_PANELS[id] && !TEACHER_PANELS[id] && role() !== "student"){
      toast("该面板仅学生身份可见", "warn"); return false;
    }
    closeDock();
    closePanels();
    var p = el(id);
    if(p) hidden(p, false);
    if(id === "isdAIPanel") renderAI();
    if(id === "isdMapPanel") renderMap();
    if(id === "isdQuizPanel") renderQuiz();
    if(id === "isdHandPanel") renderHand();
    if(id === "isdAskPanel") renderAsk();
    if(id === "isdQWallPanel") renderQuestionWall();
    if(id === "isdAttPanel") renderAttendance();
    if(id === "isdPatchPanel") renderPatch();
    if(id === "isdClassPanel") renderClass();
    if(id === "isdNoticePanel") renderNoticeTeacher();
    if(id === "isdNoticeStuPanel") renderNoticeStudent();
    if(id === "isdAssignPanel") renderAssignTeacher();
    if(id === "isdAssignStuPanel") renderAssignStudent();
    return true;
  }
  function toggleDock(){
    var box = el("isdDockItems");
    if(!box) return;
    var open = !!box.hidden;
    hidden(box, !open);
    var label = el("isdDockLabel");
    if(label && label.setAttribute) label.setAttribute("aria-expanded", open ? "true" : "false");
    if(open && box.scrollTop) box.scrollTop = 0;
  }
  /* 收起工具坞菜单：选完条目 / 点菜单外 / 按 Esc / 打开面板时都会调用，避免长菜单顶出屏幕后关不掉 */
  function closeDock(){
    hidden(el("isdDockItems"), true);
    var label = el("isdDockLabel");
    if(label && label.setAttribute) label.setAttribute("aria-expanded", "false");
  }
  function setFont(scale){
    var root = document.documentElement || {};
    if(root.style && root.style.setProperty) root.style.setProperty("--isd-fs", String(scale));
    ["isdFontS","isdFontM","isdFontL"].forEach(function(id){
      var b = el(id); if(b) b.className = (id === "isdFontS" && scale === 0.92) ||
        (id === "isdFontM" && scale === 1) || (id === "isdFontL" && scale === 1.12) ? "on" : "";
    });
  }

  /* ---------- AI 助学：离线教材知识检索，门户与章节均可调用 ---------- */
  function knowledge(){ return window.ISAD_KNOWLEDGE_INDEX || []; }
  function searchKnowledge(q){
    var grams = [];
    for(var i=0;i<q.length-1;i++) grams.push(q.substr(i,2));
    var hits = [];
    knowledge().forEach(function(entry){
      var hay = [entry.title || "", entry.summary || "", (entry.sections || []).join(" "),
        (entry.terms || []).map(function(t){ return (t.word || "") + " " + (t.def || ""); }).join(" ")].join(" ");
      var score = 0;
      grams.forEach(function(g){ if(g && hay.indexOf(g) > -1) score += 1; });
      if((entry.title || "").indexOf(q) > -1) score += 6;
      if(q && hay.indexOf(q) > -1) score += 3;
      if(score > 0) hits.push({ entry:entry, score:score });
    });
    hits.sort(function(a,b){ return b.score - a.score; });
    return hits.slice(0,3);
  }
  function chapterLink(no, text){
    return '<a href="#chapter-' + esc(no) + '" data-chapter="' + esc(no) + '">' + esc(text) + ' →</a>';
  }
  function askAI(text){
    var q = String(text || "").trim();
    if(!q){ toast("先输入一个学习问题", "warn"); return ""; }
    var log = el("isdAILog");
    if(log){
      log.insertAdjacentHTML("beforeend", '<div class="isd-msg me"><span class="who">我</span>' + esc(q) + '</div>');
      log.scrollTop = log.scrollHeight;
    }
    var hits = searchKnowledge(q);
    var answer = "";
    if(!hits.length){
      answer = "我在教材索引里暂时没找到「" + esc(q) + "」的直接对应。可以换个说法，或点下面的高频词试试。";
    } else {
      answer = "在教材索引中找到 " + hits.length + " 处相关内容：<br>";
      hits.forEach(function(h, i){
        var e = h.entry;
        var secs = (e.sections || []).slice(0,2).map(esc).join(" · ");
        var terms = (e.terms || []).slice(0,2).map(function(t){ return esc(t.word) + "：" + esc(t.def); }).join("；");
        answer += '<div class="isd-ai-hit"><b>' + (i+1) + '. ' + esc(e.title || "教材章节") + '</b><br>' +
          (secs ? '要点：' + secs + '<br>' : '') +
          (terms ? '术语：' + terms + '<br>' : '') +
          chapterLink(e.no, "在同一页面阅读该章") + '</div>';
      });
    }
    if(log){
      log.insertAdjacentHTML("beforeend", '<div class="isd-msg ai"><span class="who">教材助学助手</span>' + answer + '</div>');
      log.scrollTop = log.scrollHeight;
    }
    setVal("isdAIInput", "");
    return answer.replace(/<[^>]+>/g, "");
  }
  function renderAI(){
    var log = el("isdAILog");
    if(log && !log.childNodes.length){
      log.innerHTML = '<div class="isd-msg ai"><span class="who">教材助学助手</span>' +
        '你好，我是吸收了本教材九章标题、小节与术语表的<b>离线助学助手</b>。门户和每一章都能找到我；问我一个概念，我会告诉你它在哪一章，并直接在当前页面打开。</div>';
    }
    var quick = el("isdAIQuick");
    if(quick && !quick.innerHTML){
      quick.innerHTML = HOT_WORDS.map(function(w){ return '<button type="button" data-w="' + esc(w) + '">' + esc(w) + '</button>'; }).join("");
      var btns = quick.getElementsByTagName ? quick.getElementsByTagName("button") : (quick.children || []);
      for(var i=0;i<btns.length;i++){
        btns[i].addEventListener("click", function(){ askAI(this.getAttribute("data-w")); });
      }
    }
    var foot = el("isdAIFoot");
    if(foot) foot.textContent = "离线索引：九章标题 / 小节 / 术语表 · 当前位置：" +
      (state.chapter ? "第" + state.chapter + "章" : "教材门户") + " · 不联网，不替代教师答疑";
  }

  /* ---------- 学习地图 / 简洁目录 ---------- */
  function renderMap(){
    var box = el("isdMapStage");
    if(!box) return;
    var stages = [
      { name:"① 认知与规划", from:1, to:2 },
      { name:"② 需求分析", from:3, to:3 },
      { name:"③ 设计与知识", from:4, to:6 },
      { name:"④ 实施与治理", from:7, to:9 }
    ];
    var idx = knowledge();
    box.innerHTML = stages.map(function(st){
      var items = [];
      for(var n=st.from;n<=st.to;n++){
        var e = null;
        for(var k=0;k<idx.length;k++){ if(idx[k].no === n){ e = idx[k]; break; } }
        var title = e ? e.title : "第 " + n + " 章";
        var secs = e && e.sections ? e.sections.slice(0,2).join(" · ") : "点击进入章节";
        items.push('<a href="#chapter-' + n + '" data-chapter="' + n + '">' + esc(title) +
          '<small>' + esc(secs) + '</small></a>');
      }
      return '<div class="isd-map-col"><h4>' + st.name + '</h4>' + items.join("") + '</div>';
    }).join("");
  }

  /* ---------- 我的班级：师生共用面板，教师可导入名单 / 看出勤 / 登记请假 / 发布签到 ---------- */
  function signTask(cc){ return (state.signin || {})[cc] || null; }
  function signRec(cc, sid){ var t = signTask(cc); return t && t.records ? t.records[sid] : null; }
  function attStatus(sid){ return state.attendance[sid] ? state.attendance[sid].status : "正常"; }
  function classStats(c){
    var ms = (c && c.members) || [];
    var st = { total:ms.length, normal:0, leave:0, absent:0, signed:0 };
    ms.forEach(function(m){
      var a = attStatus(m.sid);
      if(a === "请假") st.leave++;
      else if(a === "缺勤") st.absent++;
      else st.normal++;
      if(signRec(c.code, m.sid)) st.signed++;
    });
    return st;
  }
  function renderClass(){
    var box = el("isdClassBody");
    if(!box) return;
    var c = myClass();
    var id = state.identity || {};
    if(role() === "teacher" && c){
      var members = c.members || [];
      var st = classStats(c);
      var task = signTask(c.code);
      var locPass = 0;
      if(task && task.records){
        for(var rsid in task.records){ if(task.records[rsid] && task.records[rsid].locOk) locPass++; }
      }
      var signOpenNow = signinOpen(task);
      var out = signoutTask(c.code);
      var outOpenNow = signoutOpen(out);
      var sum = attendanceSummary(c);
      var locNote = task && signOpenNow
        ? (task.locOn
            ? '位置核验 <b>已开启</b> · 半径 <b>' + (task.radius || 80) + ' 米</b>' +
              (task.anchor ? ' · 教室锚点 ' + Number(task.anchor.lat).toFixed(4) + ', ' + Number(task.anchor.lng).toFixed(4) +
                '（教师机精度 ±' + (task.anchor.acc || 0) + ' 米）' : '') +
              ' · 位置通过 <b>' + locPass + '</b> 人'
            : '位置核验 <b>未开启</b>（仅校验动态密码；可重新发布并勾选同位置核验）')
        : '';
      var signOptsHtml =
        '<div class="isd-sign-opts"><label class="isd-check"><input type="checkbox" id="isdSignLocOn"' +
          ((task ? task.locOn !== false : lastSignOpt.locOn) ? ' checked' : '') + '> 同位置核验（师生需在教室半径内）</label>' +
          '<label>半径 <input type="number" id="isdSignRadius" min="10" max="1000" step="5" value="' +
          (task ? (task.radius || 80) : (lastSignOpt.radius || 80)) + '" inputmode="numeric"> 米</label>' +
          '<label>签到窗口 <input type="number" id="isdSignDuration" min="1" max="180" step="1" value="' +
          (task ? (task.durationMin || SIGNIN_DEFAULT_MIN) : (lastSignOpt.durationMin || SIGNIN_DEFAULT_MIN)) + '" inputmode="numeric"> 分钟</label></div>' +
        '<div class="isd-sign-error" id="isdSignLocError" role="alert" hidden></div>';
      var signBlock = signOpenNow
        ? '<div class="isd-sign-card"><div><span>当前动态签到密码（发给学生，勿外传）</span>' +
          '<b class="isd-sign-code">' + esc(task.code) + '</b>' +
          '<small>发布于 ' + esc((task.issuedAt || "").slice(11,19) || "刚刚") +
          ' · 签到窗口 <b>' + (task.durationMin || SIGNIN_DEFAULT_MIN) + ' 分钟</b>，剩余 <b id="isdSignLeftT">' + remainText(task.expiresAt) + '</b>' +
          ' · 已签到 <b>' + st.signed + '</b> / 应到 <b>' + (st.total - st.leave) + '</b>（请假 ' + st.leave + ' 人免签到）<br>' + locNote + '</small>' +
          signOptsHtml + '</div>' +
          '<div class="acts"><button type="button" onclick="ISADClassroom.publishSignin()">刷新密码 / 重新计时</button>' +
          '<button type="button" class="ghost" onclick="ISADClassroom.closeSignin()">结束签到</button></div></div>'
        : '<div class="isd-sign-card idle"><div><span>课堂签到 · 限时窗口</span><small>' +
          (task ? '上一次签到' + (task.closedAt ? '已结束' : '已超时') + '（窗口 ' + (task.durationMin || SIGNIN_DEFAULT_MIN) + ' 分钟），已签到 ' + st.signed + ' 人；未签上的同学请线下找老师，点击下方成员行「补签」修改出勤。'
            : '尚未发布本节课签到。发布后学生在窗口内（动态密码 + 可选同位置核验）完成签到；超过窗口未签上的同学，可线下找老师由教师点击「补签」修改出勤。') + '</small>' +
          signOptsHtml + '</div>' +
          '<div class="acts"><button type="button" onclick="ISADClassroom.publishSignin()">发布动态签到密码</button></div></div>';
      var outBlock = outOpenNow
        ? '<div class="isd-sign-card"><div><span>课堂签退 · 仅位置核验（免动态密码）</span><small>发布于 ' +
          esc((out.startAt || "").slice(11,19)) + ' · 签退窗口 <b>' + (out.durationMin || SIGNOUT_DEFAULT_MIN) + ' 分钟</b>，剩余 <b id="isdOutLeftT">' +
          remainText(out.expiresAt) + '</b> · 已签退 <b>' + sum.signedOut + '</b> / 应到 <b>' + (sum.total - sum.leave) + '</b> · 半径 ' +
          (out.radius || 80) + ' 米 · 教室锚点 ' + (out.anchor ? Number(out.anchor.lat).toFixed(4) + ', ' + Number(out.anchor.lng).toFixed(4) : '—') + '</small></div>' +
          '<div class="acts"><button type="button" onclick="ISADClassroom.publishSignout()">重新发布签退</button>' +
          '<button type="button" class="ghost" onclick="ISADClassroom.closeSignout()">结束签退</button></div></div>'
        : '<div class="isd-sign-card idle"><div><span>课堂签退 · 仅位置核验（可选）</span><small>' +
          (out ? '上一次签退已结束 · 已签退 ' + sum.signedOut + ' 人，出勤总览已更新。' :
            '课程结束前发布签退：学生只需点击「签退」，<b>位置在教室半径内即可，不需要动态密码</b>。') + '</small>' +
          '<div class="isd-sign-opts"><label>签退窗口 <input type="number" id="isdOutDuration" min="1" max="180" step="1" value="' +
          (lastOutOpt.durationMin || SIGNOUT_DEFAULT_MIN) + '" inputmode="numeric"> 分钟</label>' +
          '<label>签退半径 <input type="number" id="isdOutRadius" min="10" max="1000" step="5" value="' +
          (lastOutOpt.radius || 80) + '" inputmode="numeric"> 米</label></div>' +
          '<div class="isd-sign-error" id="isdOutLocError" role="alert" hidden></div></div>' +
          '<div class="acts"><button type="button" onclick="ISADClassroom.publishSignout()">发布课堂签退</button></div></div>';
      var attRowsHtml = sum.rows.map(function(r){
        var sin, sout;
        if(r.att === "请假" && !r.signin) sin = "请假（免签到）";
        else if(!r.signin) sin = "未签到";
        else if(r.signin.manual || r.signin.method === "教师线下补签") sin = esc(clockOf(r.signin.time)) + " · 教师线下补签";
        else sin = esc(clockOf(r.signin.time)) + (r.signin.distance != null ? " · 距" + esc(r.signin.distance) + "m" : "") +
          (r.signin.locOk ? " · 位置核验" : "");
        sout = r.signout ? esc(clockOf(r.signout.time)) + (r.signout.distance != null ? " · 距" + esc(r.signout.distance) + "m" : "") + " · 位置核验通过" : "—";
        return '<tr><td><b>' + esc(r.name) + '</b><small>' + esc(r.sid) + '</small></td><td>' + sin + '</td><td>' + sout +
          '</td><td><span class="tag ' + (r.state === "完整出勤" ? "ok" : (r.state === "未签到" ? "warn" : "muted")) + '">' + esc(r.state) + '</span></td></tr>';
      }).join("");
      var attBlock =
        '<div class="isd-att-overview"><b>出勤总览 · 后台实时统计</b>' +
        '<div class="isd-stat-row"><span>应到 <b>' + sum.total + '</b></span><span>请假 <b>' + sum.leave + '</b></span>' +
        '<span>已签到 <b>' + sum.signed + '</b>' + (sum.manual ? '（补签 ' + sum.manual + '）' : '') + '</span>' +
        '<span>未签到 <b>' + sum.unsigned + '</b></span><span>已签退 <b>' + sum.signedOut + '</b></span>' +
        '<span>完整出勤 <b>' + sum.full + '</b></span><span>缺勤 <b>' + sum.absent + '</b></span></div>' +
        '<p class="isd-map-key">统计口径：签到 = 动态密码 + 位置核验（或教师线下补签）；签退 = 仅同位置核验、无需密码；' +
        '完整出勤 = 签到且签退；请假免签到。' +
        (sum.signoutPublished ? ' 签退已发布，尚未签退 <b>' + sum.unsignedOut + '</b> 人。' : ' 本节课尚未发布签退。') + '</p>' +
        (sum.rows.length ? '<table class="isd-act-table compact isd-att-table"><thead><tr><th>学生</th><th>签到</th><th>签退</th><th>出勤判定</th></tr></thead><tbody>' +
          attRowsHtml + '</tbody></table>' : '') + '</div>';
      var binds = state.deviceBindings || {};
      var bindKeys = Object.keys(binds);
      var pendingReqs = pendingDeviceRequests();
      var devBlock =
        '<div class="isd-device-box"><b>设备绑定与更换申请（一台设备只能绑定一个学生账号）</b>' +
        '<p class="isd-map-key">学生用其他账号在本设备登录会被拦截并提示填写更换原因；<b>教师同意后才换绑</b>。本机设备标识 <b>' +
        esc(deviceId()) + '</b>。</p>' +
        '<div class="isd-list">' + (pendingReqs.length ? pendingReqs.map(function(r){
          return '<div class="isd-device-req-row"><div><b>' + esc(r.toName) + '（' + esc(r.toSid) + '）</b> 申请更换本设备绑定账号<br>' +
            '<small>原绑定：' + esc(r.fromName) + '（' + esc(r.fromSid) + '） · 设备 ' + esc(r.deviceId) + ' · ' + esc(clockOf(r.time)) + '</small>' +
            '<p class="isd-reason">更换原因：' + esc(r.reason) + '</p></div>' +
            '<div class="acts"><button type="button" onclick="ISADClassroom.approveDeviceChange(\'' + esc(r.id) + '\')">同意更换</button>' +
            '<button type="button" class="ghost" onclick="ISADClassroom.rejectDeviceChange(\'' + esc(r.id) + '\')">拒绝</button></div></div>';
        }).join("") : '<div class="isd-empty">当前没有待审批的设备更换申请</div>') + '</div>' +
        (bindKeys.length ? '<div class="isd-bind-list"><small>已绑定设备（' + bindKeys.length + '）：</small>' + bindKeys.map(function(k){
          var b = binds[k];
          return '<span class="isd-bind-chip">' + esc(k) + ' → ' + esc(b.name) + '（' + esc(b.sid) + '）</span>';
        }).join("") + '</div>' : '') + '</div>';
      box.innerHTML =
        '<div class="isd-code-card"><span>本班班级码（发给学生加入）</span><b>' + esc(c.code) + '</b>' +
        '<div class="acts"><button type="button" onclick="ISADClassroom.copyClassCode()">复制班级码</button>' +
        '<button type="button" onclick="ISADClassroom.resetClassCode()">更换班级码</button></div></div>' +
        '<p class="isd-map-key">' + esc(id.course || c.course) + ' · ' + esc(id.className || c.className) +
        ' · 名单共 <b>' + st.total + '</b> 人。学生输入班级码后，举手、提问、作业、公告与弹幕都会归属到本班。</p>' +
        '<p class="isd-map-key">名单状态：' + (rosterLocked()
          ? (state.rosterSource === "teacher" ? '已由教师导入 <b>' : '演示名单 <b>') + rosterRows().length + ' 人</b> · 更新于 ' +
            esc((state.rosterAt || "").slice(0,16).replace("T"," ") || "刚刚") +
            '（学生进入班级所填学号、姓名必须与此名单完全一致）'
          : '<b>尚未导入课程名单</b>，当前沿用演示名单；导入后教师上传的名单即为唯一准入依据') + '</p>' +
        '<div class="isd-stat-row"><span>正常 <b>' + st.normal + '</b></span><span>请假 <b>' + st.leave +
        '</b></span><span>缺勤 <b>' + st.absent + '</b></span><span>已签到 <b>' + st.signed + '</b></span></div>' +
        signBlock + outBlock + attBlock + devBlock +
        '<div class="isd-roster-import"><b>① 学期开始前导入课程名单（CSV / TXT）</b>' +
        '<p>支持「学号,姓名,专业」或「序号,学号,姓名,专业」，可直接粘贴或上传文件。<b>导入会覆盖本班名单</b>：学生进入班级时填写的学号与姓名必须与名单完全一致；被移出名单的已登录学生会同步失效。</p>' +
        '<textarea id="isdRosterText" placeholder="示例：&#10;序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea>' +
        '<div class="acts"><label class="isd-file-btn">选择 CSV/TXT 文件<input type="file" id="isdRosterFile" accept=".csv,.txt"></label>' +
        '<button type="button" onclick="ISADClassroom.importClassRoster()">导入并覆盖本班名单</button>' +
        '<button type="button" class="ghost" onclick="ISADClassroom.loadDemoRoster()">装载演示名单</button></div></div>' +
        '<p class="isd-map-key">③ 课前请假 / 出勤修改：点击<b>学生姓名</b>快速切换「请假 / 正常」，右侧按钮可标记缺勤；<b>未赶上签到窗口的同学线下找老师后，点该行「补签」即可修改出勤</b>；所有变更同步到出勤总览、课堂点名与入仓补丁。</p>' +
        '<div class="isd-list">' + (members.length ? members.map(function(m){
          var a = attStatus(m.sid);
          var rec = signRec(c.code, m.sid);
          var orec = signoutRec(c.code, m.sid);
          var signTag = a === "请假" ? '<span class="tag muted">免签到</span>'
            : (rec ? '<span class="tag ok">已签到 ' + esc((rec.time || "").slice(11,16)) +
                     (rec.manual || rec.method === "教师线下补签" ? ' · 补签'
                       : (rec.locOk && rec.distance != null ? ' · 距' + esc(rec.distance) + 'm' : '')) + '</span>'
                   : '<span class="tag warn">未签到</span>');
          var outTag = orec ? '<span class="tag ok">已签退 ' + esc((orec.time || "").slice(11,16)) + '</span>' : '';
          var fixBtn = (!rec && a !== "请假")
            ? '<button type="button" class="signfix" title="学生线下找老师后，教师点此补签修改出勤" onclick="ISADClassroom.manualSignin(\'' + esc(m.sid) + '\')">补签</button>' : '';
          function btn(status, cls){
            return '<button type="button" class="' + cls + (a === status ? ' on' : '') +
              '" onclick="ISADClassroom.setAttendance(\'' + esc(m.sid) + '\',\'' + status + '\')">' + status + '</button>';
          }
          return '<div class="isd-att-row"><span class="nm" title="点击快速登记请假" onclick="ISADClassroom.setAttendance(\'' +
            esc(m.sid) + '\',\'' + (a === "请假" ? "正常" : "请假") + '\')">' + esc(m.name) + '</span>' +
            '<span class="sid">' + esc(m.sid) + '</span>' + signTag + outTag + fixBtn +
            btn("正常","") + btn("请假","leave") + btn("缺勤","absent") + '</div>';
        }).join("") : '<div class="isd-empty">暂无本班学生：请先在上方导入课程名单，或把班级码告诉学生。</div>') + '</div>';
    } else if(role() === "student" && c){
      var taskS = signTask(c.code);
      var recS = signRec(c.code, id.sid);
      var myAtt = attStatus(id.sid);
      var sOpen = signinOpen(taskS);
      var signMsg;
      if(recS){
        signMsg = "签到成功 · " + esc((recS.time || "").slice(11,19)) +
          (recS.manual || recS.method === "教师线下补签" ? " · 教师线下补签（已修改出勤）"
            : (recS.locOk && recS.distance != null ? " · 位置核验通过（距教室约 " + esc(recS.distance) + " 米）"
              : (recS.method === "仅动态密码" ? " · 仅动态密码" : "")));
      } else if(!taskS || !taskS.active){
        signMsg = taskS && taskS.closedAt
          ? "上一次签到已结束" + (myAtt === "请假" ? "" : "；如未签上，请线下找老师由教师补签修改出勤")
          : "当前没有进行中的课堂签到";
      } else if(myAtt === "请假"){
        signMsg = "你已登记请假，本次免签到";
      } else if(!sOpen){
        signMsg = "签到窗口已关闭（发布后 " + (taskS.durationMin || SIGNIN_DEFAULT_MIN) + " 分钟内有效），请线下找老师修改出勤 / 补签";
      } else {
        signMsg = "课堂点名进行中 · 窗口剩余 <b id=\"isdStuSignLeft\">" + remainText(taskS.expiresAt) + "</b>（共 " +
          (taskS.durationMin || SIGNIN_DEFAULT_MIN) + " 分钟）" +
          (taskS.locOn ? "，请输入动态密码并在教室半径 " + (taskS.radius || 80) + " 米内完成位置核验" : "，请输入教师发布的动态密码");
      }
      var signBtn = sOpen && !recS && myAtt !== "请假"
        ? '<button type="button" onclick="ISADClassroom.openSigninModal()">' +
          (taskS.locOn ? '立即签到（密码 + 位置核验）' : '立即签到') + '</button>' : '';
      /* 签退：只核验位置，不需要动态密码 */
      var oS = signoutTask(c.code), oRecS = signoutRec(c.code, id.sid), oOpen = signoutOpen(oS);
      var outMsg, outBtn = '';
      if(oRecS){
        outMsg = "签退成功 · " + esc(clockOf(oRecS.time)) + " · 位置核验通过（距教室约 " + esc(oRecS.distance) + " 米）";
      } else if(!oS){
        outMsg = "教师尚未发布签退；发布后只需点击「签退」，位置与教室一致即可，无需密码。";
      } else if(!oOpen){
        outMsg = "签退窗口已结束" + (myAtt === "请假" ? "（你已登记请假，无需签退）" : "；未签退请线下联系老师");
      } else if(myAtt === "请假"){
        outMsg = "你已登记请假，无需签退";
      } else {
        outMsg = "签退进行中 · 窗口剩余 <b id=\"isdStuOutLeft\">" + remainText(oS.expiresAt) + "</b>（共 " +
          (oS.durationMin || SIGNOUT_DEFAULT_MIN) + " 分钟）· 在教室半径 " + (oS.radius || 80) + " 米内点击即可签退（无需动态密码）";
        outBtn = '<button type="button" id="isdStuSignoutBtn" onclick="ISADClassroom.submitSignout()">立即签退（位置核验）</button>';
      }
      var outCard = '<div class="isd-sign-card student"><div><span>课堂签退 · 仅位置核验（免密码）</span><small>' + outMsg + '</small>' +
        '<div class="isd-sign-loc" id="isdStuSignoutMsg" hidden><span class="isd-loc-dot"></span><span id="isdStuSignoutText"></span></div></div>' +
        '<div class="acts">' + outBtn + '</div></div>';
      box.innerHTML =
        '<div class="isd-code-card student"><span>你所在的班级</span><b>' + esc(c.code) + '</b>' +
        '<small>授课教师：' + esc(c.teacherName || "授课教师") + ' · ' + esc(c.course) + ' · ' + esc(c.className) +
        ' · 已通过课程名单核验</small></div>' +
        '<div class="isd-sign-card student"><div><span>课堂签到 · 动态密码 + 同位置核验</span><small>' + signMsg + '</small></div>' +
        '<div class="acts">' + signBtn + '</div></div>' +
        outCard +
        '<p class="isd-map-key">加入本班后，你的举手、提问、课堂练习与作业提交都会带上班级码，教师可按班管理；你不能查看或切换其他班级。</p>' +
        '<div class="isd-list">' + ((c.members || []).map(function(m){
          return '<div class="isd-item"><span class="who">' + esc(m.name) + (m.sid === id.sid ? '（我）' : '') +
            '</span><span class="sid">' + esc(m.sid.slice(0,4) + "****") + '</span></div>';
        }).join("") || '<div class="isd-empty">本班暂无其他成员</div>') + '</div>';
    } else {
      box.innerHTML = '<div class="isd-empty">请先完成身份验证</div>';
    }
  }

  /* ---------- v1.7 双来源题库：AI 依教材编写 / 教师上传 ---------- */
  function cleanSections(e){
    var raw = e.sections || [], numbered = [], plain = [];
    raw.forEach(function(s){
      s = String(s || "").trim();
      if(!s || s.length > 42) return;
      if(/^\d+\.\d+/.test(s)) numbered.push(s);
      else if(!/^第\s*\d+\s*章/.test(s) && !/^实验任务书/.test(s)) plain.push(s);
    });
    return numbered.length ? numbered : plain;
  }
  function ensureAIBank(force){
    if(!state.questionBank) state.questionBank = { ai:[], teacher:[] };
    if(!Array.isArray(state.questionBank.ai)) state.questionBank.ai = [];
    if(!Array.isArray(state.questionBank.teacher)) state.questionBank.teacher = [];
    if(state.questionBank.ai.length && !force) return state.questionBank.ai;
    var idx = knowledge(), allSec = [], allTerms = [], out = [];
    idx.forEach(function(e){
      cleanSections(e).forEach(function(s){ if(allSec.indexOf(s) < 0) allSec.push(s); });
      (e.terms || []).forEach(function(t){ if(t && t.word) allTerms.push({ word:t.word, def:t.def, no:e.no }); });
    });
    idx.forEach(function(e){
      var n = Number(e.no) || 1, title = String(e.title || ("第 " + n + " 章")).trim();
      var secs = cleanSections(e), terms = e.terms || [];
      var opts = [], answer = 0, exp = "", stem = "";
      if(terms.length){
        var tk = terms[0];
        var pool = allTerms.filter(function(t){ return t.no !== n && t.word !== tk.word && t.word.length <= 18; })
          .map(function(t){ return t.word; });
        var guard = 0;
        while(pool.length < 3 && guard++ < 12){
          var s = allSec[(n * 3 + guard) % allSec.length] || ("第 " + n + " 章其他概念");
          if(opts.indexOf(s) < 0 && s !== tk.word && pool.indexOf(s) < 0) pool.push(s);
        }
        opts = [tk.word, pool[0] || "项目计划书", pool[1] || "测试报告", pool[2] || "用户手册"];
        stem = "教材第 " + n + " 章《" + title.replace(/^第\s*\d+\s*章\s*/, "") + "》中，“" + tk.word + "”的主要含义是？";
        exp = tk.def || ("参见教材第 " + n + " 章术语表");
      } else if(secs.length){
        var own = secs[0];
        var others = allSec.filter(function(s){ return secs.indexOf(s) < 0 && s.length <= 24; });
        opts = [own, others[(n * 2) % others.length] || "立项与预算审批",
          others[(n * 2 + 5) % others.length] || "测试环境部署",
          others[(n * 2 + 9) % others.length] || "项目复盘会议"];
        stem = "下列哪一项属于教材第 " + n + " 章《" + title.replace(/^第\s*\d+\s*章\s*/, "") + "》的知识小节？";
        exp = "“" + own + "”是第 " + n + " 章的小节；本章还包含：" + secs.slice(1, 4).join("、");
      }
      if(opts.length >= 2){
        var shift = n % opts.length;
        opts = opts.slice(shift).concat(opts.slice(0, shift));
        out.push({ id:"ai-" + n + "-c", source:"ai", type:"choice", chapter:n, chapterTitle:title,
          stem:stem, options:opts, answer:opts.indexOf(terms.length ? terms[0].word : secs[0]),
          exp:exp, creator:"AI 依教材编写", time:now() });
      }
      var refs = secs.slice(0, 3);
      if(!refs.length) refs = terms.slice(0, 3).map(function(t){ return t.word + "：" + (t.def || ""); });
      out.push({ id:"ai-" + n + "-s", source:"ai", type:"short", chapter:n, chapterTitle:title,
        stem:"结合教材第 " + n + " 章《" + title.replace(/^第\s*\d+\s*章\s*/, "") + "》，简述本章的核心要点（至少 2 项）。",
        options:[], answer:refs.join("；") || "参见教材第 " + n + " 章正文",
        exp:"参考教材第 " + n + " 章：" + (refs.join("；") || "见章节正文"),
        creator:"AI 依教材编写", time:now() });
    });
    state.questionBank.ai = out;
    return out;
  }
  function parseBankText(text){
    var lines = String(text || "").split(/\r?\n/), items = [], errors = [];
    for(var i=0;i<lines.length;i++){
      var line = String(lines[i] || "").trim();
      if(!line || /^(题型|type)[,|\t]/.test(line)) continue;
      var cols = line.indexOf("|") > -1 ? line.split("|") : line.split(/[,，\t]/);
      cols = cols.map(function(x){ return String(x || "").trim(); });
      var rawType = (cols[0] || "").toLowerCase();
      var type = /选择|单选|choice/.test(rawType) ? "choice" : (/简答|填空|short/.test(rawType) ? "short" : "");
      var chRaw = String(cols[1] || "").replace(/[^\d]/g, "");
      var chapter = parseInt(chRaw, 10);
      var stem = cols[2] || "";
      var options = (cols[3] || "").split(/[;；]/).map(function(x){ return x.trim(); }).filter(Boolean);
      var ansRaw = cols[4] || "";
      var exp = cols[5] || "";
      if(!type){ errors.push("第 " + (i+1) + " 行：题型须为「选择题」或「简答题」"); continue; }
      if(!(chapter >= 1 && chapter <= 9)){ errors.push("第 " + (i+1) + " 行：章节须为 1–9 的数字"); continue; }
      if(!stem){ errors.push("第 " + (i+1) + " 行：题干不能为空"); continue; }
      var answer = 0;
      if(type === "choice"){
        if(options.length < 2){ errors.push("第 " + (i+1) + " 行：选择题至少需要 2 个选项（用 ; 分隔）"); continue; }
        answer = parseInt(ansRaw, 10) - 1;
        if(!(answer >= 0 && answer < options.length)){ errors.push("第 " + (i+1) + " 行：正确答案序号须在 1–" + options.length + " 之间"); continue; }
      }
      items.push({ id:"t-" + uid("q"), source:"teacher", type:type, chapter:chapter,
        chapterTitle:"第 " + chapter + " 章", stem:stem, options:type === "choice" ? options : [],
        answer:type === "choice" ? answer : 0, refAnswer:type === "short" ? ansRaw : "",
        exp:exp, creator:(state.identity && state.identity.name) || "教师上传", time:now() });
    }
    return { items:items, errors:errors };
  }
  function quizBank(){
    ensureAIBank();
    var src = state.quizSource || "ai";
    var arr = (state.questionBank && state.questionBank[src]) || [];
    if(!arr.length && src === "teacher") arr = state.questionBank.ai || [];
    return arr.length ? arr : QUIZ;
  }
  function setQuizSource(src){
    if(src !== "ai" && src !== "teacher") return false;
    state.quizSource = src;
    state.quiz = { idx:0, picked:null, correct:0, answered:0 };
    ensureAIBank();
    if(src === "teacher" && !(state.questionBank.teacher || []).length){
      toast("教师题库为空，请先在「题库管理」上传，当前已回到 AI 教材题库", "warn");
      state.quizSource = "ai";
    }
    save(); renderQuiz(); return true;
  }

  /* ---------- 随堂闯关（支持 AI / 教师双来源题库） ---------- */
  function renderQuiz(){
    var body = el("isdQuizBody");
    if(!body) return;
    var bank = quizBank(), n = bank.length, q = bank[state.quiz.idx % n];
    var picked = state.quiz.picked;
    var src = state.quizSource === "teacher" ? "teacher" : "ai";
    var srcBar = '<div class="isd-quiz-src"><span>题库来源</span>' +
      '<button type="button" class="' + (src === "ai" ? 'on' : '') + '" onclick="ISADClassroom.setQuizSource(\'ai\')">AI 依教材编写</button>' +
      '<button type="button" class="' + (src === "teacher" ? 'on' : '') + '" onclick="ISADClassroom.setQuizSource(\'teacher\')">教师上传题库</button></div>';
    if(q.type === "short"){
      var shown = picked !== null && picked !== undefined;
      body.innerHTML = srcBar +
        '<div class="isd-quiz-meta">' + (q.source === "ai" ? "AI 依教材编写" : "教师上传") + ' · 教材第 ' + q.chapter + ' 章 · 简答题</div>' +
        '<div class="isd-quiz-q">第 ' + (state.quiz.idx % n + 1) + ' / ' + n + ' 题　' + esc(q.stem) + '</div>' +
        (shown ? '<div class="isd-quiz-exp"><b>参考答案</b> · ' + esc(q.answer || q.exp || "参见教材对应章节") + '</div>' +
          '<div class="isd-quiz-score"><span>简答题不计自动判分</span><span>累计 ' + state.quiz.correct + ' / ' + state.quiz.answered + '</span></div>' +
          '<div style="margin-top:12px"><button type="button" class="isd-dock-btn" onclick="ISADClassroom.nextQuiz()">下一题 →</button></div>'
          : '<div style="margin-top:12px"><button type="button" class="isd-dock-btn" onclick="ISADClassroom.answerQuiz(0)">查看参考答案</button></div>');
      renderQuick(); return;
    }
    var opts = q.options.map(function(o, i){
      var cls = "isd-quiz-opt";
      if(picked !== null && picked !== undefined){
        if(i === q.answer) cls += " right";
        else if(i === picked) cls += " wrong";
      }
      return '<button type="button" class="' + cls + '" onclick="ISADClassroom.answerQuiz(' + i + ')">' +
        String.fromCharCode(65+i) + '. ' + esc(o) + '</button>';
    }).join("");
    var feedback = "";
    if(picked !== null && picked !== undefined){
      var ok = picked === q.answer;
      feedback = '<div class="isd-quiz-exp"><b>' + (ok ? "答对了" : "再看一眼") + '</b> · ' + esc(q.exp || "参见教材对应章节") + '</div>' +
        '<div class="isd-quiz-score"><span>本题 ' + (ok ? "+1" : "+0") + '</span>' +
        '<span>累计 ' + state.quiz.correct + ' / ' + state.quiz.answered + '</span></div>' +
        '<div style="margin-top:12px"><button type="button" class="isd-dock-btn" onclick="ISADClassroom.nextQuiz()">下一题 →</button></div>';
    }
    body.innerHTML = srcBar +
      '<div class="isd-quiz-meta">' + (q.source === "ai" ? "AI 依教材编写" : "教师上传") + ' · 教材第 ' + q.chapter + ' 章 · 选择题</div>' +
      '<div class="isd-quiz-q">第 ' + (state.quiz.idx % n + 1) + ' / ' + n + ' 题　' + esc(q.stem) + '</div>' + opts + feedback;
    renderQuick();
  }
  function answerQuiz(i){
    var q = quizBank()[state.quiz.idx % quizBank().length];
    if(state.quiz.picked !== null && state.quiz.picked !== undefined) return false;
    state.quiz.picked = i;
    state.quiz.answered++;
    if(q.type === "choice" && i === q.answer) state.quiz.correct++;
    save(); renderQuiz(); return true;
  }
  function nextQuiz(){
    var n = quizBank().length;
    state.quiz.idx = (state.quiz.idx + 1) % n;
    state.quiz.picked = null; save(); renderQuiz();
  }

  /* ---------- 举手：仅学生 ---------- */
  function renderHand(){
    var teacherBox = el("isdHandList"), studentBox = el("isdMyHand");
    var id = state.identity || {};
    var rows = cls(state.hands);
    if(studentBox){
      var mine = rows.filter(function(h){ return h.sid === id.sid && !h.handled; })[0];
      studentBox.innerHTML = mine ? '<div class="isd-item"><span class="who">已举手</span><span class="txt">' +
        esc(mine.time) + '</span><button type="button" onclick="ISADClassroom.cancelHand()">取消</button></div>' :
        '<div class="isd-empty">你还没有举手。需要老师关注时点一下「我要举手」。</div>';
    }
    if(teacherBox){
      teacherBox.innerHTML = rows.length ? rows.map(function(h){
        return '<div class="isd-item' + (h.handled ? ' done' : '') + '"><span class="who">' + esc(h.name) + '</span>' +
          '<span class="sid">' + esc(h.sid) + '</span><span class="txt">' + esc(h.time) + '</span>' +
          (h.handled ? '<span class="time">已回应</span>' : '<button type="button" onclick="ISADClassroom.markHand(' + h.id + ')">标记已回应</button>') +
          '</div>';
      }).join("") : '<div class="isd-empty">本班暂无学生举手</div>';
    }
    renderQuick();
  }
  function raiseHand(){
    if(!requireRole("student", "举手")) return false;
    var dup = state.hands.filter(function(h){ return h.sid === state.identity.sid && !h.handled &&
      h.classCode === state.identity.classCode; })[0];
    if(dup){ toast("你已举过手，老师会看到你", "warn"); return false; }
    state.hands.unshift({ id:uid("h"), name:state.identity.name, sid:state.identity.sid,
      course:state.identity.course, className:state.identity.className,
      classCode:state.identity.classCode, time:now(), handled:false });
    save(); renderHand(); toast("已举手，本班教师工作台可见"); return true;
  }
  function cancelHand(){
    if(!requireRole("student", "取消举手")) return false;
    state.hands = state.hands.filter(function(h){ return !(h.sid === state.identity.sid && !h.handled &&
      h.classCode === state.identity.classCode); });
    save(); renderHand(); toast("已取消举手"); return true;
  }
  function markHand(id){
    if(!requireRole("teacher", "处理举手")) return false;
    state.hands.forEach(function(h){ if(h.id === id && inClass(h)) h.handled = true; });
    save(); renderHand(); toast("已标记为回应"); return true;
  }

  /* ---------- 提问与高能提问墙 ---------- */
  function renderAsk(){
    var box = el("isdMyQuestions");
    if(!box) return;
    var id = state.identity || {};
    var mine = cls(state.questions).filter(function(q){ return q.sid === id.sid; });
    box.innerHTML = mine.length ? mine.map(function(q){
      return '<div class="isd-item' + (q.handled ? ' done' : '') + '"><span class="txt">' + esc(q.text) +
        '</span><span class="time">' + esc(q.time) + (q.handled ? ' · 已处理' : '') + '</span></div>';
    }).join("") : '<div class="isd-empty">你还没有提问</div>';
    renderQuick();
  }
  function submitQuestion(){
    var input = el("isdAskInput");
    var text = input && input.value ? input.value.trim() : "";
    if(!text){ toast("请先写下你的问题", "warn"); return false; }
    if(!requireRole("student", "提问")) return false;
    state.questions.unshift({ id:uid("q"), name:state.identity.name, sid:state.identity.sid,
      course:state.identity.course, className:state.identity.className, classCode:state.identity.classCode,
      text:text, time:now(), handled:false, pinned:false });
    setVal("isdAskInput", "");
    save(); renderAsk(); renderQuestionWall(); toast("问题已上墙，本班教师端可查看"); return true;
  }
  function renderQuestionWall(){
    var wall = el("isdQWallList");
    if(!wall) return;
    var qs = cls(state.questions).slice().sort(function(a,b){ return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); });
    wall.innerHTML = qs.length ? qs.map(function(q){
      return '<div class="isd-hot' + (q.pinned ? ' pinned' : '') + '">' +
        '<span class="badge">' + (q.pinned ? '已置顶' : '高能提问') + '</span>' +
        '<span class="meta">' + esc(q.name) + ' · ' + esc(q.sid) + ' · ' + esc(q.className) + '</span>' +
        '<p>' + esc(q.text) + '</p><div class="acts">' +
        '<button type="button" onclick="ISADClassroom.pinQuestion(' + q.id + ')">' + (q.pinned ? '取消置顶' : '置顶') + '</button>' +
        '<button type="button" onclick="ISADClassroom.doneQuestion(' + q.id + ')">' + (q.handled ? '恢复待处理' : '标记已处理') + '</button>' +
        '<span class="time">' + esc(q.time) + '</span></div></div>';
    }).join("") : '<div class="isd-empty">本班暂无提问上墙</div>';
  }
  function pinQuestion(id){
    if(!requireRole("teacher", "置顶提问")) return false;
    state.questions.forEach(function(q){ if(q.id === id && inClass(q)) q.pinned = !q.pinned; });
    save(); renderQuestionWall(); return true;
  }
  function doneQuestion(id){
    if(!requireRole("teacher", "处理提问")) return false;
    state.questions.forEach(function(q){ if(q.id === id && inClass(q)) q.handled = !q.handled; });
    save(); renderQuestionWall(); return true;
  }

  /* ---------- 课堂公告：发布 + 未读弹窗提醒 ---------- */
  function isReadNotice(nid){
    var sid = state.identity && state.identity.sid ? state.identity.sid : "";
    return (state.readNotices || []).indexOf(sid + ":" + nid) > -1;
  }
  function markReadNotice(nid){
    var sid = state.identity && state.identity.sid ? state.identity.sid : "";
    var k = sid + ":" + nid;
    if((state.readNotices || []).indexOf(k) < 0) state.readNotices.push(k);
    save();
  }
  function countUnread(){
    if(role() !== "student") return 0;
    return cls(state.notices).filter(function(n){ return !isReadNotice(n.id); }).length;
  }
  function publishNotice(){
    if(!requireRole("teacher", "发布课堂公告")) return false;
    var title = val("isdNoticeTitle"), body = val("isdNoticeBody");
    if(!title || !body){ toast("请填写公告标题与正文", "warn"); return false; }
    state.notices.unshift({ id:uid("n"), classCode:state.identity.classCode, title:title, body:body,
      author:state.identity.name, time:now(), pinned:false });
    setVal("isdNoticeTitle", ""); setVal("isdNoticeBody", "");
    save(); renderNoticeTeacher(); renderNoticeStudent(); renderQuick();
    toast("公告已发布给班级 " + state.identity.classCode + "，学生端会弹窗提醒");
    return true;
  }
  function renderNoticeTeacher(){
    var box = el("isdNoticeList");
    if(!box) return;
    if(role() !== "teacher"){ box.innerHTML = '<div class="isd-empty">仅教师身份可见</div>'; return; }
    var ns = cls(state.notices);
    box.innerHTML = ns.length ? ns.map(function(n){
      return '<div class="isd-card"><b>' + esc(n.title) + '</b><small>' + esc(n.author) + ' · ' + esc(n.time) + '</small>' +
        '<p>' + esc(n.body) + '</p><div class="acts"><button type="button" onclick="ISADClassroom.deleteNotice(' + n.id + ')">撤回</button></div></div>';
    }).join("") : '<div class="isd-empty">本班暂无公告，可在上方发布。</div>';
  }
  function deleteNotice(id){
    if(!requireRole("teacher", "撤回公告")) return false;
    state.notices = state.notices.filter(function(n){ return !(n.id === id && inClass(n)); });
    save(); renderNoticeTeacher(); renderNoticeStudent(); renderQuick(); toast("公告已撤回"); return true;
  }
  function renderNoticeStudent(){
    var box = el("isdNoticeStuList");
    if(!box) return;
    if(role() !== "student"){ box.innerHTML = '<div class="isd-empty">仅学生身份可见</div>'; return; }
    var ns = cls(state.notices);
    box.innerHTML = ns.length ? ns.map(function(n){
      var unread = !isReadNotice(n.id);
      return '<div class="isd-card' + (unread ? ' unread' : '') + '">' +
        (unread ? '<span class="tag hot">未读</span>' : '') + '<b>' + esc(n.title) + '</b>' +
        '<small>' + esc(n.author) + ' · ' + esc(n.time) + '</small><p>' + esc(n.body) + '</p>' +
        '<div class="acts"><button type="button" onclick="ISADClassroom.showNotice(' + n.id + ')">查看并确认</button></div></div>';
    }).join("") : '<div class="isd-empty">本班暂无课堂公告</div>';
    renderQuick();
  }
  function showNotice(id){
    var n = null;
    cls(state.notices).forEach(function(x){ if(x.id === id) n = x; });
    if(n) fillNoticeModal(n);
    return !!n;
  }
  function fillNoticeModal(n){
    var heading = el("isdNoticeModalTitle");
    if(heading) heading.textContent = n.title || "课堂公告";
    var body = el("isdNoticeModalBody");
    if(body) body.textContent = n.body || "";
    var meta = el("isdNoticeModalMeta");
    if(meta) meta.textContent = (n.author || "授课教师") + " · " + (n.time || "") + " · 班级 " + (n.classCode || "");
    var modal = el("isdNoticeModal");
    if(modal){ modal.setAttribute("data-nid", n.id); hidden(modal, false); }
    markReadNotice(n.id);
    renderNoticeStudent(); renderQuick();
  }
  function maybeShowNoticeModal(){
    if(role() !== "student") return false;
    var unread = cls(state.notices).filter(function(n){ return !isReadNotice(n.id); });
    if(!unread.length) return false;
    fillNoticeModal(unread[0]);
    return true;
  }
  function ackNotice(){
    var modal = el("isdNoticeModal");
    hidden(modal, true);
    if(!maybeShowNoticeModal()) maybeShowSigninModal();
    return true;
  }

  /* ---------- 课堂作业与多格式文件登记 ---------- */
  function publishAssignment(){
    if(!requireRole("teacher", "发布课堂作业")) return false;
    var title = val("isdAssignTitle"), desc = val("isdAssignDesc"), due = val("isdAssignDue");
    if(!title){ toast("请填写作业标题", "warn"); return false; }
    state.assignments.unshift({ id:uid("a"), classCode:state.identity.classCode, title:title, desc:desc,
      due:due || "不限", author:state.identity.name, time:now() });
    setVal("isdAssignTitle", ""); setVal("isdAssignDesc", ""); setVal("isdAssignDue", "");
    save(); renderAssignTeacher(); renderAssignStudent(); renderQuick();
    toast("作业已发布给班级 " + state.identity.classCode);
    return true;
  }
  function deleteAssignment(id){
    if(!requireRole("teacher", "删除作业")) return false;
    state.assignments = state.assignments.filter(function(a){ return !(a.id === id && inClass(a)); });
    state.submissions = state.submissions.filter(function(s){ return s.assignmentId !== id; });
    save(); renderAssignTeacher(); renderAssignStudent(); renderQuick(); toast("作业已删除"); return true;
  }
  function findAssignment(id){
    var found = null;
    cls(state.assignments).forEach(function(a){ if(a.id === id) found = a; });
    return found;
  }
  function renderAssignTeacher(){
    var box = el("isdAssignList");
    if(!box) return;
    if(role() !== "teacher"){ box.innerHTML = '<div class="isd-empty">仅教师身份可见</div>'; return; }
    var as = cls(state.assignments);
    box.innerHTML = as.length ? as.map(function(a){
      var subs = cls(state.submissions).filter(function(s){ return s.assignmentId === a.id; });
      return '<div class="isd-card"><b>' + esc(a.title) + '</b>' +
        '<small>截止：' + esc(a.due) + ' · ' + esc(a.author) + ' · ' + esc(a.time.slice(0,10)) + '</small>' +
        (a.desc ? '<p>' + esc(a.desc) + '</p>' : '') +
        '<div class="acts"><button type="button" onclick="ISADClassroom.openSubmissions(\'' + a.id + '\')">查看提交（' + subs.length + '）</button>' +
        '<button type="button" onclick="ISADClassroom.deleteAssignment(\'' + a.id + '\')">删除</button></div></div>';
    }).join("") : '<div class="isd-empty">本班暂无作业，可在上方发布。</div>';
  }
  function renderAssignStudent(){
    var box = el("isdAssignStuList");
    if(!box) return;
    if(role() !== "student"){ box.innerHTML = '<div class="isd-empty">仅学生身份可见</div>'; return; }
    var as = cls(state.assignments), id = state.identity || {};
    box.innerHTML = as.length ? as.map(function(a){
      var mine = cls(state.submissions).filter(function(s){ return s.assignmentId === a.id && s.sid === id.sid; })[0];
      var form = mine
        ? '<div class="isd-sub-done">已提交 ' + (mine.files || []).length + ' 个文件 · ' + esc(mine.time) +
          (mine.grade ? ' · 评分 ' + esc(mine.grade) : '') + (mine.comment ? '<br>教师评语：' + esc(mine.comment) : '') + '</div>'
        : '<div class="isd-upload-row"><input type="file" multiple id="isdFile_' + esc(a.id) + '" accept="' +
          "." + ALLOW_EXT.join(",.") + '"><textarea id="isdNote_' + esc(a.id) + '" placeholder="提交说明（可选）"></textarea>' +
          '<button type="button" onclick="ISADClassroom.submitAssignment(\'' + a.id + '\')">提交作业文件</button></div>';
      return '<div class="isd-card"><b>' + esc(a.title) + '</b>' +
        '<small>截止：' + esc(a.due) + ' · ' + esc(a.author) + '</small>' +
        (a.desc ? '<p>' + esc(a.desc) + '</p>' : '') + form + '</div>';
    }).join("") : '<div class="isd-empty">本班暂无课堂作业</div>';
    renderQuick();
  }
  function collectFiles(input){
    var list = (input && input.files) ? input.files : [];
    var out = [], skipped = [];
    for(var i=0;i<list.length;i++){
      var f = list[i];
      var nm = String(f.name || ""), ext = (nm.split(".").pop() || "").toLowerCase();
      if(ALLOW_EXT.indexOf(ext) < 0){ skipped.push(nm); continue; }
      out.push({ file:f, name:nm, size:Number(f.size) || 0, sizeText:sizeText(f.size),
        ext:ext, kind:kindOf(ext), kindLabel:KIND_LABEL[kindOf(ext)],
        dataUrl:"", preview:"", stored:"meta", lastModified:f.lastModified || 0 });
    }
    if(skipped.length) toast("已跳过不支持的格式：" + skipped.join("、"), "warn");
    return out;
  }
  function readFileIntoRecord(rec, done){
    var f = rec.file;
    if(!f || !window.FileReader){ done(); return; }
    try {
      var reader = new FileReader();
      var asText = TEXT_EXT.indexOf(rec.ext) > -1 && rec.size <= MAX_TEXT_PREVIEW;
      reader.onload = function(){
        try {
          if(asText) rec.preview = String(reader.result || "").slice(0, 600);
          if(rec.size <= MAX_INLINE) rec.dataUrl = String(reader.result || "");
          rec.stored = rec.dataUrl ? "local" : "meta";
        } catch(e){}
        done();
      };
      reader.onerror = function(){ done(); };
      if(asText) reader.readAsText(f, "utf-8");
      else if(rec.size <= MAX_INLINE) reader.readAsDataURL(f);
      else done();
    } catch(e){ done(); }
  }
  function submitAssignment(assignmentId){
    if(!requireRole("student", "提交作业")) return false;
    var a = findAssignment(assignmentId);
    if(!a){ toast("作业不存在或不属于本班", "warn"); return false; }
    var dup = cls(state.submissions).filter(function(s){ return s.assignmentId === assignmentId && s.sid === state.identity.sid; })[0];
    if(dup){ toast("你已提交过这份作业，如需重交请联系教师", "warn"); return false; }
    var files = collectFiles(el("isdFile_" + assignmentId));
    var note = val("isdNote_" + assignmentId);
    if(!files.length && !note){ toast("请选择作业文件或填写说明", "warn"); return false; }
    var rec = { id:uid("s"), classCode:state.identity.classCode, assignmentId:assignmentId,
      assignmentTitle:a.title, sid:state.identity.sid, name:state.identity.name,
      files:files.map(function(x){ return { name:x.name, size:x.size, sizeText:x.sizeText, ext:x.ext,
        kind:x.kind, kindLabel:x.kindLabel, dataUrl:"", preview:"", stored:"meta" }; }),
      note:note, time:now(), grade:"", comment:"", status:"待批阅" };
    state.submissions.unshift(rec);
    save(); renderAssignStudent(); renderAssignTeacher();
    var pending = files.length;
    files.forEach(function(f, idx){
      readFileIntoRecord(f, function(){
        rec.files[idx].dataUrl = f.dataUrl;
        rec.files[idx].preview = f.preview;
        rec.files[idx].stored = f.stored;
        if(--pending === 0) save();
      });
    });
    toast("已提交 " + files.length + " 个文件（本地演示登记；真实部署需接入文件存储）");
    return true;
  }
  function openSubmissions(assignmentId){
    if(!requireRole("teacher", "查看提交")) return false;
    var a = findAssignment(assignmentId);
    if(!a){ toast("作业不存在", "warn"); return false; }
    var subs = cls(state.submissions).filter(function(s){ return s.assignmentId === assignmentId; });
    var box = el("isdSubList"), title = el("isdSubTitle");
    if(title) title.textContent = "提交记录 · " + a.title;
    if(box){
      box.innerHTML = subs.length ? subs.map(function(s){
        var fl = (s.files || []).map(function(f, i){
          var dl = f.dataUrl
            ? '<button type="button" onclick="ISADClassroom.downloadSubmissionFile(\'' + s.id + '\',' + i + ')">下载</button>'
            : '<span class="time">仅元信息</span>';
          return '<div class="isd-file-row"><span class="tag">' + esc(f.kindLabel) + '</span>' +
            '<span class="fname">' + esc(f.name) + '</span><span class="time">' + esc(f.sizeText) + '</span>' + dl + '</div>';
        }).join("");
        return '<div class="isd-card"><b>' + esc(s.name) + '</b><span class="sid">' + esc(s.sid) + '</span>' +
          '<small>' + esc(s.time) + ' · ' + esc(s.status || "待批阅") + '</small>' +
          (s.note ? '<p>说明：' + esc(s.note) + '</p>' : '') + (fl || '<p>无附件</p>') +
          '<div class="acts"><input type="number" id="isdGrade_' + s.id + '" placeholder="分数" value="' + esc(s.grade) + '" style="width:76px">' +
          '<input type="text" id="isdComment_' + s.id + '" placeholder="评语" value="' + esc(s.comment) + '" style="flex:1;min-width:120px">' +
          '<button type="button" onclick="ISADClassroom.gradeSubmission(\'' + s.id + '\')">保存批阅</button></div></div>';
      }).join("") : '<div class="isd-empty">本班暂无提交</div>';
    }
    closePanels();
    hidden(el("isdSubPanel"), false);
    return true;
  }
  function gradeSubmission(subId){
    if(!requireRole("teacher", "批阅作业")) return false;
    var hit = null;
    cls(state.submissions).forEach(function(s){ if(s.id === subId) hit = s; });
    if(!hit) return false;
    hit.grade = val("isdGrade_" + subId);
    hit.comment = val("isdComment_" + subId);
    hit.status = "已批阅";
    save(); openSubmissions(hit.assignmentId);
    toast("已保存批阅结果");
    return true;
  }
  function downloadSubmissionFile(subId, idx){
    if(!state.identity){ toast("请先验证身份", "warn"); return false; }
    var hit = null;
    state.submissions.forEach(function(s){ if(s.id === subId && inClass(s)) hit = s; });
    var f = hit && hit.files && hit.files[idx];
    if(!f) return false;
    if(!f.dataUrl){ toast("大文件在本地演示中仅登记元信息；真实交付需服务端对象存储", "warn"); return false; }
    try {
      var a = document.createElement("a");
      a.href = f.dataUrl; a.download = f.name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      return true;
    } catch(e){ toast("当前环境不支持下载", "warn"); return false; }
  }

  /* ---------- 考勤：仅教师，按班级隔离 ---------- */
  function renderAttendance(){
    var box = el("isdAttList");
    if(!box) return;
    var c = myClass();
    var cc = state.identity ? state.identity.classCode : "";
    var rows = (c && c.members && c.members.length)
      ? c.members.map(function(m){ return { 学号:m.sid, 姓名:m.name, 状态:state.attendance[m.sid] ? state.attendance[m.sid].status : "正常" }; })
      : syncRoster();
    if(!rows.length){
      rows = DEMO_STUDENTS.map(function(s){ return { 学号:s.sid, 姓名:s.name, 状态:"正常" }; });
    }
    box.innerHTML = '<p class="isd-map-key">仅显示班级码 <b>' + esc(cc || "未加入班级") +
      '</b> 下已加入的学生；点姓名可快速切换请假 / 正常。</p>' + rows.map(function(r, i){
      var sid = String(r.学号 || ""), nm = String(r.姓名 || "");
      var st = state.attendance[sid] ? state.attendance[sid].status : (r.状态 || "正常");
      function btn(status, cls){
        return '<button type="button" class="' + cls + (st === status ? ' on' : '') +
          '" onclick="ISADClassroom.setAttendance(\'' + esc(sid) + '\',\'' + status + '\')">' + status + '</button>';
      }
      return '<div class="isd-att-row"><span class="nm" title="点击快速切换请假" onclick="ISADClassroom.setAttendance(\'' +
        esc(sid) + '\',\'' + (st === "请假" ? "正常" : "请假") + '\')">' + esc(nm) + '</span>' +
        '<span class="sid">' + esc(sid) + '</span>' + btn("正常","") + btn("请假","leave") + btn("缺勤","absent") + '</div>';
    }).join("");
  }
  function setAttendance(sid, status){
    if(!requireRole("teacher", "课堂点名")) return false;
    syncRoster();
    if(window.ClassFlow && window.ClassFlow.getRoster){
      var r = window.ClassFlow.getRoster();
      if(r && r.学生){
        r.学生.forEach(function(s){ if(String(s.学号) === String(sid)){ s.状态 = status; s.备注 = "课堂点名：" + status; } });
        try { localStorage.setItem(ROSTER_KEY, JSON.stringify(r)); } catch(e){}
      }
    }
    state.attendance[sid] = { status:status, time:now(), operator:(state.identity && state.identity.name) || "教师",
      classCode:state.identity.classCode };
    var c = myClass();
    if(c && c.members) c.members.forEach(function(m){ if(m.sid === sid) m.status = status; });
    save(); renderAttendance(); renderClass(); toast("已标记 " + sid + " 为" + status); return true;
  }

  /* ---------- 课程名单导入：粘贴 CSV / 上传 CSV·TXT ---------- */
  function parseRosterText(text){
    var lines = String(text || "").split(/\r?\n/), out = [], seen = {};
    for(var i=0;i<lines.length;i++){
      var line = String(lines[i] || "").trim();
      if(!line || (line.indexOf("学号") > -1 && line.indexOf("姓名") > -1)) continue;
      var p = line.split(/[,，\t;；]/).map(function(x){ return String(x || "").trim(); });
      var sid = "", nm = "", major = "未填写";
      if(p.length >= 4 && /^\d+$/.test(p[0]) && /^\d{6,12}$/.test(p[1])){
        sid = p[1]; nm = p[2]; major = p[3] || "未填写";
      } else if(p.length >= 2 && /^\d{6,12}$/.test(p[0])){
        sid = p[0]; nm = p[1]; major = p[2] || "未填写";
      }
      if(sid && nm && !seen[sid]){ seen[sid] = 1; out.push({ sid:sid, name:nm, major:major }); }
    }
    return out;
  }
  function syncRosterToClassFlow(rows, replace){
    var oldBySid = {};
    rosterRows().forEach(function(x){ oldBySid[String(x.学号)] = x; });
    state.roster = rows.map(function(r, i){
      var prev = oldBySid[String(r.sid)];
      return { "序号":i+1, "学号":r.sid, "姓名":r.name, "专业":r.major || "未填写",
        "状态":(prev && prev.状态) || "正常" };
    });
    if(window.ClassFlow && window.ClassFlow.getRoster){
      var r = window.ClassFlow.getRoster();
      if(r && r.学生){
        var list = state.roster.map(function(x){
          return { "序号":x.序号, "学号":x.学号, "姓名":x.姓名, "专业":x.专业, "状态":x.状态 };
        });
        if(replace){
          r.学生.length = 0;
          list.forEach(function(x){ r.学生.push(x); });
          r.更新时间 = now();
        } else {
          var map = {};
          r.学生.forEach(function(s){ map[String(s.学号)] = s; });
          list.forEach(function(x){
            if(map[x.学号]){ map[x.学号].姓名 = x.姓名; map[x.学号].专业 = x.专业; }
            else r.学生.push(x);
          });
          r.更新时间 = now();
        }
        try { localStorage.setItem(ROSTER_KEY, JSON.stringify(r)); } catch(e){}
      }
    }
  }
  /* 教师导入/装载演示名单：整表覆盖本班名单与成员，作为学生准入的唯一依据 */
  function mergeMembers(rows, source){
    var c = myClass();
    if(!c) return 0;
    if(!Array.isArray(rows) || !rows.length) return 0;
    var clean = [], seen = {};
    rows.forEach(function(r){
      var sid = String(r.sid || r.学号 || "").trim();
      var nm = normalizeName(r.name || r.姓名 || "");
      if(!sid || !nm || seen[sid]) return;
      seen[sid] = 1;
      clean.push({ sid:sid, name:nm, major:String(r.major || r.专业 || "未填写").trim() || "未填写" });
    });
    if(!clean.length) return 0;
    var oldMembers = {}, keepStatus = {};
    (c.members || []).forEach(function(m){ oldMembers[m.sid] = m; });
    rosterRows().forEach(function(x){ keepStatus[String(x.学号)] = x.状态; });
    c.members = clean.map(function(r){
      var prev = oldMembers[r.sid];
      return { sid:r.sid, name:r.name, major:r.major,
        joinedAt: prev ? prev.joinedAt : now(),
        status: prev ? (prev.status || attStatus(r.sid)) : attStatus(r.sid) };
    });
    state.rosterSource = source || "teacher";
    state.rosterAt = now();
    syncRosterToClassFlow(clean, true);
    /* 若当前已登录学生不在新名单中，立即失效 */
    if(state.identity && state.identity.role === "student" &&
       !rosterMatch(state.identity.sid, state.identity.name)){
      state.identity = null; state.draftRole = "student";
    }
    save(); refreshAll();
    return clean.length;
  }
  function importClassRoster(){
    if(!requireRole("teacher", "导入课程名单")) return false;
    var text = val("isdRosterText");
    var f = el("isdRosterFile");
    if(!text && f && f.files && f.files[0]){
      toast("正在读取名单文件…");
      try {
        var reader = new FileReader();
        reader.onload = function(){
          var rows = parseRosterText(reader.result);
          var n = mergeMembers(rows, "teacher");
          toast(n ? ("已读取名单 " + n + " 人，并覆盖为本班课程名单") : "未识别到有效名单行（需含学号与姓名）", n ? "" : "warn");
        };
        reader.readAsText(f.files[0], "utf-8");
        return true;
      } catch(e){ toast("文件读取失败，请改用粘贴 CSV 文本", "warn"); return false; }
    }
    var list = parseRosterText(text);
    if(!list.length){ toast("请先粘贴名单或选择 CSV/TXT 文件，格式：学号,姓名,专业", "warn"); return false; }
    var n = mergeMembers(list, "teacher");
    if(!n){ toast("名单中没有有效的学号与姓名", "warn"); return false; }
    toast("已导入 " + n + " 人并覆盖本班课程名单，学生须以该名单学号+姓名准入");
    return true;
  }
  function loadDemoRoster(){
    if(!requireRole("teacher", "装载演示名单")) return false;
    var rows = DEMO_STUDENTS.map(function(s){ return { sid:s.sid, name:s.name, major:s.major }; });
    var n = mergeMembers(rows, "demo");
    toast("已装载演示名单 " + n + " 人，作为本班课程名单");
    return true;
  }

  /* ---------- 课堂动态密码 + 同位置核验签到（限时窗口） / 同位置免密码签退 ---------- */
  var lastSignOpt = { locOn:true, radius:80, durationMin:SIGNIN_DEFAULT_MIN };
  var lastOutOpt  = { radius:80, durationMin:SIGNOUT_DEFAULT_MIN };
  var liveFix = null;   /* 学生端本次签到弹窗内获取到的位置缓存，不落盘 */
  function signinOpen(t){
    if(!t || !t.active) return false;
    if(t.expiresAt && Date.now() > Number(t.expiresAt)) return false;
    return true;
  }
  function signoutTask(cc){ return (state.signout || {})[cc] || null; }
  function signoutRec(cc, sid){ var t = signoutTask(cc); return t && t.records ? t.records[sid] : null; }
  function signoutOpen(t){
    if(!t || !t.active) return false;
    if(t.expiresAt && Date.now() > Number(t.expiresAt)) return false;
    return true;
  }
  function remainText(expiresAt){
    if(!expiresAt) return "--:--";
    var ms = Number(expiresAt) - Date.now();
    if(ms <= 0) return "00:00";
    var s = Math.ceil(ms / 1000), m = Math.floor(s / 60);
    s = s % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }
  function clockOf(iso){ return (iso || "").slice(11, 19); }
  /* 出勤总览：签到 / 签退 / 请假 / 补签 / 完整出勤 的实时统计（教师端直接可见） */
  function attendanceSummary(c){
    var ms = (c && c.members) || [];
    var out = { total:ms.length, leave:0, signed:0, manual:0, unsigned:0, signedOut:0,
      unsignedOut:0, full:0, signOnly:0, outOnly:0, absent:0, signoutPublished:false, rows:[] };
    var so = c ? signoutTask(c.code) : null;
    out.signoutPublished = !!(so && so.startAt);
    out.rows = ms.map(function(m){
      var a = attStatus(m.sid), rec = signRec(c.code, m.sid), orec = signoutRec(c.code, m.sid);
      var r = { sid:m.sid, name:m.name, att:a, signin:rec || null, signout:orec || null, state:"" };
      if(a === "请假"){
        r.state = "请假"; out.leave++;
        if(orec) out.signedOut++;
        return r;
      }
      if(rec){
        out.signed++;
        if(rec.manual || rec.method === "教师线下补签") out.manual++;
      } else {
        out.unsigned++; out.absent++;
      }
      if(orec) out.signedOut++;
      if(rec && orec){ r.state = "完整出勤"; out.full++; }
      else if(rec){ r.state = out.signoutPublished ? "已签到未签退" : "已签到"; out.signOnly++; }
      else if(orec){ r.state = "仅签退"; out.outOnly++; }
      else { r.state = "未签到"; }
      if(out.signoutPublished && !orec) out.unsignedOut++;
      return r;
    });
    return out;
  }
  function makeSignCode(){
    return String(1000 + Math.floor(Math.random() * 9000));
  }
  function roundCoord(n){ return Math.round(Number(n) * 10000) / 10000; }
  function fmtDist(d){ d = Number(d) || 0; return d >= 100 ? String(Math.round(d)) : String(Math.round(d * 10) / 10); }
  /* Haversine 球面距离（米） */
  function distanceM(a, b){
    if(!a || !b) return Infinity;
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (Number(b.lat) - Number(a.lat)) * rad;
    var dLng = (Number(b.lng) - Number(a.lng)) * rad;
    var la1 = Number(a.lat) * rad, la2 = Number(b.lat) * rad;
    var s = Math.sin(dLat/2) * Math.sin(dLat/2) +
      Math.cos(la1) * Math.cos(la2) * Math.sin(dLng/2) * Math.sin(dLng/2);
    return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(Math.max(0, 1 - s)));
  }
  function geoSupported(){
    return !!(typeof navigator !== "undefined" && navigator.geolocation &&
      typeof navigator.geolocation.getCurrentPosition === "function");
  }
  function locateOnce(ok, fail){
    if(!geoSupported()){
      fail({ code:0, message:"当前浏览器或页面不支持定位（需 HTTPS 或 localhost）" });
      return;
    }
    var done = false, timer = null;
    function finish(fn, arg){
      if(done) return; done = true;
      try { if(timer) clearTimeout(timer); } catch(e){}
      fn(arg);
    }
    try {
      timer = setTimeout(function(){ finish(fail, { code:3, message:"定位超时，请重试" }); }, 12000);
    } catch(e){}
    try {
      navigator.geolocation.getCurrentPosition(function(p){
        var co = p && p.coords;
        if(!co || isNaN(Number(co.latitude)) || isNaN(Number(co.longitude))){
          finish(fail, { code:2, message:"定位结果无效" }); return;
        }
        finish(ok, { lat:Number(co.latitude), lng:Number(co.longitude),
          acc:Math.max(0, Number(co.accuracy) || 0), at:Date.now() });
      }, function(e){
        var m = (e && e.code === 1) ? "定位权限被拒绝，请在浏览器地址栏允许定位"
          : ((e && e.code === 3) ? "定位超时，请重试" : "无法获取当前位置（请确认系统定位已开启）");
        finish(fail, { code:(e && e.code) || 2, message:m });
      }, { enableHighAccuracy:true, timeout:10000, maximumAge:0 });
    } catch(e){
      finish(fail, { code:2, message:"定位调用失败" });
    }
  }
  function readSigninOptions(prev){
    var cb = el("isdSignLocOn");
    var locOn = (cb && typeof cb.checked === "boolean") ? cb.checked
      : (prev ? prev.locOn !== false : true);
    var radEl = el("isdSignRadius");
    var rv = (radEl && radEl.value !== "" && radEl.value != null) ? parseInt(radEl.value, 10) : NaN;
    if(!(rv >= 10 && rv <= 1000)) rv = (prev && prev.radius) ? prev.radius : (lastSignOpt.radius || 80);
    var durEl = el("isdSignDuration");
    var dv = (durEl && durEl.value !== "" && durEl.value != null) ? parseInt(durEl.value, 10) : NaN;
    if(!(dv >= SIGN_MIN_MIN && dv <= SIGN_MAX_MIN))
      dv = (prev && prev.durationMin) ? prev.durationMin : (lastSignOpt.durationMin || SIGNIN_DEFAULT_MIN);
    return { locOn:!!locOn, radius:rv, durationMin:dv };
  }
  function signinInlineError(msg){
    var err = el("isdSignError");
    if(err){ err.textContent = msg; err.hidden = false; }
    toast(msg, "warn");
    return false;
  }
  function setSigninLocUi(cls, text){
    var box = el("isdSignLocBox"), txt = el("isdSignLocText");
    if(box) box.className = "isd-sign-loc" + (cls ? " " + cls : "");
    if(txt) txt.textContent = text || "";
  }
  function publishSignin(){
    if(!requireRole("teacher", "发布动态签到密码")) return false;
    var c = myClass();
    if(!c){ toast("未找到当前班级", "warn"); return false; }
    var prev = signTask(c.code);
    var opt = readSigninOptions(prev);
    lastSignOpt = { locOn:!!opt.locOn, radius:opt.radius, durationMin:opt.durationMin };
    var errBox = el("isdSignLocError");
    if(errBox){ errBox.textContent = ""; errBox.hidden = true; }
    function commit(anchor){
      var old = state.signin[c.code];
      if(!state.signin) state.signin = {};
      var nowMs = Date.now();
      state.signin[c.code] = {
        code:makeSignCode(), issuedAt:now(), issuedAtMs:nowMs, active:true,
        durationMin:opt.durationMin, expiresAt:nowMs + opt.durationMin * 60000,
        locOn:!!opt.locOn, radius:opt.radius, anchor:anchor || null,
        records:(old && old.records) ? old.records : {}
      };
      save(); refreshAll();
      toast("已发布动态签到密码 " + state.signin[c.code].code +
        (opt.locOn ? "（需在半径 " + opt.radius + " 米内签到）" : "（仅密码签到，未启用位置核验）") +
        "，签到窗口 " + opt.durationMin + " 分钟；超时未签可由教师线下补签");
    }
    if(!opt.locOn){ commit(null); return true; }
    var eb = el("isdSignLocError");
    if(eb){ eb.textContent = "正在获取教师机位置作为教室锚点，请在浏览器弹窗中允许定位…"; eb.hidden = false; }
    var finished = false, ret = false;
    locateOnce(function(pos){
      finished = true; ret = true;
      commit({ lat:roundCoord(pos.lat), lng:roundCoord(pos.lng),
        acc:Math.round(pos.acc), at:now() });
    }, function(err){
      finished = true; ret = false;
      var msg = "无法获取教师机位置（" + err.message + "），签到未发布。请允许浏览器定位后重试；或取消勾选「同位置核验」仅用动态密码发布。";
      var box = el("isdSignLocError");
      if(box){ box.textContent = msg; box.hidden = false; }
      toast("位置获取失败，签到未发布", "warn");
    });
    return finished ? ret : true;
  }
  function closeSignin(){
    if(!requireRole("teacher", "结束签到")) return false;
    var c = myClass(), t = c && signTask(c.code);
    if(!t){ toast("当前没有进行中的签到", "warn"); return false; }
    var wasOpen = signinOpen(t);
    t.active = false; if(wasOpen) t.closedAt = now();
    save(); refreshAll();
    toast(wasOpen ? "已提前结束签到；未签到同学可线下找老师补签" : "本次签到已关闭"); return true;
  }
  function refreshStudentFix(t){
    setSigninLocUi("locating", "正在获取你的位置，需在教室半径 " + (t.radius || 80) + " 米内…");
    locateOnce(function(pos){
      var modal = el("isdSignModal");
      if(modal && modal.hidden) return;
      liveFix = pos;
      if(!t.anchor){ setSigninLocUi("fail", "教师尚未设置教室位置锚点，请联系教师重新发布签到"); return; }
      var d = distanceM(pos, t.anchor), radius = Number(t.radius) || 80;
      var slack = Math.min(25, pos.acc || 0);
      if(d <= radius + slack){
        setSigninLocUi("ok", "位置已就绪：距教室约 " + fmtDist(d) + " 米（要求半径 " + radius + " 米内，定位精度 ±" + Math.round(pos.acc) + " 米）");
      } else {
        setSigninLocUi("fail", "当前位置距教室约 " + fmtDist(d) + " 米，超出 " + radius + " 米签到范围");
      }
    }, function(err){
      var modal = el("isdSignModal");
      if(modal && modal.hidden) return;
      liveFix = null;
      setSigninLocUi("fail", "定位失败：" + err.message);
    });
  }
  function openSigninModal(){
    if(role() !== "student"){ toast("仅本班学生可签到", "warn"); return false; }
    var c = myClass(), t = c && signTask(c.code);
    if(!t || !t.active){ toast("教师尚未发布签到密码", "warn"); return false; }
    if(!signinOpen(t)){
      hidden(el("isdSignModal"), true);
      toast("签到窗口已关闭（发布后 " + (t.durationMin || SIGNIN_DEFAULT_MIN) + " 分钟内有效），请线下找老师补签", "warn");
      return false;
    }
    var id = state.identity;
    if(attStatus(id.sid) === "请假"){ toast("你已登记请假，本次免签到", "warn"); return false; }
    if(signRec(c.code, id.sid)){ toast("你已完成本次签到", "ok"); return false; }
    liveFix = null;
    setVal("isdSignInput", "");
    var err = el("isdSignError");
    if(err){ err.textContent = ""; err.hidden = true; }
    var meta = el("isdSignMeta");
    if(meta) meta.textContent = "班级 " + c.code + " · " + (id.name || "学生") + "（" + id.sid + "）· 请输入教师现场公布的动态密码" +
      (t.locOn ? "，并在教室半径 " + (t.radius || 80) + " 米内完成位置核验" : "（本次仅校验密码）");
    var winEl = el("isdSignModalLeft");
    if(winEl) winEl.textContent = remainText(t.expiresAt);
    var winBox = el("isdSignWindow");
    if(winBox) winBox.textContent = "签到窗口共 " + (t.durationMin || SIGNIN_DEFAULT_MIN) + " 分钟";
    var locBox = el("isdSignLocBox");
    if(locBox) locBox.hidden = !t.locOn;
    if(t.locOn) refreshStudentFix(t);
    else setSigninLocUi("", "");
    hidden(el("isdSignModal"), false);
    var inp = el("isdSignInput");
    if(inp && inp.focus) inp.focus();
    return true;
  }
  function signinPromptKey(code){ return "isd_signin_prompted::" + (SEAT_KEY || "solo") + "::" + (code || ""); }
  function markSigninPrompted(code){ try { sessionStorage.setItem(signinPromptKey(code), "1"); } catch(e){} }
  function closeSigninModal(){
    hidden(el("isdSignModal"), true);
    var c = myClass(), t = c && signTask(c.code);
    if(t) markSigninPrompted(t.code);
    return true;
  }
  function completeSignin(c, t, id, loc){
    if(!t.records) t.records = {};
    var rec = { time:now(), name:id.name, classCode:c.code };
    if(loc){
      rec.locOk = true;
      rec.distance = Math.round(loc.distance);
      rec.accuracy = Math.round(loc.acc || 0);
      rec.method = "动态密码+同位置核验";
    } else {
      rec.locOk = false;
      rec.method = "仅动态密码";
    }
    t.records[id.sid] = rec;
    save(); closeSigninModal(); renderClass(); renderAttendance(); renderQuick();
    toast(loc ? ("签到成功：" + id.name + "（" + id.sid + "）· 距教室约 " + Math.round(loc.distance) + " 米")
      : ("签到成功：" + id.name + "（" + id.sid + "）"));
    return true;
  }
  function verifySigninLocation(c, t, id, pos){
    if(!t.anchor) return signinInlineError("位置核验未通过：教师未设置教室位置锚点，请联系教师重新发布签到");
    var radius = Number(t.radius) || 80;
    var d = distanceM(pos, t.anchor);
    var slack = Math.min(25, Math.max(0, Number(pos.acc) || 0));
    if(d > radius + slack){
      liveFix = null;
      setSigninLocUi("fail", "位置核验未通过：当前距教室约 " + fmtDist(d) + " 米，超出 " + radius + " 米签到范围");
      return signinInlineError("位置核验未通过：你当前距教室约 " + fmtDist(d) + " 米，超出签到半径 " + radius + " 米，请回到教室后重试");
    }
    setSigninLocUi("ok", "位置核验通过：距教室约 " + fmtDist(d) + " 米（半径 " + radius + " 米）");
    return completeSignin(c, t, id, { distance:d, acc:pos.acc });
  }
  function submitSignin(){
    if(role() !== "student"){ closeSigninModal(); return false; }
    var c = myClass(), t = c && signTask(c.code), id = state.identity;
    if(!t || !t.active){ closeSigninModal(); toast("签到已结束", "warn"); return false; }
    if(!signinOpen(t)){
      closeSigninModal();
      toast("签到窗口已关闭（超过 " + (t.durationMin || SIGNIN_DEFAULT_MIN) + " 分钟），请线下找老师修改出勤 / 补签", "warn");
      return false;
    }
    var code = val("isdSignInput");
    if(code !== t.code){
      var err = el("isdSignError");
      if(err){ err.textContent = "密码不正确，请核对教师公布的 4 位动态密码"; err.hidden = false; }
      toast("签到密码错误，请重新输入", "warn");
      return false;
    }
    if(!t.locOn){ return completeSignin(c, t, id, null); }
    var cached = liveFix;
    if(cached && (Date.now() - cached.at) < 15000){
      return verifySigninLocation(c, t, id, cached);
    }
    /* 需要现场重新定位（异步回调后完成核验） */
    var finished = false, result = true;
    var eb = el("isdSignError");
    if(eb){ eb.textContent = ""; eb.hidden = true; }
    setSigninLocUi("locating", "正在获取你的位置并核验…");
    locateOnce(function(pos){
      finished = true;
      var modal = el("isdSignModal");
      if(modal && modal.hidden){ result = true; return; }
      liveFix = pos;
      result = verifySigninLocation(c, t, id, pos);
    }, function(e){
      finished = true; result = false;
      var modal = el("isdSignModal");
      if(modal && modal.hidden) return;
      setSigninLocUi("fail", "定位失败：" + e.message);
      signinInlineError("位置核验未通过：无法获取当前位置（" + e.message + "）。请允许浏览器定位后重试。");
    });
    return finished ? result : true;
  }
  function maybeShowSigninModal(){
    if(role() !== "student") return false;
    var c = myClass(), t = c && signTask(c.code), id = state.identity;
    if(!t || !t.active || !id) return false;
    if(!signinOpen(t)) return false;
    if(attStatus(id.sid) === "请假" || signRec(c.code, id.sid)) return false;
    try { if(sessionStorage.getItem(signinPromptKey(t.code)) === "1") return false; } catch(e){}
    var ok = openSigninModal();
    if(ok) markSigninPrompted(t.code);
    return ok;
  }

  /* ---------- 线下补签：未在签到窗口内签上的同学，教师可修改出勤 ---------- */
  function manualSignin(sid){
    if(!requireRole("teacher", "线下补签")) return false;
    var c = myClass();
    if(!c){ toast("未找到当前班级", "warn"); return false; }
    sid = String(sid || "");
    var m = null;
    (c.members || []).forEach(function(x){ if(x.sid === sid) m = x; });
    if(!m){ toast("未找到该学生，无法补签", "warn"); return false; }
    if(!state.signin) state.signin = {};
    if(!state.signin[c.code]){
      state.signin[c.code] = { code:"", issuedAt:now(), issuedAtMs:Date.now(), durationMin:SIGNIN_DEFAULT_MIN,
        expiresAt:0, active:false, closedAt:now(), locOn:false, radius:lastSignOpt.radius || 80,
        anchor:null, records:{} };
    }
    var t = state.signin[c.code];
    if(!t.records) t.records = {};
    var teacherName = (state.identity && state.identity.name) || "教师";
    t.records[sid] = { time:now(), name:m.name, classCode:c.code, locOk:false, manual:true,
      method:"教师线下补签", operator:teacherName };
    state.attendance[sid] = { status:"正常", time:now(), operator:teacherName, classCode:c.code, note:"线下补签" };
    save(); refreshAll();
    toast("已为 " + m.name + "（" + sid + "）线下补签，出勤统计已更新");
    return true;
  }

  /* ---------- 课堂签退：只做同位置核验，不需要动态密码 ---------- */
  function readSignoutOptions(){
    var radEl = el("isdOutRadius");
    var rv = (radEl && radEl.value !== "" && radEl.value != null) ? parseInt(radEl.value, 10) : NaN;
    if(rv >= 10 && rv <= 1000) lastOutOpt.radius = rv;
    var durEl = el("isdOutDuration");
    var dv = (durEl && durEl.value !== "" && durEl.value != null) ? parseInt(durEl.value, 10) : NaN;
    if(dv >= SIGN_MIN_MIN && dv <= SIGN_MAX_MIN) lastOutOpt.durationMin = dv;
    return { radius:lastOutOpt.radius || 80, durationMin:lastOutOpt.durationMin || SIGNOUT_DEFAULT_MIN };
  }
  function publishSignout(){
    if(!requireRole("teacher", "发布课堂签退")) return false;
    var c = myClass();
    if(!c){ toast("未找到当前班级", "warn"); return false; }
    var opt = readSignoutOptions();
    var sn = signTask(c.code);
    var anchor = (sn && sn.anchor) ? sn.anchor : null;
    var errBox = el("isdOutLocError");
    if(errBox){ errBox.textContent = ""; errBox.hidden = true; }
    function commit(anc){
      if(!state.signout) state.signout = {};
      var prev = state.signout[c.code];
      var nowMs = Date.now();
      state.signout[c.code] = {
        active:true, startAt:now(), startAtMs:nowMs, durationMin:opt.durationMin,
        expiresAt:nowMs + opt.durationMin * 60000, radius:opt.radius,
        anchor:{ lat:roundCoord(anc.lat), lng:roundCoord(anc.lng), acc:Math.round(anc.acc || 0), at:now() },
        records:(prev && prev.records) ? prev.records : {},
        method:"同位置核验（免密码）"
      };
      save(); refreshAll();
      toast("已发布课堂签退：窗口 " + opt.durationMin + " 分钟，学生在半径 " + opt.radius +
        " 米内点击「签退」即可，无需动态密码");
    }
    if(anchor){ commit(anchor); return true; }
    if(errBox){ errBox.textContent = "正在获取教师机位置作为签退锚点，请在浏览器弹窗中允许定位…"; errBox.hidden = false; }
    var finished = false, ret = false;
    locateOnce(function(pos){
      finished = true; ret = true; commit(pos);
    }, function(err){
      finished = true; ret = false;
      var msg = "无法获取教师机位置（" + err.message + "），签退未发布。请允许浏览器定位后重试，或先成功发布一次同位置签到以复用教室锚点。";
      var box = el("isdOutLocError");
      if(box){ box.textContent = msg; box.hidden = false; }
      toast("位置获取失败，签退未发布", "warn");
    });
    return finished ? ret : true;
  }
  function closeSignout(){
    if(!requireRole("teacher", "结束签退")) return false;
    var c = myClass(), o = c && signoutTask(c.code);
    if(!o){ toast("当前没有课堂签退", "warn"); return false; }
    var wasOpen = signoutOpen(o);
    o.active = false; if(wasOpen) o.closedAt = now();
    save(); refreshAll();
    toast(wasOpen ? "签退已结束，班级出勤统计已更新，可在「我的班级」查看出勤总览" : "签退已结束");
    return true;
  }
  function setSignoutUi(cls, text){
    var box = el("isdStuSignoutMsg");
    if(!box) return;
    box.hidden = false;
    box.className = "isd-sign-loc" + (cls ? " " + cls : "");
    var txt = el("isdStuSignoutText");
    if(txt) txt.textContent = text || "";
  }
  function submitSignout(){
    if(role() !== "student"){ toast("仅本班学生可签退", "warn"); return false; }
    var c = myClass(), id = state.identity, o = c && signoutTask(c.code);
    if(!o || !o.active){ toast("当前没有进行中的课堂签退", "warn"); return false; }
    if(!signoutOpen(o)){ toast("签退窗口已结束", "warn"); return false; }
    if(attStatus(id.sid) === "请假"){ toast("你已登记请假，无需签退", "warn"); return false; }
    if(signoutRec(c.code, id.sid)){ toast("你已完成本次签退", "ok"); return false; }
    if(!o.anchor){ toast("教师未设置教室位置锚点，请联系教师重新发布签退", "warn"); return false; }
    var radius = Number(o.radius) || 80;
    var btn = el("isdStuSignoutBtn");
    if(btn){ btn.disabled = true; btn.textContent = "正在核验位置…"; }
    function resetBtn(){ var b = el("isdStuSignoutBtn"); if(b){ b.disabled = false; b.textContent = "立即签退（位置核验）"; } }
    var finished = false, result = false;
    locateOnce(function(pos){
      finished = true;
      var d = distanceM(pos, o.anchor);
      var slack = Math.min(25, Math.max(0, Number(pos.acc) || 0));
      if(d > radius + slack){
        resetBtn();
        var msg = "签退位置核验未通过：你当前距教室约 " + fmtDist(d) + " 米，超出 " + radius + " 米范围，请回到教室后重试";
        setSignoutUi("fail", msg);
        toast(msg, "warn");
        result = false; return;
      }
      if(!o.records) o.records = {};
      o.records[id.sid] = { time:now(), name:id.name, classCode:c.code, locOk:true,
        distance:Math.round(d), accuracy:Math.round(pos.acc || 0), method:"同位置签退（免密码）" };
      save(); refreshAll();
      toast("签退成功：" + id.name + "（" + id.sid + "）· 距教室约 " + fmtDist(d) + " 米");
      result = true;
    }, function(err){
      finished = true; resetBtn();
      var msg = "签退位置核验失败：" + err.message + "。请允许浏览器定位后重试";
      setSignoutUi("fail", msg);
      toast(msg, "warn");
      result = false;
    });
    return finished ? result : true;
  }
  function renderSignoutBanner(){
    var bar = el("isdSignoutBanner");
    if(!bar) return;
    if(role() !== "student" || !state.identity){ hidden(bar, true); return; }
    var c = myClass(), o = c && signoutTask(c.code);
    if(!o || !signoutOpen(o) || attStatus(state.identity.sid) === "请假" ||
       signoutRec(c.code, state.identity.sid)){ hidden(bar, true); return; }
    var html = '<span>● 课堂签退进行中 · 剩余 <b id="isdStuOutBannerLeft">' + remainText(o.expiresAt) +
      '</b> · 在教室半径 ' + (o.radius || 80) + ' 米内点击即可（无需密码）</span>' +
      '<button type="button" onclick="ISADClassroom.submitSignout()">立即签退</button>';
    try { if(bar.innerHTML !== html) bar.innerHTML = html; } catch(e){}
    hidden(bar, false);
  }
  function updateSignClockDom(c){
    var t = c && signTask(c.code), o = c && signoutTask(c.code);
    if(t && t.active){
      var ts = remainText(t.expiresAt);
      ["isdSignLeftT","isdSignModalLeft","isdStuSignLeft"].forEach(function(id){
        var n = el(id); if(n) n.textContent = ts;
      });
    }
    if(o && o.active){
      var os = remainText(o.expiresAt);
      ["isdOutLeftT","isdStuOutLeft","isdStuOutBannerLeft"].forEach(function(id){
        var n = el(id); if(n) n.textContent = os;
      });
    }
  }
  function signClockTick(){
    var c = myClass();
    if(!c) return;
    var changed = false;
    var t = signTask(c.code);
    if(t && t.active && t.expiresAt && Date.now() > Number(t.expiresAt)){
      t.active = false; t.closedAt = now();
      save();
      if(role() === "teacher"){
        refreshAll();
        toast("签到窗口（" + (t.durationMin || SIGNIN_DEFAULT_MIN) + " 分钟）已到，自动关闭；未签到同学可点「补签」修改出勤");
      } else {
        hidden(el("isdSignModal"), true);
        refreshAll();
        toast("签到已超时关闭，请线下找老师修改出勤 / 补签", "warn");
      }
      changed = true;
    }
    var o = signoutTask(c.code);
    if(o && o.active && o.expiresAt && Date.now() > Number(o.expiresAt)){
      o.active = false; o.closedAt = now();
      save();
      if(role() === "teacher"){
        refreshAll();
        toast("签退窗口（" + (o.durationMin || SIGNOUT_DEFAULT_MIN) + " 分钟）已结束，班级出勤统计已生成");
      } else {
        refreshAll();
        toast("签退已截止");
      }
      changed = true;
    }
    if(!changed) updateSignClockDom(c);
  }

  /* ---------- 过程化数据入仓补丁 ---------- */
  function buildPatch(){
    syncRoster();
    var id = state.identity || {};
    var stamp = now().slice(0,10).replace(/-/g,"");
    return {
      "_说明":"本地演示生成的入仓补丁；真实写入仓库前须脱敏学号并经教师确认，不自动写生产云端",
      文件: "data/sessions/" + stamp + "-" + (id.className || "class").replace(/\s+/g,"") + ".json",
      课程: id.course || COURSE,
      班级: id.className || CLASS_NAME,
      班级码: id.classCode || "",
      操作人: id.name || "未认证",
      角色: id.role || "guest",
      身份核验: id.role === "teacher" ? "工号 + 教师口令" : (id.role === "student" ? "学号 + 姓名与教师导入课程名单一致 + 班级码" : "未核验"),
      生成时间: now(),
      字段口径:["学号","姓名","状态","状态变更时间","举手时间","提问内容","弹幕内容与发送时间",
        "课堂活跃度统计（仅教师可见；弹幕按全班 ≥15% 同学同内容共识口径计入）","随堂题目作答",
        "上课/下课与每节课考勤活跃归档","公告","作业提交文件元信息","课堂签到时间（窗口内）",
        "签到位置核验距离与定位精度","教师线下补签记录","课堂签退时间与位置核验距离（免密码）",
        "课程名单来源与导入时间","设备绑定与更换申请（原因与审批结果）"],
      名单来源: state.rosterSource === "teacher" ? "教师导入" : (state.rosterSource === "demo" ? "演示名单" : "未导入"),
      名单导入时间: state.rosterAt || "",
      名单: state.roster || [],
      考勤变更: state.attendance || {},
      课堂弹幕: cls(state.danmaku),
      当前课堂: state.lesson || null,
      题库: (function(){
        var b = state.questionBank || { ai:[], teacher:[] };
        return { AI依教材编写:(b.ai || []).length, 教师上传:(b.teacher || []).length,
          教师上传题目:(b.teacher || []).map(function(q){
            return { 题型:q.type === "choice" ? "选择题" : "简答题", 教材章节:q.chapter,
              题干:q.stem, 选项:q.options || [], 正确答案:q.type === "choice" ? (q.answer + 1) : (q.refAnswer || ""),
              解析:q.exp || "", 上传教师:q.creator, 上传时间:q.time };
          }) };
      })(),
      随堂题目: state.liveTask ? { 题干:state.liveTask.stem, 类型:state.liveTask.type,
        教材章节:state.liveTask.chapter || "自定义", 题源:state.liveTask.source === "teacher" ? "教师上传" : (state.liveTask.source === "ai" ? "AI依教材编写" : "教师手填"),
        限时秒数:state.liveTask.limitSec || 0, 截止时间:state.liveTask.deadline || "",
        发布教师:state.liveTask.teacher, 发布时间:state.liveTask.time, 状态:state.liveTask.status } : null,
      随堂作答: cls(state.taskAnswers).map(function(a){
        return { 题目:a.taskId, 学号:a.sid, 姓名:a.name, 选择:a.choice, 简答文本:a.text,
          文件:(a.files || []).map(function(f){ return { 名称:f.name, 类型:f.kindLabel, 大小:f.sizeText }; }),
          时间:a.time, 评分:a.grade, 评语:a.comment };
      }),
      每节课归档: (state.sessions || []).filter(function(s){ return s.classCode === (id.classCode || state.classCode); }),
      课堂签到: (function(){
        var out = [];
        for(var ck in (state.signin || {})){
          var t = state.signin[ck];
          out.push({ 班级码:ck, 发布时间:t.issuedAt, 状态:t.active ? "进行中" : "已结束",
            窗口分钟:t.durationMin || SIGNIN_DEFAULT_MIN, 截止时间:t.expiresAt ? new Date(t.expiresAt).toISOString() : "",
            关闭时间:t.closedAt || "",
            位置核验:t.locOn ? ("开启（半径 " + (t.radius || 80) + " 米）") : "未开启（仅动态密码）",
            教室锚点:t.anchor ? { 纬度:t.anchor.lat, 经度:t.anchor.lng, 定位精度米:t.anchor.acc } : null,
            签到记录:t.records || {} });   /* 动态密码本身不入仓 */
        }
        return out;
      })(),
      课堂签退: (function(){
        var out = [];
        for(var oc in (state.signout || {})){
          var o = state.signout[oc];
          out.push({ 班级码:oc, 发布时间:o.startAt, 状态:o.active ? "进行中" : "已结束",
            窗口分钟:o.durationMin || SIGNOUT_DEFAULT_MIN, 截止时间:o.expiresAt ? new Date(o.expiresAt).toISOString() : "",
            关闭时间:o.closedAt || "", 核验方式:"同位置核验（免动态密码）",
            位置半径米:o.radius || 80,
            教室锚点:o.anchor ? { 纬度:o.anchor.lat, 经度:o.anchor.lng, 定位精度米:o.anchor.acc } : null,
            签退记录:o.records || {} });
        }
        return out;
      })(),
      出勤总览: (function(){
        var c = (state.identity && state.identity.classCode) ? state.classes[state.identity.classCode] : null;
        if(!c) return null;
        var sm = attendanceSummary(c);
        return { 应到:sm.total, 请假:sm.leave, 已签到:sm.signed, 线下补签:sm.manual, 未签到:sm.unsigned,
          已签退:sm.signedOut, 完整出勤:sm.full, 已签到未签退:sm.signOnly, 仅签退:sm.outOnly, 缺勤:sm.absent,
          未签退:sm.unsignedOut, 名单明细:sm.rows.map(function(r){
            return { 学号:r.sid, 姓名:r.name, 请假:r.att === "请假", 签到时间:r.signin ? r.signin.time : "",
              签到方式:r.signin ? (r.signin.method || "") : "", 签到距离米:r.signin && r.signin.distance != null ? r.signin.distance : "",
              签退时间:r.signout ? r.signout.time : "",
              签退距离米:r.signout && r.signout.distance != null ? r.signout.distance : "", 出勤判定:r.state };
          }) };
      })(),
      设备绑定: Object.keys(state.deviceBindings || {}).map(function(k){
        var b = state.deviceBindings[k];
        return { 设备:b.deviceId || k, 绑定学号:b.sid, 绑定姓名:b.name, 绑定时间:b.boundAt,
          审批教师:b.approvedBy || "", 原绑定学号:b.fromSid || "", 原绑定姓名:b.fromName || "", 更换原因:b.reason || "" };
      }),
      设备更换申请: (state.deviceRequests || []).map(function(r){
        return { 申请编号:r.id, 设备:r.deviceId, 原绑定:r.fromName + "（" + r.fromSid + "）",
          申请更换为:r.toName + "（" + r.toSid + "）", 更换原因:r.reason, 提交时间:r.time,
          状态:({pending:"待教师审批",approved:"教师已同意",rejected:"教师已拒绝",invalid:"已失效",superseded:"被新申请替代"})[r.status] || r.status,
          审批时间:r.decidedAt || "", 审批教师:r.decidedBy || "" };
      }),
      举手记录: cls(state.hands),
      提问记录: cls(state.questions),
      课堂公告: cls(state.notices),
      课堂作业: cls(state.assignments),
      作业提交: cls(state.submissions).map(function(s){
        return { 作业:s.assignmentTitle, 学号:s.sid, 姓名:s.name, 说明:s.note, 时间:s.time,
          评分:s.grade, 评语:s.comment,
          文件:(s.files || []).map(function(f){ return { 名称:f.name, 类型:f.kindLabel, 大小:f.sizeText, 扩展名:f.ext, 存储:f.stored }; }) };
      }),
      随堂测评: { 答对:state.quiz.correct || 0, 作答数:state.quiz.answered || 0, 题库数:QUIZ.length },
      隐私处理: "演示数据使用脱敏学号；真实归档须按最小必要原则再次脱敏，文件内容不上仓库"
    };
  }
  function renderPatch(){
    var pre = el("isdPatchPreview");
    if(pre) pre.textContent = JSON.stringify(buildPatch(), null, 2);
  }
  function downloadPatch(){
    if(!requireRole("teacher", "生成入仓补丁")) return false;
    var text = JSON.stringify(buildPatch(), null, 2);
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = buildPatch().文件.split("/").pop() || "classroom-patch.json";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast("课堂数据补丁已下载，可提交到仓库 data/sessions/");
      return true;
    } catch(e){ toast("当前环境不支持下载，请直接复制预览内容", "warn"); return false; }
  }
  function importRoster(){
    if(!requireRole("teacher", "导入名单")) return false;
    if(window.CFDemo && window.CFDemo.fillRoster) window.CFDemo.fillRoster();
    if(window.CFDemo && window.CFDemo.openDock) window.CFDemo.openDock();
    toast("已填入示例名单并展开 ClassFlow 名单工具"); return true;
  }

  function refreshAll(){
    renderIdentity(); renderHand(); renderAsk(); renderQuestionWall(); renderAttendance();
    renderAuth(); renderQuick(); renderQuiz(); renderAI(); renderClass();
    renderNoticeTeacher(); renderNoticeStudent(); renderAssignTeacher(); renderAssignStudent();
    renderSignoutBanner();
  }

  /* ---------- UI 片段 ---------- */
  var AUTH_HTML =
    '<div class="isd-auth" id="isdAuth" hidden>' +
      '<div class="isd-auth-card">' +
        '<span class="isd-auth-kicker">CLASSFLOW · 课堂身份核验</span>' +
        '<h2>进入课堂前，先证明你是谁</h2>' +
        '<p>学生须用<b>学号 + 姓名 + 班级码</b>加入所在班级（学号与姓名必须与教师导入的课程名单完全一致）；教师须用<b>工号 + 教师口令</b>建班、导入名单并获得班级码。课堂签到采用<b>动态密码 + 同位置核验</b>。身份核验后锁定，学生不能自行切换为教师。</p>' +
        '<div class="isd-roles">' +
          '<button type="button" class="isd-role" id="isdRoleStudent" onclick="ISADClassroom.pickRole(\'student\')">' +
            '<b>我是学生</b><span>学号与姓名匹配教师课程名单 + 班级码，签到需动态密码与同位置核验。</span></button>' +
          '<button type="button" class="isd-role" id="isdRoleTeacher" onclick="ISADClassroom.pickRole(\'teacher\')">' +
            '<b>我是教师</b><span>工号 + 口令核验，获得班级码并管理全班点名、公告、作业与提问。</span></button>' +
        '</div>' +
        '<div class="isd-auth-fields">' +
          '<label>实名<input type="text" id="isdName" placeholder="请输入姓名"></label>' +
          '<label>学号 / 工号<input type="text" id="isdSid" placeholder="学生填学号，教师填 T0001"></label>' +
          '<span class="isd-code-wrap" id="isdCodeWrap" hidden><label>教师口令<input type="password" id="isdCode" placeholder="课程组发放"></label></span>' +
          '<span class="isd-code-wrap" id="isdClassCodeWrap"><label>班级码（学生必填）<input type="text" id="isdClassCode" placeholder="如 ISAD-2026"></label></span>' +
          '<span class="isd-code-wrap" id="isdOwnClassWrap" hidden><label>授课班级（教师建班）<input type="text" id="isdOwnClass" placeholder="如 信息资源管理专业 2024 级 1 班"></label></span>' +
        '</div>' +
        '<label class="isd-auth-wide">课程<input type="text" id="isdCourse" value="' + COURSE + '"></label>' +
        '<label class="isd-auth-wide">课程班级<input type="text" id="isdClass" value="' + CLASS_NAME + '"></label>' +
        '<p class="isd-auth-hint" id="isdAuthHint"></p>' +
        '<div class="isd-auth-error" id="isdAuthError" role="alert" aria-live="assertive" hidden></div>' +
        '<div class="isd-auth-actions">' +
          '<button type="button" onclick="ISADClassroom.submitIdentity()">核验并进入课堂</button>' +
          '<button type="button" class="ghost" onclick="ISADClassroom.switchRole()">教师退出</button>' +
        '</div>' +
        '<div class="isd-device-req" id="isdDeviceReqBox" hidden>' +
          '<b>本设备更换绑定账号申请</b>' +
          '<p id="isdDeviceReqMeta"></p>' +
          '<textarea id="isdDeviceReason" maxlength="200" placeholder="请填写更换原因（必填，至少 4 个字）：例如 之前用同学账号登录过，现在换回本人账号"></textarea>' +
          '<div class="isd-auth-actions"><button type="button" onclick="ISADClassroom.requestDeviceChange()">提交更换绑定申请</button></div>' +
          '<p class="isd-device-req-state" id="isdDeviceReqState"></p>' +
        '</div>' +
        '<p class="isd-lock-note" id="isdLockNote" hidden>身份已锁定：学生不可切换身份；教师退出需二次确认。现场演示可用“演示”面板重置。</p>' +
        '<p class="isd-auth-note">设备绑定：本机设备标识 <b id="isdDeviceId">—</b>，一台设备仅能绑定一个学生账号；更换绑定须由学生填写原因提交申请，<b>教师同意后</b>才生效。合规边界：本演示不连接教务系统或生产云端，核验信息、名单与定位结果只在本机浏览器比较与留存；真实部署须接入服务端鉴权、名单同步与位置可信校验。</p>' +
      '</div>' +
    '</div>' +

    '<div class="isd-modal" id="isdNoticeModal" hidden>' +
      '<div class="isd-modal-card">' +
        '<span class="isd-auth-kicker">课堂公告 · 弹窗提醒</span>' +
        '<h3 id="isdNoticeModalTitle">课堂公告</h3>' +
        '<p class="isd-modal-meta" id="isdNoticeModalMeta"></p>' +
        '<div class="isd-modal-body" id="isdNoticeModalBody"></div>' +
        '<div class="isd-auth-actions"><button type="button" onclick="ISADClassroom.ackNotice()">我知道了</button></div>' +
      '</div>' +
    '</div>';

  var TOP_HTML =
    '<div class="isd-topbar-tools">' +
      '<span class="isd-chip" id="isdIdentityChip" title="身份已锁定">未验证身份</span>' +
      '<span class="isd-font"><button type="button" id="isdFontS" onclick="ISADClassroom.setFont(0.92)">A-</button>' +
      '<button type="button" id="isdFontM" class="on" onclick="ISADClassroom.setFont(1)">A</button>' +
      '<button type="button" id="isdFontL" onclick="ISADClassroom.setFont(1.12)">A+</button></span>' +
    '</div>';

  var QUICK_HTML =
    '<div class="isd-quickbar" id="isdQuickBar"><div class="wrap">' +
      '<span class="isd-quick-label">快捷入口</span>' +
      '<b id="isdChapterNow">教材门户</b>' +
      '<button type="button" onclick="ISADView.showHome()">门户</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdMapPanel\')">学习地图</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdAIPanel\')">AI 助学</button>' +
      '<button type="button" class="fun" onclick="ISADClassroom.openPanel(\'isdQuizPanel\')">趣味闯关</button>' +
      '<button type="button" onclick="ISADClassroom.openDanmakuPanel()">课堂弹幕</button>' +
      '<span id="isdQuickGuest"><button type="button" onclick="ISADClassroom.showAuth()">学生入口</button>' +
      '<button type="button" onclick="ISADClassroom.pickRole(\'teacher\');ISADClassroom.showAuth()">教师入口</button></span>' +
      '<span id="isdQuickStudent"><button type="button" onclick="ISADClassroom.openPanel(\'isdClassPanel\')">我的班级</button>' +
      '<button type="button" onclick="ISADClassroom.raiseHand()">我要举手</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdAskPanel\')">我要提问</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdNoticeStuPanel\')">课堂公告</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdAssignStuPanel\')">课堂作业</button></span>' +
      '<span id="isdQuickTeacher"><button type="button" onclick="ISADClassroom.openPanel(\'isdClassPanel\')">我的班级</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdAttPanel\')">课堂点名</button>' +
      '<button type="button" class="fun" onclick="ISADClassroom.openPanel(\'isdQWallPanel\')">高能提问墙</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdNoticePanel\')">发布公告</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdAssignPanel\')">课堂作业</button></span>' +
      '<em id="isdQuickStats"></em>' +
    '</div></div>';

  var AI_BUBBLE_HTML =
    '<button type="button" class="isd-ai-bubble" id="isdAIBubble" onclick="ISADClassroom.toggleAIBubble()">' +
      '<span class="face">✦</span><span class="txt">AI 助学<small>全书知识点随时问</small></span></button>';

  var DOCK_HTML =
    '<div class="isd-dock" id="isdDock">' +
      '<button type="button" class="isd-dock-main" id="isdDockLabel" aria-expanded="false" onclick="ISADClassroom.toggleDock()">学习工具</button>' +
      '<div class="isd-dock-items" id="isdDockItems" hidden>' +
        '<div>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdMapPanel\')"><i>图</i>学习地图 / 目录</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdQuizPanel\')"><i>玩</i>随堂闯关</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAIPanel\')"><i>AI</i>教材助学助手</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openDanmakuPanel()"><i>弹</i>弹幕颜色 / emoji</button>' +
        '</div>' +
        '<div id="isdDockGuest">' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.showAuth()"><i>入</i>凭班级码加入</button>' +
        '</div>' +
        '<div id="isdDockStudent" hidden>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdClassPanel\')"><i>班</i>我的班级 / 班级码</button>' +
          '<button type="button" class="isd-dock-btn alert" onclick="ISADClassroom.raiseHand()"><i>手</i>我要举手</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAskPanel\')"><i>问</i>我要提问</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdNoticeStuPanel\')"><i>公</i>课堂公告</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAssignStuPanel\')"><i>业</i>课堂作业 / 提交</button>' +
        '</div>' +
        '<div id="isdDockTeacher" hidden>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdClassPanel\')"><i>码</i>我的班级 / 班级码</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.importRoster()"><i>单</i>导入 / 查看名单</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAttPanel\')"><i>勤</i>课堂点名</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdHandPanel\')"><i>手</i>举手列表</button>' +
          '<button type="button" class="isd-dock-btn alert" onclick="ISADClassroom.openPanel(\'isdQWallPanel\')"><i>燃</i>高能提问墙</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdNoticePanel\')"><i>公</i>发布课堂公告</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAssignPanel\')"><i>业</i>发布 / 批阅作业</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdPatchPanel\')"><i>仓</i>生成入仓补丁</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  var PANELS_HTML =
    '<section class="isd-panel" id="isdAIPanel" hidden><div class="isd-head"><b>教材助学助手 · 全书通用</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-ai-log" id="isdAILog"></div><div class="isd-ai-quick" id="isdAIQuick"></div>' +
      '<div class="isd-ai-input"><input type="text" id="isdAIInput" placeholder="例如：什么是 RAG？" onkeydown="if(event.key===\'Enter\')ISADClassroom.askAI(document.getElementById(\'isdAIInput\').value)">' +
      '<button type="button" onclick="ISADClassroom.askAI(document.getElementById(\'isdAIInput\').value)">问</button></div>' +
      '<p class="isd-ai-foot" id="isdAIFoot"></p></div></section>' +

    '<section class="isd-panel wide" id="isdMapPanel" hidden><div class="isd-head"><b>学习地图 · 简洁目录</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">先看四阶段，再点章节：主线是「认知与规划 → 需求 → 设计 → 实施」。点击后在本页面内切换，主题、AI 助手与快捷入口都不会消失。</p>' +
      '<div class="isd-map-stage" id="isdMapStage"></div></div></section>' +

    '<section class="isd-panel" id="isdQuizPanel" hidden><div class="isd-head"><b>趣味课堂 · 随堂闯关</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body" id="isdQuizBody"></div></section>' +

    '<section class="isd-panel wide" id="isdClassPanel" hidden><div class="isd-head"><b>我的班级 · 班级码与成员</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body" id="isdClassBody"></div></section>' +

    '<section class="isd-panel wide" id="isdNoticePanel" hidden><div class="isd-head"><b>发布课堂公告（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">公告发布后，本班学生进入课堂会收到弹窗提醒，未读公告在公告列表中高亮。</p>' +
      '<div class="isd-edit-grid"><input type="text" id="isdNoticeTitle" placeholder="公告标题，例如：第 3 章课前预习要求">' +
      '<textarea id="isdNoticeBody" placeholder="公告正文…"></textarea>' +
      '<button type="button" onclick="ISADClassroom.publishNotice()">发布公告给本班</button></div>' +
      '<div class="isd-list" id="isdNoticeList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdNoticeStuPanel" hidden><div class="isd-head"><b>课堂公告（学生）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-list" id="isdNoticeStuList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdAssignPanel" hidden><div class="isd-head"><b>课堂作业 · 发布与批阅（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">支持 Word / PDF / PPT / 音频 / 视频 / txt / md / 代码 / 图片 / 压缩包。本地演示仅做浏览器内文件登记与小文件缓存，真实传输需服务端对象存储。</p>' +
      '<div class="isd-edit-grid"><input type="text" id="isdAssignTitle" placeholder="作业标题，例如：第 3 章用例图练习">' +
      '<input type="text" id="isdAssignDue" placeholder="截止时间，例如：2026-12-30 23:59">' +
      '<textarea id="isdAssignDesc" placeholder="作业要求、命名规范与提交说明…"></textarea>' +
      '<button type="button" onclick="ISADClassroom.publishAssignment()">发布作业给本班</button></div>' +
      '<div class="isd-list" id="isdAssignList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdAssignStuPanel" hidden><div class="isd-head"><b>课堂作业 · 提交（学生）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">选择文件后点「提交作业文件」，可一次提交多个；支持 Word、PDF、PPT、音视频、文本、代码、图片与压缩包。</p>' +
      '<div class="isd-list" id="isdAssignStuList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdSubPanel" hidden><div class="isd-head"><b id="isdSubTitle">提交记录</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-list" id="isdSubList"></div></div></section>' +

    '<section class="isd-panel" id="isdHandPanel" hidden><div class="isd-head"><b>举手列表（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-list" id="isdHandList"></div></div></section>' +

    '<section class="isd-panel" id="isdAskPanel" hidden><div class="isd-head"><b>我要提问（学生）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-ask-form"><textarea id="isdAskInput" placeholder="写下你在阅读中遇到的问题…"></textarea>' +
      '<button type="button" onclick="ISADClassroom.submitQuestion()">发送提问</button></div><div class="isd-list" id="isdMyQuestions"></div></div></section>' +

    '<section class="isd-panel wide" id="isdQWallPanel" hidden><div class="isd-head"><b>高能提问墙（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">借鉴直播间高能弹幕：本班学生提问带姓名、学号与班级上墙，教师可置顶或标记已处理。</p>' +
      '<div class="isd-qwall" id="isdQWallList"></div></div></section>' +

    '<section class="isd-panel" id="isdAttPanel" hidden><div class="isd-head"><b>课堂点名 · 快速标记（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-att" id="isdAttList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdPatchPanel" hidden><div class="isd-head"><b>课堂数据入仓补丁（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body isd-patch"><p class="isd-map-key">把本班名单、考勤变更、举手、提问、公告、作业提交与测评结果生成可版本化的 JSON 文本；下载后提交到仓库 data/sessions/，不自动写生产云端。</p>' +
      '<pre id="isdPatchPreview"></pre><div class="acts"><button type="button" onclick="ISADClassroom.downloadPatch()">下载 JSON 补丁</button>' +
      '<button type="button" onclick="ISADClassroom.renderPatch()">刷新预览</button></div></div></section>' +

    '<div class="isd-signout-banner" id="isdSignoutBanner" hidden></div>' +

    '<div class="isd-modal" id="isdSignModal" hidden>' +
      '<div class="isd-modal-card">' +
        '<span class="isd-auth-kicker">课堂点名 · 动态密码 + 同位置核验</span>' +
        '<h3>请输入签到密码并完成位置核验</h3>' +
        '<p class="isd-modal-meta" id="isdSignMeta"></p>' +
        '<div class="isd-sign-window" id="isdSignWindow">签到窗口剩余 <b id="isdSignModalLeft">--:--</b> · 超时未签到请线下找老师补签</div>' +
        '<div class="isd-modal-body">' +
          '<div class="isd-sign-loc" id="isdSignLocBox" hidden><span class="isd-loc-dot"></span><span id="isdSignLocText"></span></div>' +
          '<label>4 位动态密码<input type="text" id="isdSignInput" maxlength="8" inputmode="numeric" placeholder="例如 4826" ' +
          'onkeydown="if(event.key===\'Enter\')ISADClassroom.submitSignin()"></label>' +
          '<div class="isd-sign-error" id="isdSignError" role="alert" hidden></div>' +
          '<p class="isd-sign-tip">位置核验：浏览器会请求一次定位权限，仅在本机比较你与教师机的直线距离（默认半径 80 米，可容定位误差）；坐标与距离只保存在本机演示数据中。</p>' +
        '</div>' +
        '<div class="isd-auth-actions"><button type="button" onclick="ISADClassroom.submitSignin()">确认签到</button>' +
        '<button type="button" class="ghost" onclick="ISADClassroom.closeSigninModal()">稍后签到</button></div>' +
      '</div>' +
    '</div>' +

    '<div class="cf-toast" id="isdToast"></div>';

  /* ---------- 双端联调专用入座：?cfSeat=teacher / ?cfSeat=student&cfSid=... ----------
     仅用于本地演示与同屏联调；真实部署必须移除 URL 自动授予身份的入口。
     身份以本端 URL 座位参数为唯一权威，不读取共享身份，也不被同步广播覆盖。 */
  function applySeatIdentity(info){
    if(!info) return false;
    if(info.seat === "teacher"){
      if(!checkTeacherCode(TEACHER_CODE)) return false;
      var c = state.classes[DEMO_CLASS_CODE];
      if(!c){
        c = { code:DEMO_CLASS_CODE, teacherSid:"T0001", teacherName:"演示教师",
          course:COURSE, className:CLASS_NAME, createdAt:now(), members:[] };
        state.classes[DEMO_CLASS_CODE] = c;
      }
      state.identity = { role:"teacher", name:"演示教师", sid:"T0001", course:c.course,
        className:c.className, teacherName:"演示教师", classCode:c.code, time:now(), locked:true };
      state.draftRole = "teacher";
      state.classCode = c.code;
      return true;
    }
    if(info.seat === "student"){
      var sid = info.sid, hit = null;
      /* 已导入名单时，座位也必须落在课程名单内，姓名以名单为准 */
      if(rosterLocked()){
        var row = rosterBySid(sid);
        if(!row) return false;
        hit = { sid:sid, name:normalizeName(row.姓名), major:row.专业 || "未填写" };
      } else {
        DEMO_STUDENTS.forEach(function(s){ if(s.sid === sid) hit = s; });
        if(!hit){
          var row2 = rosterBySid(sid);
          if(row2) hit = { sid:sid, name:normalizeName(row2.姓名), major:row2.专业 || "未填写" };
        }
        if(!hit) return false;
      }
      var cc = info.cls || DEMO_CLASS_CODE;
      var clsObj = state.classes[cc];
      if(!clsObj){
        clsObj = { code:cc, teacherSid:"T0001", teacherName:"演示教师",
          course:COURSE, className:CLASS_NAME, createdAt:now(), members:[] };
        state.classes[cc] = clsObj;
      }
      if(!clsObj.members) clsObj.members = [];
      if(!clsObj.members.some(function(m){ return m.sid === sid; })){
        clsObj.members.push({ sid:hit.sid, name:hit.name, major:hit.major, joinedAt:now(), status:"正常" });
      }
      /* 座位模式同样受“一台设备一个学生账号”约束：座位账号不是本机已绑定时需教师同意换绑 */
      if(deviceBlocking(sid)){
        pendingDraft = { sid:sid, name:hit.name, classCode:cc };
        return false;
      }
      pendingDraft = null;
      if(!bindDevice(sid, hit.name, cc)) return false;
      state.classCode = cc;
      state.draftRole = "student";
      state.identity = { role:"student", name:hit.name, sid:hit.sid, major:hit.major,
        course:clsObj.course, className:clsObj.className, teacherName:clsObj.teacherName,
        classCode:cc, time:now(), locked:true, deviceId:deviceId() };
      return true;
    }
    return false;
  }
  function autoSeat(){
    if(!SEAT_INFO) return false;
    var ok = applySeatIdentity(SEAT_INFO);
    if(ok) save();
    return ok;
  }
  function listenSync(){
    try {
      if(bc) bc.onmessage = function(){ reloadShared(); };
      window.addEventListener("storage", function(e){
        if(e && (e.key === SHARED_KEY || e.key === null)) reloadShared();
      });
    } catch(e){}
  }
  function init(){
    if(document.body && !el("isdAuth")) document.body.insertAdjacentHTML("beforeend", AUTH_HTML + AI_BUBBLE_HTML + DOCK_HTML + PANELS_HTML);
    var bar = null;
    if(document.querySelector) bar = document.querySelector(".topbar .wrap");
    if(bar && !el("isdIdentityChip")) bar.insertAdjacentHTML("beforeend", TOP_HTML);
    var header = null;
    if(document.querySelector) header = document.querySelector(".topbar");
    if(header && !el("isdQuickBar")) header.insertAdjacentHTML("afterend", QUICK_HTML);
    autoSeat(); listenSync();
    try { if(typeof setInterval === "function") setInterval(signClockTick, 1000); } catch(e){}
    if(document.addEventListener && !window.__isdEscBound){
      window.__isdEscBound = true;
      document.addEventListener("keydown", function(ev){
        var k = ev && ev.key;
        if(k !== "Escape" && k !== "Esc") return;
        ["isdTaskModal","isdLessonModal","isdNoticeModal"].forEach(function(id){ hidden(el(id), true); });
        closeDock();
        closePanels();
      });
    }
    /* 工具坞菜单：点菜单里的条目后自动收起；点菜单外任意处也收起（否则长菜单会把按钮顶出屏幕） */
    if(document.addEventListener && !window.__isdDockBound){
      window.__isdDockBound = true;
      document.addEventListener("click", function(ev){
        var box = el("isdDockItems");
        if(!box || box.hidden) return;
        var t = ev && ev.target;
        var dock = el("isdDock");
        var inDock = !!(t && dock && t.closest && t.closest("#isdDock") && dock.contains(t));
        if(!inDock){ closeDock(); return; }
        if(t.closest(".isd-dock-btn")) closeDock();
      }, true);
    }
    renderIdentity(); renderAuth(); renderAI(); renderQuiz(); renderQuick(); refreshAll();
    if(window.ISADLive) window.ISADLive.init();
    if(role() === "student" && !maybeShowNoticeModal()) maybeShowSigninModal();
  }

  window.ISADClassroom = {
    pickRole:pickRole, submitIdentity:submitIdentity, switchRole:switchRole, showAuth:showAuth,
    setFont:setFont, toggleDock:toggleDock, closeDock:closeDock, openPanel:openPanel, closePanels:closePanels,
    askAI:askAI, searchKnowledge:searchKnowledge, renderAI:renderAI, renderMap:renderMap,
    answerQuiz:answerQuiz, nextQuiz:nextQuiz, setQuizSource:setQuizSource,
    ensureAIBank:ensureAIBank, parseBankText:parseBankText, quizBank:quizBank,
    raiseHand:raiseHand, cancelHand:cancelHand,
    markHand:markHand, submitQuestion:submitQuestion, pinQuestion:pinQuestion, doneQuestion:doneQuestion,
    setAttendance:setAttendance, importRoster:importRoster,
    importClassRoster:importClassRoster, loadDemoRoster:loadDemoRoster, parseRosterText:parseRosterText,
    publishSignin:publishSignin, closeSignin:closeSignin, openSigninModal:openSigninModal,
    closeSigninModal:closeSigninModal, submitSignin:submitSignin, maybeShowSigninModal:maybeShowSigninModal,
    manualSignin:manualSignin, publishSignout:publishSignout, closeSignout:closeSignout,
    submitSignout:submitSignout, attendanceSummary:attendanceSummary,
    signinOpen:signinOpen, signoutOpen:signoutOpen,
    deviceId:deviceId, deviceBinding:deviceBinding,
    requestDeviceChange:requestDeviceChange, requestDeviceChangeFor:requestDeviceChangeFor,
    approveDeviceChange:approveDeviceChange, rejectDeviceChange:rejectDeviceChange,
    pendingDeviceRequests:pendingDeviceRequests,
    buildPatch:buildPatch,
    downloadPatch:downloadPatch, renderPatch:renderPatch, refreshAll:refreshAll,
    toggleAIBubble:toggleAIBubble, onChapter:onChapter, openDanmakuPanel:openDanmakuPanel,
    copyClassCode:copyClassCode, resetClassCode:resetClassCode, renderClass:renderClass,
    publishNotice:publishNotice, deleteNotice:deleteNotice, showNotice:showNotice,
    ackNotice:ackNotice, maybeShowNoticeModal:maybeShowNoticeModal, countUnread:countUnread,
    publishAssignment:publishAssignment, deleteAssignment:deleteAssignment,
    submitAssignment:submitAssignment, openSubmissions:openSubmissions,
    gradeSubmission:gradeSubmission, downloadSubmissionFile:downloadSubmissionFile,
    reloadShared:reloadShared, resetDemo:resetDemo, autoSeat:autoSeat,
    _rosterLocked:rosterLocked, _rosterMatch:rosterMatch, _distanceM:distanceM,
    PANEL_ACCESS:{ public:PUBLIC_PANELS, teacher:TEACHER_PANELS, student:STUDENT_PANELS },
    _state:function(){ return state; }, _save:save, _broadcast:broadcast
  };

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
