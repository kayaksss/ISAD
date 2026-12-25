/* ===========================================================
   ClassFlow v1.6 · 课堂实时联动与过程性归档模块
   弹幕署名 / 活跃度（仅教师可见）/ 教师现场发题 / 上课下课 / 每节课归档
   依赖：window.ISADClassroom（状态分层与同步）、window.ClassFlow（飞屏弹幕）
   边界：本地演示态；跨设备真实实时与服务端持久化需接入后端与对象存储
   =========================================================== */
(function(){
  "use strict";

  var ALLOW_EXT = ("doc docx pdf ppt pptx pps ppsx mp3 wav m4a aac ogg flac mp4 mov webm avi mkv " +
    "txt md markdown csv json xml py js ts jsx tsx java c cpp cc h hpp cs go rs php rb sql sh bat html css scss " +
    "png jpg jpeg gif webp bmp svg zip rar 7z").split(" ");

  function C(){ return window.ISADClassroom; }
  function st(){ return C() ? C()._state() : null; }
  function sv(){ return C() && C()._save ? C()._save() : false; }
  function el(id){ return document.getElementById(id); }
  function hidden(node, on){ if(node) node.hidden = !!on; }
  function val(id){ var n = el(id); return n && n.value ? String(n.value).trim() : ""; }
  function setVal(id, v){ var n = el(id); if(n) n.value = v; }
  function now(){ try { return new Date().toISOString(); } catch(e){ return ""; } }
  function uid(p){ return (p || "id") + Date.now() + Math.floor(Math.random() * 10000); }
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
  function toast(msg, level){
    if(window.ClassFlow && window.ClassFlow.__toast){ window.ClassFlow.__toast(msg, level); return; }
    var t = el("isdToast");
    if(t){ t.textContent = msg; t.className = "cf-toast show " + (level || ""); setTimeout(function(){ t.className = "cf-toast"; }, 2600); }
  }
  function role(){ var s = st(); return s && s.identity ? s.identity.role : ""; }
  function myClass(){ var s = st(); return s && s.identity && s.identity.classCode ? s.classes[s.identity.classCode] : null; }
  function inClass(rec){
    var s = st(), code = s && s.identity && s.identity.classCode;
    return !code || !rec || rec.classCode === code;
  }
  function needRole(want, what){
    if(role() !== want){ toast(what + "仅" + (want === "teacher" ? "教师" : "学生") + "身份可用", "warn"); return false; }
    return true;
  }
  function signRec(cc, sid){
    var s = st(), t = s && s.signin && s.signin[cc];
    return t && t.records ? t.records[sid] : null;
  }
  function signoutRec(cc, sid){
    var s = st(), t = s && s.signout && s.signout[cc];
    return t && t.records ? t.records[sid] : null;
  }
  function attStatus(sid){
    var s = st();
    return s && s.attendance && s.attendance[sid] ? s.attendance[sid].status : "正常";
  }
  function fly(text, color){
    if(window.ClassFlow && window.ClassFlow.shootDanmaku) window.ClassFlow.shootDanmaku(text, color);
  }

  /* ---------- 1. 弹幕署名：发送者姓名与学号随弹幕记录保存 ---------- */
  function sendDanmaku(text, color){
    text = String(text || "").trim();
    if(!text) return false;
    var s = st(), id = s && s.identity, c = color || "#2F4F58";
    if(id && id.role === "student"){
      if(!Array.isArray(s.danmaku)) s.danmaku = [];
      s.danmaku.unshift({
        id:uid("dm"), sid:id.sid, name:id.name, classCode:id.classCode,
        course:id.course, className:id.className, text:text, color:c, time:now(),
        lessonId:(s.lesson && s.lesson.status === "on") ? s.lesson.id : ""
      });
      if(s.danmaku.length > 600) s.danmaku.length = 600;
      sv();
      fly("【" + id.name + "】" + text, c);
      renderDanmakuLog(); renderActivity();
      toast("弹幕已署名发送；同一内容需达到全班 15% 同学发送才计入活跃度");
      return true;
    }
    fly(text, c);
    if(id && id.role === "teacher") toast("教师弹幕不计入学生活跃度", "warn");
    else toast("未核验身份：弹幕仅本机显示，不计入课堂活跃度", "warn");
    return true;
  }

  /* ---------- 2. 活跃度：仅教师可见的统计口径 ---------- */
  function inLesson(rec, lesson){
    if(!lesson || lesson.status !== "on") return true;
    if(rec.lessonId) return rec.lessonId === lesson.id;
    var t = rec.time || "";
    return !t || t >= lesson.startedAt;
  }
  /* 弹幕活跃度共识口径：一条弹幕的内容必须与“别的同学”发的内容一致，
     且同一内容至少有全班 15% 的同学都发过，才对发送者计入活跃度（×1）。
     未达共识的弹幕仍完整记录在弹幕日志中，只是不计分。 */
  var DM_CONSENSUS_RATIO = 0.15;
  function dmNorm(t){
    return String(t == null ? "" : t).replace(/[\s\u3000]+/g, "")
      .replace(/[，。！？、,.!?~～…]+$/g, "").toLowerCase();
  }
  function dmConsensus(lesson){
    var s = st(), c = myClass();
    var cc = s && s.identity ? s.identity.classCode : "";
    var classSize = (c && c.members && c.members.length) || (s && s.roster ? s.roster.length : 0) ||
      ((s && s.danmaku) || []).length || 0;
    var threshold = Math.max(2, Math.ceil(classSize * DM_CONSENSUS_RATIO));
    var list = ((s && s.danmaku) || []).filter(function(r){
      return r && (!cc || !r.classCode || r.classCode === cc) && inLesson(r, lesson);
    });
    var groups = {};
    list.forEach(function(r){
      var k = dmNorm(r.text);
      if(!k) return;
      if(!groups[k]) groups[k] = { key:k, text:r.text, sids:{}, count:0 };
      if(!groups[k].sids[r.sid]){ groups[k].sids[r.sid] = r.name || "学生"; groups[k].count++; }
    });
    var details = [], validGroups = 0, validCount = 0, validBySid = {};
    Object.keys(groups).forEach(function(k){
      var g = groups[k];
      g.ok = g.count >= threshold;
      if(g.ok) validGroups++;
      details.push(g);
    });
    list.forEach(function(r){
      var k = dmNorm(r.text);
      if(k && groups[k] && groups[k].ok){
        validBySid[r.sid] = (validBySid[r.sid] || 0) + 1;
        validCount++;
      }
    });
    return { threshold:threshold, classSize:classSize, ratio:DM_CONSENSUS_RATIO,
      groups:groups, details:details, validGroups:validGroups, total:list.length,
      validBySid:validBySid, validCount:validCount };
  }
  function dmConsensusOf(sid, lesson, cons){
    cons = cons || dmConsensus(lesson);
    return cons.validBySid[sid] || 0;
  }
  function activityOf(sid, lesson, cons){
    var s = st(), cc = s && s.identity ? s.identity.classCode : "";
    function cnt(list, extra){
      return (list || []).filter(function(r){
        return r && r.sid === sid && (!cc || !r.classCode || r.classCode === cc) && (!extra || extra(r));
      }).length;
    }
    var dmAll = cnt(s.danmaku, function(r){ return inLesson(r, lesson); });
    var dmValid = dmConsensusOf(sid, lesson, cons);
    var hand = cnt(s.hands, function(r){ return inLesson(r, lesson); });
    var q = cnt(s.questions, function(r){ return inLesson(r, lesson); });
    var ans = cnt(s.taskAnswers, function(r){ return inLesson(r, lesson); });
    var sub = cnt(s.submissions);
    return { sid:sid, danmaku:dmValid, danmakuRaw:dmAll,
      danmakuInvalid:Math.max(0, dmAll - dmValid),
      hands:hand, questions:q, answers:ans, submissions:sub,
      score:dmValid * 1 + hand * 2 + q * 2 + ans * 2 };
  }
  function activityRows(lesson){
    var s = st(), c = myClass(), rows = [], seen = {};
    var cons = dmConsensus(lesson);
    var ms = (c && c.members) || [];
    ms.forEach(function(m){
      seen[m.sid] = true;
      rows.push({ sid:m.sid, name:m.name, a:activityOf(m.sid, lesson, cons),
        att:attStatus(m.sid), signed:!!signRec(c.code, m.sid), signedOut:!!signoutRec(c.code, m.sid) });
    });
    (s && s.hands || []).concat(s && s.questions || [], s && s.danmaku || [], s && s.taskAnswers || [])
      .forEach(function(r){
        if(r && r.sid && r.classCode === (c && c.code) && !seen[r.sid]){
          seen[r.sid] = true;
          rows.push({ sid:r.sid, name:r.name || "学生", a:activityOf(r.sid, lesson, cons),
            att:attStatus(r.sid), signed:!!signRec(c && c.code, r.sid),
            signedOut:!!signoutRec(c && c.code, r.sid) });
        }
      });
    rows.sort(function(x, y){ return y.a.score - x.a.score; });
    return rows;
  }
  function renderActivity(){
    var box = el("isdActivityBody");
    if(!box) return;
    if(role() !== "teacher"){
      box.innerHTML = '<div class="isd-empty">课堂活跃度仅教师身份可见，学生端不提供该数据与入口。</div>';
      return;
    }
    var s = st(), c = myClass();
    var lesson = s && s.lesson && s.lesson.status === "on" ? s.lesson : null;
    var cons = dmConsensus(lesson);
    var rows = activityRows(lesson);
    var dms = (s.danmaku || []).filter(inClass);
    box.innerHTML =
      '<p class="isd-map-key">统计范围：班级 <b>' + esc(c ? c.code : "未建班") +
      '</b>。口径：<b>弹幕 ×1（仅共识弹幕计入）</b> + 举手 ×2 + 提问 ×2 + 随堂作答 ×2。' +
      '<b>该统计仅教师可见</b>，学生端无法打开或读取。</p>' +
      '<p class="isd-map-key isd-cons-rule">弹幕共识规则：一条弹幕的内容必须与别的同学一致，且<b>同一内容至少有全班 15% 的同学发送</b>' +
      '（本班 ' + cons.classSize + ' 人 → 至少 <b>' + cons.threshold + ' 人</b>）才对发送者计入活跃度；未达共识的弹幕只记录、不计分。' +
      '当前范围内弹幕 ' + cons.total + ' 条，其中共识有效 <b>' + cons.validCount + '</b> 条（有效内容组 ' + cons.validGroups + ' 个）。</p>' +
      '<div class="isd-stat-row"><span>弹幕总数 <b>' + dms.length + '</b></span>' +
      '<span>有效弹幕 <b>' + cons.validCount + '</b></span>' +
      '<span>未达共识 <b>' + (cons.total - cons.validCount) + '</b></span>' +
      '<span>举手 <b>' + (s.hands || []).filter(inClass).length + '</b></span>' +
      '<span>提问 <b>' + (s.questions || []).filter(inClass).length + '</b></span>' +
      '<span>随堂作答 <b>' + (s.taskAnswers || []).filter(inClass).length + '</b></span></div>' +
      (rows.length ? '<table class="isd-act-table"><thead><tr><th>排名</th><th>学生</th><th>弹幕（有效/总）</th>' +
        '<th>举手</th><th>提问</th><th>作答</th><th>活跃分</th><th>考勤</th></tr></thead><tbody>' +
        rows.map(function(r, i){
          return '<tr><td>' + (i + 1) + '</td><td><b>' + esc(r.name) + '</b><small>' + esc(r.sid) + '</small></td>' +
            '<td><b>' + r.a.danmaku + '</b> / ' + r.a.danmakuRaw +
            (r.a.danmakuInvalid ? '<small>未计 ' + r.a.danmakuInvalid + '</small>' : '') + '</td>' +
            '<td>' + r.a.hands + '</td><td>' + r.a.questions + '</td>' +
            '<td>' + r.a.answers + '</td><td><b class="isd-score">' + r.a.score + '</b></td>' +
            '<td><span class="tag ' + (r.att === "请假" ? "muted" : (r.att === "缺勤" ? "warn" : "ok")) + '">' +
            esc(r.att) + (r.signed ? " · 已签到" : "") + (r.signedOut ? " · 已签退" : "") + '</span></td></tr>';
        }).join("") + '</tbody></table>'
        : '<div class="isd-empty">本班暂无学生数据；请先在「我的班级」导入名单或装载演示名单。</div>');
  }
  function renderDanmakuLog(){
    var box = el("isdDmBody");
    if(!box) return;
    if(role() !== "teacher"){
      box.innerHTML = '<div class="isd-empty">弹幕记录与署名仅教师身份可见。</div>';
      return;
    }
    var s = st();
    var lesson = s && s.lesson && s.lesson.status === "on" ? s.lesson : null;
    var cons = dmConsensus(lesson);
    var list = (s.danmaku || []).filter(inClass);
    box.innerHTML = '<p class="isd-map-key">学生发送的每条弹幕均带<b>姓名 + 学号 + 时间</b>；同一内容至少 <b>' + cons.threshold +
      ' 人</b>（全班 ' + cons.classSize + ' 人的 15%）发送才计入发送者活跃度，未达共识的弹幕保留记录但不计分。</p>' +
      (list.length ? '<div class="isd-dm-log">' + list.map(function(d){
        var g = cons.groups[dmNorm(d.text)];
        var ok = !!(g && g.ok);
        var tag = ok
          ? '<span class="tag ok">计入活跃度 · 同内容 ' + g.count + ' 人</span>'
          : '<span class="tag muted">未达共识 · 同内容 ' + (g ? g.count : 1) + ' 人</span>';
        return '<div class="isd-dm-row"><span class="dot" style="background:' + esc(d.color || "#2F4F58") + '"></span>' +
          '<span class="meta">' + esc(d.name) + ' · ' + esc(d.sid) + '</span>' +
          '<span class="txt">' + esc(d.text) + '</span>' + tag +
          '<span class="time">' + esc((d.time || "").slice(11,19)) + '</span></div>';
      }).join("") + '</div>' : '<div class="isd-empty">本班暂无署名弹幕</div>');
  }

  /* ---------- 3. 教师现场发题：题库点选 / 手动出题 + 作答倒计时 ---------- */
  function activeTask(){
    var s = st(), t = s && s.liveTask;
    return t && t.status === "open" && (!s.identity || !t.classCode || t.classCode === s.identity.classCode) ? t : null;
  }
  function currentTask(){
    var s = st(), t = s && s.liveTask;
    return t && (!s.identity || !t.classCode || t.classCode === s.identity.classCode) ? t : null;
  }
  var bankFilter = { src:"ai", chapter:"all", type:"all" };
  var countdownTimer = null;
  function remainSec(t){
    if(!t || !t.deadline) return -1;
    return Math.max(0, Math.ceil((Number(t.deadline) - Date.now()) / 1000));
  }
  function fmtSec(n){
    n = Math.max(0, Number(n) || 0);
    var m = Math.floor(n / 60), s = n % 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }
  function getLimitSec(){
    var raw = val("isdTaskLimitNum") || "60", num = Number(raw);
    var unit = val("isdTaskLimitUnit") || "sec";
    if(!isFinite(num) || num <= 0){ toast("请填写大于 0 的作答时限数字", "warn"); return null; }
    var sec = Math.round(num * (unit === "min" ? 60 : 1));
    if(sec > 7200){ toast("单次作答时限上限为 120 分钟", "warn"); return null; }
    return sec;
  }
  function stopCountdown(){
    if(countdownTimer){ try { clearInterval(countdownTimer); } catch(e){} countdownTimer = null; }
  }
  function tickCountdown(){
    var t = activeTask();
    if(!t){ stopCountdown(); renderLiveTask(); return; }
    var left = remainSec(t);
    ["isdTaskCountdown","isdLiveCountdown"].forEach(function(id){
      var n = el(id); if(n) n.textContent = fmtSec(left);
    });
    if(left <= 0){
      stopCountdown();
      t.status = "expired";
      sv(); closeTaskModal(); renderLiveTask();
      toast("作答时间到，本题已自动截止", "warn");
    }
  }
  function ensureCountdown(){
    var t = activeTask();
    if(!t || !t.deadline) return;
    tickCountdown();
    if(!countdownTimer && typeof setInterval === "function") countdownTimer = setInterval(tickCountdown, 1000);
  }
  function createTask(q, limitSec){
    if(!needRole("teacher", "发布随堂题目")) return false;
    var s = st(), c = myClass();
    if(!c){ toast("未找到当前班级", "warn"); return false; }
    if(s.liveTask && s.liveTask.status === "open") s.liveTask.status = "closed";
    var started = Date.now();
    s.liveTask = {
      id:uid("t"), classCode:c.code, type:q.type, stem:q.stem, options:q.options || [],
      answer:q.answer || 0, chapter:q.chapter || 0, source:q.source || "manual",
      limitSec:limitSec || 60, startedAt:now(), deadline:started + (limitSec || 60) * 1000,
      teacher:s.identity.name, time:now(), status:"open",
      lessonId:(s.lesson && s.lesson.status === "on") ? s.lesson.id : ""
    };
    s.taskAnswers = s.taskAnswers || [];
    sv(); renderLiveTask(); renderActivity(); ensureCountdown();
    toast("已发布" + (q.chapter ? "第 " + q.chapter + " 章" : "") + "题目，限时 " +
      (limitSec >= 60 && limitSec % 60 === 0 ? (limitSec / 60) + " 分钟" : limitSec + " 秒") +
      "，本班学生端将弹窗作答");
    maybeShowTaskModal();
    return true;
  }
  function publishTask(){
    if(!needRole("teacher", "发布随堂题目")) return false;
    var limitSec = getLimitSec();
    if(limitSec === null) return false;
    var type = val("isdLiveType") || "choice";
    var stem = val("isdLiveStem");
    if(!stem){ toast("请填写题目内容", "warn"); return false; }
    var options = [];
    if(type === "choice"){
      ["A","B","C","D"].forEach(function(k){ var v = val("isdOpt_" + k); if(v) options.push(v); });
      if(options.length < 2){ toast("选择题至少需要 2 个选项", "warn"); return false; }
    }
    var ansIdx = Math.max(0, Math.min(options.length - 1, (parseInt(val("isdLiveAnswer"), 10) || 1) - 1));
    var ok = createTask({ type:type, stem:stem, options:options, answer:ansIdx, chapter:0, source:"manual" }, limitSec);
    if(ok) setVal("isdLiveStem", "");
    return ok;
  }
  function publishBankTask(qid){
    if(!needRole("teacher", "从题库发题")) return false;
    var limitSec = getLimitSec();
    if(limitSec === null) return false;
    var s = st(), bank = s.questionBank || { ai:[], teacher:[] }, q = null;
    (bank.ai || []).concat(bank.teacher || []).forEach(function(x){ if(String(x.id) === String(qid)) q = x; });
    if(!q){ toast("未找到该题目", "warn"); return false; }
    return createTask(q, limitSec);
  }
  var limitDraft = { num:"60", unit:"sec" };
  function saveLimitDraft(){
    limitDraft.num = val("isdTaskLimitNum") || "60";
    limitDraft.unit = val("isdTaskLimitUnit") || "sec";
    return true;
  }
  function setBankFilter(field, v){
    bankFilter[field] = v;
    saveLimitDraft();
    renderBankPickList(); return true;
  }
  function bankQuestions(){
    var s = st(), bank = s.questionBank || { ai:[], teacher:[] };
    var list = (bank[bankFilter.src] || []).slice();
    if(bankFilter.chapter !== "all") list = list.filter(function(q){ return String(q.chapter) === String(bankFilter.chapter); });
    if(bankFilter.type !== "all") list = list.filter(function(q){ return q.type === bankFilter.type; });
    return list;
  }
  function renderBankPickList(){
    var box = el("isdBankPickList");
    if(!box) return;
    var list = bankQuestions();
    box.innerHTML = list.length ? list.map(function(q){
      var tag = (q.type === "choice" ? "选择题" : "简答题") + " · 第 " + q.chapter + " 章";
      var srcTag = q.source === "ai" ? "AI 依教材" : "教师上传";
      return '<div class="isd-bank-row"><div><span class="tag">' + tag + '</span>' +
        '<span class="tag muted">' + srcTag + '</span> <b>' + esc(q.stem) + '</b>' +
        (q.type === "choice" ? '<small>选项：' + esc(q.options.join(" / ")) + ' · 答案 ' + String.fromCharCode(65 + q.answer) + '</small>'
          : '<small>参考要点：' + esc(q.refAnswer || q.answer || "见教材对应章节") + '</small>') +
        '</div><button type="button" onclick="ISADLive.publishBankTask(\'' + esc(q.id) + '\')">发送此题</button></div>';
    }).join("") : '<div class="isd-empty">该筛选下暂无题目；可切换题库来源或到「题库管理」上传教师题库。</div>';
  }
  function taskExpired(t){
    return !!(t && t.deadline && Date.now() > Number(t.deadline) + 300);
  }
  function closeTask(){
    if(!needRole("teacher", "结束随堂作答")) return false;
    var t = activeTask();
    if(!t){ toast("当前没有进行中的题目", "warn"); return false; }
    t.status = "closed"; sv(); renderLiveTask();
    toast("已结束本题作答"); return true;
  }
  function openTaskModal(){
    var t = activeTask(), s = st(), id = s.identity;
    if(!t) return false;
    if(!id || id.role !== "student"){ toast("仅本班学生可作答", "warn"); return false; }
    var mine = (s.taskAnswers || []).filter(function(a){ return a.taskId === t.id && a.sid === id.sid; })[0];
    if(mine){ toast("你已提交过本题作答", "ok"); return false; }
    setVal("isdTaskText", "");
    if(el("isdTaskFile")) el("isdTaskFile").value = "";
    var head = el("isdTaskModalStem");
    if(head) head.textContent = t.stem;
    var meta = el("isdTaskModalMeta");
    if(meta) meta.textContent = (t.type === "choice" ? "选择题 · 单选" : "简答题 · 粘贴文本或上传文档") +
      (t.chapter ? " · 教材第 " + t.chapter + " 章" : "") +
      (t.source === "ai" ? " · AI 依教材编写" : (t.source === "teacher" ? " · 教师上传题库" : "")) +
      " · 教师 " + t.teacher;
    var cd = el("isdTaskCountdown");
    if(cd) cd.textContent = fmtSec(remainSec(t));
    var body = el("isdTaskChoices"), short = el("isdTaskShort");
    if(body){
      body.innerHTML = t.options.map(function(o, i){
        return '<button type="button" class="isd-task-opt" onclick="ISADLive.submitTaskChoice(' + i + ')">' +
          String.fromCharCode(65 + i) + '. ' + esc(o) + '</button>';
      }).join("");
      body.hidden = t.type !== "choice";
    }
    if(short) short.hidden = t.type !== "short";
    hidden(el("isdTaskModal"), false);
    ensureCountdown();
    return true;
  }
  function closeTaskModal(){ hidden(el("isdTaskModal"), true); return true; }
  function recordAnswer(payload){
    var s = st(), t = activeTask(), id = s.identity;
    if(!t || !id || id.role !== "student") return false;
    if(taskExpired(t)){
      t.status = "expired"; sv(); closeTaskModal(); renderLiveTask();
      toast("作答时间已结束，无法继续提交", "warn"); return false;
    }
    var dup = (s.taskAnswers || []).filter(function(a){ return a.taskId === t.id && a.sid === id.sid; })[0];
    if(dup){ toast("你已提交过本题作答", "warn"); return false; }
    s.taskAnswers.unshift(Object.assign({
      id:uid("ans"), taskId:t.id, classCode:id.classCode, sid:id.sid, name:id.name,
      time:now(), grade:"", comment:"", status:"待批阅"
    }, payload));
    sv(); closeTaskModal(); renderLiveTask(); renderActivity();
    toast("作答已提交，教师端可实时查看");
    return true;
  }
  function submitTaskChoice(idx){
    var t = activeTask();
    if(!t || t.type !== "choice") return false;
    if(idx < 0 || idx >= t.options.length) return false;
    return recordAnswer({ choice:idx, choiceLabel:String.fromCharCode(65 + idx) + ". " + t.options[idx], text:"", files:[] });
  }
  function submitTaskShort(){
    var text = val("isdTaskText"), input = el("isdTaskFile");
    var files = (input && input.files) ? Array.prototype.slice.call(input.files) : [];
    var picked = [];
    for(var i=0;i<files.length;i++){
      var nm = String(files[i].name || ""), ext = (nm.split(".").pop() || "").toLowerCase();
      if(ALLOW_EXT.indexOf(ext) < 0){ toast("跳过不支持的格式：" + nm, "warn"); continue; }
      picked.push({ file:files[i], name:nm, size:Number(files[i].size) || 0, sizeText:sizeText(files[i].size),
        ext:ext, dataUrl:"", preview:"" });
    }
    if(!text && !picked.length){ toast("请粘贴答案或上传文档后再提交", "warn"); return false; }
    var ok = recordAnswer({ choice:null, choiceLabel:"", text:text,
      files:picked.map(function(f){ return { name:f.name, size:f.size, sizeText:f.sizeText, ext:f.ext,
        kindLabel:"文档", dataUrl:"", preview:"" }; }) });
    if(!ok) return false;
    picked.forEach(function(f, k){
      try {
        if(!window.FileReader || f.size > 180 * 1024) return;
        var reader = new FileReader();
        var rec = ((st().taskAnswers || []).filter(function(a){ return a.sid === st().identity.sid; })[0] || {}).files || [];
        var target = rec[k];
        reader.onload = function(){
          if(target){ target.dataUrl = String(reader.result || ""); sv(); }
        };
        reader.readAsDataURL(f.file);
      } catch(e){}
    });
    return true;
  }
  function gradeTaskAnswer(ansId){
    if(!needRole("teacher", "批阅随堂作答")) return false;
    var s = st(), hit = null;
    (s.taskAnswers || []).forEach(function(a){ if(a.id === ansId && inClass(a)) hit = a; });
    if(!hit) return false;
    hit.grade = val("isdTaskGrade_" + ansId);
    hit.comment = val("isdTaskComment_" + ansId);
    hit.status = "已批阅";
    sv(); renderLiveTask(); toast("已保存随堂作答批阅"); return true;
  }
  function onTypeChange(){
    var isShort = val("isdLiveType") === "short";
    hidden(el("isdLiveOpts"), isShort);
    hidden(el("isdLiveAnswerWrap"), isShort);
    return true;
  }
  function renderLiveTask(){
    var box = el("isdLiveTaskBody");
    if(!box) return;
    if(role() !== "teacher"){
      box.innerHTML = '<div class="isd-empty">仅教师身份可发布与查看随堂题目。</div>';
      return;
    }
    var s = st(), t = currentTask(), c = myClass();
    if(C() && C().ensureAIBank) C().ensureAIBank();
    var answers = (s.taskAnswers || []).filter(inClass).filter(function(a){ return !t || a.taskId === t.id; });
    var should = (c && c.members || []).length;
    var taskCard = t
      ? '<div class="isd-task-now"><span class="tag ' + (t.status === "open" ? "hot" : "muted") + '">' +
        (t.status === "open" ? "进行中" : (t.status === "expired" ? "已自动截止" : "已结束")) +
        '</span><b>' + esc(t.stem) + '</b>' +
        '<small>' + (t.type === "choice" ? "选择题" : "简答题") +
        (t.chapter ? ' · 教材第 ' + t.chapter + ' 章' : ' · 教师手填') +
        ' · ' + (t.source === "ai" ? "AI 依教材编写" : (t.source === "teacher" ? "教师上传题库" : "自定义题目")) +
        ' · 限时 ' + (t.limitSec >= 60 && t.limitSec % 60 === 0 ? (t.limitSec / 60) + " 分钟" : t.limitSec + " 秒") +
        '</small><div class="isd-count-line">剩余时间 <b id="isdLiveCountdown">' + fmtSec(remainSec(t)) + '</b>' +
        ' · 已作答 <b>' + answers.length + '</b> / 应作 <b>' + should + '</b>' +
        (t.status === "expired" ? ' · 已自动截止' : '') + '</div>' +
        '<div class="acts">' + (t.status === "open"
          ? '<button type="button" onclick="ISADLive.closeTask()">提前结束作答</button>' +
            '<button type="button" class="ghost" onclick="ISADLive.openTaskModal()">预览学生弹窗</button>'
          : '') + '</div></div>'
      : '<div class="isd-empty">当前没有进行中的随堂题目。可从下方题库点选一道，或手动出题。</div>';
    var limitBar = '<div class="isd-limit-bar"><b>作答时限（教师填写数字）</b>' +
      '<input type="number" id="isdTaskLimitNum" min="1" max="7200" value="' + esc(limitDraft.num) +
      '" onchange="ISADLive.saveLimitDraft()">' +
      '<select id="isdTaskLimitUnit" onchange="ISADLive.saveLimitDraft()">' +
        '<option value="sec"' + (limitDraft.unit !== "min" ? ' selected' : '') + '>秒</option>' +
        '<option value="min"' + (limitDraft.unit === "min" ? ' selected' : '') + '>分钟</option>' +
      '</select><small>到时自动截止，超时学生端无法提交；上限 120 分钟。</small></div>';
    var chapterOpts = ['<option value="all">全部章节</option>'].concat(
      [1,2,3,4,5,6,7,8,9].map(function(n){
        return '<option value="' + n + '"' + (String(bankFilter.chapter) === String(n) ? ' selected' : '') + '>第 ' + n + ' 章</option>';
      })).join("");
    var bankBlock = '<h4 class="isd-sub-title">① 从题库选题（AI 依教材 / 教师上传）</h4>' +
      '<div class="isd-bank-filter"><select id="isdBankSrc" onchange="ISADLive.setBankFilter(\'src\',this.value)">' +
        '<option value="ai"' + (bankFilter.src === "ai" ? ' selected' : '') + '>AI 依教材编写题库</option>' +
        '<option value="teacher"' + (bankFilter.src === "teacher" ? ' selected' : '') + '>教师上传题库</option></select>' +
      '<select id="isdBankChapter" onchange="ISADLive.setBankFilter(\'chapter\',this.value)">' + chapterOpts + '</select>' +
      '<select id="isdBankType" onchange="ISADLive.setBankFilter(\'type\',this.value)">' +
        '<option value="all">全部题型</option>' +
        '<option value="choice"' + (bankFilter.type === "choice" ? ' selected' : '') + '>选择题</option>' +
        '<option value="short"' + (bankFilter.type === "short" ? ' selected' : '') + '>简答题</option></select>' +
      '<button type="button" class="ghost" onclick="ISADClassroom.openPanel(\'isdBankPanel\')">题库管理 / 上传</button></div>' +
      '<div class="isd-bank-pick" id="isdBankPickList"></div>';
    var manualBlock = '<h4 class="isd-sub-title">② 临时手动出题</h4>' +
      '<div class="isd-edit-grid"><select id="isdLiveType" onchange="ISADLive.onTypeChange()">' +
        '<option value="choice"' + (val("isdLiveType") !== "short" ? ' selected' : '') + '>选择题（学生弹窗点选）</option>' +
        '<option value="short"' + (val("isdLiveType") === "short" ? ' selected' : '') + '>简答题（粘贴文本 / 上传文档）</option></select>' +
      '<input type="text" id="isdLiveStem" placeholder="题干，例如：需求规格说明书的核心作用是什么？">' +
      '<div class="isd-opt-grid" id="isdLiveOpts">' +
        ["A","B","C","D"].map(function(k){
          return '<input type="text" id="isdOpt_' + k + '" placeholder="选项 ' + k + '（简答题可留空）">';
        }).join("") + '</div>' +
      '<label class="isd-ans-line" id="isdLiveAnswerWrap">正确答案（选择题）<select id="isdLiveAnswer">' +
        ["A","B","C","D"].map(function(k, i){ return '<option value="' + (i+1) + '">' + k + '</option>'; }).join("") +
        '</select></label>' +
      '<button type="button" onclick="ISADLive.publishTask()">按上方时限发布手填题目</button>' +
      '<small class="isd-map-key">发布后本班学生端直接弹窗；简答题支持粘贴输入与上传文档（' + esc(c ? c.code : "") + ' 班）。</small></div>';
    box.innerHTML =
      '<p class="isd-map-key">题库双来源：<b>AI 依据教材九章标题、小节与术语编写</b>，或<b>教师上传并标明题型与教材章节</b>。点选题目后设置秒/分钟时限再发送。</p>' +
      limitBar + bankBlock + manualBlock +
      '<h4 class="isd-sub-title">当前题目与倒计时</h4>' + taskCard +
      '<h4 class="isd-sub-title">作答记录（' + answers.length + '）</h4>' +
      (answers.length ? '<div class="isd-list">' + answers.map(function(a){
        var fl = (a.files || []).map(function(f, i){
          return '<div class="isd-file-row"><span class="tag">' + esc(f.kindLabel || "文档") + '</span>' +
            '<span class="fname">' + esc(f.name) + '</span><span class="time">' + esc(f.sizeText) + '</span>' +
            (f.dataUrl ? '<button type="button" onclick="ISADLive.downloadAnswerFile(\'' + a.id + '\',' + i + ')">下载</button>'
              : '<span class="time">仅元信息</span>') + '</div>';
        }).join("");
        return '<div class="isd-card"><b>' + esc(a.name) + '</b><span class="sid">' + esc(a.sid) + '</span>' +
          '<small>' + esc(a.time) + ' · ' + esc(a.status || "待批阅") + '</small>' +
          (a.choiceLabel ? '<p>选择：<b>' + esc(a.choiceLabel) + '</b></p>' : '') +
          (a.text ? '<p>简答：' + esc(a.text) + '</p>' : '') + (fl || '') +
          '<div class="acts"><input type="number" id="isdTaskGrade_' + a.id + '" placeholder="分数" value="' + esc(a.grade) + '" style="width:76px">' +
          '<input type="text" id="isdTaskComment_' + a.id + '" placeholder="评语" value="' + esc(a.comment) + '" style="flex:1;min-width:120px">' +
          '<button type="button" onclick="ISADLive.gradeTaskAnswer(\'' + a.id + '\')">保存批阅</button></div></div>';
      }).join("") + '</div>' : '<div class="isd-empty">本班暂无作答</div>');
    renderBankPickList(); onTypeChange(); ensureCountdown();
  }
  function downloadAnswerFile(ansId, idx){
    if(role() !== "teacher") return false;
    var s = st(), hit = null;
    (s.taskAnswers || []).forEach(function(a){ if(a.id === ansId && inClass(a)) hit = a; });
    var f = hit && hit.files && hit.files[idx];
    if(!f || !f.dataUrl){ toast("该文件仅登记元信息；真实交付需对象存储", "warn"); return false; }
    try {
      var a = document.createElement("a");
      a.href = f.dataUrl; a.download = f.name;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      return true;
    } catch(e){ return false; }
  }
  function maybeShowTaskModal(){
    var s = st(), id = s && s.identity, t = activeTask();
    if(!t || !id || id.role !== "student") return false;
    var done = (s.taskAnswers || []).some(function(a){ return a.taskId === t.id && a.sid === id.sid; });
    if(done) return false;
    var seen = "";
    try { seen = sessionStorage.getItem("isd_seen_task_" + t.id) || ""; } catch(e){}
    if(seen === "1") return false;
    try { sessionStorage.setItem("isd_seen_task_" + t.id, "1"); } catch(e){}
    return openTaskModal();
  }

  /* ---------- 4. 上课 / 下课与每节课自动归档 ---------- */
  function currentLesson(){ var s = st(); return s && s.lesson ? s.lesson : null; }
  function startLesson(){
    if(!needRole("teacher", "开始上课")) return false;
    var s = st(), c = myClass();
    if(!c){ toast("未找到当前班级", "warn"); return false; }
    var signed = (c.members || []).filter(function(m){ return signRec(c.code, m.sid); }).length;
    s.lesson = { id:uid("L"), classCode:c.code, status:"on", startedAt:now(), endedAt:"",
      teacher:s.identity.name, title:val("isdLessonTitle") || ("第 " + ((s.sessions || []).length + 1) + " 节课") };
    sv(); renderLesson(); renderActivity();
    maybeShowLessonModal();
    toast("已上课：" + s.lesson.title + " · 已完成签到的 " + signed + " 名学生端将收到上课提醒");
    return true;
  }
  function endLesson(){
    if(!needRole("teacher", "结束下课")) return false;
    var s = st(), c = myClass(), l = currentLesson();
    if(!l || l.status !== "on"){ toast("当前没有进行中的课程", "warn"); return false; }
    l.endedAt = now(); l.status = "off";
    if(s.liveTask && s.liveTask.status === "open") s.liveTask.status = "closed";
    /* 下课时自动收尾签到 / 签退窗口，保证归档时考勤状态确定 */
    if(s.signin && s.signin[l.classCode] && s.signin[l.classCode].active){
      s.signin[l.classCode].active = false; s.signin[l.classCode].closedAt = l.endedAt;
    }
    if(s.signout && s.signout[l.classCode] && s.signout[l.classCode].active){
      s.signout[l.classCode].active = false; s.signout[l.classCode].closedAt = l.endedAt;
    }
    var members = (c && c.members) || [];
    var cons = dmConsensus(l);
    var outTask = c && s.signout ? s.signout[c.code] : null;
    var att = [], act = [];
    var summary = { should:members.length, present:0, signin:0, manual:0, leave:0, absent:0, unsigned:0,
      signedOut:0, full:0, signOnly:0, danmaku:0, danmakuRaw:0, danmakuInvalid:0,
      dmThreshold:cons.threshold, dmClassSize:cons.classSize,
      hands:0, questions:0, answers:0, submissions:0 };
    members.forEach(function(m){
      var a = attStatus(m.sid), rec = signRec(c.code, m.sid);
      var orec = outTask && outTask.records ? outTask.records[m.sid] : null;
      var isManual = !!(rec && (rec.manual || rec.method === "教师线下补签"));
      var status = a === "请假" ? "请假"
        : (rec ? (isManual ? "出勤（线下补签）" : "出勤") : "未签到");
      var judge;
      if(a === "请假") judge = "请假";
      else if(rec && orec) judge = "完整出勤";
      else if(rec) judge = outTask ? "已签到未签退" : "已签到";
      else if(orec) judge = "仅签退";
      else judge = "未签到";
      if(rec){ summary.signin++; if(isManual) summary.manual++; }
      else summary.unsigned++;
      if(status.indexOf("出勤") === 0) summary.present++;
      if(a === "请假") summary.leave++;
      else if(a === "缺勤") summary.absent++;
      if(orec) summary.signedOut++;
      if(judge === "完整出勤") summary.full++;
      if(rec && !orec) summary.signOnly++;
      att.push({ sid:m.sid, name:m.name, 考勤:status, 签到时间:rec ? rec.time : "",
        签到方式: rec ? (rec.method || "") : "",
        签到位置核验: rec ? (rec.locOk ? "通过" : (isManual ? "教师线下补签" : (rec.method === "仅动态密码" ? "仅密码签到" : "未通过"))) : "",
        距教室米数: rec && rec.distance != null ? rec.distance : "",
        补签教师: rec && isManual ? (rec.operator || "") : "",
        签退时间: orec ? orec.time : "",
        签退位置核验: orec ? (orec.locOk ? "通过（免密码）" : "未通过") : "",
        签退距教室米数: orec && orec.distance != null ? orec.distance : "",
        出勤判定: judge,
        请假标记时间:(s.attendance[m.sid] && s.attendance[m.sid].time) || "" });
      var v = activityOf(m.sid, l, cons);
      act.push({ sid:m.sid, name:m.name, 弹幕:v.danmaku, 弹幕原始条数:v.danmakuRaw,
        弹幕未计入条数:v.danmakuInvalid, 举手:v.hands, 提问:v.questions,
        随堂作答:v.answers, 作业提交:v.submissions, 活跃分:v.score });
      summary.danmaku += v.danmaku; summary.danmakuRaw += v.danmakuRaw;
      summary.danmakuInvalid += v.danmakuInvalid;
      summary.hands += v.hands; summary.questions += v.questions;
      summary.answers += v.answers; summary.submissions += v.submissions;
    });
    if(!s.sessions) s.sessions = [];
    s.sessions.unshift({
      id:l.id, classCode:l.classCode, title:l.title, teacher:l.teacher,
      startedAt:l.startedAt, endedAt:l.endedAt,
      考勤口径:{ 签到:"动态密码 + 同位置核验（或教师线下补签）", 签退:"仅同位置核验，免动态密码",
        请假:"免签到免签退",
        弹幕活跃度:"同一内容至少全班 15% 同学发送才计入（本班 " + cons.classSize + " 人 → 至少 " + cons.threshold + " 人）" },
      考勤明细:att, 活跃度明细:act, 汇总:summary,
      关联数据:{ 提问:(s.questions || []).filter(inClass).length,
        举手:(s.hands || []).filter(inClass).length,
        弹幕:(s.danmaku || []).filter(inClass).length,
        有效弹幕:cons.validCount,
        随堂作答:(s.taskAnswers || []).filter(inClass).length,
        作业提交:(s.submissions || []).filter(inClass).length }
    });
    sv(); renderLesson(); renderSessionPanel();
    toast("下课：" + l.title + " 的考勤、签退与活跃度已归档，可在「课程归档」或「我的班级」查看出勤总览");
    return true;
  }
  function maybeShowLessonModal(){
    var s = st(), id = s && s.identity, l = currentLesson();
    if(!l || l.status !== "on" || !id || id.role !== "student") return false;
    if(l.classCode !== id.classCode) return false;
    /* 仅同班级码且已完成动态密码签到的学生端提示上课 */
    if(!signRec(id.classCode, id.sid)) return false;
    var seen = "";
    try { seen = sessionStorage.getItem("isd_seen_lesson_" + l.id) || ""; } catch(e){}
    if(seen === "1") return false;
    try { sessionStorage.setItem("isd_seen_lesson_" + l.id, "1"); } catch(e){}
    var t = el("isdLessonModalTitle"), b = el("isdLessonModalBody");
    if(t) t.textContent = "上课了 · " + (l.title || "课堂开始");
    if(b) b.textContent = "授课教师 " + l.teacher + " 已开始上课，班级 " + l.classCode +
      "。请跟随课堂进度参与弹幕、举手、提问与随堂作答；考勤与活跃度由教师端记录。";
    hidden(el("isdLessonModal"), false);
    renderLessonBanner();
    return true;
  }
  function renderLessonBanner(){
    var bar = el("isdLessonBanner"), s = st(), l = currentLesson();
    if(!bar) return;
    var on = l && l.status === "on" && role() === "student" &&
      s.identity && l.classCode === s.identity.classCode && signRec(s.identity.classCode, s.identity.sid);
    hidden(bar, !on);
    if(on) bar.textContent = "● 上课中：" + l.title + " · 教师 " + l.teacher + " · 班级 " + l.classCode;
  }
  function renderLesson(){
    var box = el("isdLessonBody");
    if(!box) return;
    if(role() !== "teacher"){
      box.innerHTML = '<div class="isd-empty">上课 / 下课由本班教师控制；已签到学生会收到上课提醒。</div>';
      renderLessonBanner(); return;
    }
    var s = st(), l = currentLesson(), on = l && l.status === "on";
    box.innerHTML =
      '<p class="isd-map-key">流程：发布动态签到密码（窗口默认 10 分钟、可自设，可开启「同位置核验」，学生在教室半径内完成签到；超时未签可线下由教师「补签」）→ 点「开始上课」，同班级码且已签到的学生端立即提示上课 → 课程结束前发布「课堂签退」（仅同位置核验、免密码）→ 点「结束下课并归档」，自动汇总每人考勤、签退与活跃度并保存。</p>' +
      '<div class="isd-edit-grid"><input type="text" id="isdLessonTitle" placeholder="课程名称，例如：第 1 节课 · 信息系统与智能体概述">' +
      '<div class="acts">' + (on
        ? '<button type="button" onclick="ISADLive.endLesson()">结束下课并归档</button>'
        : '<button type="button" onclick="ISADLive.startLesson()">开始上课</button>') +
      '<button type="button" class="ghost" onclick="ISADLive.renderSessionPanel()">查看课程归档</button></div></div>' +
      (on ? '<div class="isd-sign-card"><div><span>上课中</span><b>' + esc(l.title) +
        '</b><small>开始于 ' + esc(l.startedAt.slice(11,19)) + ' · 教师 ' + esc(l.teacher) +
        ' · 仅已签到学生收到提醒</small></div></div>'
        : '<div class="isd-sign-card idle"><div><span>当前未上课</span><small>最近一节课：' +
          esc(l && l.title || "暂无") + (l && l.endedAt ? '（下课 ' + esc(l.endedAt.slice(11,19)) + '）' : '') +
          '</small></div></div>');
  }
  function renderSessionPanel(){
    var box = el("isdSessionBody");
    if(!box) return;
    if(role() !== "teacher"){
      box.innerHTML = '<div class="isd-empty">课程归档仅教师身份可见。</div>'; return;
    }
    var s = st(), list = (s.sessions || []).filter(function(x){ return !s.identity || !x.classCode || x.classCode === s.identity.classCode; });
    box.innerHTML = '<p class="isd-map-key">每次点击「结束下课并归档」，系统自动保存本节课每名学生的考勤（签到方式、位置核验距离、线下补签）、签退（仅位置核验）与活跃情况（弹幕按全班 15% 同内容共识口径计入）；提问、举手、署名弹幕、随堂作答与作业提交同时保留在入仓补丁中。</p>' +
      (list.length ? list.map(function(x){
        var u = x.汇总 || {};
        return '<div class="isd-card"><b>' + esc(x.title) + '</b><small>' + esc(x.teacher) + ' · ' +
          esc((x.startedAt || "").slice(0,16).replace("T"," ")) + ' → ' + esc((x.endedAt || "").slice(11,16)) + '</small>' +
          '<div class="isd-stat-row"><span>应到 <b>' + u.should + '</b></span><span>签到 <b>' + (u.signin != null ? u.signin : u.present) +
          '</b></span><span>线下补签 <b>' + (u.manual || 0) + '</b></span><span>签退 <b>' + (u.signedOut || 0) +
          '</b></span><span>完整出勤 <b>' + (u.full || 0) + '</b></span><span>请假 <b>' + u.leave +
          '</b></span><span>缺勤/未签到 <b>' + ((u.absent || 0) + (u.unsigned || 0)) +
          '</b></span><span>弹幕(有效/总) <b>' + u.danmaku + '/' + (u.danmakuRaw != null ? u.danmakuRaw : u.danmaku) +
          '</b></span><span>举手 <b>' + u.hands + '</b></span></div>' +
          '<table class="isd-act-table compact"><thead><tr><th>学生</th><th>考勤</th><th>签退</th><th>弹幕(有效/总)</th><th>举手</th><th>提问</th><th>作答</th><th>活跃分</th></tr></thead><tbody>' +
          (x.活跃度明细 || []).map(function(r, i){
            var a = (x.考勤明细 || [])[i] || {};
            return '<tr><td><b>' + esc(r.name) + '</b><small>' + esc(r.sid) + '</small></td><td>' + esc(a.考勤 || "—") +
              (a.出勤判定 ? ' · ' + esc(a.出勤判定) : '') + '</td><td>' + (a.签退时间 ? "已签退" : "—") +
              '</td><td>' + r.弹幕 + ' / ' + (r.弹幕原始条数 != null ? r.弹幕原始条数 : r.弹幕) +
              '</td><td>' + r.举手 + '</td><td>' + r.提问 + '</td><td>' + r.随堂作答 +
              '</td><td><b class="isd-score">' + r.活跃分 + '</b></td></tr>';
          }).join("") + '</tbody></table></div>';
      }).join("") : '<div class="isd-empty">暂无已归档课程；上课后点「结束下课并归档」即可生成。</div>');
  }

  /* ---------- 5. 题库管理：AI 依教材编写 / 教师上传 ---------- */
  var BANK_TEMPLATE =
    "题型|教材章节|题干|选项(用 ; 分隔)|正确答案序号或参考答案|解析\n" +
    "选择题|3|需求规格说明书的核心产出是什么？|需求规格说明书;项目计划书;测试报告;用户手册|1|把模糊期望转成可验证规格\n" +
    "简答题|4|简述总体设计阶段的主要任务。||架构设计、模块划分、接口设计|参见教材第 4 章\n";

  function normalizeBankJson(arr){
    var out = [], errors = [];
    (Array.isArray(arr) ? arr : []).forEach(function(x, i){
      var type = String(x.type || x.题型 || "").toLowerCase();
      type = /选择|单选|choice/.test(type) ? "choice" : (/简答|short/.test(type) ? "short" : "");
      var chapter = parseInt(x.chapter || x.教材章节 || x.章节, 10);
      var stem = String(x.stem || x.题干 || "").trim();
      var options = Array.isArray(x.options || x.选项) ? (x.options || x.选项).map(String) :
        String(x.options || x.选项 || "").split(/[;；|]/).map(function(s){ return s.trim(); }).filter(Boolean);
      var ans = x.answer !== undefined ? x.answer : (x.正确答案 !== undefined ? x.正确答案 : x.答案);
      if(!type){ errors.push("第 " + (i+1) + " 项：题型须为选择题或简答题"); return; }
      if(!(chapter >= 1 && chapter <= 9)){ errors.push("第 " + (i+1) + " 项：章节须为 1–9"); return; }
      if(!stem){ errors.push("第 " + (i+1) + " 项：题干不能为空"); return; }
      var idx = -1;
      if(type === "choice"){
        idx = /^[A-Da-d]$/.test(String(ans || "")) ? String(ans).toUpperCase().charCodeAt(0) - 65 : (parseInt(ans, 10) - 1);
        if(options.length < 2 || !(idx >= 0 && idx < options.length)){
          errors.push("第 " + (i+1) + " 项：选择题选项至少 2 个且答案序号合法"); return;
        }
      }
      out.push({ id:"t-" + uid("q"), source:"teacher", type:type, chapter:chapter,
        chapterTitle:"第 " + chapter + " 章", stem:stem,
        options:type === "choice" ? options : [], answer:type === "choice" ? idx : 0,
        refAnswer:type === "short" ? String(ans || x.参考答案 || "") : "",
        exp:String(x.exp || x.解析 || ""), creator:(st().identity && st().identity.name) || "教师上传", time:now() });
    });
    return { items:out, errors:errors };
  }
  function showBankErrors(errors){
    var box = el("isdBankErrors");
    if(!box) return;
    box.innerHTML = errors && errors.length
      ? '<div class="isd-sign-error">未导入的行：' + errors.slice(0, 8).map(esc).join("；") +
        (errors.length > 8 ? "（共 " + errors.length + " 条）" : "") + '</div>'
      : "";
    box.hidden = !(errors && errors.length);
  }
  function importBankFromText(text){
    if(!needRole("teacher", "导入题库")) return false;
    var s = st(), trimmed = String(text || "").trim();
    if(!trimmed){ toast("请先粘贴题库文本或选择 CSV/TXT/JSON 文件", "warn"); return false; }
    var res;
    if(trimmed.charAt(0) === "[" || trimmed.charAt(0) === "{"){
      try {
        var parsed = JSON.parse(trimmed);
        res = normalizeBankJson(Array.isArray(parsed) ? parsed : (parsed.题目 || parsed.items || []));
      } catch(e){ toast("JSON 解析失败，请检查格式", "warn"); return false; }
    } else {
      res = C().parseBankText(trimmed);
    }
    if(!res.items.length){ renderBank(); showBankErrors(res.errors); toast("未识别到有效题目，请按模板标注题型与章节", "warn"); return false; }
    if(!s.questionBank) s.questionBank = { ai:[], teacher:[] };
    if(!Array.isArray(s.questionBank.teacher)) s.questionBank.teacher = [];
    res.items.forEach(function(q){ s.questionBank.teacher.push(q); });
    setVal("isdBankText", "");
    sv(); renderBank(); renderLiveTask(); showBankErrors(res.errors);
    toast("已导入 " + res.items.length + " 道教师题目" + (res.errors.length ? "，跳过 " + res.errors.length + " 行错误" : ""));
    return true;
  }
  function importBank(){
    if(!needRole("teacher", "导入题库")) return false;
    var text = val("isdBankText"), f = el("isdBankFile");
    if(!text && f && f.files && f.files[0]){
      try {
        var reader = new FileReader();
        reader.onload = function(){ importBankFromText(String(reader.result || "")); };
        reader.readAsText(f.files[0], "utf-8");
        toast("正在读取题库文件…");
        return true;
      } catch(e){ toast("文件读取失败，请改用粘贴文本", "warn"); return false; }
    }
    return importBankFromText(text);
  }
  function downloadBankTemplate(){
    if(!needRole("teacher", "下载题库模板")) return false;
    try {
      var blob = new Blob([BANK_TEMPLATE], {type:"text/plain;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = "ClassFlow-教师题库模板.txt";
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast("题库模板已下载，填好后粘贴或上传即可");
      return true;
    } catch(e){ toast("当前环境不支持下载，请直接复制上方模板", "warn"); return false; }
  }
  function regenerateAIBank(){
    if(!needRole("teacher", "生成 AI 题库")) return false;
    var list = C().ensureAIBank(true);
    sv(); renderBank(); renderLiveTask();
    toast("AI 已依据教材九章标题、小节与术语重新编写 " + list.length + " 道题");
    return true;
  }
  function deleteBankItem(qid){
    if(!needRole("teacher", "删除教师题目")) return false;
    var s = st(), b = s.questionBank || { ai:[], teacher:[] };
    b.teacher = (b.teacher || []).filter(function(q){ return String(q.id) !== String(qid); });
    sv(); renderBank(); renderLiveTask(); toast("已从教师题库删除该题"); return true;
  }
  function clearTeacherBank(){
    if(!needRole("teacher", "清空教师题库")) return false;
    var s = st();
    if(!s.questionBank) s.questionBank = { ai:[], teacher:[] };
    s.questionBank.teacher = []; sv(); renderBank(); renderLiveTask();
    toast("教师题库已清空（AI 教材题库保留）"); return true;
  }
  function renderBank(){
    var box = el("isdBankBody");
    if(!box) return;
    if(role() !== "teacher"){
      box.innerHTML = '<div class="isd-empty">题库管理仅教师身份可见；学生可在「趣味闯关」切换 AI 教材题库作答。</div>';
      return;
    }
    var s = st(), b = s.questionBank || { ai:[], teacher:[] };
    if(C() && C().ensureAIBank) C().ensureAIBank();
    var ai = b.ai || [], tc = b.teacher || [];
    var aiPreview = ai.slice(0, 6).map(function(q){
      return '<div class="isd-bank-row"><div><span class="tag">' + (q.type === "choice" ? "选择题" : "简答题") +
        ' · 第 ' + q.chapter + ' 章</span> <b>' + esc(q.stem) + '</b>' +
        '<small>' + (q.type === "choice" ? esc(q.options.join(" / ")) + ' · 答案 ' + String.fromCharCode(65 + q.answer)
          : esc(q.answer || "参考要点")) + '</small></div></div>';
    }).join("");
    box.innerHTML =
      '<p class="isd-map-key">题库双来源：<b>AI 依教材编写</b>（离线读取九章标题、小节与术语生成，标注章节与来源，非联网大模型）；' +
      '<b>教师上传</b>（须标明选择题/简答题、针对教材第几章，现场发题与趣味闯关共用）。</p>' +
      '<div class="isd-bank-sum"><span>AI 教材题库 <b>' + ai.length + '</b> 题</span>' +
      '<span>教师上传题库 <b>' + tc.length + '</b> 题</span>' +
      '<button type="button" onclick="ISADLive.regenerateAIBank()">AI 重新依教材生成</button></div>' +
      '<h4 class="isd-sub-title">AI 教材题库预览（前 6 题，含简答与选择）</h4>' +
      '<div class="isd-bank-pick">' + aiPreview + '</div>' +
      '<h4 class="isd-sub-title">教师上传题库（粘贴文本 / CSV / TXT / JSON）</h4>' +
      '<div class="isd-roster-import"><b>格式：题型|教材章节|题干|选项(用 ; 分隔)|正确答案序号或参考答案|解析</b>' +
      '<p>题型须写「选择题」或「简答题」，章节须为 1–9；选择题答案填 1–4 序号，简答题第 5 列可填参考答案，选项列留空。也支持 JSON 数组（字段：type/chapter/stem/options/answer/exp）。</p>' +
      '<pre class="isd-bank-tpl">' + esc(BANK_TEMPLATE.split("\n").slice(1).join("\n")) + '</pre>' +
      '<textarea id="isdBankText" placeholder="按上方格式粘贴题目，每行一题…"></textarea>' +
      '<div class="acts"><label class="isd-file-btn">选择 CSV/TXT/JSON 文件<input type="file" id="isdBankFile" accept=".csv,.txt,.json"></label>' +
      '<button type="button" onclick="ISADLive.importBank()">导入到教师题库</button>' +
      '<button type="button" class="ghost" onclick="ISADLive.downloadBankTemplate()">下载模板</button>' +
      '<button type="button" class="ghost" onclick="ISADLive.clearTeacherBank()">清空教师题库</button></div>' +
      '<div id="isdBankErrors" class="isd-sign-error" hidden></div></div>' +
      '<h4 class="isd-sub-title">教师题库列表（' + tc.length + '）</h4>' +
      '<div class="isd-bank-pick">' + (tc.length ? tc.map(function(q){
        return '<div class="isd-bank-row"><div><span class="tag">' + (q.type === "choice" ? "选择题" : "简答题") +
          ' · 第 ' + q.chapter + ' 章</span><span class="tag muted">教师上传</span> <b>' + esc(q.stem) + '</b>' +
          '<small>' + (q.type === "choice" ? esc(q.options.join(" / ")) + ' · 答案 ' + String.fromCharCode(65 + q.answer)
            : esc(q.refAnswer || q.answer || "参考要点")) + (q.exp ? ' · 解析：' + esc(q.exp) : '') + '</small>' +
          '</div><button type="button" class="ghost" onclick="ISADLive.deleteBankItem(\'' + esc(q.id) + '\')">删除</button></div>';
      }).join("") : '<div class="isd-empty">暂无教师上传题目；按上方格式粘贴或上传即可。</div>') + '</div>';
  }

  /* ---------- 同步回调 ---------- */
  function onExternalSync(){
    renderDanmakuLog(); renderActivity(); renderLiveTask(); renderLesson();
    renderSessionPanel(); renderBank(); renderLessonBanner();
    maybeShowLessonModal(); maybeShowTaskModal();
    ensureCountdown();
  }

  /* ---------- UI 注入 ---------- */
  var PANELS_HTML =
    '<section class="isd-panel wide" id="isdActivityPanel" hidden><div class="isd-head"><b>课堂活跃度（仅教师可见）</b>' +
      '<button type="button" onclick="ISADClassroom.closePanels()">×</button></div><div class="isd-body" id="isdActivityBody"></div></section>' +

    '<section class="isd-panel wide" id="isdDmPanel" hidden><div class="isd-head"><b>课堂弹幕记录 · 署名（教师）</b>' +
      '<button type="button" onclick="ISADClassroom.closePanels()">×</button></div><div class="isd-body" id="isdDmBody"></div></section>' +

    '<section class="isd-panel wide" id="isdLiveTaskPanel" hidden><div class="isd-head"><b>现场发题 · 选择题 / 简答题（教师）</b>' +
      '<button type="button" onclick="ISADClassroom.closePanels()">×</button></div><div class="isd-body" id="isdLiveTaskBody"></div></section>' +

    '<section class="isd-panel" id="isdLessonPanel" hidden><div class="isd-head"><b>上课 / 下课（教师）</b>' +
      '<button type="button" onclick="ISADClassroom.closePanels()">×</button></div><div class="isd-body" id="isdLessonBody"></div></section>' +

    '<section class="isd-panel wide" id="isdSessionPanel" hidden><div class="isd-head"><b>每节课考勤与活跃归档（教师）</b>' +
      '<button type="button" onclick="ISADClassroom.closePanels()">×</button></div><div class="isd-body" id="isdSessionBody"></div></section>' +

    '<section class="isd-panel wide" id="isdBankPanel" hidden><div class="isd-head"><b>题库管理 · AI 依教材编写 / 教师上传</b>' +
      '<button type="button" onclick="ISADClassroom.closePanels()">×</button></div><div class="isd-body" id="isdBankBody"></div></section>' +

    '<div class="isd-lesson-banner" id="isdLessonBanner" hidden></div>' +

    '<div class="isd-modal" id="isdTaskModal" hidden>' +
      '<div class="isd-modal-card wide">' +
        '<span class="isd-auth-kicker">课堂随堂作答</span>' +
        '<h3>教师现场题目</h3>' +
        '<p class="isd-modal-meta" id="isdTaskModalMeta"></p>' +
        '<div class="isd-task-countdown">剩余作答时间 <b id="isdTaskCountdown">--:--</b></div>' +
        '<div class="isd-modal-body">' +
          '<div class="isd-task-stem" id="isdTaskModalStem"></div>' +
          '<div class="isd-task-choices" id="isdTaskChoices"></div>' +
          '<div class="isd-task-short" id="isdTaskShort" hidden>' +
            '<label>方式一：直接粘贴答案<textarea id="isdTaskText" placeholder="在此输入简答内容…"></textarea></label>' +
            '<label>方式二：上传文档<input type="file" id="isdTaskFile" accept="' + "." + ALLOW_EXT.join(",.") + '"></label>' +
            '<div class="acts"><button type="button" onclick="ISADLive.submitTaskShort()">提交简答 / 文档</button>' +
            '<button type="button" class="ghost" onclick="ISADLive.closeTaskModal()">稍后作答</button></div>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>' +

    '<div class="isd-modal" id="isdLessonModal" hidden>' +
      '<div class="isd-modal-card">' +
        '<span class="isd-auth-kicker">课堂通知 · 上课提醒</span>' +
        '<h3 id="isdLessonModalTitle">上课了</h3>' +
        '<div class="isd-modal-body"><p id="isdLessonModalBody"></p></div>' +
        '<div class="isd-auth-actions"><button type="button" onclick="ISADLive.closeLessonModal()">开始学习</button></div>' +
      '</div>' +
    '</div>';

  function closeLessonModal(){ hidden(el("isdLessonModal"), true); return true; }
  function openActivity(){ return C().openPanel("isdActivityPanel"); }
  function openDanmakuLog(){ return C().openPanel("isdDmPanel"); }
  function openLiveTask(){ return C().openPanel("isdLiveTaskPanel"); }
  function openLesson(){ return C().openPanel("isdLessonPanel"); }
  function openSession(){ return C().openPanel("isdSessionPanel"); }
  function openBank(){ return C().openPanel("isdBankPanel"); }

  var inited = false;
  function init(){
    var C0 = C();
    if(!C0 || inited) return false;
    inited = true;
    if(document.body && !el("isdActivityPanel")) document.body.insertAdjacentHTML("beforeend", PANELS_HTML);
    /* 把新面板加入课堂面板白名单，复用统一开关与权限提示 */
    C0.PANEL_ACCESS = C0.PANEL_ACCESS || { public:{}, teacher:{}, student:{} };
    ["isdActivityPanel","isdDmPanel","isdLiveTaskPanel","isdLessonPanel","isdSessionPanel","isdBankPanel"].forEach(function(k){
      C0.PANEL_ACCESS.teacher[k] = 1;
    });
    /* 在快捷栏追加入口：仅对应角色可见，不向学生暴露活跃度与弹幕记录 */
    var qt = el("isdQuickTeacher");
    if(qt && qt.insertAdjacentHTML && !el("isdLiveQuickBtn")){
      qt.insertAdjacentHTML("beforeend",
        '<button type="button" id="isdLiveQuickBtn" onclick="ISADLive.openLesson()">上课 / 下课</button>' +
        '<button type="button" class="fun" onclick="ISADLive.openLiveTask()">现场发题</button>' +
        '<button type="button" onclick="ISADLive.openActivity()">课堂活跃度</button>' +
        '<button type="button" onclick="ISADLive.openDanmakuLog()">弹幕记录</button>' +
        '<button type="button" onclick="ISADLive.openSession()">课程归档</button>' +
        '<button type="button" onclick="ISADLive.openBank()">题库管理</button>');
    }
    var qs = el("isdQuickStudent");
    if(qs && qs.insertAdjacentHTML && !el("isdStuTaskBtn")){
      qs.insertAdjacentHTML("beforeend",
        '<button type="button" id="isdStuTaskBtn" onclick="ISADLive.openTaskModal()">随堂作答</button>');
    }
    var dt = el("isdDockTeacher");
    if(dt && dt.insertAdjacentHTML && !el("isdLiveDockBtn")){
      dt.insertAdjacentHTML("beforeend",
        '<button type="button" class="isd-dock-btn" id="isdLiveDockBtn" onclick="ISADLive.openLesson()"><i>课</i>上课 / 下课</button>' +
        '<button type="button" class="isd-dock-btn alert" onclick="ISADLive.openLiveTask()"><i>题</i>现场发题</button>' +
        '<button type="button" class="isd-dock-btn" onclick="ISADLive.openActivity()"><i>活</i>课堂活跃度（教师）</button>' +
        '<button type="button" class="isd-dock-btn" onclick="ISADLive.openDanmakuLog()"><i>幕</i>署名弹幕记录</button>' +
        '<button type="button" class="isd-dock-btn" onclick="ISADLive.openSession()"><i>档</i>每节课归档</button>' +
        '<button type="button" class="isd-dock-btn" onclick="ISADLive.openBank()"><i>库</i>题库管理 / 上传</button>');
    }
    onExternalSync();
    return true;
  }

  window.ISADLive = {
    init:init, sendDanmaku:sendDanmaku, activityOf:activityOf, activityRows:activityRows,
    dmConsensus:dmConsensus, dmNorm:dmNorm, DM_CONSENSUS_RATIO:DM_CONSENSUS_RATIO,
    renderActivity:renderActivity, renderDanmakuLog:renderDanmakuLog,
    publishTask:publishTask, publishBankTask:publishBankTask, closeTask:closeTask,
    onTypeChange:onTypeChange, openTaskModal:openTaskModal, getLimitSec:getLimitSec,
    saveLimitDraft:saveLimitDraft, setBankFilter:setBankFilter, bankQuestions:bankQuestions,
    closeTaskModal:closeTaskModal, submitTaskChoice:submitTaskChoice,
    submitTaskShort:submitTaskShort, gradeTaskAnswer:gradeTaskAnswer,
    downloadAnswerFile:downloadAnswerFile, maybeShowTaskModal:maybeShowTaskModal,
    startLesson:startLesson, endLesson:endLesson, currentLesson:currentLesson,
    maybeShowLessonModal:maybeShowLessonModal, closeLessonModal:closeLessonModal,
    renderLesson:renderLesson, renderSessionPanel:renderSessionPanel,
    renderLessonBanner:renderLessonBanner, onExternalSync:onExternalSync,
    renderBank:renderBank, importBank:importBank, importBankFromText:importBankFromText,
    normalizeBankJson:normalizeBankJson, downloadBankTemplate:downloadBankTemplate,
    regenerateAIBank:regenerateAIBank, deleteBankItem:deleteBankItem, clearTeacherBank:clearTeacherBank,
    openActivity:openActivity, openDanmakuLog:openDanmakuLog,
    openLiveTask:openLiveTask, openLesson:openLesson, openSession:openSession, openBank:openBank,
    _init:init
  };
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
