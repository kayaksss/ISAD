/* ===========================================================
   ClassFlow v1.2 · 学生中心课堂增强层
   身份入口 / 举手 / 高能提问 / AI 助学 / 随堂闯关 / 数据入仓
   依赖：window.ClassFlow（只读 roster）、window.ISAD_KNOWLEDGE_INDEX（构建期生成）
   边界：全部为本地演示态，不连接生产云端，不替代服务端鉴权
   =========================================================== */
(function(){
  "use strict";

  var KEY = "isad_classroom_v12";
  var ROSTER_KEY = "isad_classflow_roster_v1";
  var COURSE = "信息系统分析与设计";
  var CLASS_NAME = "信息资源管理专业 2024 级 1 班";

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

  function now(){
    try { return new Date().toISOString(); } catch(e){ return ""; }
  }
  function esc(s){
    return String(s == null ? "" : s)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  }
  function load(){
    try {
      var raw = localStorage.getItem(KEY);
      var d = raw ? JSON.parse(raw) : null;
      if(!d || typeof d !== "object") return fresh();
      return d;
    } catch(e){ return fresh(); }
  }
  function fresh(){
    return { version:"1.2", identity:null, draftRole:"student", roster:[], attendance:{},
      hands:[], questions:[], quiz:{ idx:0, picked:null, correct:0, answered:0 }, patchCount:0 };
  }
  var state = load();
  function save(){
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch(e){ return false; }
  }
  function toast(msg, level){
    if(window.ClassFlow && window.ClassFlow.__toast){ window.ClassFlow.__toast(msg, level); return; }
    var t = document.getElementById("isdToast");
    if(t){ t.textContent = msg; t.className = "cf-toast show " + (level || ""); setTimeout(function(){ t.className = "cf-toast"; }, 2600); }
  }
  function el(id){ return document.getElementById(id); }
  function hidden(node, on){ if(node) node.hidden = !!on; }

  /* ---------- 身份入口 ---------- */
  function renderAuth(){
    var root = el("isdAuth");
    if(root) hidden(root, !!state.identity);
    var sBtn = el("isdRoleStudent"), tBtn = el("isdRoleTeacher");
    if(sBtn) sBtn.className = "isd-role" + (state.draftRole === "student" ? " on" : "");
    if(tBtn) tBtn.className = "isd-role" + (state.draftRole === "teacher" ? " on" : "");
    var nameInput = el("isdName");
    if(nameInput && !nameInput.value) nameInput.value = state.draftRole === "teacher" ? "演示教师" : "演示学生";
    var sidInput = el("isdSid");
    if(sidInput && !sidInput.value) sidInput.value = state.draftRole === "teacher" ? "T000" : "2503408001";
    var courseInput = el("isdCourse");
    if(courseInput && !courseInput.value) courseInput.value = COURSE;
    var classInput = el("isdClass");
    if(classInput && !classInput.value) classInput.value = CLASS_NAME;
  }
  function pickRole(role){
    state.draftRole = role; save(); renderAuth();
  }
  function submitIdentity(){
    var name = (el("isdName") && el("isdName").value || "").trim();
    if(!name){ toast("请填写实名后再进入课堂", "warn"); return false; }
    var role = state.draftRole || "student";
    state.identity = {
      role: role,
      name: name,
      sid: (el("isdSid") && el("isdSid").value || "").trim(),
      course: (el("isdCourse") && el("isdCourse").value || COURSE).trim(),
      className: (el("isdClass") && el("isdClass").value || CLASS_NAME).trim(),
      time: now()
    };
    state.patchCount++;
    save(); renderIdentity(); renderAuth(); refreshAll();
    toast((role === "teacher" ? "教师" : "学生") + "身份已就绪：" + name);
    return true;
  }
  function switchRole(){
    state.identity = null; state.draftRole = "student"; save();
    renderIdentity(); renderAuth(); toast("已退出，请重新选择身份");
  }
  function renderIdentity(){
    var chip = el("isdIdentityChip");
    if(chip){
      var id = state.identity;
      chip.textContent = id ? (id.role === "teacher" ? "教师 · " : "学生 · ") + id.name : "未进入课堂";
      chip.className = "isd-chip" + (id && id.role === "teacher" ? " teacher" : "");
    }
    var label = el("isdDockLabel");
    if(label) label.textContent = state.identity && state.identity.role === "teacher" ? "教师工作台" : "学习工具";
    var studentOnly = el("isdDockStudent"), teacherOnly = el("isdDockTeacher");
    if(studentOnly) hidden(studentOnly, !state.identity || state.identity.role !== "student");
    if(teacherOnly) hidden(teacherOnly, !state.identity || state.identity.role !== "teacher");
  }

  /* ---------- 面板开关 ---------- */
  function closePanels(){
    ["isdAIPanel","isdMapPanel","isdQuizPanel","isdHandPanel","isdAskPanel","isdQWallPanel","isdAttPanel","isdPatchPanel"].forEach(function(id){
      hidden(el(id), true);
    });
  }
  function openPanel(id){
    if(!state.identity){ renderAuth(); toast("请先完成课堂身份选择", "warn"); return; }
    closePanels();
    var p = el(id);
    if(p){ hidden(p, false); if(p.scrollIntoView) { /* 不强制滚动，避免打断阅读 */ } }
    if(id === "isdAIPanel") renderAI();
    if(id === "isdMapPanel") renderMap();
    if(id === "isdQuizPanel") renderQuiz();
    if(id === "isdHandPanel") renderHand();
    if(id === "isdAskPanel") renderAsk();
    if(id === "isdQWallPanel") renderQuestionWall();
    if(id === "isdAttPanel") renderAttendance();
    if(id === "isdPatchPanel") renderPatch();
  }
  function toggleDock(){
    var box = el("isdDockItems");
    if(box) hidden(box, !box.hidden);
  }
  function setFont(scale){
    var root = document.documentElement || {};
    if(root.style && root.style.setProperty) root.style.setProperty("--isd-fs", String(scale));
    ["isdFontS","isdFontM","isdFontL"].forEach(function(id){
      var b = el(id); if(b) b.className = (id === "isdFontS" && scale === 0.92) ||
        (id === "isdFontM" && scale === 1) || (id === "isdFontL" && scale === 1.12) ? "on" : "";
    });
  }

  /* ---------- AI 助学：离线教材知识检索 ---------- */
  function knowledge(){
    return window.ISAD_KNOWLEDGE_INDEX || [];
  }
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
        answer += '<div style="margin:8px 0;padding-left:10px;border-left:3px solid rgba(110,135,142,.5)">' +
          '<b>' + (i+1) + '. ' + esc(e.title || "教材章节") + '</b><br>' +
          (secs ? '要点：' + secs + '<br>' : '') +
          (terms ? '术语：' + terms + '<br>' : '') +
          '<a href="' + esc(e.url || "#") + '" target="_blank" rel="noopener">去阅读该章 →</a></div>';
      });
    }
    if(log){
      log.insertAdjacentHTML("beforeend", '<div class="isd-msg ai"><span class="who">教材助学助手</span>' + answer + '</div>');
      log.scrollTop = log.scrollHeight;
    }
    var input = el("isdAIInput"); if(input) input.value = "";
    return answer.replace(/<[^>]+>/g, "");
  }
  function renderAI(){
    var log = el("isdAILog");
    if(log && !log.childNodes.length){
      log.innerHTML = '<div class="isd-msg ai"><span class="who">教材助学助手</span>' +
        '你好，我是基于本教材九章标题、小节与术语表构建的<b>离线助学助手</b>。问我一个概念，我会告诉你它在哪一章、要点是什么，并给出阅读入口。</div>';
    }
    var quick = el("isdAIQuick");
    if(quick && !quick.innerHTML){
      quick.innerHTML = HOT_WORDS.map(function(w){ return '<button type="button" data-w="' + esc(w) + '">' + esc(w) + '</button>'; }).join("");
      var btns = quick.getElementsByTagName ? quick.getElementsByTagName("button") : (quick.children || []);
      for(var i=0;i<btns.length;i++){
        btns[i].addEventListener("click", function(){ askAI(this.getAttribute("data-w")); });
      }
    }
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
        var url = e ? e.url : "#";
        items.push('<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(title) + '<small>' + esc(secs) + '</small></a>');
      }
      return '<div class="isd-map-col"><h4>' + st.name + '</h4>' + items.join("") + '</div>';
    }).join("");
  }

  /* ---------- 随堂闯关 ---------- */
  function renderQuiz(){
    var body = el("isdQuizBody");
    if(!body) return;
    var q = QUIZ[state.quiz.idx % QUIZ.length];
    var picked = state.quiz.picked;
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
      feedback = '<div class="isd-quiz-exp"><b>' + (ok ? "答对了" : "再看一眼") + '</b> · ' + esc(q.exp) + '</div>' +
        '<div class="isd-quiz-score"><span>本题 ' + (ok ? "+1" : "+0") + '</span>' +
        '<span>累计 ' + state.quiz.correct + ' / ' + state.quiz.answered + '</span></div>' +
        '<div style="margin-top:12px"><button type="button" class="isd-dock-btn" onclick="ISADClassroom.nextQuiz()">下一题 →</button></div>';
    }
    body.innerHTML = '<div class="isd-quiz-q">第 ' + (state.quiz.idx % QUIZ.length + 1) + ' / ' + QUIZ.length + ' 题　' + esc(q.stem) + '</div>' + opts + feedback;
  }
  function answerQuiz(i){
    if(state.quiz.picked !== null && state.quiz.picked !== undefined) return;
    state.quiz.picked = i;
    state.quiz.answered++;
    if(i === QUIZ[state.quiz.idx % QUIZ.length].answer) state.quiz.correct++;
    save(); renderQuiz();
  }
  function nextQuiz(){
    state.quiz.idx = (state.quiz.idx + 1) % QUIZ.length;
    state.quiz.picked = null; save(); renderQuiz();
  }

  /* ---------- 举手 ---------- */
  function renderHand(){
    var teacherBox = el("isdHandList"), studentBox = el("isdMyHand");
    var id = state.identity || {};
    if(studentBox){
      var mine = state.hands.filter(function(h){ return h.sid === id.sid && !h.handled; })[0];
      studentBox.innerHTML = mine ? '<div class="isd-item"><span class="who">已举手</span><span class="txt">' +
        esc(mine.time) + '</span><button type="button" onclick="ISADClassroom.cancelHand()">取消</button></div>' :
        '<div class="isd-empty">你还没有举手。需要老师关注时点一下「我要举手」。</div>';
    }
    if(teacherBox){
      teacherBox.innerHTML = state.hands.length ? state.hands.map(function(h){
        return '<div class="isd-item' + (h.handled ? ' done' : '') + '"><span class="who">' + esc(h.name) + '</span>' +
          '<span class="sid">' + esc(h.sid) + '</span><span class="txt">' + esc(h.time) + '</span>' +
          (h.handled ? '<span class="time">已回应</span>' : '<button type="button" onclick="ISADClassroom.markHand(' + h.id + ')">标记已回应</button>') +
          '</div>';
      }).join("") : '<div class="isd-empty">暂无学生举手</div>';
    }
  }
  function raiseHand(){
    if(!state.identity || state.identity.role !== "student"){ toast("只有学生身份可以举手", "warn"); return; }
    var dup = state.hands.filter(function(h){ return h.sid === state.identity.sid && !h.handled; })[0];
    if(dup){ toast("你已举过手，老师会看到你", "warn"); return; }
    state.hands.unshift({ id:Date.now(), name:state.identity.name, sid:state.identity.sid,
      course:state.identity.course, className:state.identity.className, time:now(), handled:false });
    save(); renderHand(); toast("已举手，教师工作台可见");
  }
  function cancelHand(){
    state.hands = state.hands.filter(function(h){ return !(h.sid === state.identity.sid && !h.handled); });
    save(); renderHand(); toast("已取消举手");
  }
  function markHand(id){
    state.hands.forEach(function(h){ if(h.id === id) h.handled = true; });
    save(); renderHand(); toast("已标记为回应");
  }

  /* ---------- 提问与高能提问墙 ---------- */
  function renderAsk(){
    var box = el("isdMyQuestions");
    if(!box) return;
    var id = state.identity || {};
    var mine = state.questions.filter(function(q){ return q.sid === id.sid; });
    box.innerHTML = mine.length ? mine.map(function(q){
      return '<div class="isd-item' + (q.handled ? ' done' : '') + '"><span class="txt">' + esc(q.text) +
        '</span><span class="time">' + esc(q.time) + (q.handled ? ' · 已处理' : '') + '</span></div>';
    }).join("") : '<div class="isd-empty">你还没有提问</div>';
  }
  function submitQuestion(){
    var input = el("isdAskInput");
    var text = input && input.value ? input.value.trim() : "";
    if(!text){ toast("请先写下你的问题", "warn"); return; }
    if(!state.identity || state.identity.role !== "student"){ toast("只有学生身份可以提问", "warn"); return; }
    state.questions.unshift({ id:Date.now(), name:state.identity.name, sid:state.identity.sid,
      course:state.identity.course, className:state.identity.className, text:text, time:now(),
      handled:false, pinned:false });
    if(input) input.value = "";
    save(); renderAsk(); renderQuestionWall(); toast("问题已上墙，教师端可查看");
  }
  function renderQuestionWall(){
    var wall = el("isdQWallList");
    if(!wall) return;
    var qs = state.questions.slice().sort(function(a,b){ return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); });
    wall.innerHTML = qs.length ? qs.map(function(q){
      return '<div class="isd-hot' + (q.pinned ? ' pinned' : '') + '">' +
        '<span class="badge">' + (q.pinned ? '已置顶' : '高能提问') + '</span>' +
        '<span class="meta">' + esc(q.name) + ' · ' + esc(q.sid) + ' · ' + esc(q.className) + '</span>' +
        '<p>' + esc(q.text) + '</p><div class="acts">' +
        '<button type="button" onclick="ISADClassroom.pinQuestion(' + q.id + ')">' + (q.pinned ? '取消置顶' : '置顶') + '</button>' +
        '<button type="button" onclick="ISADClassroom.doneQuestion(' + q.id + ')">' + (q.handled ? '恢复待处理' : '标记已处理') + '</button>' +
        '<span class="time">' + esc(q.time) + '</span></div></div>';
    }).join("") : '<div class="isd-empty">暂无提问上墙</div>';
  }
  function pinQuestion(id){
    state.questions.forEach(function(q){ if(q.id === id) q.pinned = !q.pinned; });
    save(); renderQuestionWall();
  }
  function doneQuestion(id){
    state.questions.forEach(function(q){ if(q.id === id) q.handled = !q.handled; });
    save(); renderQuestionWall();
  }

  /* ---------- 考勤快速操作 ---------- */
  function syncRoster(){
    if(window.ClassFlow && window.ClassFlow.getRoster){
      var r = window.ClassFlow.getRoster();
      if(r && r.学生 && r.学生.length) state.roster = r.学生;
    }
    return state.roster || [];
  }
  function renderAttendance(){
    var box = el("isdAttList");
    if(!box) return;
    var rows = syncRoster();
    if(!rows.length){
      rows = [{学号:"2503408001",姓名:"张三",状态:"正常"},{学号:"2503408002",姓名:"李四",状态:"请假"}];
    }
    box.innerHTML = rows.map(function(r, i){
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
    syncRoster();
    if(window.ClassFlow && window.ClassFlow.getRoster){
      var r = window.ClassFlow.getRoster();
      if(r && r.学生){
        r.学生.forEach(function(s){ if(String(s.学号) === String(sid)){ s.状态 = status; s.备注 = "课堂点名：" + status; } });
        try { localStorage.setItem(ROSTER_KEY, JSON.stringify(r)); } catch(e){}
      }
    }
    state.attendance[sid] = { status:status, time:now(), operator:(state.identity && state.identity.name) || "教师" };
    save(); renderAttendance(); toast("已标记 " + sid + " 为" + status);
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
      操作人: id.name || "未认证",
      角色: id.role || "guest",
      生成时间: now(),
      字段口径:["学号","姓名","状态","状态变更时间","举手时间","提问内容","作答结果"],
      名单: state.roster || [],
      考勤变更: state.attendance || {},
      举手记录: state.hands || [],
      提问记录: state.questions || [],
      随堂测评: { 答对:state.quiz.correct || 0, 作答数:state.quiz.answered || 0, 题库数:QUIZ.length },
      隐私处理: "演示数据使用脱敏学号；真实归档须按最小必要原则再次脱敏"
    };
  }
  function renderPatch(){
    var pre = el("isdPatchPreview");
    if(pre) pre.textContent = JSON.stringify(buildPatch(), null, 2);
  }
  function downloadPatch(){
    var text = JSON.stringify(buildPatch(), null, 2);
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = buildPatch().文件.split("/").pop() || "classroom-patch.json";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast("课堂数据补丁已下载，可提交到仓库 data/sessions/");
    } catch(e){ toast("当前环境不支持下载，请直接复制预览内容", "warn"); }
  }
  function importRoster(){
    if(window.CFDemo && window.CFDemo.fillRoster) window.CFDemo.fillRoster();
    if(window.CFDemo && window.CFDemo.openDock) window.CFDemo.openDock();
    toast("已填入示例名单并展开 ClassFlow 名单工具");
  }

  function refreshAll(){
    renderIdentity(); renderHand(); renderAsk(); renderQuestionWall(); renderAttendance(); renderAuth();
  }

  /* ---------- 初始化：注入 UI ---------- */
  var AUTH_HTML =
    '<div class="isd-auth" id="isdAuth" hidden>' +
      '<div class="isd-auth-card">' +
        '<span class="isd-auth-kicker">CLASSFLOW · 课堂身份入口</span>' +
        '<h2>进入课堂前，先告诉我你是谁</h2>' +
        '<p>教材阅读与课堂互动分离：选择身份后，学生可举手/提问/闯关，教师可点名/查看高能提问/生成入仓补丁。演示身份仅保存在本机浏览器。</p>' +
        '<div class="isd-roles">' +
          '<button type="button" class="isd-role" id="isdRoleStudent" onclick="ISADClassroom.pickRole(\'student\')">' +
            '<b>我是学生</b><span>实名 + 课程班级，进入后可举手、提问、使用 AI 助学与随堂闯关。</span></button>' +
          '<button type="button" class="isd-role" id="isdRoleTeacher" onclick="ISADClassroom.pickRole(\'teacher\')">' +
            '<b>我是教师</b><span>实名 + 课程班级，进入后可导入名单、点名、查看举手与提问墙。</span></button>' +
        '</div>' +
        '<div class="isd-auth-fields">' +
          '<label>实名<input type="text" id="isdName" placeholder="请输入姓名"></label>' +
          '<label>学号 / 工号<input type="text" id="isdSid" placeholder="学生填学号，教师填工号"></label>' +
          '<label>课程<input type="text" id="isdCourse" value="' + COURSE + '"></label>' +
        '</div>' +
        '<label class="isd-auth-wide">课程班级<input type="text" id="isdClass" value="' + CLASS_NAME + '"></label>' +
        '<div class="isd-auth-actions">' +
          '<button type="button" onclick="ISADClassroom.submitIdentity()">进入课堂</button>' +
          '<button type="button" class="ghost" onclick="ISADClassroom.switchRole()">重新选择身份</button>' +
        '</div>' +
        '<p class="isd-auth-note">合规边界：本演示不连接教务系统或生产云端，实名只写在你的浏览器本地；真实部署须接入服务端鉴权与一次性课堂码。</p>' +
      '</div>' +
    '</div>';

  var TOP_HTML =
    '<div class="isd-topbar-tools">' +
      '<span class="isd-chip" id="isdIdentityChip" title="点击切换身份" onclick="ISADClassroom.switchRole()">未进入课堂</span>' +
      '<span class="isd-font"><button type="button" id="isdFontS" onclick="ISADClassroom.setFont(0.92)">A-</button>' +
      '<button type="button" id="isdFontM" class="on" onclick="ISADClassroom.setFont(1)">A</button>' +
      '<button type="button" id="isdFontL" onclick="ISADClassroom.setFont(1.12)">A+</button></span>' +
    '</div>';

  var DOCK_HTML =
    '<div class="isd-dock" id="isdDock">' +
      '<button type="button" class="isd-dock-main" id="isdDockLabel" onclick="ISADClassroom.toggleDock()">学习工具</button>' +
      '<div class="isd-dock-items" id="isdDockItems" hidden>' +
        '<div id="isdDockStudent">' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdMapPanel\')"><i>图</i>学习地图 / 目录</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdQuizPanel\')"><i>测</i>随堂闯关</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAIPanel\')"><i>AI</i>教材助学助手</button>' +
          '<button type="button" class="isd-dock-btn alert" onclick="ISADClassroom.raiseHand()"><i>手</i>我要举手</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAskPanel\')"><i>问</i>我要提问</button>' +
        '</div>' +
        '<div id="isdDockTeacher" hidden>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.importRoster()"><i>单</i>导入 / 查看名单</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAttPanel\')"><i>勤</i>课堂点名</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdHandPanel\')"><i>手</i>举手列表</button>' +
          '<button type="button" class="isd-dock-btn alert" onclick="ISADClassroom.openPanel(\'isdQWallPanel\')"><i>燃</i>高能提问墙</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdPatchPanel\')"><i>仓</i>生成入仓补丁</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  var PANELS_HTML =
    '<section class="isd-panel" id="isdAIPanel" hidden><div class="isd-head"><b>教材助学助手</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-ai-log" id="isdAILog"></div><div class="isd-ai-quick" id="isdAIQuick"></div>' +
      '<div class="isd-ai-input"><input type="text" id="isdAIInput" placeholder="例如：什么是 RAG？" onkeydown="if(event.key===\'Enter\')ISADClassroom.askAI(document.getElementById(\'isdAIInput\').value)">' +
      '<button type="button" onclick="ISADClassroom.askAI(document.getElementById(\'isdAIInput\').value)">问</button></div>' +
      '<p class="isd-ai-foot">离线索引：九章标题 / 小节 / 术语表；不联网、不替代教师答疑。</p></div></section>' +

    '<section class="isd-panel wide" id="isdMapPanel" hidden><div class="isd-head"><b>学习地图 · 简洁目录</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">先看四阶段，再点章节：主线是「认知与规划 → 需求 → 设计 → 实施」，每章实验交接物就是下一章输入。</p>' +
      '<div class="isd-map-stage" id="isdMapStage"></div></div></section>' +

    '<section class="isd-panel" id="isdQuizPanel" hidden><div class="isd-head"><b>随堂闯关</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body" id="isdQuizBody"></div></section>' +

    '<section class="isd-panel" id="isdHandPanel" hidden><div class="isd-head"><b>举手列表</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-list" id="isdHandList"></div></div></section>' +

    '<section class="isd-panel" id="isdAskPanel" hidden><div class="isd-head"><b>我要提问</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-ask-form"><textarea id="isdAskInput" placeholder="写下你在阅读中遇到的问题…"></textarea>' +
      '<button type="button" onclick="ISADClassroom.submitQuestion()">发送提问</button></div><div class="isd-list" id="isdMyQuestions"></div></div></section>' +

    '<section class="isd-panel wide" id="isdQWallPanel" hidden><div class="isd-head"><b>高能提问墙</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">借鉴直播间高能弹幕：学生提问带姓名、学号与班级上墙，教师可置顶或标记已处理。</p>' +
      '<div class="isd-qwall" id="isdQWallList"></div></div></section>' +

    '<section class="isd-panel" id="isdAttPanel" hidden><div class="isd-head"><b>课堂点名 · 快速标记</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">点姓名快速切换请假 / 正常；也可分别标记请假、缺勤。状态同步到 ClassFlow 名单并可生成入仓补丁。</p>' +
      '<div class="isd-att" id="isdAttList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdPatchPanel" hidden><div class="isd-head"><b>课堂数据入仓补丁</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body isd-patch"><p class="isd-map-key">把名单、考勤变更、举手、提问与测评结果生成可版本化的 JSON 文本；下载后提交到仓库 data/sessions/，不自动写生产云端。</p>' +
      '<pre id="isdPatchPreview"></pre><div class="acts"><button type="button" onclick="ISADClassroom.downloadPatch()">下载 JSON 补丁</button>' +
      '<button type="button" onclick="ISADClassroom.renderPatch()">刷新预览</button></div></div></section>' +

    '<div class="cf-toast" id="isdToast"></div>';

  function init(){
    if(document.body && !el("isdAuth")) document.body.insertAdjacentHTML("beforeend", AUTH_HTML + DOCK_HTML + PANELS_HTML);
    var bar = null;
    if(document.querySelector) bar = document.querySelector(".topbar .wrap");
    if(bar && !el("isdIdentityChip")) bar.insertAdjacentHTML("beforeend", TOP_HTML);
    renderIdentity(); renderAuth(); renderAI(); renderQuiz(); refreshAll();
  }

  window.ISADClassroom = {
    pickRole:pickRole, submitIdentity:submitIdentity, switchRole:switchRole, setFont:setFont,
    toggleDock:toggleDock, openPanel:openPanel, closePanels:closePanels, askAI:askAI,
    searchKnowledge:searchKnowledge, renderAI:renderAI, renderMap:renderMap,
    answerQuiz:answerQuiz, nextQuiz:nextQuiz, raiseHand:raiseHand, cancelHand:cancelHand,
    markHand:markHand, submitQuestion:submitQuestion, pinQuestion:pinQuestion, doneQuestion:doneQuestion,
    setAttendance:setAttendance, importRoster:importRoster, buildPatch:buildPatch,
    downloadPatch:downloadPatch, renderPatch:renderPatch, refreshAll:refreshAll,
    _state:function(){ return state; }
  };

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
