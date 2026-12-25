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
import os, io, re, json, subprocess
import html as htmlmod
try:
    from urllib.parse import quote as urlquote
except ImportError:
    from urllib import quote as urlquote

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
REF = os.path.join(os.path.dirname(ROOT), "ISAD", "refs")
TEXTBOOK = os.path.join(REF, "textbook", "index.html")
REAL_APP = os.path.join(REF, "app.js")
PAGES_ROOT = "https://kayaksss.github.io/ISAD/"


def read(p):
    with io.open(p, "r", encoding="utf-8") as f:
        return f.read()


PAGES = "https://kayaksss.github.io/ISAD/html%E6%95%99%E6%9D%90/"
# 教材图片/媒体在仓库根目录的 images/ 与 media/ 下，不在 html教材/ 下
ASSET_ROOT = "https://kayaksss.github.io/ISAD/"
PAGES_KEY = {
    "课程实验环境.html": "lab",
    "project-packs.html": "packs",
    "lab-redesign.html": "redesign"
}
PAGES_TITLE = {
    "lab": "课程实验环境",
    "packs": "三套贯穿式场景项目包",
    "redesign": "实验体系重构 · 抗 AI 代做"
}


def clean_html(src, rewrite_assets=True):
    """清理教材 HTML：去编辑器属性/脚本；教材内部页面全部映射到统一页壳，杜绝 404。"""
    m = re.search(r"<body[^>]*>(.*)</body>", src, re.S)
    body = m.group(1) if m else src
    body = re.sub(r"\s+data-page-node-id=\"[^\"]*\"", "", body)
    body = re.sub(r"<script[^>]*>.*?</script>", "", body, flags=re.S)

    def href_repl(mm):
        href = mm.group(1)
        if href.startswith("#") or "://" in href or href.startswith("javascript:"):
            return mm.group(0)
        h = href.replace("./", "", 1)
        ch = re.match(r"ch(\d+)\.html(?:#.*)?$", h)
        if ch:
            n = str(int(ch.group(1)))
            return 'href="#chapter-%s" data-chapter="%s"' % (n, n)
        if h == "index.html":
            return 'href="#home" data-home="1"'
        base = h.split("#", 1)[0]
        base = base[3:] if base.startswith("../") else base
        if base in PAGES_KEY:
            return 'href="#page-%s" data-page="%s"' % (PAGES_KEY[base], PAGES_KEY[base])
        if base.endswith("appendix.html"):
            # ../pages/appendix.html 相对 html教材/index.html 解析为仓库根 pages/appendix.html
            suffix = ("#" + h.split("#", 1)[1]) if "#" in h else ""
            return 'href="' + PAGES_ROOT + "pages/appendix.html" + suffix + '" target="_blank" rel="noopener"'
        if base.endswith(".html"):
            suffix = ("#" + h.split("#", 1)[1]) if "#" in h else ""
            return 'href="' + PAGES + urlquote(base) + suffix + '" target="_blank" rel="noopener"'
        return mm.group(0)

    body = re.sub(r'href="([^"]+)"', href_repl, body)

    if rewrite_assets:
        def src_repl(mm):
            val = mm.group(1)
            if "://" in val or val.startswith("data:"):
                return mm.group(0)
            if val.startswith("../"):
                val = val[3:]
            elif val.startswith("./"):
                val = val[2:]
            return 'src="' + ASSET_ROOT + urlquote(val) + '"'
        body = re.sub(r'src="([^"]+)"', src_repl, body)
    return body


def split_home_body():
    """返回 (持久顶栏, 门户正文)；顶栏在章节视图中保持不动。"""
    try:
        src = read(TEXTBOOK)
    except Exception:
        return "", "<section class='hero'><div class='wrap'><span class='kicker'>DIGITAL TEXTBOOK</span>" \
               "<h1>信息系统分析与设计（智能体实战版）</h1><p>《信息系统分析与设计》配套数字教材。</p></div></section>"
    body = clean_html(src)
    hm = re.search(r'<header class="topbar"[^>]*>[\s\S]*?</header>', body)
    header = hm.group(0) if hm else ""
    return header, body.replace(header, "", 1) if header else body


def fetch_remote(name):
    try:
        p = subprocess.run(
            ["curl", "-sS", "--ssl-no-revoke", "-m", "30", PAGES + urlquote(name)],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=45
        )
        return p.stdout or ""
    except Exception:
        return ""


def fetch_chapter(n):
    """优先本地章节；缺失章节从 Pages 拉取，保证九章都能在同一壳内阅读。"""
    local = os.path.join(os.path.dirname(TEXTBOOK), "ch%02d.html" % n)
    src = read(local) if os.path.exists(local) else fetch_remote("ch%02d.html" % n)
    body = clean_html(src)
    body = re.sub(r'<header class="topbar"[^>]*>[\s\S]*?</header>', "", body)
    return body


def build_chapters():
    out = {}
    for n in range(1, 10):
        out[str(n)] = fetch_chapter(n)
    return out


def build_pages():
    """把实验环境、项目包、实验体系三个专题页也内联进统一壳，消除外链 404。"""
    out = {}
    for fname, key in PAGES_KEY.items():
        body = clean_html(fetch_remote(fname))
        body = re.sub(r'<header class="topbar"[^>]*>[\s\S]*?</header>', "", body)
        out[key] = body
    return out


CHAPTER_TITLES = {
    1:"第1章 信息系统与智能体概述", 2:"第2章 信息系统规划与可行性分析",
    3:"第3章 系统需求分析", 4:"第4章 系统总体设计与智能体架构",
    5:"第5章 知识库设计与提示词工程", 6:"第6章 智能体记忆与多模态设计",
    7:"第7章 复杂工作流与多智能体系统", 8:"第8章 低代码应用开发与 AI 编程",
    9:"第9章 系统实施测试与项目管理"
}
CHAPTER_SECTIONS = {
    1:["智能体四能力","感知—决策—行动","平台选型"],
    2:["生命周期","立项说明书","可行性四维度"],
    3:["需求获取","功能/非功能","用例图","需求 ID","RTM"],
    4:["设计原则","组件图","时序图","MCP 契约"],
    5:["提示词组成","RAG 原理","知识库配置","上下文工程"],
    6:["记忆三工具","记忆 vs 知识","多模态能力"],
    7:["进阶节点","嵌套编排","多 Agent 协作"],
    8:["智能体 vs 低代码","事件绑定","AI 编程"],
    9:["四级评测","测试追踪矩阵","Capstone 收口"]
}


def plain(s):
    s = re.sub(r"<[^>]+>", " ", s or "")
    s = re.sub(r"[\U00010000-\U0010ffff]", "", htmlmod.unescape(s))
    return re.sub(r"\s+", " ", s).strip()


def build_knowledge_index():
    """从教材章节正文抽取标题/小节/术语，生成 AI 助学助手的离线检索索引。"""
    out = []
    chapter_dir = os.path.dirname(TEXTBOOK)
    for n in range(1, 10):
        path = os.path.join(chapter_dir, "ch%02d.html" % n)
        title = CHAPTER_TITLES[n]
        summary = "本章要点：" + "、".join(CHAPTER_SECTIONS[n][:3])
        sections, terms = [], []
        if os.path.exists(path):
            s = read(path)
            m = re.search(r"<h1[^>]*>(.*?)</h1>", s, re.S)
            if m and plain(m.group(1)):
                title = plain(m.group(1)).replace("　", " ")
            m = re.search(r'<p class="progress-txt"[^>]*>(.*?)</p>', s, re.S)
            if m and plain(m.group(1)):
                summary = plain(m.group(1))
            for h in re.findall(r"<h3[^>]*>(.*?)</h3>", s, re.S):
                t = plain(h)
                if t and t not in sections:
                    sections.append(t)
            for d, w in re.findall(r'<span class="term"[^>]*data-def="([^"]*)"[^>]*>(.*?)</span>', s, re.S):
                word, definition = plain(w), plain(d)
                if word and definition:
                    terms.append({"word": word, "def": definition})
        if not sections:
            sections = CHAPTER_SECTIONS[n][:]
        out.append({"no": n, "title": title, "summary": summary,
                    "sections": sections[:14], "terms": terms[:20],
                    "url": PAGES + "ch%02d.html" % n})
    return out


knowledge_index = build_knowledge_index()
INDEX_PATH = os.path.join(ROOT, "data", "knowledge-index.json")
if os.path.isdir(os.path.dirname(INDEX_PATH)):
    with io.open(INDEX_PATH, "w", encoding="utf-8") as f:
        f.write(json.dumps({"说明":"AI 助学助手离线索引；来源为课程教材九章标题、小节与术语表",
                            "生成日期":"2026-12-18", "章节":knowledge_index}, ensure_ascii=False, indent=2))
knowledge_script = "window.ISAD_KNOWLEDGE_INDEX = " + json.dumps(knowledge_index, ensure_ascii=False).replace("</", "<\\/") + ";"


topbar_html, real_body = split_home_body()
chapters = build_chapters()
chapter_script = "window.ISAD_CHAPTERS = " + json.dumps(chapters, ensure_ascii=False).replace("</", "<\\/") + ";"
pages = build_pages()
page_script = "window.ISAD_PAGES = " + json.dumps(pages, ensure_ascii=False).replace("</", "<\\/") + ";" \
              + "window.ISAD_PAGE_TITLES = " + json.dumps(PAGES_TITLE, ensure_ascii=False) + ";"
try:
    real_app_js = read(REAL_APP)
except Exception:
    real_app_js = ""

app_js = read(os.path.join(HERE, "classflow.js"))
cloud_js = read(os.path.join(HERE, "classflow-cloud.js"))
enhance_css = read(os.path.join(HERE, "classflow-enhance.css"))
classroom_css = read(os.path.join(HERE, "classflow-classroom.css"))
classroom_js = read(os.path.join(HERE, "classflow-classroom.js"))
live_js = read(os.path.join(HERE, "classflow-live.js"))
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
      <p class="cf-demo-tip">身份演示：学生 2503408007 / 王小予；教师 T0001 + 口令 isad-teacher-2026。云端数据由 localStorage 模拟，不访问生产云端。</p>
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

# 趣味化覆盖层：在原版教材骨架上叠加“学习伙伴”视觉语言，不改任何脚本逻辑
FUN_CSS = r"""
/* ===== 二次元学习伙伴 · 趣味化覆盖层（最后加载，不碰任何脚本逻辑） ===== */
:root{
  --buddy-mint:#8FAFA6; --buddy-rose:#C9968F; --buddy-gold:#BFA570;
  --buddy-cream:#F8F3EA; --buddy-ink:#4A4B47; --buddy-line:#DED7CB;
}
body{font-size:18px!important;line-height:1.9}
.topbar{padding:14px 0!important}
.topbar .brand{font-size:18px!important}
.topbar .brand small{font-size:14px!important}
.topbar nav a{font-size:15.5px!important;margin-left:20px!important}

/* Hero：点阵背景 + 原创学习精灵，和原版深青横幅明显区分 */
.hero{padding:54px 0 48px!important;overflow:hidden!important}
.hero .wrap{max-width:var(--maxw);min-height:230px}
.hero::before{content:"";display:block!important;position:absolute;inset:0!important;
  background-image:radial-gradient(rgba(110,135,142,.22) 1.6px,transparent 1.6px);
  background-size:26px 26px;opacity:.55;
  -webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 38%,#000 100%);
  mask-image:linear-gradient(90deg,transparent 0%,#000 38%,#000 100%)}
.hero::after{content:"✦";display:block!important;position:absolute;right:6%;top:26px;
  font-size:38px;color:rgba(191,165,112,.62);animation:buddyBlink 3.2s ease-in-out infinite}
.hero h1{font-size:42px!important;line-height:1.35;letter-spacing:.5px}
.hero p{font-size:18px!important;line-height:1.95;max-width:900px!important}
.kicker{font-size:14.5px!important;padding:6px 16px!important}

/* 教材小猫：奶油白身体 + 薄荷围巾 + 豆沙耳，莫兰迪低饱和配色，点它会说话 */
.study-buddy{position:absolute;right:2%;bottom:-4px;width:186px;height:186px;border:0;background:transparent;
  padding:0;cursor:pointer;z-index:3;transition:transform .2s}
.study-buddy:hover{transform:scale(1.05)}
.study-buddy:active{transform:scale(.98)}
.study-buddy:focus-visible{outline:3px solid var(--buddy-rose);outline-offset:4px;border-radius:22px}
.study-buddy svg{width:100%;height:100%;display:block;filter:drop-shadow(0 10px 16px rgba(74,70,62,.16));
  animation:catFloat 4.6s ease-in-out infinite;transform-origin:50% 92%}
.cat-tail{transform-box:fill-box;transform-origin:12% 78%;animation:catTail 2.8s ease-in-out infinite}
.cat-head{transform-box:fill-box;transform-origin:50% 92%;animation:catNod 4s ease-in-out infinite}
.cat-eyes{transform-box:fill-box;transform-origin:50% 50%;animation:catBlink 4.4s ease-in-out infinite}
.cat-paw{transform-box:fill-box;transform-origin:60% 92%;animation:catPaw 2.2s ease-in-out infinite}
.cat-ear-r{transform-box:fill-box;transform-origin:50% 100%;animation:catEar 5.4s ease-in-out infinite}
.buddy-spark{animation:buddyBlink 2.6s ease-in-out infinite;transform-origin:center}
.buddy-spark.s2{animation-delay:.8s}
.buddy-spark.s3{animation-delay:1.6s}
@keyframes catFloat{0%,100%{transform:translateY(0) rotate(-.8deg)}50%{transform:translateY(-8px) rotate(.8deg)}}
@keyframes catTail{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(8deg)}}
@keyframes catNod{0%,100%{transform:rotate(0)}50%{transform:rotate(1.6deg)}}
@keyframes catBlink{0%,90%,100%{transform:scaleY(1)}94%{transform:scaleY(.08)}}
@keyframes catPaw{0%,100%{transform:rotate(-5deg)}50%{transform:rotate(11deg)}}
@keyframes catEar{0%,86%,100%{transform:rotate(0)}91%{transform:rotate(-7deg)}}
@keyframes buddyBlink{0%,100%{opacity:.45;transform:scale(.86)}50%{opacity:1;transform:scale(1.12)}}
.cat-bubble{position:absolute;bottom:170px;right:20%;width:252px;box-sizing:border-box;white-space:pre-line;
  padding:11px 15px;border-radius:16px;border:1px solid rgba(201,150,143,.55);
  background:#FCFAF7;color:var(--buddy-ink);font-size:14.5px;font-weight:700;line-height:1.65;
  text-align:left;letter-spacing:.2px;box-shadow:0 12px 28px rgba(74,70,62,.18);
  opacity:0;transform:translateY(8px) scale(.94);transform-origin:100% 100%;pointer-events:none;
  transition:opacity .2s ease,transform .22s cubic-bezier(.34,1.56,.64,1)}
.cat-bubble::after{content:"";position:absolute;right:30px;bottom:-7px;width:12px;height:12px;
  background:#FCFAF7;border-right:1px solid rgba(201,150,143,.55);border-bottom:1px solid rgba(201,150,143,.55);
  transform:rotate(45deg);border-radius:0 0 3px 0}
.cat-bubble.show{opacity:1;transform:translateY(0) scale(1)}
@media (prefers-reduced-motion:reduce){
  .study-buddy svg,.cat-tail,.cat-head,.cat-eyes,.cat-paw,.cat-ear-r,.buddy-spark{animation:none!important}
}

/* 任务路径：把“导学—内容—练习—实验”做成可扫读的学习闯关条 */
.quest-strip{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:18px 0 4px}
.quest-strip .qstep{display:inline-flex;align-items:center;gap:8px;background:rgba(143,175,166,.16);
  border:1px solid rgba(143,175,166,.42);border-radius:999px;padding:8px 15px;
  font-size:15px;font-weight:600;color:#5A7578;transition:transform .18s,background .18s}
.quest-strip .qstep:hover{transform:translateY(-2px);background:rgba(143,175,166,.26)}
.quest-strip .qstep b{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;
  border-radius:50%;background:var(--buddy-mint);color:#fff;font-size:13px}
.quest-strip .qarrow{color:var(--buddy-gold);font-size:17px;opacity:.75}

/* 学习伙伴贴士卡：可点“换一句”，也可点右上角精灵 */
.daily-tip{display:flex;align-items:center;gap:16px;margin:14px 0 18px;padding:14px 18px;
  background:linear-gradient(120deg,rgba(201,150,143,.12),rgba(191,165,112,.12));
  border:1px solid rgba(201,150,143,.38);border-left:5px solid var(--buddy-rose);
  border-radius:16px;box-shadow:0 8px 20px rgba(80,76,68,.06)}
.daily-tip .dt-mark{width:44px;height:44px;flex:none;border-radius:14px;background:var(--buddy-cream);
  border:1px solid rgba(191,165,112,.45);display:flex;align-items:center;justify-content:center;
  color:var(--buddy-gold);font-size:22px}
.daily-tip .dt-body{flex:1;min-width:0}
.daily-tip .dt-label{font-size:13.5px;letter-spacing:1px;color:#8A6F4E;font-weight:700}
.daily-tip p{margin:3px 0 0;font-size:16px;line-height:1.7;color:var(--buddy-ink)}
.daily-tip button{flex:none;border:1px solid var(--buddy-rose);background:var(--card);color:#8A655F;
  border-radius:999px;padding:8px 16px;font-size:14px;font-weight:700;cursor:pointer;font-family:inherit;
  transition:transform .16s,background .16s}
.daily-tip button:hover{transform:translateY(-2px);background:#F7EEEB}
.daily-tip button:focus-visible{outline:3px solid var(--buddy-rose);outline-offset:2px}

/* 通用标题与正文再放大 */
.section-title{font-size:28px!important;margin:46px 0 18px!important;padding-left:16px!important;border-left-width:6px!important}
.section-title::before{font-size:.9em!important;margin-right:10px}
.note{font-size:16.5px!important;padding:16px 20px!important}
.progress-shell{height:20px!important}
.progress-txt{font-size:16px!important}

/* 知识图谱：莫兰迪重配色 + 图内文字放大，仍保留原 SVG 结构与跳转 */
.kg-wrap{max-width:1180px!important;background:var(--card)!important;border-color:var(--buddy-line)!important;
  border-radius:20px!important;padding:14px!important;box-shadow:0 10px 26px rgba(80,76,68,.06)!important}
.kg-wrap svg rect[fill="#EAF3F7"]{fill:#EEF3F1!important;stroke:#8FAFA6!important}
.kg-wrap svg rect[fill="#E7F4F0"]{fill:#E8F0EA!important;stroke:#7E9A80!important}
.kg-wrap svg rect[fill="#FFF6E5"]{fill:#F6EFDF!important;stroke:#BFA570!important}
.kg-wrap svg rect[fill="#F4F8FA"]{fill:#F6F3EC!important;stroke:#DED7CB!important}
.kg-wrap svg rect[fill="#FFFFFF"]{fill:#FCFAF7!important;stroke:#DED7CB!important}
.kg-wrap svg [fill="#0F6E8C"]{fill:#6E878E!important}
.kg-wrap svg [fill="#0B4A5E"]{fill:#4A4B47!important}
.kg-wrap svg [fill="#3FA796"]{fill:#7E9A80!important}
.kg-wrap svg [fill="#1F6B5C"]{fill:#5A7A5D!important}
.kg-wrap svg [stroke="#0F6E8C"]{stroke:#6E878E!important}
.kg-wrap svg [stroke="#3FA796"]{stroke:#7E9A80!important}
.kg-wrap svg [stroke="#E0A82E"]{stroke:#BFA570!important}
.kg-wrap svg marker path{fill:#6E878E!important}
.kg-wrap svg text[font-size="10.5"]{font-size:13px!important}
.kg-wrap svg text[font-size="11"]{font-size:13.5px!important}
.kg-wrap svg text[font-size="11.5"]{font-size:14px!important}
.kg-wrap svg text[font-size="12"]{font-size:14.5px!important}
.kg-wrap svg text[font-size="13"]{font-size:15px!important}
.kg-wrap svg text[font-size="14"]{font-size:17px!important}
.kg-wrap svg g[font-size="13"]{font-size:15px!important}
.kg-wrap svg g[font-size="11.5"]{font-size:14px!important}
.kg-wrap svg g[font-size="11"]{font-size:13.5px!important}

/* 九章卡片：每章一枚薄荷/豆沙/燕麦徽章，hover 轻微倾斜但不吵 */
.grid9{gap:18px}
.ch-card{--chip:var(--buddy-mint);padding:22px 22px 24px!important;border-radius:22px!important;
  background:linear-gradient(160deg,#FCFAF7,#F5F1EA)!important}
.ch-card:nth-child(3n+2){--chip:var(--buddy-rose)}
.ch-card:nth-child(3n){--chip:var(--buddy-gold)}
.ch-card::before{background:linear-gradient(90deg,var(--chip),#E4DCCD)!important;transform:scaleX(1)!important;opacity:.9}
.ch-card:hover{transform:translateY(-6px) rotate(-.5deg)!important;border-color:var(--chip)!important}
.ch-card .no{font-size:15px!important;color:var(--chip)!important}
.ch-card h3{font-size:20px!important;margin:10px 0 12px!important;line-height:1.5}
.ch-card p{font-size:16px!important;line-height:1.75;color:#6C6A63!important}
.ch-card.ready::after{font-size:12.5px!important;padding:4px 10px!important;
  background:linear-gradient(135deg,var(--chip),#A7BDB7)!important}
.feature-list{gap:16px}
.feature{font-size:17px!important;padding:20px 22px!important;border-radius:18px!important;line-height:1.85}
.feature b{font-size:18px!important;line-height:1.6}

/* ClassFlow 工具层字号同步放大 */
.cf-dock{font-size:16px}
.cf-toggle{font-size:16px!important;padding:12px 19px!important}
.cf-tools{font-size:15px!important}
.cf-tool{font-size:15px!important}
.cf-modal-title{font-size:20px!important}
.cf-modal-body{font-size:16px!important}
.cf-field>span{font-size:16px!important}
.cf-btn{font-size:15px!important;padding:10px 17px!important}
.cf-toast{font-size:15px!important}
.cf-demo-panel{font-size:15px!important}
.cf-demo-btns button{font-size:14px!important}

@media (max-width:1000px){
  .study-buddy{width:150px;height:145px;right:0;bottom:-4px;opacity:.95}
  .cat-bubble{bottom:96px;right:0;width:208px;font-size:13px;padding:9px 12px}
  .hero h1{font-size:34px!important}
}
@media (max-width:760px){
  .hero .wrap{min-height:0}
  .study-buddy{display:none}
  .hero::after{right:14px;top:14px;font-size:26px}
  .hero h1{font-size:29px!important}
  .section-title{font-size:23px!important}
  .daily-tip{align-items:flex-start}
  .daily-tip .dt-mark{display:none}
}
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
    try{['cf_mock_db_v1','isad_classflow_live_identity_v1','isad_classflow_roster_v1','isad_classroom_v12','isad_classroom_v13','isad_classroom_v14','isad_classroom_shared_v16','isad_classroom_migrated_v17','isad_classflow_dm_color_v1'].forEach(function(k){localStorage.removeItem(k);sessionStorage.removeItem(k);});
      [localStorage,sessionStorage].forEach(function(s){for(var i=s.length-1;i>=0;i--){var k=s.key(i);if(k&&k.indexOf('isad_classroom_local_v16')===0)s.removeItem(k);}});
    }catch(e){}
    if(window.ISADClassroom&&window.ISADClassroom.resetDemo){window.ISADClassroom.resetDemo();}else{location.reload();}
  };
})();
var ROSTER_SAMPLE="序号,学号,姓名,专业\n1,2503408001,张三,信息资源管理\n2,2503408002,李四,\n3,2503408001,王五,图书馆学\n4,abc,赵六,档案学\n5,2503408005,孙七,数据科学\n6,2503408006,钱八,信息资源管理";
"""

FUN_JS = r"""
(function(){
  var tips = [
    "把「需求 ID」当成通关钥匙：从第 3 章一路串到第 9 章，测试用例就有据可依。",
    "看知识图谱时先抓住一条主线：规划 → 需求 → 设计 → 实施，九章就不散了。",
    "术语浮窗不是装饰：悬停读懂一个概念，再回到上下文，记忆会更牢。",
    "实验别只交结果：失败记录、版本变化和现场追问，才是抗 AI 代做的证据。",
    "三套项目包任选一套贯穿全学期，前章交接物就是后章输入。",
    "每天只推进 1 张章卡，17 周也能把整本教材稳稳走完。"
  ];

  var BUDDY_SVG = '<button type="button" class="study-buddy" id="studyBuddy" aria-label="教材小猫：点我打个招呼" title="点我，小猫会跟你说话">' +
    '<svg viewBox="0 0 200 190" aria-hidden="true">' +
    '<ellipse cx="100" cy="172" rx="48" ry="8" fill="rgba(74,75,71,.12)"/>' +
    /* 尾巴在身体后面，轻轻摆动 */
    '<g class="cat-tail">' +
      '<path d="M132 142 C166 146 176 118 160 98 C152 88 137 92 140 104 C142 112 152 112 156 120" ' +
        'fill="none" stroke="#DED7CB" stroke-width="15" stroke-linecap="round"/>' +
      '<path d="M132 142 C166 146 176 118 160 98 C152 88 137 92 140 104 C142 112 152 112 156 120" ' +
        'fill="none" stroke="#FAF4EA" stroke-width="11" stroke-linecap="round"/>' +
    '</g>' +
    /* 身体 */
    '<ellipse cx="100" cy="132" rx="42" ry="34" fill="#FBF7F0" stroke="#DED7CB" stroke-width="2"/>' +
    '<ellipse cx="100" cy="150" rx="22" ry="12" fill="#F4EDE2" opacity=".85"/>' +
    /* 前爪 */
    '<ellipse cx="86" cy="161" rx="11" ry="8" fill="#FCF8F2" stroke="#DED7CB" stroke-width="2"/>' +
    '<ellipse cx="114" cy="161" rx="11" ry="8" fill="#FCF8F2" stroke="#DED7CB" stroke-width="2"/>' +
    /* 围巾与铃铛 */
    '<path d="M62 112 Q100 132 138 112 L136 126 Q100 146 64 126 Z" fill="#A9C3BB" stroke="#8FAFA6" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M124 132 L132 152 L121 150 Z" fill="#8FAFA6" stroke="#7E9C95" stroke-width="1.5" stroke-linejoin="round"/>' +
    '<circle cx="100" cy="137" r="7.5" fill="#BFA570" stroke="#A98F58" stroke-width="1.8"/>' +
    '<path d="M94 137 H106" stroke="#8A7444" stroke-width="1.8" stroke-linecap="round"/>' +
    /* 脑袋（带耳朵），轻轻点头 */
    '<g class="cat-head">' +
      '<path d="M64 52 L56 18 L88 36 Z" fill="#FBF7F0" stroke="#D6C7B4" stroke-width="2.2" stroke-linejoin="round"/>' +
      '<path d="M136 52 L144 18 L112 36 Z" fill="#FBF7F0" stroke="#D6C7B4" stroke-width="2.2" stroke-linejoin="round"/>' +
      '<path d="M68 46 L64 27 L82 38 Z" fill="#E8C6BE"/>' +
      '<g class="cat-ear-r"><path d="M132 46 L136 27 L118 38 Z" fill="#E8C6BE"/></g>' +
      '<circle cx="100" cy="80" r="40" fill="#FCF8F2" stroke="#DED7CB" stroke-width="2"/>' +
      /* 额头小星星 */
      '<path d="M100 50 l2.6 5.4 5.4 2.6 -5.4 2.6 -2.6 5.4 -2.6 -5.4 -5.4 -2.6 5.4 -2.6 z" fill="#BFA570"/>' +
      /* 眼睛（会眨眼） */
      '<g class="cat-eyes">' +
        '<ellipse cx="84" cy="80" rx="6" ry="7.6" fill="#4A4B47"/>' +
        '<circle cx="86" cy="77" r="2.1" fill="#FFFFFF" opacity=".9"/>' +
        '<ellipse cx="116" cy="80" rx="6" ry="7.6" fill="#4A4B47"/>' +
        '<circle cx="118" cy="77" r="2.1" fill="#FFFFFF" opacity=".9"/>' +
      '</g>' +
      /* 腮红 */
      '<ellipse cx="71" cy="92" rx="8" ry="4.4" fill="#C9968F" opacity=".38"/>' +
      '<ellipse cx="129" cy="92" rx="8" ry="4.4" fill="#C9968F" opacity=".38"/>' +
      /* 鼻子与嘴巴 */
      '<path d="M96 88 Q100 86 104 88 Q102 93 100 93 Q98 93 96 88 Z" fill="#C9968F"/>' +
      '<path d="M100 93 Q100 98 94 98 M100 93 Q100 98 106 98" fill="none" stroke="#8A6F4E" stroke-width="2" stroke-linecap="round"/>' +
      /* 胡须 */
      '<path d="M58 82 L38 78 M58 90 L37 92 M142 82 L162 78 M142 90 L163 92" fill="none" stroke="#C9BFB0" stroke-width="2" stroke-linecap="round"/>' +
    '</g>' +
    /* 打招呼的小爪子 */
    '<g class="cat-paw">' +
      '<ellipse cx="139" cy="138" rx="9.5" ry="12" fill="#FCF8F2" stroke="#DED7CB" stroke-width="2"/>' +
      '<path d="M135 132 l1.5 4 M139 130 l0 4.5 M143 132 l-1.5 4" stroke="#D6C7B4" stroke-width="1.6" stroke-linecap="round"/>' +
    '</g>' +
    /* 浮动的星星 */
    '<g class="buddy-spark"><path d="M30 52 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" fill="#BFA570"/></g>' +
    '<g class="buddy-spark s2"><path d="M172 62 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5 z" fill="#8FAFA6"/></g>' +
    '<g class="buddy-spark s3"><circle cx="160" cy="30" r="3" fill="#C9968F"/></g>' +
    '</svg>' +
    '<span class="cat-bubble" id="catBubble" aria-hidden="true"></span>' +
    '</button>';

  var catLines = [
    "你好呀，我是教材小猫，喵～\n(ฅ´ω`ฅ)",
    "加油加油！你可以的，喵！\n(๑•̀ㅂ•́)و✧",
    "好好学习，天天向上，喵～\n(=^･ω･^=)",
    "今天也要元气满满哦，喵\n✧*｡٩(ˊᗜˋ*)و✧*｡",
    "别怕难，一步一步来，喵\n( ´･･)ﾉ(._.`)",
    "看书累了就伸个懒腰，喵～\n(ฅ•ω•ฅ)"
  ];
  var catIdx = -1, catTimer = null;
  function catSay(){
    var b = document.getElementById('catBubble');
    if(!b) return "";
    catIdx = (catIdx + 1) % catLines.length;
    b.textContent = catLines[catIdx];
    b.className = 'cat-bubble show';
    if(catTimer) clearTimeout(catTimer);
    if(typeof setTimeout === 'function'){
      catTimer = setTimeout(function(){ b.className = 'cat-bubble'; }, 4400);
    }
    return catLines[catIdx];
  }

  var QUEST_HTML = '<div class="quest-strip" id="questStrip">' +
    '<span class="qstep"><b>1</b>导学 · 案例导入</span><span class="qarrow">›</span>' +
    '<span class="qstep"><b>2</b>内容 · 方法推导</span><span class="qarrow">›</span>' +
    '<span class="qstep"><b>3</b>练习 · 即时巩固</span><span class="qarrow">›</span>' +
    '<span class="qstep"><b>4</b>实验 · 证据留痕</span>' +
    '</div>';

  var TIP_HTML = '<section class="daily-tip" id="dailyTip">' +
    '<div class="dt-mark">✦</div>' +
    '<div class="dt-body"><div class="dt-label">学习伙伴悄悄说</div><p id="dtText">' + tips[0] + '</p></div>' +
    '<button type="button" id="dtNext">换一句</button>' +
    '</section>';

  function init(){
    var hero = document.querySelector('.hero .wrap');
    if(hero && !document.getElementById('studyBuddy')) hero.insertAdjacentHTML('beforeend', BUDDY_SVG);

    var firstNote = document.querySelector('main > .note');
    if(firstNote && !document.getElementById('questStrip')){
      firstNote.insertAdjacentHTML('beforebegin', QUEST_HTML + TIP_HTML);
    }

    var svg = document.querySelector('main svg[role="img"]');
    if(svg && svg.parentElement) svg.parentElement.classList.add('kg-wrap');

    var idx = 0;
    function nextTip(){
      var el = document.getElementById('dtText');
      if(!el) return;
      idx = (idx + 1) % tips.length;
      el.textContent = tips[idx];
    }
    window.ISADFun = { nextTip: nextTip, tips: tips, catSay: catSay, catLines: catLines };

    var btn = document.getElementById('dtNext');
    if(btn) btn.addEventListener('click', nextTip);
    var buddy = document.getElementById('studyBuddy');
    if(buddy) buddy.addEventListener('click', function(){
      catSay();
      nextTip();
    });
  }

  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
"""

# 教材壳：章节在同一页面内切换，顶栏 / 悬浮 AI / 快捷入口全程保留
CHAPTER_CSS = r"""
/* ===== 教材统一阅读壳 ===== */
.isd-chapter-view{background:linear-gradient(135deg,var(--bg-1),var(--bg-2));min-height:80vh;padding:20px 0 56px}
.isd-chapter-view[hidden]{display:none!important}
.isd-chapter-head{max-width:var(--maxw);margin:0 auto 16px;padding:14px 18px;display:flex;align-items:center;gap:14px;
  flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:16px;
  box-shadow:0 8px 20px rgba(80,76,68,.07);font-size:15px}
.isd-chapter-head button{border:1px solid var(--teal);background:var(--card);color:#5A7578;border-radius:999px;
  padding:8px 16px;font:inherit;font-size:14px;font-weight:700;cursor:pointer}
.isd-chapter-head button:hover{background:var(--light)}
.isd-chapter-head b{flex:1;font-size:18px;color:var(--dark)}
.isd-chapter-head em{font-style:normal;color:#7A6738;background:rgba(191,165,112,.14);
  border-radius:999px;padding:5px 12px;font-size:13px}
#isdChapterBody{max-width:var(--maxw);margin:0 auto}
#isdChapterBody .doc{display:grid;grid-template-columns:230px 1fr;gap:20px;align-items:start}
#isdChapterBody .side{background:var(--card)!important;border-color:var(--line)!important;border-radius:18px!important;
  top:122px;height:auto;max-height:calc(100vh - 150px);overflow:auto;padding:12px 10px!important}
#isdChapterBody .content{background:var(--card)!important;border:1px solid var(--line)!important;
  border-radius:20px!important;padding:26px 30px 40px!important;box-shadow:0 10px 26px rgba(80,76,68,.06)!important}
#isdChapterBody h1{font-size:30px!important;color:var(--dark)!important;line-height:1.45}
#isdChapterBody h2,#isdChapterBody h3{color:var(--dark)!important;font-size:21px!important;line-height:1.55}
#isdChapterBody p,#isdChapterBody li{font-size:17px!important;line-height:1.95}
#isdChapterBody .casebox,#isdChapterBody .readbox,#isdChapterBody .goal{background:var(--light)!important;
  border-color:var(--line)!important;border-radius:14px!important}
@media (max-width:900px){
  #isdChapterBody .doc{grid-template-columns:1fr}
  #isdChapterBody .side{position:static;max-height:none}
  #isdChapterBody .content{padding:20px 18px 30px!important}
}

/* ===== v1.8.1 教材章节配色统一：莫兰迪低饱和 + 知识点高对比 ===== */
#isdChapterBody{color:#333B3C}
#isdChapterBody .content{background:linear-gradient(180deg,#FCFBF8,#FAF7F2)!important}
#isdChapterBody p,#isdChapterBody li,#isdChapterBody td,#isdChapterBody blockquote{color:#333B3C!important}
#isdChapterBody h1{color:#22383D!important;font-size:32px!important;line-height:1.45;
  padding-bottom:14px!important;border-bottom:2px solid rgba(110,135,142,.28)!important}
#isdChapterBody h2{color:#23474E!important;font-size:22px!important}
#isdChapterBody h3{color:#24383C!important;font-size:20px!important}
#isdChapterBody h4{color:#2B555C!important;font-size:17.5px!important}
/* 关键术语/重点加粗：统一成深青色并加重，避免紫、土黄、浅灰混用 */
#isdChapterBody p b,#isdChapterBody p strong,#isdChapterBody li b,#isdChapterBody li strong,
#isdChapterBody td b,#isdChapterBody td strong,#isdChapterBody .card b,#isdChapterBody .callout b,
#isdChapterBody .goal b,#isdChapterBody .casebox b,#isdChapterBody .readbox b,#isdChapterBody .lit-note b{
  color:#1B4A54!important;font-weight:800}
#isdChapterBody p a,#isdChapterBody li a,#isdChapterBody td a{color:#25606C!important;
  text-decoration:underline!important;text-decoration-color:rgba(94,124,130,.45);text-underline-offset:3px}
/* 三个“课程导学 / 课程内容 / 练习思考”大条：由高饱和蓝橙绿改为低饱和浅底 + 深字 */
#isdChapterBody h2.part,#isdChapterBody h2.part.p1{background:linear-gradient(90deg,#E5EEEC,#F2EFE7)!important;
  color:#1B454E!important;border-left:8px solid #5E7C82!important;border-radius:14px!important;
  padding:12px 20px!important;font-size:22px!important;letter-spacing:1px;box-shadow:0 6px 16px rgba(74,70,62,.06)!important}
#isdChapterBody h2.part.p2{background:linear-gradient(90deg,#F5E7E2,#F8F1E6)!important;
  color:#6E3F37!important;border-left-color:#B98079!important}
#isdChapterBody h2.part.p3{background:linear-gradient(90deg,#E7F0E6,#F1F4EB)!important;
  color:#315539!important;border-left-color:#7E9A80!important}
#isdChapterBody h3.sec-h{color:#1F3B40!important;border-left:5px solid #B98079!important;padding-left:12px!important}
/* 章节小标签与模块徽章：统一低饱和色系，取消紫/亮蓝/纯白冲击 */
#isdChapterBody .tagx{background:#4F6E76!important;color:#fff!important;border-radius:999px!important;padding:3px 12px!important;font-weight:700}
#isdChapterBody .f-tag{background:#B98079!important;color:#fff!important;border-radius:999px!important;padding:3px 11px!important}
#isdChapterBody .m-tag{background:#9C7B52!important;color:#fff!important;border-radius:999px!important;padding:3px 11px!important}
#isdChapterBody .tag{background:#E7EFED!important;color:#2A5058!important;border:1px solid rgba(94,124,130,.35)!important;border-radius:999px!important}
#isdChapterBody .mod{border-radius:999px!important;padding:2px 11px!important;font-weight:700;border:1px solid transparent}
#isdChapterBody .mod.mod-kb{background:#E7F0E6!important;color:#315539!important;border-color:rgba(126,154,128,.5)!important}
#isdChapterBody .mod.mod-theory{background:#F4EBD9!important;color:#6B5327!important;border-color:rgba(191,165,112,.6)!important}
#isdChapterBody .mod.mod-ideo{background:#F6E7E3!important;color:#74423B!important;border-color:rgba(201,150,143,.55)!important}
#isdChapterBody .mod.mod-lead{background:#E7EFED!important;color:#2A5058!important;border-color:rgba(110,135,142,.45)!important}
/* 侧栏目录：柔和浅底 + 深字高亮，当前小节清晰可辨 */
#isdChapterBody .side{padding:14px 12px!important}
#isdChapterBody .side h4{color:#35555C!important;font-size:13.5px!important;letter-spacing:1px;
  border-bottom:1px dashed rgba(110,135,142,.32);padding-bottom:8px!important}
#isdChapterBody .side a{color:#3B4746!important;font-size:14.5px!important;border-radius:10px!important;
  padding:8px 11px!important;transition:background .15s,color .15s;background:transparent!important;
  border:1px solid transparent!important;margin-bottom:2px}
#isdChapterBody .side a:hover{background:rgba(110,135,142,.10)!important;color:#1B454E!important}
#isdChapterBody .side a.cur{background:rgba(110,135,142,.18)!important;color:#143C44!important;
  font-weight:800!important;box-shadow:inset 3px 0 0 #5E7C82}
#isdChapterBody .side .navpart{display:block;margin:12px 0 4px!important;padding:6px 11px!important;
  border-radius:9px!important;font-size:13.5px!important;font-weight:800;letter-spacing:.6px;
  background:#E5EEEC!important;color:#1F4A53!important;border-left:4px solid #5E7C82}
#isdChapterBody .side .navpart.p1{background:#E5EEEC!important;color:#1F4A53!important;border-left-color:#5E7C82}
#isdChapterBody .side .navpart.p2{background:#F5E7E2!important;color:#6E3F37!important;border-left-color:#B98079}
#isdChapterBody .side .navpart.p3{background:#E7F0E6!important;color:#315539!important;border-left-color:#7E9A80}
/* 三类知识框：导学/案例/拓展用不同浅色区分，帮助扫读层级 */
#isdChapterBody .goal{background:linear-gradient(180deg,#ECF3F0,#F7FAF7)!important;
  border:1px solid rgba(126,154,128,.4)!important;border-left:5px solid #7E9A80!important;border-radius:14px!important}
#isdChapterBody .casebox{background:linear-gradient(180deg,#F8F1E3,#FCF8EF)!important;
  border:1px solid rgba(191,165,112,.48)!important;border-left:5px solid #BFA570!important;border-radius:14px!important}
#isdChapterBody .readbox{background:linear-gradient(180deg,#F8EEEB,#FCF6F3)!important;
  border:1px solid rgba(201,150,143,.45)!important;border-left:5px solid #C9968F!important;border-radius:14px!important}
#isdChapterBody .callout{background:#F4F6F3!important;border:1px solid rgba(110,135,142,.26)!important;
  border-left:5px solid #6E878E!important;border-radius:12px!important}
#isdChapterBody .callout.tip{background:#ECF3EC!important;border-left-color:#7E9A80!important}
#isdChapterBody .callout.warn{background:#F8F0E4!important;border-left-color:#BFA570!important}
#isdChapterBody .callout.quote{background:#F2F5F4!important;border-left-color:#8B9EA1!important}
#isdChapterBody .callout.src{background:#F5F3EE!important;border-left-color:#C9BEAA!important}
/* 辅助说明文字提亮到可读灰，不再用发虚的浅灰 */
#isdChapterBody .lit-meta,#isdChapterBody .cap,#isdChapterBody .cunit,#isdChapterBody .callout.src,
#isdChapterBody .progress-txt,#isdChapterBody small,#isdChapterBody figcaption{color:#59645F!important}
/* 表格：浅青灰表头 + 深字 + 斑马纹，长表格更好扫读 */
#isdChapterBody table{font-size:15px!important;border-collapse:separate!important;border-spacing:0;
  border-radius:12px;overflow:hidden;box-shadow:0 4px 14px rgba(74,70,62,.06)}
#isdChapterBody th{background:#E5EEEC!important;color:#173F47!important;font-weight:800!important;
  font-size:15px!important;border-bottom:2px solid rgba(94,124,130,.35)!important}
#isdChapterBody td{font-size:15px!important;background:#FCFBF8;border-bottom:1px solid rgba(224,218,208,.8)!important}
#isdChapterBody tr:nth-child(even) td{background:#F7F4EE}
/* 插图：统一圆角、细边框与轻阴影，和莫兰迪卡片融合 */
#isdChapterBody figure{margin:18px 0!important}
#isdChapterBody img{max-width:100%;height:auto;border-radius:12px;border:1px solid rgba(224,218,208,.9);
  box-shadow:0 6px 18px rgba(74,70,62,.10);background:#fff}
#isdChapterBody .wxfig{background:#F7F4EE!important;border:1px solid var(--line)!important;border-radius:14px!important;padding:12px!important}
"""

SHELL_JS = r"""
(function(){
  var chapters = window.ISAD_CHAPTERS || {};
  var pages = window.ISAD_PAGES || {};
  var pageTitles = window.ISAD_PAGE_TITLES || {};
  var idx = window.ISAD_KNOWLEDGE_INDEX || [];
  function el(id){ return document.getElementById(id); }
  function esc(s){ return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
  function titleOf(n){
    for(var i=0;i<idx.length;i++){ if(String(idx[i].no) === String(n)) return idx[i].title || ("第" + n + "章"); }
    return "第" + n + "章";
  }
  function fallback(n){
    var e = null;
    for(var i=0;i<idx.length;i++){ if(String(idx[i].no) === String(n)){ e = idx[i]; break; } }
    if(!e) return "<main class='content'><h1>第" + esc(n) + "章</h1><p>本章内容正在载入。</p></main>";
    var secs = (e.sections || []).map(function(s){ return "<li>" + esc(s) + "</li>"; }).join("");
    var terms = (e.terms || []).slice(0,8).map(function(t){ return "<li><b>" + esc(t.word) + "</b>：" + esc(t.def) + "</li>"; }).join("");
    return "<main class='content'><h1>" + esc(e.title) + "</h1><p>" + esc(e.summary) + "</p>" +
      "<h3>本节要点</h3><ul>" + secs + "</ul><h3>核心术语</h3><ul>" + terms + "</ul></main>";
  }
  function enter(bodyHtml, title, current, chapterNo){
    var home = el("isdHome"), view = el("isdChapterView"), body = el("isdChapterBody"), t = el("isdChapterTitle");
    if(!home || !view || !body) return;
    home.hidden = true; view.hidden = false;
    body.innerHTML = bodyHtml;
    if(t) t.textContent = title;
    if(window.ISADClassroom && window.ISADClassroom.onChapter) window.ISADClassroom.onChapter(chapterNo);
    if(window.scrollTo) { try { window.scrollTo(0,0); } catch(e2){} }
    window.ISADView.current = current;
  }
  function showChapter(n){
    n = String(n || "");
    enter(chapters[n] || fallback(n), titleOf(n), n, n);
  }
  function showPage(key){
    key = String(key || "");
    var bodyHtml = pages[key] || "<main class='content'><h1>" + esc(pageTitles[key] || "教材专题") +
      "</h1><p>该专题内容暂未载入，请返回门户。</p></main>";
    enter(bodyHtml, pageTitles[key] || "教材专题", "page:" + key, 0);
  }
  function showHome(){
    var home = el("isdHome"), view = el("isdChapterView");
    if(home) home.hidden = false;
    if(view) view.hidden = true;
    if(window.ISADClassroom && window.ISADClassroom.onChapter) window.ISADClassroom.onChapter(0);
    window.ISADView.current = 0;
  }
  function resolvePracticeHref(href){
    href = String(href || "");
    var ch = href.match(/ch(\d+)\.html/i);
    if(ch) return { chapter: String(parseInt(ch[1],10)) };
    var files = {"课程实验环境.html":"lab","project-packs.html":"packs","lab-redesign.html":"redesign"};
    for(var f in files){ if(href.indexOf(encodeURIComponent(f)) > -1 || href.indexOf(f) > -1) return { page: files[f] }; }
    return null;
  }
  function route(){
    var h = String((window.location && window.location.hash) || "");
    var m = h.match(/^#chapter-(\d+)/);
    if(m){ showChapter(m[1]); return; }
    var p = h.match(/^#page-([a-z]+)/);
    if(p){ showPage(p[1]); return; }
    showHome();
  }
  window.ISADView = { showChapter:showChapter, showPage:showPage, showHome:showHome, route:route, current:0 };
  document.addEventListener("click", function(e){
    var target = e && e.target;
    if(!target || !target.closest) return;
    var c = target.closest("[data-chapter]");
    if(c){ if(e.preventDefault) e.preventDefault(); showChapter(c.getAttribute("data-chapter")); return; }
    var pg = target.closest("[data-page]");
    if(pg){ if(e.preventDefault) e.preventDefault(); showPage(pg.getAttribute("data-page")); return; }
    var h = target.closest("[data-home]");
    if(h){ if(e.preventDefault) e.preventDefault(); showHome(); return; }
    /* 拦截 ClassFlow 悬浮条「练习入口」等旧相对路径链接，全部改为壳内切换 */
    var card = target.closest(".cf-practice-card, a[href*='.html']");
    if(card){
      var hit = resolvePracticeHref(card.getAttribute("href"));
      if(hit){
        if(e.preventDefault) e.preventDefault();
        if(hit.chapter) showChapter(hit.chapter); else showPage(hit.page);
      }
    }
  });
  window.addEventListener("hashchange", route);
  route();
})();
"""

CHAPTER_VIEW_HTML = r"""
<section class="isd-chapter-view" id="isdChapterView" hidden>
  <div class="isd-chapter-head">
    <button type="button" onclick="ISADView.showHome()">← 返回教材门户</button>
    <b id="isdChapterTitle">章节阅读</b>
    <em>AI 助学 · 快捷入口全程可用</em>
  </div>
  <div id="isdChapterBody"></div>
</section>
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
<div id="isdHome">%s</div>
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
<script>
%s
</script>
<script>
%s
</script>
</body>
</html>
""" % (base_css, enhance_css, DEMO_CSS, THEME_CSS, FUN_CSS, classroom_css, CHAPTER_CSS,
       topbar_html, real_body, CHAPTER_VIEW_HTML, DEMO_HTML,
       MOCK, real_app_js, cloud_js, app_js + "\n" + DEMO_JS + "\n" + FUN_JS,
       knowledge_script, chapter_script, page_script, classroom_js, SHELL_JS, live_js)

out = os.path.join(HERE, "ClassFlow-交互演示.html")
with io.open(out, "w", encoding="utf-8") as f:
    f.write(html)
print("生成:", out)
print("大小:", os.path.getsize(out), "bytes")
print("内联: 真实教材body", len(real_body), "| 真实app.js", len(real_app_js),
      "| classflow.js", len(app_js), "| classflow-cloud.js", len(cloud_js), "| style.css", len(base_css))

DUAL_HTML = u"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ClassFlow · 教师 / 学生双端同屏联调台</title>
<style>
*{box-sizing:border-box}
html,body{margin:0;height:100%;font-family:"PingFang SC","Microsoft YaHei",system-ui,sans-serif;background:#EDE9E1;color:#3F4A4E}
.top{height:auto;min-height:64px;padding:10px 18px;display:flex;align-items:center;gap:14px;flex-wrap:wrap;
  background:#F8F5EE;border-bottom:1px solid #DDD6C9}
.top h1{font-size:17px;margin:0;color:#3F5B60;letter-spacing:.5px}
.top .tip{font-size:12px;color:#7A756D;flex:1;min-width:320px;line-height:1.5}
.top select,.top button{border:1px solid rgba(110,135,142,.4);border-radius:9px;padding:7px 11px;
  font:inherit;font-size:13px;background:#fff;color:#3F5B60;cursor:pointer}
.top button.primary{background:#6E878E;color:#fff;border-color:#6E878E;font-weight:700}
.stage{display:grid;grid-template-columns:1fr 1fr;gap:10px;height:calc(100% - 64px);padding:10px}
.pane{display:flex;flex-direction:column;min-width:0;height:100%;border:1px solid #DDD6C9;
  border-radius:14px;overflow:hidden;background:#FCFAF7}
.pane-head{padding:8px 12px;background:rgba(143,175,166,.16);border-bottom:1px solid #E2DCD1;
  display:flex;align-items:center;justify-content:space-between;font-size:13px;font-weight:700;color:#3F5B60}
.pane-head small{font-weight:400;color:#7A756D;font-size:12px}
.pane iframe{flex:1;width:100%;border:0;background:#fff}
.pending-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 18px;background:#FBF1E2;
  border-bottom:1px solid #E3C99F;font-size:13px;color:#6A5427}
.pending-bar[hidden]{display:none!important}
.pending-bar b{color:#8B3A2C}
.pending-bar button{border:0;border-radius:8px;padding:6px 12px;font:inherit;font-size:12.5px;font-weight:800;cursor:pointer}
.pending-bar button.ok{background:#6E878E;color:#fff}
.pending-bar button.no{background:rgba(110,135,142,.16);color:#5A7578}
@media (max-width:960px){.stage{grid-template-columns:1fr;height:auto}.pane{height:78vh}}
</style>
</head>
<body>
<div class="top">
  <h1>CLASSFLOW · 双端同屏联调台</h1>
  <span class="tip">左教师端、右学生端共用班级码 <b>ISAD-2026</b> 与同一本地数据：签到（10 分钟窗口 / 可自设 / 动态密码 + 同位置核验）、签退（仅同位置、免密码）、上课、发题即时联动；教师端「我的班级」可直接查看出勤总览。弹幕支持 0.5×–3× 调速与 500 条并发，活跃度只计“同一内容达全班 15% 同学发送”的弹幕。一台设备只绑定一个学生账号：切换学生须先提交更换原因，由顶部审批条（教师同意）后生效。</span>
  <label style="font-size:13px;color:#5A7578">学生端身份：
    <select id="seatSelect" onchange="switchStudent()">
      <option value="2503408007">2503408007 · 王小予</option>
      <option value="2503408001">2503408001 · 张三</option>
      <option value="2503408002">2503408002 · 李四</option>
      <option value="2503408005">2503408005 · 孙七</option>
      <option value="2503408006">2503408006 · 钱八</option>
      <option value="2503408011">2503408011 · 周敏</option>
      <option value="2503408012">2503408012 · 吴桐</option>
    </select>
  </label>
  <button type="button" class="primary" onclick="resetBoth()">重置双端演示数据</button>
</div>
<div class="pending-bar" id="pendingBar" hidden></div>
<div class="stage">
  <div class="pane">
    <div class="pane-head"><span>教师端 · T0001 / 演示教师</span><small>活跃度、弹幕署名、发题、上课下课</small></div>
    <iframe id="fTeacher" allow="geolocation; clipboard-write" src="ClassFlow-交互演示.html?cfSeat=teacher"></iframe>
  </div>
  <div class="pane">
    <div class="pane-head"><span id="stuLabel">学生端 · 2503408007 / 王小予</span><small>签到、弹幕、举手、随堂作答</small></div>
    <iframe id="fStudent" allow="geolocation; clipboard-write" src="ClassFlow-交互演示.html?cfSeat=student&amp;cfSid=2503408007"></iframe>
  </div>
</div>
<script>
function studentUrl(sid){ return "ClassFlow-交互演示.html?cfSeat=student&cfSid=" + sid + "&_t=" + Date.now(); }
function escHtml(s){
  return String(s == null ? "" : s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
}
function readShared(){ try{ return JSON.parse(localStorage.getItem("isad_classroom_shared_v16") || "{}") || {}; }catch(e){ return {}; } }
function currentBinding(){
  var d = localStorage.getItem("isad_device_id_v20") || "";
  var sh = readShared();
  return d && sh.deviceBindings ? (sh.deviceBindings[d] || null) : null;
}
function teacherApi(){
  try{ return document.getElementById("fTeacher").contentWindow.ISADClassroom || null; }catch(e){ return null; }
}
function renderPendingBar(){
  var bar = document.getElementById("pendingBar");
  if(!bar) return;
  var reqs = (readShared().deviceRequests || []).filter(function(r){ return r && r.status === "pending"; });
  if(!reqs.length){ bar.hidden = true; bar.innerHTML = ""; return; }
  bar.hidden = false;
  bar.innerHTML = reqs.map(function(r){
    return '<span>设备更换申请：<b>' + escHtml(r.toName) + '（' + escHtml(r.toSid) + '）</b> 申请更换本设备绑定账号（原绑定 ' +
      escHtml(r.fromName) + '，' + escHtml(r.fromSid) + '）· 原因：' + escHtml(r.reason) + '</span>' +
      '<button type="button" class="ok" onclick="decideReq(\'' + escHtml(r.id) + '\',true)">教师同意</button>' +
      '<button type="button" class="no" onclick="decideReq(\'' + escHtml(r.id) + '\',false)">拒绝</button>';
  }).join("");
}
function decideReq(id, ok){
  var api = teacherApi();
  if(!api) return;
  var res = ok ? api.approveDeviceChange(id) : api.rejectDeviceChange(id);
  renderPendingBar();
  if(ok && res){
    setTimeout(function(){
      document.getElementById("fStudent").src = studentUrl(document.getElementById("seatSelect").value);
    }, 200);
  } else if(!ok && res){
    /* 拒绝后把下拉框恢复为原绑定账号，学生端保持原账号在线 */
    var b = currentBinding();
    if(b){ document.getElementById("seatSelect").value = b.sid; }
  }
}
function switchStudent(){
  var sel = document.getElementById("seatSelect");
  var sid = sel.value, name = sel.options[sel.selectedIndex].text.split("·")[1].trim();
  document.getElementById("stuLabel").textContent = "学生端 · " + sid + " / " + name;
  var bind = currentBinding();
  if(bind && String(bind.sid) !== String(sid)){
    /* 一台设备只能绑定一个学生账号：提交更换申请（写明原因），等顶部审批条由教师同意后才切换 */
    var api = teacherApi();
    var req = api && api.requestDeviceChangeFor(sid, name, "ISAD-2026", "双端联调台切换学生端账号");
    if(!req){ alert("更换申请提交失败：请确认该学生已在班级名单中"); sel.value = bind.sid; return; }
    renderPendingBar();
    return;
  }
  document.getElementById("fStudent").src = studentUrl(sid);
}
function clearSeatBuckets(storage){
  if(!storage) return;
  try{
    for(var i=storage.length-1;i>=0;i--){
      var k=storage.key(i);
      if(k && k.indexOf("isad_classroom_local_v16")===0) storage.removeItem(k);
    }
  }catch(e){}
}
function resetBoth(){
  try{
    ["isad_classroom_shared_v16","isad_classroom_v14","isad_classroom_local_v16",
     "isad_classroom_migrated_v17","isad_classflow_roster_v1","cf_mock_db_v1"].forEach(function(k){
      localStorage.removeItem(k); sessionStorage.removeItem(k);
    });
    clearSeatBuckets(sessionStorage); clearSeatBuckets(localStorage);
    var ft = document.getElementById("fTeacher"), fs = document.getElementById("fStudent");
    [ft, fs].forEach(function(f){
      try{ f.contentWindow.localStorage.removeItem("isad_classroom_shared_v16");
           clearSeatBuckets(f.contentWindow.sessionStorage); }catch(e){}
    });
  }catch(e){}
  var sid = document.getElementById("seatSelect").value;
  document.getElementById("fTeacher").src = "ClassFlow-交互演示.html?cfSeat=teacher&_t=" + Date.now();
  document.getElementById("fStudent").src = studentUrl(sid);
  renderPendingBar();
}
renderPendingBar();
setInterval(renderPendingBar, 1500);
</script>
</body>
</html>
"""
dual_out = os.path.join(HERE, "ClassFlow-双端联调台.html")
with io.open(dual_out, "w", encoding="utf-8") as f:
    f.write(DUAL_HTML)
print("生成:", dual_out)
print("大小:", os.path.getsize(dual_out), "bytes")
