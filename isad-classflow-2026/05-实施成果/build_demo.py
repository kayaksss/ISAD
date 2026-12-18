# -*- coding: utf-8 -*-
"""
生成《信息系统分析与设计》真实在线教材 + ClassFlow 改进成果演示页。

设计原则：
- 页面主体 = 真实教材首页 index.html 全文（顶栏 / hero / 全书知识图谱 SVG /
  九章入口 / 三套项目包 / 实验体系 / 数字特性 / 附录），章节点击可跳转真实教材章节；
- 全屏居中铺开（.wrap max-width 调宽），不设左侧面板、不挤压正文；
- 右下角挂载交付的改进版 ClassFlow 悬浮条，云端用本地 mock（localStorage），不碰线上生产；
- 真实教材 app.js（术语浮窗 / 进度跟踪 / 导出 PDF）原样保留；
- 莫兰迪主题覆盖层只改视觉、不碰任何脚本逻辑，克制二次元点缀、字号放大；
- 现场演示控件默认收起成一个小角落按钮，不喧宾夺主。

运行： python build_demo.py
产出： ClassFlow-交互演示.html （自包含，双击即开，file:// 亦可运行）
"""
import os, io, re

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REF = os.path.join(os.path.dirname(ROOT), "ISAD", "refs")
TEXTBOOK = os.path.join(REF, "textbook", "index.html")
REAL_APP = os.path.join(REF, "app.js")


def read(p):
    with io.open(p, "r", encoding="utf-8") as f:
        return f.read()


PAGES = "https://kayaksss.github.io/ISAD/html%E6%95%99%E6%9D%90/"


def clean_textbook_body():
    """提取真实教材 body 并清理：去编辑器属性、去脚本引用、章节点击指向真实 Pages。"""
    try:
        s = read(TEXTBOOK)
    except Exception:
        return "<section class='hero'><div class='wrap'><span class='kicker'>DIGITAL TEXTBOOK</span>" \
               "<h1>信息系统分析与设计（智能体实战版）</h1><p>《信息系统分析与设计》配套数字教材。</p></div></section>"
    m = re.search(r"<body[^>]*>(.*)</body>", s, re.S)
    body = m.group(1) if m else s
    body = re.sub(r"\s+data-page-node-id=\"[^\"]*\"", "", body)
    body = re.sub(r"<script[^>]*>\s*</script>", "", body)

    def repl(mm):
        href = mm.group(1)
        if href.startswith("#") or "://" in href or href.startswith("javascript:"):
            return mm.group(0)
        if href.endswith(".html") or ".html#" in href:
            return 'href="' + PAGES + href + '" target="_blank"'
        return mm.group(0)

    return re.sub(r'href="([^"]+)"', repl, body)


real_body = clean_textbook_body()
try:
    real_app_js = read(REAL_APP)
except Exception:
    real_app_js = ""

app_js = read(os.path.join(HERE, "classflow.js"))
cloud_js = read(os.path.join(HERE, "classflow-cloud.js"))
enhance_css = read(os.path.join(HERE, "classflow-enhance.css"))
try:
    base_css = read(os.path.join(REF, "style.css"))
except Exception:
    base_css = ""

MOCK = r"""
/* ===== 本地 Mock 云端 SDK：模拟 WorkBuddyCloud，仅存 localStorage，绝不联网 ===== */
(function(){
  var LS = "cf_mock_db_v1";
  function load(){ try { return JSON.parse(localStorage.getItem(LS) || "{}"); } catch(e){ return {}; } }
  function save(db){ localStorage.setItem(LS, JSON.stringify(db)); }
  function table(name){ var db=load(); if(!db[name]){db[name]=[];save(db);} return db[name]; }
  function nextId(name){ var max=0; table(name).forEach(function(r){if((r.id|0)>max)max=r.id|0;}); return max+1; }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function Query(name){ this._name=name;this._op=null;this._data=null;this._filters=[];this._order=null;this._limit=null; }
  Query.prototype._run = function(){
    var self=this;
    return new Promise(function(resolve){
      var db=load(); var rows=(db[self._name]||[]).map(clone);
      if(self._op==="insert"){
        var rec=clone(self._data||{}); rec.id=nextId(self._name);
        rec.created_at=rec.created_at||new Date().toISOString();
        db[self._name].push(rec); save(db); resolve({data:[clone(rec)]}); return;
      }
      if(self._op==="update"){
        rows=rows.map(function(r){
          if(self._filters.every(function(f){return String(r[f.k])===String(f.v);})){
            var n=clone(r); Object.keys(self._data||{}).forEach(function(k){n[k]=self._data[k];}); return n;
          } return r;
        });
        db[self._name]=rows; save(db);
        resolve({data:rows.filter(function(r){return self._filters.every(function(f){return String(r[f.k])===String(f.v);});})}); return;
      }
      self._filters.forEach(function(f){
        if(f.op==="eq") rows=rows.filter(function(r){return String(r[f.k])===String(f.v);});
        else if(f.op==="gt") rows=rows.filter(function(r){return Number(r[f.k])>Number(f.v);});
      });
      if(self._order){ var key=self._order.k, asc=self._order.asc!==false;
        rows.sort(function(a,b){var x=a[key],y=b[key];if(x===y)return 0;return (x>y?1:-1)*(asc?1:-1);}); }
      if(self._limit) rows=rows.slice(0,self._limit);
      resolve({data:rows});
    });
  };
  Query.prototype.then=function(onOk,onErr){return this._run().then(onOk,onErr);};
  Query.prototype.select=function(){return this;};
  Query.prototype.insert=function(v){this._op="insert";this._data=v;return this;};
  Query.prototype.update=function(v){this._op="update";this._data=v;return this;};
  Query.prototype.eq=function(k,v){this._filters.push({op:"eq",k:k,v:v});return this;};
  Query.prototype.gt=function(k,v){this._filters.push({op:"gt",k:k,v:v});return this;};
  Query.prototype.order=function(k,opt){this._order={k:k,asc:!(opt&&opt.ascending===false)};return this;};
  Query.prototype.limit=function(n){this._limit=n;return this;};
  window.WorkBuddyCloud={ createWorkBuddyCloud:function(){ return {database:{from:function(name){return new Query(name);}},_isMock:true}; } };

  window.CFDemo={
    reset:function(){localStorage.removeItem(LS);},
    seed:function(){
      var db=load();
      db.cf_danmaku=[
        {id:1,room:"ISAD",content:"老师，这里的哈希校验是怎么做的？",nickname:"同学甲",visible:true,created_at:new Date().toISOString()},
        {id:2,room:"ISAD",content:"名单重复学号会被跳过吗？",nickname:"同学乙",visible:true,created_at:new Date().toISOString()}
      ];
      db.cf_questions=[
        {id:1,room:"ISAD",stem:"需求分析阶段的核心产出是什么？",options:JSON.stringify(["需求规格说明书","项目计划","测试报告","用户手册"]),answer_index:0,explanation:"需求规格说明书是需求阶段的标志性产出。",published:true,updated_at:new Date().toISOString()}
      ];
      db.cf_answers=[]; save(db);
    },
    setFailMode:function(on){this._fail=!!on;},
    getFailMode:function(){return !!this._fail;},
    stats:function(){var db=load();return {danmaku:(db.cf_danmaku||[]).length,questions:(db.cf_questions||[]).length,answers:(db.cf_answers||[]).length};}
  };
  var _origThen=Query.prototype.then;
  Query.prototype.then=function(onOk,onErr){
    if(window.CFDemo&&window.CFDemo.getFailMode()) return Promise.reject(new Error("【演示】模拟云端连接失败")).then(onOk,onErr);
    return _origThen.call(this,onOk,onErr);
  };
})();
"""

# 演示控件：默认收起成右下角一个小按钮，点击展开紧凑面板，不遮挡知识正文
DEMO_HTML = r"""
<div class="cf-demo" id="cfDemo">
  <button type="button" class="cf-demo-toggle" id="cfDemoToggle" onclick="CFDemo.toggle()" aria-expanded="false" title="现场演示控制">演示</button>
  <aside class="cf-demo-panel" id="cfDemoPanel" hidden>
    <div class="cf-demo-head">ClassFlow v1.1 · 现场演示</div>
    <div class="cf-demo-body">
      <div class="cf-demo-row"><b>① 名单健壮性 A1</b>
        <div class="cf-demo-btns"><button type="button" onclick="CFDemo.fillRoster()">填入示例名单</button><button type="button" class="g" onclick="CFDemo.openDock()">展开工具条</button></div></div>
      <div class="cf-demo-row"><b>② 云端可靠性 A2</b>
        <div class="cf-demo-btns"><button type="button" onclick="CFDemo.seed()">装载互动数据</button><button type="button" class="g" id="cfFailBtn" onclick="CFDemo.toggleFail()">模拟断网：关</button></div></div>
      <div class="cf-demo-row"><b>③ 教师身份 A3</b>
        <div class="cf-demo-btns"><button type="button" onclick="CFDemo.checkCode('wrong')">试错误口令</button><button type="button" class="g" onclick="CFDemo.checkCode('isad-teacher-2026')">试正确口令</button></div></div>
      <p class="cf-demo-tip">本地离线演示：云端数据由 localStorage 模拟，不访问、不写入线上生产云端。交互逻辑来自交付源码。</p>
      <div class="cf-demo-btns"><button type="button" class="g" onclick="CFDemo.resetAll()">清空演示数据并刷新</button></div>
    </div>
  </aside>
</div>
"""

DEMO_CSS = r"""
/* 演示控件：默认收起，右下角小按钮，展开为紧凑面板 */
.cf-demo{position:fixed;right:24px;bottom:92px;z-index:9600;font-family:inherit}
.cf-demo-toggle{border:1px solid var(--line);background:var(--card);color:#5A7578;border-radius:999px;
  padding:8px 16px;font-size:13.5px;font-weight:600;cursor:pointer;min-height:40px;
  box-shadow:0 8px 22px rgba(74,70,62,.16);transition:transform .15s,box-shadow .15s,background .15s}
.cf-demo-toggle:hover{transform:translateY(-2px);background:var(--light);box-shadow:0 12px 26px rgba(74,70,62,.22)}
.cf-demo-toggle:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.cf-demo-panel{position:absolute;right:0;bottom:52px;width:320px;max-height:70vh;overflow:auto;
  background:var(--card);border:1px solid var(--line);border-radius:16px;box-shadow:0 18px 44px rgba(74,70,62,.22);
  font-family:inherit;font-size:14px;line-height:1.6}
.cf-demo-head{padding:13px 16px;font-size:15px;font-weight:700;color:var(--dark);
  border-bottom:1px solid var(--line);background:linear-gradient(135deg,rgba(110,135,142,.14),rgba(191,142,134,.10));
  border-radius:16px 16px 0 0}
.cf-demo-head::before{content:"\2726";color:var(--accent);margin-right:7px}
.cf-demo-body{padding:12px 16px}
.cf-demo-row{margin-bottom:12px}
.cf-demo-row b{display:block;color:#5A7578;font-size:14px;margin-bottom:6px}
.cf-demo-btns{display:flex;gap:7px;flex-wrap:wrap}
.cf-demo-btns button{flex:1;min-width:96px;min-height:38px;border:0;border-radius:9px;padding:8px 10px;
  background:var(--teal);color:#fff;font-size:13px;font-weight:600;cursor:pointer;transition:transform .15s,background .15s}
.cf-demo-btns button:hover{transform:translateY(-1px);background:#5C757C}
.cf-demo-btns button:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.cf-demo-btns button.g{background:var(--card);color:#5A7578;border:1px solid var(--teal)}
.cf-demo-btns button.g:hover{background:var(--light)}
.cf-demo-tip{margin:4px 0 12px;padding:9px 11px;border-radius:10px;font-size:12.5px;color:#7A6738;
  background:rgba(191,165,112,.16);border:1px solid rgba(191,165,112,.38)}
@media (max-width:900px){.cf-demo-panel{width:min(320px,calc(100vw - 48px))}}
"""

# 莫兰迪主题覆盖层：最后加载，统一真实教材与悬浮条色调，字号放大，二次元点缀克制
THEME_CSS = r"""
/* ===== 莫兰迪主题覆盖层（最后加载，只改视觉，不碰脚本逻辑） ===== */
:root{
  --dark:#4A4B47; --teal:#6E878E; --teal2:#93ACA9; --accent:#BF8E86;
  --gold:#BFA570; --light:#F1EEE8; --card:#FCFAF7; --ink:#4E4C47;
  --mute:#87827A; --line:#E0DAD0; --ok:#7E9A80; --bad:#B47970;
  --bg-1:#F5F2EC; --bg-2:#EFEAF1; --shadow-soft:rgba(80,76,68,.13);
  --maxw:1180px;
}
html,body{background:linear-gradient(135deg,var(--bg-1),var(--bg-2))!important;background-attachment:fixed}
body{font-family:"PingFang SC","Microsoft YaHei","Microsoft YaHei UI",system-ui,-apple-system,"Segoe UI",sans-serif!important;
  font-size:17px!important;color:var(--ink)!important;line-height:1.85}
body::before,body::after{opacity:.16!important}  /* 光斑柔化，避免花哨 */

/* 顶栏：莫兰迪雾蓝灰，白字 */
.topbar{background:linear-gradient(135deg,#6E878E,#83999A)!important;color:#fff!important}
.topbar .brand small{opacity:.86}
.topbar nav a{color:#F3F6F5!important}
.topbar nav a:hover{color:#fff!important}

/* hero：浅色留白 + 深字，消除深青底与残留光斑 */
.hero{background:linear-gradient(135deg,#F0EBE5,#E9EEEA 55%,#F0E7E3)!important;color:var(--ink)!important;
  padding:40px 0 34px!important;box-shadow:none!important}
.hero::before,.hero::after{display:none!important}
.hero .wrap{position:relative;z-index:1}
.hero h1{color:var(--dark)!important;text-shadow:none!important;font-size:32px!important;line-height:1.4}
.hero p{color:var(--ink)!important;opacity:1!important;text-shadow:none!important;font-size:16.5px!important;max-width:900px!important}
.kicker{color:#8A6F4E!important;background:rgba(191,165,112,.22)!important;border-color:rgba(191,165,112,.45)!important;
  letter-spacing:2px;font-size:13px!important}

/* 章节标题与九宫格卡片 */
.section-title{color:var(--dark)!important;font-size:23px!important}
.section-title::before{content:"\2726";color:var(--accent);opacity:.55;font-size:.8em;margin-right:8px}
.grid9{grid-template-columns:repeat(3,1fr)}
.ch-card{background:var(--card)!important;border-color:var(--line)!important;border-radius:18px!important;
  padding:18px 18px 20px!important;box-shadow:0 8px 22px rgba(80,76,68,.06)!important}
.ch-card::before{background:linear-gradient(90deg,var(--teal),var(--accent),var(--gold))!important}
.ch-card:hover{border-color:rgba(110,135,142,.35)!important}
.ch-card .no{font-size:14px!important;color:#5A7578!important}
.ch-card h3{font-size:17px!important;color:var(--dark)!important;margin:7px 0 9px!important}
.ch-card p{font-size:14.5px!important;color:var(--mute)!important;line-height:1.7}
.ch-card.ready::after{color:#5A7A5D!important}
.feature-list{gap:14px}
.feature{background:var(--card)!important;border-color:var(--line)!important;border-radius:14px!important;
  padding:16px 18px!important;font-size:15.5px!important;box-shadow:0 8px 18px rgba(80,76,68,.05)!important}
.feature b{color:#5A7578!important}
.note{background:rgba(191,165,112,.12)!important;border-color:rgba(191,165,112,.45)!important;
  border-left-color:var(--gold)!important;color:#7A6738!important;font-size:15px!important}
.progress-shell{background:rgba(110,135,142,.14)!important;border-color:var(--line)!important;height:16px!important}
.progress-fill{background:linear-gradient(90deg,#6E878E,#93ACA9,#BF8E86)!important;box-shadow:none!important}
.progress-txt{font-size:14.5px!important;color:var(--mute)!important}
.term{color:#5A7578!important;border-bottom-color:var(--teal)!important}
#termtip{background:var(--dark)!important}

/* 悬浮条与所有交互元素：莫兰迪化 + 字号放大 + 焦点反馈 */
.cf-dock{font-size:15px}
.cf-toggle{background:linear-gradient(135deg,#6E878E,#93ACA9)!important;box-shadow:0 12px 28px rgba(110,135,142,.34)!important;font-size:15px!important;padding:11px 17px!important}
.cf-toggle:hover{box-shadow:0 16px 32px rgba(110,135,142,.42)!important}
.cf-mark{background:rgba(255,255,255,.22)!important}
.cf-tools{background:var(--card)!important;border-color:var(--line)!important;box-shadow:0 12px 30px rgba(74,70,62,.16)!important}
.cf-tool{font-size:14px!important;color:var(--dark)!important}
.cf-tool:hover{background:var(--light)!important;color:#5A7578!important}
.cf-tool.on{background:rgba(110,135,142,.20)!important;color:#4E6B70!important}
.cf-ico{background:linear-gradient(135deg,rgba(110,135,142,.14),rgba(191,142,134,.18))!important;color:#5A7578!important}
.cf-modal{background:rgba(69,70,66,.50)!important}
.cf-modal-card{background:var(--card)!important;border-color:var(--line)!important;box-shadow:0 24px 70px rgba(69,70,66,.28)!important}
.cf-modal-head{background:linear-gradient(135deg,#5E6E6A,#6E878E)!important}
.cf-modal-title{font-size:18px!important}
.cf-modal-body{font-size:15px!important}
.cf-modal-foot{background:var(--light)!important}
.cf-sub{font-size:14px!important;color:var(--mute)!important}
.cf-sub code,.cf-ok code{background:rgba(110,135,142,.14)!important;color:#5A7578!important;font-size:13px!important}
.cf-btn{background:var(--teal)!important;border-color:var(--teal)!important;font-size:14px!important;padding:9px 16px!important;border-radius:9px!important}
.cf-btn:hover{background:#5C757C!important;border-color:#5C757C!important}
.cf-btn.ghost{background:var(--card)!important;color:#5A7578!important}
.cf-btn.ghost:hover{background:var(--light)!important}
.cf-btn.danger{color:#9B635B!important;border-color:rgba(180,121,112,.45)!important}
.cf-btn.danger:hover{background:rgba(180,121,112,.12)!important}
.cf-btn:focus-visible,.cf-tool:focus-visible,.cf-chip:focus-visible,.cf-toggle:focus-visible,
.cf-preview-table select:focus-visible,input:focus-visible,textarea:focus-visible,select:focus-visible{
  outline:3px solid var(--accent)!important;outline-offset:2px}
.cf-field{font-size:14px!important;color:var(--mute)!important}
.cf-field>span{color:var(--dark)!important;font-size:15px!important}
.cf-field textarea,.cf-field input[type=text],.cf-field input[type=file],.cf-field input:not([type]){border-color:var(--line)!important;font-size:14px!important;background:var(--card)!important}
.cf-field textarea{line-height:1.7!important;min-height:160px!important}
.cf-preview{border-color:rgba(110,135,142,.38)!important;background:var(--light)!important}
.cf-preview-head{font-size:13.5px!important}
.cf-preview-table select{border-color:var(--line)!important;font-size:13px!important}
.cf-ok{background:rgba(126,154,128,.16)!important;border-color:rgba(126,154,128,.42)!important;border-left-color:var(--ok)!important;font-size:14.5px!important}
.cf-ok b{color:#5A7A5D!important}
.cf-stat{background:var(--light)!important;border-color:var(--line)!important;font-size:13px!important}
.cf-stat b{color:var(--dark)!important;font-size:14px!important}
.cf-search{font-size:14px!important;border-color:var(--line)!important}
.cf-chip{font-size:13px!important;border-color:var(--line)!important}
.cf-chip.on{background:var(--teal)!important;border-color:var(--teal)!important}
.cf-table{font-size:14px!important}
.cf-table th,.cf-table td{border-bottom-color:var(--line)!important}
.cf-table thead th{background:var(--light)!important;color:var(--dark)!important}
.cf-table tbody tr:hover{background:rgba(110,135,142,.06)!important}
.cf-table td input,.cf-table td select{font-size:13.5px!important}
.cf-s-normal{background:rgba(126,154,128,.18)!important;color:#527055!important;border-color:rgba(126,154,128,.45)!important}
.cf-s-leave{background:rgba(191,165,112,.20)!important;color:#7E6A3A!important;border-color:rgba(191,165,112,.50)!important}
.cf-s-absent{background:rgba(180,121,112,.18)!important;color:#965F57!important;border-color:rgba(180,121,112,.45)!important}
.cf-s-late{background:rgba(146,140,170,.20)!important;color:#6B6486!important;border-color:rgba(146,140,170,.48)!important}
.cf-s-early{background:rgba(135,130,122,.16)!important;color:#665F57!important;border-color:rgba(135,130,122,.40)!important}
.cf-s-other{background:rgba(160,140,150,.18)!important;color:#756173!important;border-color:rgba(160,140,150,.45)!important}
.cf-validate-summary{background:rgba(191,165,112,.16)!important;border-color:rgba(191,165,112,.42)!important;color:#77663A!important;font-size:13.5px!important}
.cf-preview-table tr.cf-row-invalid{background:rgba(180,121,112,.14)!important}
.cf-preview-table tr.cf-row-warn{background:rgba(191,165,112,.18)!important}
.cf-issue-error{color:#A4655C!important}
.cf-issue-warn{color:#96793F!important}
.cf-issue-ok{color:#5C8060!important}
.cf-practice-card{background:linear-gradient(180deg,var(--card),var(--light))!important;font-size:14px!important}
.cf-toast{background:#4E4C47!important;font-size:14px!important;padding:10px 18px!important}
.cf-toast.warn{background:#8A6A3C!important}
.cf-live-head{background:var(--light)!important;font-size:13.5px!important}
.cf-badge{background:rgba(110,135,142,.20)!important;color:#4E6B70!important;font-size:13px!important}
.cf-badge.teacher{background:rgba(146,140,170,.20)!important;color:#655E80!important}
.cf-h4{color:var(--dark)!important;border-left-color:var(--teal)!important;font-size:15px!important}
.cf-dm-row{font-size:13.5px!important}
.cf-dm-nick{color:#5A7578!important}
.cf-q-stem{font-size:14.5px!important}
.cf-q-opt{font-size:14px!important}
.cf-q-opt:hover{border-color:var(--teal)!important;background:rgba(110,135,142,.10)!important}
.cf-q-opt.picked{border-color:var(--teal)!important;background:rgba(110,135,142,.18)!important}
.cf-dm-hide,.cf-dm-hidden{font-size:12.5px!important}
.cf-q-row{font-size:13.5px!important}
.cf-live-head .cf-btn{font-size:13px!important;padding:5px 12px!important}
.cf-json-preview{font-size:12.5px!important;line-height:1.7!important}
@media (max-width:900px){.hero h1{font-size:26px!important}.section-title{font-size:20px!important}.grid9{grid-template-columns:1fr!important}.feature-list{grid-template-columns:1fr!important}}
"""

DEMO_JS = r"""
(function(){
  var toast=function(msg,level){
    if(window.ClassFlow&&window.ClassFlow.__toast){window.ClassFlow.__toast(msg,level);return;}
    var s=document.getElementById('cfDemoStatus'); if(s) s.textContent='提示：'+msg;
  };
  window.CFDemo.toggle=function(){
    var p=document.getElementById('cfDemoPanel'), t=document.getElementById('cfDemoToggle');
    if(!p||!t) return;
    var open=!p.hidden; p.hidden=open; t.setAttribute('aria-expanded',String(!open));
  };
  window.CFDemo.fillRoster=function(){
    var ta=document.getElementById('cfInput');
    if(!ta){
      var tg=document.getElementById('cfToggle'); if(tg) tg.click();
      setTimeout(function(){
        var rb=document.querySelector('[data-cf="roster"]'); if(rb) rb.click();
        setTimeout(function(){ var t=document.getElementById('cfInput'); if(t){t.value=ROSTER_SAMPLE;var p=document.getElementById('cfParse');if(p)p.click();} },140);
      },140);
      return;
    }
    ta.value=ROSTER_SAMPLE; var p=document.getElementById('cfParse'); if(p) p.click();
  };
  window.CFDemo.openDock=function(){
    var d=document.getElementById('cfToggle'), tools=document.getElementById('cfTools');
    if(d&&tools&&tools.hidden) d.click();
  };
  window.CFDemo.toggleFail=function(){
    var on=!window.CFDemo.getFailMode(); window.CFDemo.setFailMode(on);
    var b=document.getElementById('cfFailBtn'); if(b) b.textContent='模拟断网：'+(on?'开':'关');
    toast(on?'已开启模拟断网：进入课堂后约 8 秒触发降级提示':'已关闭模拟断网',on?'warn':'ok');
  };
  window.CFDemo.checkCode=function(code){
    var ok=false;
    if(window.ClassFlowCloud&&window.ClassFlowCloud.checkTeacherCode) ok=window.ClassFlowCloud.checkTeacherCode(code);
    toast('教师口令「'+code+'」校验结果：'+(ok?'通过 ✓':'拒绝 ✗'),ok?'ok':'warn');
  };
  window.CFDemo.resetAll=function(){
    try{['cf_mock_db_v1','isad_classflow_live_identity_v1','isad_classflow_roster_v1'].forEach(function(k){localStorage.removeItem(k);});}catch(e){}
    location.reload();
  };
})();
var ROSTER_SAMPLE="序号,学号,姓名,专业\n1,2503408001,张三,信息资源管理\n2,2503408002,李四,\n3,2503408001,王五,图书馆学\n4,abc,赵六,档案学\n5,2503408005,孙七,数据科学\n6,2503408006,钱八,信息资源管理";
"""

html = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>《信息系统分析与设计》数字教材 · ClassFlow 交互演示</title>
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
<script>
%s
</script>
</body>
</html>
""" % (base_css, enhance_css, DEMO_CSS, THEME_CSS,
       real_body, DEMO_HTML,
       MOCK, real_app_js, cloud_js, app_js + "\n" + DEMO_JS)

out = os.path.join(HERE, "ClassFlow-交互演示.html")
with io.open(out, "w", encoding="utf-8") as f:
    f.write(html)
print("生成:", out)
print("大小:", os.path.getsize(out), "bytes")
print("内联: 真实教材body", len(real_body), "| 真实app.js", len(real_app_js),
      "| classflow.js", len(app_js), "| classflow-cloud.js", len(cloud_js), "| style.css", len(base_css))
