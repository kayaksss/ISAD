# -*- coding: utf-8 -*-
"""
把真实改进版脚本 + 本地 mock 云端 + 模拟教材页 组装成单文件可交互演示页。
运行： python build_demo.py
产出： ClassFlow-交互演示.html （自包含，双击即开，file:// 亦可运行）

说明：
- classflow.js / classflow-cloud.js 原文内联，演示的就是交付的改进代码本身；
- mock SDK 在内存中模拟云端 database（localStorage 持久化），符合任务书
  "云端功能验证须用本地 mock / 不写线上生产数据"的数据边界；
- 不改动原脚本一行逻辑。
"""
import os, io

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REF_STYLE = os.path.join(os.path.dirname(ROOT), "ISAD", "refs", "style.css")

def read(p):
    with io.open(p, "r", encoding="utf-8") as f:
        return f.read()

app_js = read(os.path.join(HERE, "classflow.js"))
cloud_js = read(os.path.join(HERE, "classflow-cloud.js"))
enhance_css = read(os.path.join(HERE, "classflow-enhance.css"))
try:
    base_css = read(REF_STYLE)
except Exception:
    base_css = ""

MOCK = r"""
/* ===== 本地 Mock 云端 SDK：模拟 WorkBuddyCloud，仅存 localStorage，绝不联网 ===== */
(function(){
  var LS = "cf_mock_db_v1";
  function load(){
    try { return JSON.parse(localStorage.getItem(LS) || "{}"); }
    catch(e){ return {}; }
  }
  function save(db){ localStorage.setItem(LS, JSON.stringify(db)); }
  function table(name){
    var db = load();
    if(!db[name]) { db[name] = []; save(db); }
    return db[name];
  }
  function nextId(name){
    var rows = table(name);
    var max = 0;
    rows.forEach(function(r){ if((r.id|0) > max) max = r.id|0; });
    return max + 1;
  }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }

  /* 链式查询构造器：支持 from(t).insert(v).select(c) / .select(c).eq(..).gt(..).order(..).limit(..) / .update(v).eq(..).select(c) */
  function Query(name){
    this._name = name; this._op = null; this._data = null;
    this._filters = []; this._order = null; this._limit = null;
  }
  Query.prototype._run = function(){
    var self = this;
    return new Promise(function(resolve){
      var db = load();
      var rows = (db[self._name] || []).map(clone);
      if(self._op === "insert"){
        var rec = clone(self._data || {});
        rec.id = nextId(self._name);
        rec.created_at = rec.created_at || new Date().toISOString();
        db[self._name].push(rec); save(db);
        resolve({data:[clone(rec)]}); return;
      }
      if(self._op === "update"){
        rows = rows.map(function(r){
          if(self._filters.every(function(f){ return String(r[f.k]) === String(f.v); })){
            var n = clone(r);
            Object.keys(self._data || {}).forEach(function(k){ n[k] = self._data[k]; });
            return n;
          }
          return r;
        });
        db[self._name] = rows; save(db);
        resolve({data: rows.filter(function(r){
          return self._filters.every(function(f){ return String(r[f.k]) === String(f.v); });
        })}); return;
      }
      self._filters.forEach(function(f){
        if(f.op === "eq") rows = rows.filter(function(r){ return String(r[f.k]) === String(f.v); });
        else if(f.op === "gt") rows = rows.filter(function(r){ return Number(r[f.k]) > Number(f.v); });
      });
      if(self._order){
        var key = self._order.k, asc = self._order.asc !== false;
        rows.sort(function(a,b){
          var x = a[key], y = b[key];
          if(x === y) return 0;
          return (x > y ? 1 : -1) * (asc ? 1 : -1);
        });
      }
      if(self._limit) rows = rows.slice(0, self._limit);
      resolve({data: rows});
    });
  };
  /* 让查询对象可直接 .then(unwrap)，与云端 SDK 行为一致 */
  Query.prototype.then = function(onOk, onErr){ return this._run().then(onOk, onErr); };
  Query.prototype.select = function(){ return this; };
  Query.prototype.insert = function(v){ this._op = "insert"; this._data = v; return this; };
  Query.prototype.update = function(v){ this._op = "update"; this._data = v; return this; };
  Query.prototype.eq = function(k,v){ this._filters.push({op:"eq", k:k, v:v}); return this; };
  Query.prototype.gt = function(k,v){ this._filters.push({op:"gt", k:k, v:v}); return this; };
  Query.prototype.order = function(k,opt){ this._order = {k:k, asc:!(opt && opt.ascending === false)}; return this; };
  Query.prototype.limit = function(n){ this._limit = n; return this; };

  window.WorkBuddyCloud = {
    createWorkBuddyCloud: function(cfg){
      return {
        database: {
          from: function(name){ return new Query(name); }
        },
        _isMock: true
      };
    }
  };

  /* 演示导航面板用的辅助 API */
  window.CFDemo = {
    reset: function(){ localStorage.removeItem(LS); },
    seed: function(){
      var db = load();
      db.cf_danmaku = [
        {id:1, room:"ISAD", content:"老师，这里的哈希校验是怎么做的？", nickname:"同学甲", visible:true, created_at:new Date().toISOString()},
        {id:2, room:"ISAD", content:"名单重复学号会被跳过吗？", nickname:"同学乙", visible:true, created_at:new Date().toISOString()}
      ];
      db.cf_questions = [
        {id:1, room:"ISAD", stem:"需求分析阶段的核心产出是什么？", options:JSON.stringify(["需求规格说明书","项目计划","测试报告","用户手册"]), answer_index:0, explanation:"需求规格说明书是需求阶段的标志性产出。", published:true, updated_at:new Date().toISOString()}
      ];
      db.cf_answers = [];
      save(db);
    },
    setFailMode: function(on){ this._fail = !!on; },
    getFailMode: function(){ return !!this._fail; },
    stats: function(){
      var db = load();
      return {danmaku:(db.cf_danmaku||[]).length, questions:(db.cf_questions||[]).length, answers:(db.cf_answers||[]).length};
    }
  };
  /* 故障注入：让云端查询抛错，用于现场演示 A2 降级 */
  var _origThen = Query.prototype.then;
  Query.prototype.then = function(onOk, onErr){
    if(window.CFDemo && window.CFDemo.getFailMode()){
      return Promise.reject(new Error("【演示】模拟云端连接失败")).then(onOk, onErr);
    }
    return _origThen.call(this, onOk, onErr);
  };
})();
"""

NAV_CSS = r"""
/* 演示导航：莫兰迪雾蓝灰 + 克制的二次元点缀，字号放大、点击区更友好 */
.cf-nav{position:fixed;left:20px;top:20px;z-index:9500;width:352px;max-height:calc(100vh - 40px);overflow:auto;
  background:var(--card);border:1px solid var(--line);border-radius:18px;box-shadow:0 16px 44px rgba(74,70,62,.16);
  font-family:inherit;font-size:15px;line-height:1.65;scrollbar-width:thin}
.cf-nav::-webkit-scrollbar{width:8px}
.cf-nav::-webkit-scrollbar-thumb{background:var(--line);border-radius:8px}
.cf-nav h2{margin:0;padding:16px 18px;font-size:17px;font-weight:700;color:var(--dark);
  border-bottom:1px solid var(--line);display:flex;align-items:center;gap:9px;
  background:linear-gradient(135deg,rgba(126,154,158,.14),rgba(191,142,134,.10))}
.cf-nav h2::before{content:"\2726";color:var(--accent);font-size:16px}
.cf-nav .cf-badge{display:inline-block;padding:3px 10px;border-radius:999px;background:rgba(126,154,158,.18);
  color:#5A7578;font-size:12px;font-weight:600;margin-left:auto;white-space:nowrap}
.cf-nav .cf-body{padding:14px 18px}
.cf-nav .cf-step{margin:0 0 13px;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:var(--light)}
.cf-nav .cf-step b{display:block;color:#5A7578;margin-bottom:5px;font-size:15px}
.cf-nav .cf-step p{margin:3px 0;color:var(--mute);font-size:14px}
.cf-nav code{background:rgba(126,154,158,.16);padding:1px 6px;border-radius:5px;font-size:13px;color:#5A7578}
.cf-nav .cf-btnrow{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.cf-nav button{flex:1;min-width:104px;border:0;border-radius:10px;padding:10px 12px;background:var(--teal);color:#fff;
  font-size:14px;font-weight:600;line-height:1.4;cursor:pointer;min-height:40px;
  transition:transform .15s,box-shadow .15s,background .15s}
.cf-nav button:hover{transform:translateY(-2px);background:#5C757C;box-shadow:0 8px 18px rgba(92,117,124,.30)}
.cf-nav button:active{transform:translateY(0)}
.cf-nav button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.cf-nav button.ghost{background:var(--card);color:#5A7578;border:1px solid var(--teal)}
.cf-nav button.ghost:hover{background:rgba(126,154,158,.10);color:#4E6B70}
.cf-nav .cf-tip{margin-top:12px;padding:11px 13px;border-radius:12px;background:rgba(191,165,112,.16);
  border:1px solid rgba(191,165,112,.40);color:#7A6738;font-size:13.5px;line-height:1.6}
.cf-nav .cf-status{margin-top:10px;font-size:13.5px;color:var(--mute)}
@media (max-width: 900px){ .cf-nav{position:static;width:auto;max-height:none;margin:14px;box-shadow:none} }
"""

NAV_HTML = r"""
<aside class="cf-nav" id="cfNav">
  <h2>ClassFlow v1.1 · 交互演示 <span class="cf-badge">本地 Mock</span></h2>
  <div class="cf-body">
    <div class="cf-step">
      <b>① 名单健壮性（A1）</b>
      <p>点右下角 <code>ClassFlow → 名单</code>，在文本框粘贴示例（含重复学号、非法学号、空专业），点「解析并预览」。</p>
      <div class="cf-btnrow">
        <button type="button" onclick="CFDemo.fillRoster()">填入示例名单</button>
        <button type="button" class="ghost" onclick="CFDemo.openDock()">展开工具条</button>
      </div>
    </div>
    <div class="cf-step">
      <b>② 云端互动可靠性（A2）</b>
      <p>进入课堂后弹幕约 2 秒同步、去重；开启「模拟断网」可看连续失败降级提示，关闭后恢复。</p>
      <div class="cf-btnrow">
        <button type="button" onclick="CFDemo.seed()">装载示例数据</button>
        <button type="button" class="ghost" id="cfFailBtn" onclick="CFDemo.toggleFail()">模拟断网：关</button>
      </div>
    </div>
    <div class="cf-step">
      <b>③ 教师身份（A3）</b>
      <p>点 <code>互动 → 身份选教师</code>，输错口令被拒；正确口令 <code>isad-teacher-2026</code> 通过。源码仅存加盐 SHA-256 摘要，无明文。</p>
      <div class="cf-btnrow">
        <button type="button" onclick="CFDemo.checkCode('wrong')">试错误口令</button>
        <button type="button" class="ghost" onclick="CFDemo.checkCode('isad-teacher-2026')">试正确口令</button>
      </div>
    </div>
    <div class="cf-step">
      <b>④ 原五类功能回归</b>
      <p>名单 / 互动 / 弹幕 / 练习 / 上传 五个入口均在，v1.0 功能未破坏。</p>
    </div>
    <div class="cf-tip">本页为<strong>本地离线演示</strong>：云端数据由浏览器 localStorage 模拟，全程不访问、不写入线上生产云端，符合考试数据边界。所有交互逻辑来自交付的 classflow.js / classflow-cloud.js 原文。</div>
    <div class="cf-status" id="cfNavStatus">Mock 数据统计：加载中…</div>
    <div class="cf-btnrow"><button type="button" class="ghost" onclick="CFDemo.resetAll()">清空演示数据并刷新</button></div>
  </div>
</aside>
"""

NAV_JS = r"""
(function(){
  var toast = function(msg, level){
    if(window.ClassFlow && window.ClassFlow.__toast) { window.ClassFlow.__toast(msg, level); return; }
    /* 兜底：在导航面板状态区显示，避免干扰悬浮条自身 toast */
    var s = document.getElementById('cfNavStatus');
    if(s){ s.textContent = '提示：' + msg; }
  };
  window.CFDemo.fillRoster = function(){
    var input = document.getElementById('cfInput');
    if(!input){
      var dock = document.getElementById('cfToggle');
      if(dock) dock.click();
      setTimeout(function(){
        var rb = document.querySelector('[data-cf="roster"]');
        if(rb) rb.click();
        setTimeout(function(){
          var ta = document.getElementById('cfInput');
          if(ta){ ta.value = ROSTER_SAMPLE; var p = document.getElementById('cfParse'); if(p) p.click(); }
        }, 120);
      }, 120);
      return;
    }
    input.value = ROSTER_SAMPLE;
    var parse = document.getElementById('cfParse');
    if(parse) parse.click();
  };
  window.CFDemo.openDock = function(){
    var d = document.getElementById('cfToggle');
    if(d && document.getElementById('cfTools') && document.getElementById('cfTools').hidden) d.click();
  };
  window.CFDemo.toggleFail = function(){
    var on = !window.CFDemo.getFailMode();
    window.CFDemo.setFailMode(on);
    var b = document.getElementById('cfFailBtn');
    if(b) b.textContent = '模拟断网：' + (on ? '开' : '关');
    toast(on ? '已开启模拟断网：进入课堂后约 8 秒触发降级提示' : '已关闭模拟断网', on ? 'warn' : 'ok');
  };
  window.CFDemo.checkCode = function(code){
    var ok = false;
    if(window.ClassFlowCloud && window.ClassFlowCloud.checkTeacherCode) ok = window.ClassFlowCloud.checkTeacherCode(code);
    toast('教师口令「' + code + '」校验结果：' + (ok ? '通过 ✓' : '拒绝 ✗'), ok ? 'ok' : 'warn');
  };
  window.CFDemo.resetAll = function(){
    try{
      localStorage.removeItem('cf_mock_db_v1');
      localStorage.removeItem('isad_classflow_live_identity_v1');
      localStorage.removeItem('isad_classflow_roster_v1');
    }catch(e){}
    location.reload();
  };
  window.addEventListener('load', function(){
    var s = document.getElementById('cfNavStatus');
    if(s && window.CFDemo && window.CFDemo.stats){
      var st = window.CFDemo.stats();
      s.textContent = 'Mock 数据统计：弹幕 ' + st.danmaku + ' 条 · 题目 ' + st.questions + ' 道 · 答卷 ' + st.answers + ' 份';
    }
  });
})();
var ROSTER_SAMPLE = "序号,学号,姓名,专业\n1,2503408001,张三,信息资源管理\n2,2503408002,李四,\n3,2503408001,王五,图书馆学\n4,abc,赵六,档案学\n5,2503408005,孙七,数据科学\n6,2503408006,钱八,信息资源管理";
"""

PAGE_BODY = r"""
<main class="demo-page">
  <div class="hero">
    <div class="hero-tag">《信息系统分析与设计》· 课堂互动系统</div>
    <h1>面向真实课堂的 ClassFlow 系统优化与完善</h1>
    <p class="hero-sub">本页是期末实验的<strong>可交互演示成果</strong>：左侧为演示导航，右下角为改进后的真实 ClassFlow 悬浮条（v1.1）。所有交互均来自交付源码，云端由本地 Mock 模拟。</p>
    <div class="hero-meta">改进项：A1 名单健壮性 · A2 云端互动可靠性 · A3 教师身份改进　|　学号 [学号]　姓名 [姓名]</div>
  </div>
  <section class="chapter">
    <h2>第 2 章　信息系统开发生命周期</h2>
    <p>信息系统开发通常遵循规划、需求分析、总体设计、详细设计、实施、测试与部署交付等阶段。各阶段产出相互衔接，形成可追溯的文档链条。</p>
    <p>本演示将生命周期方法落实到一次具体的课堂互动系统改进中：从痛点识别出发，经过需求与design，最终以可运行代码与实测证据交付。</p>
    <blockquote>提示：这是一个用于演示 ClassFlow 悬浮条的教材页外壳；真实教材共有九章，此处仅保留正文版式与交互挂载点。</blockquote>
  </section>
</main>
"""

PAGE_CSS = r"""
/* 教材外壳：知识正文为主，二次元装饰仅作淡雅点缀，字号放大护眼 */
.demo-page{max-width:840px;margin:0 auto;padding:32px 24px 130px 400px}
.hero{position:relative;padding:6px 0 8px}
.hero::after{content:"\2726\00B7\2727";position:absolute;right:6px;top:-4px;color:rgba(191,142,134,.42);
  font-size:20px;letter-spacing:7px;pointer-events:none}
.hero-tag{display:inline-block;padding:5px 14px;border-radius:999px;background:var(--teal);color:#fff;
  font-size:13px;font-weight:600;letter-spacing:.5px}
.hero h1{font-size:30px;line-height:1.42;color:var(--dark);margin:16px 0 10px;letter-spacing:.3px}
.hero-sub{color:var(--ink);font-size:17px;line-height:1.8}
.hero-meta{margin-top:14px;padding:11px 15px;border-left:4px solid var(--gold);
  background:rgba(191,165,112,.14);border-radius:0 10px 10px 0;font-size:14px;color:#77663A;line-height:1.7}
.chapter{margin-top:30px;background:var(--card);border:1px solid var(--line);border-radius:18px;
  padding:24px 28px;box-shadow:0 6px 22px rgba(74,70,62,.06)}
.chapter h2{color:#5A7578;font-size:24px;margin:0 0 16px}
.chapter h2::before{content:"\2740";color:var(--accent);font-size:20px;margin-right:8px}
.chapter p{margin:12px 0;font-size:17px;line-height:1.85;color:var(--ink)}
.chapter blockquote{margin:18px 0 0;padding:12px 16px;background:var(--light);border-left:4px solid var(--accent);
  border-radius:0 10px 10px 0;color:var(--mute);font-size:15px;line-height:1.75}
@media (max-width: 900px){ .demo-page{padding:22px 16px 130px} .hero h1{font-size:25px} .chapter p{font-size:16px} }
"""

# 最后注入的主题覆盖层：只改视觉，不碰任何脚本逻辑
# 莫兰迪 = 低饱和 + 灰调，整体柔和不刺眼；二次元仅以少量符号/圆角/微动效点缀，内容始终是主角
THEME_CSS = r"""
/* ===== 莫兰迪主题覆盖层（最后加载，统一全页色调与字号） ===== */
:root{
  --dark:#454642; --teal:#6E878E; --teal2:#93ACA9; --accent:#BF8E86;
  --gold:#BFA570; --light:#F1EEE8; --card:#FCFAF7; --ink:#4E4C47;
  --mute:#87827A; --line:#E0DAD0; --ok:#7E9A80; --bad:#B47970;
  --bg-1:#F5F2EC; --bg-2:#EFEBF1; --shadow-soft:rgba(80,76,68,.13);
}
html,body{background:linear-gradient(135deg,var(--bg-1),var(--bg-2));background-attachment:fixed}
body{font-family:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,-apple-system,"Segoe UI",sans-serif;
  font-size:16px;color:var(--ink)}

/* 覆盖教材门户自带的深青 hero：改为浅色留白，消除深底暗字与残留光斑 */
.hero{position:relative;overflow:visible;background:transparent;color:var(--ink);padding:6px 0 8px;box-shadow:none}
.hero::before{display:none}
.hero::after{content:"\2726\00B7\2727";position:absolute;right:6px;top:-4px;inset:auto 6px auto auto;
  width:auto;height:auto;background:none;border-radius:0;transform:none;
  color:rgba(191,142,134,.42);font-size:20px;letter-spacing:7px;pointer-events:none}
.hero h1{color:var(--dark);text-shadow:none}
.hero p{opacity:1;text-shadow:none}
.hero-tag{background:var(--teal);color:#fff}

/* 悬浮条主体 */
.cf-dock{font-size:15px}
.cf-toggle{background:linear-gradient(135deg,#6E878E,#93ACA9);box-shadow:0 12px 28px rgba(110,135,142,.34);
  font-size:15px;padding:11px 17px}
.cf-toggle:hover{box-shadow:0 16px 32px rgba(110,135,142,.42)}
.cf-mark{background:rgba(255,255,255,.22)}
.cf-tools{background:var(--card);border-color:var(--line);box-shadow:0 12px 30px rgba(74,70,62,.16)}
.cf-tool{font-size:14px;color:var(--dark)}
.cf-tool:hover{background:var(--light);color:#5A7578}
.cf-tool.on{background:rgba(126,154,158,.20);color:#4E6B70}
.cf-ico{background:linear-gradient(135deg,rgba(110,135,142,.14),rgba(191,142,134,.18));color:#5A7578}

/* 弹窗 */
.cf-modal{background:rgba(69,70,66,.50)}
.cf-modal-card{background:var(--card);border-color:var(--line);box-shadow:0 24px 70px rgba(69,70,66,.28)}
.cf-modal-head{background:linear-gradient(135deg,#5E6E6A,#6E878E)}
.cf-modal-title{font-size:18px}
.cf-modal-close:hover{background:rgba(255,255,255,.32)}
.cf-modal-body{font-size:15px}
.cf-modal-foot{background:var(--light)}
.cf-sub{font-size:14px;color:var(--mute)}
.cf-sub code,.cf-ok code{background:rgba(110,135,142,.14);color:#5A7578;font-size:13px}
.cf-ok-inline{color:#5A7578}
.cf-btn{background:var(--teal);border-color:var(--teal);font-size:14px;padding:9px 16px;border-radius:9px}
.cf-btn:hover{background:#5C757C;border-color:#5C757C}
.cf-btn.ghost{background:var(--card);color:#5A7578}
.cf-btn.ghost:hover{background:var(--light)}
.cf-btn.danger{color:#9B635B;border-color:rgba(180,121,112,.45)}
.cf-btn.danger:hover{background:rgba(180,121,112,.12)}
.cf-btn:focus-visible,.cf-tool:focus-visible,.cf-chip:focus-visible,.cf-toggle:focus-visible,
.cf-preview-table select:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{
  outline:3px solid var(--accent);outline-offset:2px}
.cf-check{font-size:14px}
.cf-field{font-size:14px;color:var(--mute)}
.cf-field>span{color:var(--dark);font-size:15px}
.cf-field textarea,.cf-field input[type=text],.cf-field input[type=file],.cf-field input:not([type]){
  border-color:var(--line);font-size:14px;background:var(--card)}
.cf-field textarea{line-height:1.7;min-height:160px}
.cf-preview{border-color:rgba(110,135,142,.38);background:var(--light)}
.cf-preview-head{font-size:13.5px}
.cf-preview-table select{border-color:var(--line);font-size:13px}
.cf-ok{background:rgba(126,154,128,.16);border-color:rgba(126,154,128,.42);border-left-color:var(--ok);font-size:14.5px}
.cf-ok b{color:#5A7A5D}
.cf-json-preview{background:#4A4A46;color:#EFE9DF}

/* 名单表与考勤状态：保留语义区分，整体换成莫兰迪灰调 */
.cf-stat{background:var(--light);border-color:var(--line);font-size:13px}
.cf-stat b{color:var(--dark);font-size:14px}
.cf-search{font-size:14px;border-color:var(--line)}
.cf-chip{font-size:13px;border-color:var(--line)}
.cf-chip.on{background:var(--teal);border-color:var(--teal)}
.cf-table{font-size:14px}
.cf-table th,.cf-table td{border-bottom-color:var(--line)}
.cf-table thead th{background:var(--light);color:var(--dark)}
.cf-table tbody tr:hover{background:rgba(110,135,142,.06)}
.cf-table td input,.cf-table td select{font-size:13.5px}
.cf-s-normal{background:rgba(126,154,128,.18) !important;color:#527055 !important;border-color:rgba(126,154,128,.45) !important}
.cf-s-leave{background:rgba(191,165,112,.20) !important;color:#7E6A3A !important;border-color:rgba(191,165,112,.50) !important}
.cf-s-absent{background:rgba(180,121,112,.18) !important;color:#965F57 !important;border-color:rgba(180,121,112,.45) !important}
.cf-s-late{background:rgba(146,140,170,.20) !important;color:#6B6486 !important;border-color:rgba(146,140,170,.48) !important}
.cf-s-early{background:rgba(135,130,122,.16) !important;color:#665F57 !important;border-color:rgba(135,130,122,.40) !important}
.cf-s-other{background:rgba(160,140,150,.18) !important;color:#756173 !important;border-color:rgba(160,140,150,.45) !important}

/* A1 校验高亮：莫兰迪化，红=错误 / 麦色=提醒 / 绿=通过 */
.cf-validate-summary{background:rgba(191,165,112,.16);border-color:rgba(191,165,112,.42);color:#77663A;font-size:13.5px}
.cf-preview-table tr.cf-row-invalid{background:rgba(180,121,112,.14) !important}
.cf-preview-table tr.cf-row-warn{background:rgba(191,165,112,.18) !important}
.cf-preview-table td.cf-issue{font-size:13px}
.cf-issue-error{color:#A4655C}
.cf-issue-warn{color:#96793F}
.cf-issue-ok{color:#5C8060}

/* 互动、弹幕、练习与提示 */
.cf-practice-card{background:linear-gradient(180deg,var(--card),var(--light));font-size:14px}
.cf-practice-card b{color:#5A7578;font-size:13px}
.cf-toast{background:#4E4C47;font-size:14px;padding:10px 18px}
.cf-toast.warn{background:#8A6A3C}
.cf-live-head{background:var(--light);font-size:13.5px}
.cf-badge{background:rgba(126,154,158,.20);color:#4E6B70}
.cf-badge.teacher{background:rgba(146,140,170,.20);color:#655E80}
.cf-h4{color:var(--dark);border-left-color:var(--teal);font-size:15px}
.cf-dm-row{font-size:13.5px}
.cf-dm-nick{color:#5A7578}
.cf-q-stem{font-size:14.5px}
.cf-q-opt{font-size:14px}
.cf-q-opt:hover{border-color:var(--teal);background:rgba(110,135,142,.10)}
.cf-q-opt.picked{border-color:var(--teal);background:rgba(110,135,142,.18)}
.cf-dm-hide,.cf-dm-hidden{font-size:12.5px}
.cf-q-row{font-size:13.5px}
.cf-q-row .cf-btn{font-size:12.5px}
.cf-live-head .cf-btn{font-size:13px;padding:5px 12px}
.cf-badge{font-size:13px}
.cf-json-preview{font-size:12.5px;line-height:1.7}
"""

html = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ClassFlow v1.1 · 可交互演示成果</title>
<style>
%s
</style>
<style>
%s
</style>
<style>
%s
</style>
<style>
%s
</style>
<style>
%s
</style>
</head>
<body>
%s
<script>
%s
</script>
<script>
%s
</script>
<script>
%s
</script>
</body>
</html>
""" % (base_css, enhance_css, PAGE_CSS, NAV_CSS, THEME_CSS, NAV_HTML + PAGE_BODY, MOCK, cloud_js, app_js + "\n" + NAV_JS)

out = os.path.join(HERE, "ClassFlow-交互演示.html")
with io.open(out, "w", encoding="utf-8") as f:
    f.write(html)
print("生成:", out)
print("大小:", os.path.getsize(out), "bytes")
print("内联: classflow.js", len(app_js), "| classflow-cloud.js", len(cloud_js), "| style.css", len(base_css))
