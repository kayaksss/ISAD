/* ===========================================================
   ClassFlow v1.3 · 学生中心课堂增强层
   可信身份（学号名单核验 / 工号+口令）/ 常驻 AI 助学 / 教材壳内章节
   举手 / 高能提问 / 随堂闯关 / 考勤 / 数据入仓
   依赖：window.ClassFlow（只读 roster）、window.ISAD_KNOWLEDGE_INDEX、window.ISAD_CHAPTERS
   边界：全部为本地演示态，不连接生产云端，不替代服务端鉴权
   =========================================================== */
(function(){
  "use strict";

  var KEY = "isad_classroom_v13";
  var ROSTER_KEY = "isad_classflow_roster_v1";
  var COURSE = "信息系统分析与设计";
  var CLASS_NAME = "信息资源管理专业 2024 级 1 班";
  var TEACHER_CODE = "isad-teacher-2026";

  /* 演示名单：学生身份必须经学号 + 实名双重核验；教师身份必须工号 + 口令 */
  var DEMO_STUDENTS = [
    { sid:"2503408001", name:"张三", major:"信息资源管理" },
    { sid:"2503408002", name:"李四", major:"未填写" },
    { sid:"2503408005", name:"孙七", major:"数据科学" },
    { sid:"2503408006", name:"钱八", major:"信息资源管理" },
    { sid:"2503408011", name:"周敏", major:"图书馆学" },
    { sid:"2503408012", name:"吴桐", major:"档案学" }
  ];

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
  var TEACHER_PANELS = { isdAttPanel:1, isdHandPanel:1, isdQWallPanel:1, isdPatchPanel:1 };
  var STUDENT_PANELS = { isdAskPanel:1 };

  function now(){
    try { return new Date().toISOString(); } catch(e){ return ""; }
  }
  function esc(s){
    return String(s == null ? "" : s)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  }
  function fresh(){
    return { version:"1.3", identity:null, draftRole:"student", draftCode:"", roster:[], attendance:{},
      hands:[], questions:[], quiz:{ idx:0, picked:null, correct:0, answered:0 }, patchCount:0, chapter:0 };
  }
  function load(){
    try {
      var raw = localStorage.getItem(KEY);
      var d = raw ? JSON.parse(raw) : null;
      if(!d || typeof d !== "object") return fresh();
      var base = fresh();
      Object.keys(base).forEach(function(k){ if(d[k] === undefined) d[k] = base[k]; });
      return d;
    } catch(e){ return fresh(); }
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
  function val(id){ var n = el(id); return n && n.value ? String(n.value).trim() : ""; }
  function role(){ return state.identity ? state.identity.role : ""; }
  function requireRole(want, what){
    if(role() !== want){ toast(what + "仅" + (want === "teacher" ? "教师" : "学生") + "身份可用", "warn"); return false; }
    return true;
  }

  /* ---------- 可信身份 ---------- */
  function syncRoster(){
    if(window.ClassFlow && window.ClassFlow.getRoster){
      var r = window.ClassFlow.getRoster();
      if(r && r.学生 && r.学生.length) state.roster = r.学生;
    }
    return state.roster || [];
  }
  function findStudent(sid, name){
    var i;
    for(i=0;i<DEMO_STUDENTS.length;i++){
      if(DEMO_STUDENTS[i].sid === sid && DEMO_STUDENTS[i].name === name) return DEMO_STUDENTS[i];
    }
    var rows = syncRoster();
    for(i=0;i<rows.length;i++){
      if(String(rows[i].学号) === sid && String(rows[i].姓名) === name) return rows[i];
    }
    return null;
  }
  function checkTeacherCode(code){
    if(window.ClassFlowCloud && window.ClassFlowCloud.checkTeacherCode) return !!window.ClassFlowCloud.checkTeacherCode(code);
    return code === TEACHER_CODE;
  }
  function renderAuth(){
    var root = el("isdAuth");
    if(root) hidden(root, !!state.identity);
    var sBtn = el("isdRoleStudent"), tBtn = el("isdRoleTeacher");
    if(sBtn) sBtn.className = "isd-role" + (state.draftRole === "student" ? " on" : "");
    if(tBtn) tBtn.className = "isd-role" + (state.draftRole === "teacher" ? " on" : "");
    var nameInput = el("isdName");
    if(nameInput && !nameInput.value) nameInput.value = state.draftRole === "teacher" ? "演示教师" : "张三";
    var sidInput = el("isdSid");
    if(sidInput && !sidInput.value) sidInput.value = state.draftRole === "teacher" ? "T0001" : "2503408001";
    var codeWrap = el("isdCodeWrap");
    if(codeWrap) hidden(codeWrap, state.draftRole !== "teacher");
    var codeInput = el("isdCode");
    if(codeInput) codeInput.value = state.draftCode || "";
    var hint = el("isdAuthHint");
    if(hint){
      hint.textContent = state.draftRole === "teacher"
        ? "教师入口：工号格式 T0001，口令由课程组发放（现场演示口令见“演示”面板）。学生学号无法通过此入口。"
        : "学生入口：学号 + 实名必须与课程名单一致；演示可用 2503408001 / 张三。学生不能进入教师端。";
    }
    var lock = el("isdLockNote");
    if(lock) hidden(lock, !state.identity);
  }
  function pickRole(next){
    if(state.identity){ toast("身份已锁定；学生不可切换为教师，教师退出需再次确认", "warn"); return false; }
    state.draftRole = next;
    save(); renderAuth(); return true;
  }
  function submitIdentity(){
    if(state.identity){ toast("已完成身份认证，无需重复提交", "warn"); return false; }
    var name = val("isdName"), sid = val("isdSid"), code = val("isdCode");
    if(!name){ toast("请填写实名后再进入课堂", "warn"); return false; }
    var course = val("isdCourse") || COURSE;
    var className = val("isdClass") || CLASS_NAME;
    if(state.draftRole === "student"){
      if(/^T\d{3,5}$/i.test(sid)){
        toast("教师工号不能用于学生身份；请使用教师入口并通过口令验证", "warn"); return false;
      }
      if(!/^\d{8,12}$/.test(sid)){ toast("学号需为 8–12 位数字", "warn"); return false; }
      var hit = findStudent(sid, name);
      if(!hit){ toast("学号与实名未匹配课程名单，学生身份核验失败", "warn"); return false; }
      state.identity = { role:"student", name:name, sid:sid, major:hit.专业 || hit.major || "",
        course:course, className:className, time:now(), locked:true };
    } else {
      if(/^\d{8,12}$/.test(sid)){
        toast("学生学号不能进入教师端；请使用工号与教师口令", "warn"); return false;
      }
      if(!/^T\d{3,5}$/i.test(sid)){ toast("教师工号格式应为 T0001 形式", "warn"); return false; }
      if(!code || !checkTeacherCode(code)){ toast("教师工号或口令校验失败，教师身份未授予", "warn"); return false; }
      state.identity = { role:"teacher", name:name, sid:sid.toUpperCase(), course:course,
        className:className, time:now(), locked:true };
    }
    state.draftCode = code;
    state.patchCount++;
    save(); renderIdentity(); renderAuth(); refreshAll();
    toast((role() === "teacher" ? "教师" : "学生") + "身份核验通过：" + name + "（身份已锁定）");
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
      chip.textContent = id ? (id.role === "teacher" ? "教师 · " : "学生 · ") + id.name : "未验证身份";
      chip.className = "isd-chip" + (id && id.role === "teacher" ? " teacher" : "");
      chip.setAttribute("title", "身份已锁定，不可自行切换");
      chip.onclick = null;
    }
    var label = el("isdDockLabel");
    if(label) label.textContent = role() === "teacher" ? "教师工作台" : "学习工具";
    var studentOnly = el("isdDockStudent"), teacherOnly = el("isdDockTeacher");
    if(studentOnly) hidden(studentOnly, role() !== "student");
    if(teacherOnly) hidden(teacherOnly, role() !== "teacher");
    renderQuick();
  }

  /* ---------- 常驻可见：快捷栏 + AI 悬浮球 ---------- */
  function renderQuick(){
    var guest = el("isdQuickGuest"), stu = el("isdQuickStudent"), tea = el("isdQuickTeacher");
    if(guest) hidden(guest, !!state.identity);
    if(stu) hidden(stu, role() !== "student");
    if(tea) hidden(tea, role() !== "teacher");
    var nowEl = el("isdChapterNow");
    if(nowEl) nowEl.textContent = state.chapter ? "第 " + state.chapter + " 章" : "教材门户";
    var stat = el("isdQuickStats");
    if(stat) stat.textContent = "举手 " + state.hands.length + " · 提问 " + state.questions.length +
      " · 闯关 " + state.quiz.correct + "/" + state.quiz.answered;
  }
  function onChapter(n){
    state.chapter = n || 0; save(); renderQuick();
  }
  function toggleAIBubble(){ openPanel("isdAIPanel"); }

  /* ---------- 面板开关 ---------- */
  function closePanels(){
    ["isdAIPanel","isdMapPanel","isdQuizPanel","isdHandPanel","isdAskPanel","isdQWallPanel","isdAttPanel","isdPatchPanel"].forEach(function(id){
      hidden(el(id), true);
    });
  }
  function openPanel(id){
    if(PUBLIC_PANELS[id]){
      /* AI 助学 / 学习地图 / 随堂闯关是面向所有读者的学习功能，无需身份 */
    } else if(!state.identity){
      renderAuth(); toast("该功能需先完成课堂身份验证", "warn"); return false;
    } else if(TEACHER_PANELS[id] && role() !== "teacher"){
      toast("该面板仅教师身份可见", "warn"); return false;
    } else if(STUDENT_PANELS[id] && role() !== "student"){
      toast("该面板仅学生身份可见", "warn"); return false;
    }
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
    return true;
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
    var input = el("isdAIInput"); if(input) input.value = "";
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

  /* ---------- 学习地图 / 简洁目录：点击后壳内进入章节 ---------- */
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
    renderQuick();
  }
  function answerQuiz(i){
    if(state.quiz.picked !== null && state.quiz.picked !== undefined) return false;
    state.quiz.picked = i;
    state.quiz.answered++;
    if(i === QUIZ[state.quiz.idx % QUIZ.length].answer) state.quiz.correct++;
    save(); renderQuiz(); return true;
  }
  function nextQuiz(){
    state.quiz.idx = (state.quiz.idx + 1) % QUIZ.length;
    state.quiz.picked = null; save(); renderQuiz();
  }

  /* ---------- 举手：仅学生 ---------- */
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
    renderQuick();
  }
  function raiseHand(){
    if(!requireRole("student", "举手")) return false;
    var dup = state.hands.filter(function(h){ return h.sid === state.identity.sid && !h.handled; })[0];
    if(dup){ toast("你已举过手，老师会看到你", "warn"); return false; }
    state.hands.unshift({ id:Date.now(), name:state.identity.name, sid:state.identity.sid,
      course:state.identity.course, className:state.identity.className, time:now(), handled:false });
    save(); renderHand(); toast("已举手，教师工作台可见"); return true;
  }
  function cancelHand(){
    if(!requireRole("student", "取消举手")) return false;
    state.hands = state.hands.filter(function(h){ return !(h.sid === state.identity.sid && !h.handled); });
    save(); renderHand(); toast("已取消举手"); return true;
  }
  function markHand(id){
    if(!requireRole("teacher", "处理举手")) return false;
    state.hands.forEach(function(h){ if(h.id === id) h.handled = true; });
    save(); renderHand(); toast("已标记为回应"); return true;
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
    renderQuick();
  }
  function submitQuestion(){
    var input = el("isdAskInput");
    var text = input && input.value ? input.value.trim() : "";
    if(!text){ toast("请先写下你的问题", "warn"); return false; }
    if(!requireRole("student", "提问")) return false;
    state.questions.unshift({ id:Date.now(), name:state.identity.name, sid:state.identity.sid,
      course:state.identity.course, className:state.identity.className, text:text, time:now(),
      handled:false, pinned:false });
    if(input) input.value = "";
    save(); renderAsk(); renderQuestionWall(); toast("问题已上墙，教师端可查看"); return true;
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
    if(!requireRole("teacher", "置顶提问")) return false;
    state.questions.forEach(function(q){ if(q.id === id) q.pinned = !q.pinned; });
    save(); renderQuestionWall(); return true;
  }
  function doneQuestion(id){
    if(!requireRole("teacher", "处理提问")) return false;
    state.questions.forEach(function(q){ if(q.id === id) q.handled = !q.handled; });
    save(); renderQuestionWall(); return true;
  }

  /* ---------- 考勤：仅教师 ---------- */
  function renderAttendance(){
    var box = el("isdAttList");
    if(!box) return;
    var rows = syncRoster();
    if(!rows.length){
      rows = DEMO_STUDENTS.map(function(s){ return { 学号:s.sid, 姓名:s.name, 状态:"正常" }; });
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
    if(!requireRole("teacher", "课堂点名")) return false;
    syncRoster();
    if(window.ClassFlow && window.ClassFlow.getRoster){
      var r = window.ClassFlow.getRoster();
      if(r && r.学生){
        r.学生.forEach(function(s){ if(String(s.学号) === String(sid)){ s.状态 = status; s.备注 = "课堂点名：" + status; } });
        try { localStorage.setItem(ROSTER_KEY, JSON.stringify(r)); } catch(e){}
      }
    }
    state.attendance[sid] = { status:status, time:now(), operator:(state.identity && state.identity.name) || "教师" };
    save(); renderAttendance(); toast("已标记 " + sid + " 为" + status); return true;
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
      身份核验: id.role === "teacher" ? "工号 + 教师口令" : (id.role === "student" ? "学号 + 实名名单匹配" : "未核验"),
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
    renderIdentity(); renderHand(); renderAsk(); renderQuestionWall(); renderAttendance(); renderAuth(); renderQuick(); renderQuiz(); renderAI();
  }

  /* ---------- UI 片段 ---------- */
  var AUTH_HTML =
    '<div class="isd-auth" id="isdAuth" hidden>' +
      '<div class="isd-auth-card">' +
        '<span class="isd-auth-kicker">CLASSFLOW · 课堂身份核验</span>' +
        '<h2>进入课堂前，先证明你是谁</h2>' +
        '<p>学生须用<b>学号 + 实名</b>与课程名单匹配；教师须用<b>工号 + 教师口令</b>。身份核验后锁定，学生不能自行切换为教师。</p>' +
        '<div class="isd-roles">' +
          '<button type="button" class="isd-role" id="isdRoleStudent" onclick="ISADClassroom.pickRole(\'student\')">' +
            '<b>我是学生</b><span>学号名单核验，进入后可举手、提问、AI 助学与随堂闯关。</span></button>' +
          '<button type="button" class="isd-role" id="isdRoleTeacher" onclick="ISADClassroom.pickRole(\'teacher\')">' +
            '<b>我是教师</b><span>工号 + 口令核验，进入后可点名、查看举手与高能提问墙。</span></button>' +
        '</div>' +
        '<div class="isd-auth-fields">' +
          '<label>实名<input type="text" id="isdName" placeholder="请输入姓名"></label>' +
          '<label>学号 / 工号<input type="text" id="isdSid" placeholder="学生填学号，教师填 T0001"></label>' +
          '<span class="isd-code-wrap" id="isdCodeWrap" hidden><label>教师口令<input type="password" id="isdCode" placeholder="课程组发放"></label></span>' +
        '</div>' +
        '<label class="isd-auth-wide">课程<input type="text" id="isdCourse" value="' + COURSE + '"></label>' +
        '<label class="isd-auth-wide">课程班级<input type="text" id="isdClass" value="' + CLASS_NAME + '"></label>' +
        '<p class="isd-auth-hint" id="isdAuthHint"></p>' +
        '<div class="isd-auth-actions">' +
          '<button type="button" onclick="ISADClassroom.submitIdentity()">核验并进入课堂</button>' +
          '<button type="button" class="ghost" onclick="ISADClassroom.switchRole()">教师退出</button>' +
        '</div>' +
        '<p class="isd-lock-note" id="isdLockNote" hidden>身份已锁定：学生不可切换身份；教师退出需二次确认。现场演示可用“演示”面板重置。</p>' +
        '<p class="isd-auth-note">合规边界：本演示不连接教务系统或生产云端，核验信息只写在你的浏览器本地；真实部署须接入服务端鉴权与一次性课堂码。</p>' +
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
      '<span id="isdQuickGuest"><button type="button" onclick="ISADClassroom.showAuth()">学生入口</button>' +
      '<button type="button" onclick="ISADClassroom.pickRole(\'teacher\');ISADClassroom.showAuth()">教师入口</button></span>' +
      '<span id="isdQuickStudent"><button type="button" onclick="ISADClassroom.raiseHand()">我要举手</button>' +
      '<button type="button" onclick="ISADClassroom.openPanel(\'isdAskPanel\')">我要提问</button></span>' +
      '<span id="isdQuickTeacher"><button type="button" onclick="ISADClassroom.openPanel(\'isdAttPanel\')">课堂点名</button>' +
      '<button type="button" class="fun" onclick="ISADClassroom.openPanel(\'isdQWallPanel\')">高能提问墙</button></span>' +
      '<em id="isdQuickStats"></em>' +
    '</div></div>';

  var AI_BUBBLE_HTML =
    '<button type="button" class="isd-ai-bubble" id="isdAIBubble" onclick="ISADClassroom.toggleAIBubble()">' +
      '<span class="face">✦</span><span class="txt">AI 助学<small>全书知识点随时问</small></span></button>';

  var DOCK_HTML =
    '<div class="isd-dock" id="isdDock">' +
      '<button type="button" class="isd-dock-main" id="isdDockLabel" onclick="ISADClassroom.toggleDock()">学习工具</button>' +
      '<div class="isd-dock-items" id="isdDockItems" hidden>' +
        '<div>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdMapPanel\')"><i>图</i>学习地图 / 目录</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdQuizPanel\')"><i>玩</i>随堂闯关</button>' +
          '<button type="button" class="isd-dock-btn" onclick="ISADClassroom.openPanel(\'isdAIPanel\')"><i>AI</i>教材助学助手</button>' +
        '</div>' +
        '<div id="isdDockStudent">' +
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

    '<section class="isd-panel" id="isdHandPanel" hidden><div class="isd-head"><b>举手列表（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-list" id="isdHandList"></div></div></section>' +

    '<section class="isd-panel" id="isdAskPanel" hidden><div class="isd-head"><b>我要提问（学生）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><div class="isd-ask-form"><textarea id="isdAskInput" placeholder="写下你在阅读中遇到的问题…"></textarea>' +
      '<button type="button" onclick="ISADClassroom.submitQuestion()">发送提问</button></div><div class="isd-list" id="isdMyQuestions"></div></div></section>' +

    '<section class="isd-panel wide" id="isdQWallPanel" hidden><div class="isd-head"><b>高能提问墙（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">借鉴直播间高能弹幕：学生提问带姓名、学号与班级上墙，教师可置顶或标记已处理。</p>' +
      '<div class="isd-qwall" id="isdQWallList"></div></div></section>' +

    '<section class="isd-panel" id="isdAttPanel" hidden><div class="isd-head"><b>课堂点名 · 快速标记（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body"><p class="isd-map-key">点姓名快速切换请假 / 正常；也可分别标记请假、缺勤。状态同步到 ClassFlow 名单并可生成入仓补丁。</p>' +
      '<div class="isd-att" id="isdAttList"></div></div></section>' +

    '<section class="isd-panel wide" id="isdPatchPanel" hidden><div class="isd-head"><b>课堂数据入仓补丁（教师）</b><button type="button" onclick="ISADClassroom.closePanels()">×</button></div>' +
      '<div class="isd-body isd-patch"><p class="isd-map-key">把名单、考勤变更、举手、提问与测评结果生成可版本化的 JSON 文本；下载后提交到仓库 data/sessions/，不自动写生产云端。</p>' +
      '<pre id="isdPatchPreview"></pre><div class="acts"><button type="button" onclick="ISADClassroom.downloadPatch()">下载 JSON 补丁</button>' +
      '<button type="button" onclick="ISADClassroom.renderPatch()">刷新预览</button></div></div></section>' +

    '<div class="cf-toast" id="isdToast"></div>';

  function init(){
    if(document.body && !el("isdAuth")) document.body.insertAdjacentHTML("beforeend", AUTH_HTML + AI_BUBBLE_HTML + DOCK_HTML + PANELS_HTML);
    var bar = null;
    if(document.querySelector) bar = document.querySelector(".topbar .wrap");
    if(bar && !el("isdIdentityChip")) bar.insertAdjacentHTML("beforeend", TOP_HTML);
    var header = null;
    if(document.querySelector) header = document.querySelector(".topbar");
    if(header && !el("isdQuickBar")) header.insertAdjacentHTML("afterend", QUICK_HTML);
    renderIdentity(); renderAuth(); renderAI(); renderQuiz(); renderQuick(); refreshAll();
  }

  window.ISADClassroom = {
    pickRole:pickRole, submitIdentity:submitIdentity, switchRole:switchRole, showAuth:showAuth,
    setFont:setFont, toggleDock:toggleDock, openPanel:openPanel, closePanels:closePanels,
    askAI:askAI, searchKnowledge:searchKnowledge, renderAI:renderAI, renderMap:renderMap,
    answerQuiz:answerQuiz, nextQuiz:nextQuiz, raiseHand:raiseHand, cancelHand:cancelHand,
    markHand:markHand, submitQuestion:submitQuestion, pinQuestion:pinQuestion, doneQuestion:doneQuestion,
    setAttendance:setAttendance, importRoster:importRoster, buildPatch:buildPatch,
    downloadPatch:downloadPatch, renderPatch:renderPatch, refreshAll:refreshAll,
    toggleAIBubble:toggleAIBubble, onChapter:onChapter,
    _state:function(){ return state; }
  };

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
