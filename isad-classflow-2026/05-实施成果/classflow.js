/* ===========================================================
   ClassFlow · 《信息系统分析与设计》课堂悬浮条（改进版 v1.1）
   功能：名单导入 / 考勤状态标记 / 选课名单.json 生成 · 弹幕 · 练习入口
   依赖：无（原生 JS）；样式见 style.css 末尾 ClassFlow 段
   本次改进：A1 名单健壮性（validateRows/renderPreview/confirmImport）
             A2 同步可靠性（startLiveSync/stopLiveSync + cloud.poll）
             A3 教师身份（见 classflow-cloud.js 的哈希校验与 UI 安全边界说明）
   =========================================================== */
(function(){
  "use strict";

  var STORE_KEY  = "isad_classflow_roster_v1";
  var SESSION_KEY = "isad_classflow_prompted_v1";
  var ROSTER_URL = "../%E9%80%89%E8%AF%BE%E5%90%8D%E5%8D%95.json";
  var REPO_FILE = "选课名单.json";
  var XLSX_LIB = "../vendor/xlsx.full.min.js";
  var DB_NAME = "isad-classflow";
  var GH_API = "https://api.github.com/repos/DSDH-Python/ISAD";
  var GH_BRANCH = "main";
  var GH_TOKEN_KEY = "isad_classflow_github_token_v1";
  var STATUS = ["正常", "请假", "缺勤", "迟到", "早退", "其他"];
  var STATUS_CODE = {"正常":"normal", "请假":"leave", "缺勤":"absent", "迟到":"late", "早退":"early", "其他":"other"};
  var SEEDS = [
    "欢迎来到《信息系统分析与设计》课堂",
    "ClassFlow 弹幕已开启，请文明发言",
    "有疑问可以课后在课程仓库提 Issue",
    "第 1—9 章实验共用同一项目主线",
    "记得保存学习进度与练习证据"
  ];

  var state = {
    roster: {课程:"信息系统分析与设计", 更新时间:"", 学生:[]},
    modal: null,
    lastFocus: null,
    toastTimer: null,
    danmakuOn: false,
    danmakuTimer: null,
    dmColor: "#2F4F58",
    dmSpeed: 1,
    dmEmojis: ["👍","🎉","💡","📝","❓","✨","😊","🤔","🔥","✅","❤️","📌","👏","🌟","📚","🚀"],
    dmPalette: [
      {v:"#2F4F58",n:"雾蓝墨"},{v:"#5A4A63",n:"紫灰"},{v:"#7D4E49",n:"豆沙"},
      {v:"#3E6150",n:"松绿"},{v:"#8A5A2B",n:"赭石"},{v:"#2D3440",n:"深墨"}
    ],
    rosterView: {filter:"全部", keyword:""},
    xlsxPromise: null,
    githubToken: "",
    live: {dmStop:null, qStop:null, lastDm:0, lastQ:0, currentQ:0, dmList:[],
           seenDm:Object.create(null), seenQ:Object.create(null), degraded:false, visHandler:null}
  };

  var DM_SPEED_KEY = "isad_classflow_dm_speed_v1";
  try {
    var __dmSp = parseFloat(localStorage.getItem(DM_SPEED_KEY));
    if(__dmSp >= 0.5 && __dmSp <= 3) state.dmSpeed = Math.round(__dmSp * 10) / 10;
  } catch(e){}

  function cloud(){ return window.ClassFlowCloud || null; }

  /* ---------------- 通用工具 ---------------- */
  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function trim(v){ return String(v == null ? "" : v).trim(); }
  function byId(id){ return document.getElementById(id); }
  function baseHref(){
    try { return decodeURIComponent(location.pathname).indexOf("html教材") > -1 ? "" : "../html教材/"; }
    catch(e){ return ""; }
  }
  function isHomepage(){
    return /index\.html$/.test(location.pathname) && decodeURIComponentSafe(location.pathname).indexOf("html教材") > -1;
  }
  function decodeURIComponentSafe(s){
    try { return decodeURIComponent(s); } catch(e){ return s; }
  }
  function toast(msg, type){
    var t = byId("cfToast");
    if(!t){
      t = document.createElement("div");
      t.id = "cfToast";
      t.className = "cf-toast";
      t.setAttribute("role", "status");
      t.setAttribute("aria-live", "polite");
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.className = "cf-toast show" + (type ? " " + type : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function(){ t.className = "cf-toast"; }, 3200);
  }

  /* ---------------- 名单解析 ---------------- */
  function detectDelimiter(line){
    var s = String(line || "");
    var tabs = (s.match(/\t/g) || []).length;
    var commas = (s.match(/,/g) || []).length;
    var cn = (s.match(/，/g) || []).length;
    var semi = (s.match(/;/g) || []).length;
    var best = null, max = 0;
    if(tabs > max){ best = "\t"; max = tabs; }
    if(commas > max){ best = ","; max = commas; }
    if(cn > max){ best = "，"; max = cn; }
    if(semi > max){ best = ";"; max = semi; }
    return best;
  }
  function parseCsvLine(line){
    var out = [], cur = "", quoted = false;
    for(var i = 0; i < line.length; i++){
      var c = line.charAt(i);
      if(c === '"'){
        if(quoted && line.charAt(i + 1) === '"'){ cur += '"'; i++; }
        else quoted = !quoted;
      }else if(c === "," && !quoted){
        out.push(cur.trim()); cur = "";
      }else cur += c;
    }
    out.push(cur.trim());
    return out;
  }
  function splitLine(line, delim){
    if(delim === null) return line.trim().split(/\s{2,}/).map(trim);
    if(delim === ",") return parseCsvLine(line);
    return line.split(delim).map(trim);
  }
  function pick(o, keys){
    for(var i = 0; i < keys.length; i++){
      var v = o[keys[i]];
      if(v !== undefined && v !== null && v !== "") return v;
    }
    return "";
  }
  function normalizeData(data){
    var arr = Array.isArray(data) ? data : ((data && (data.学生 || data.students || data.data)) || []);
    if(!Array.isArray(arr)) return [];
    return arr.map(function(o){
      return {
        序号: pick(o, ["序号", "no", "NO", "index", "order"]),
        学号: pick(o, ["学号", "studentId", "student_id", "sid", "id", "ID"]),
        姓名: pick(o, ["姓名", "name", "Name"]),
        专业: pick(o, ["专业", "major", "Major", "院系"]),
        状态: pick(o, ["状态", "status", "statusText"]),
        备注: pick(o, ["备注", "note", "remark"])
      };
    });
  }
  function parseRosterText(text){
    var t = String(text || "").trim();
    if(!t) return {header:[], rows:[], hasHeader:false};
    if(t.charAt(0) === "[" || t.charAt(0) === "{"){
      var data;
      try { data = JSON.parse(t); }
      catch(e){ throw new Error("JSON 解析失败：" + e.message); }
      var arr = normalizeData(data);
      if(!arr.length) throw new Error("JSON 中没有读到学生记录");
      var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
      return {
        header: keys,
        rows: arr.map(function(s){ return keys.map(function(k){ return s[k] || ""; }); }),
        hasHeader: true,
        json: true
      };
    }
    var lines = t.split(/\r?\n/).filter(function(l){ return l.trim(); });
    var delim = detectDelimiter(lines[0]);
    var matrix = lines.map(function(l){ return splitLine(l, delim); });
    var width = 0;
    matrix.forEach(function(r){ if(r.length > width) width = r.length; });
    if(width > 12) width = 12;
    matrix.forEach(function(r){ while(r.length < width) r.push(""); });
    var hasHeader = matrix[0].some(function(c){
      return /学号|姓名|专业|序号|student|name|major|^id$|^no\.?$/i.test(trim(c));
    });
    var header = hasHeader ? matrix[0].slice(0, width) : [];
    if(!hasHeader){ for(var i = 0; i < width; i++) header.push("第" + (i + 1) + "列"); }
    var rows = hasHeader ? matrix.slice(1) : matrix;
    return {header:header, rows:rows, hasHeader:hasHeader, delimiter:delim};
  }
  function guessMapping(parsed){
    var g = {};
    var patterns = {
      学号: /学号|student\s*id|^id$|^sno$|^no\./i,
      姓名: /姓名|名字|^name$/i,
      专业: /专业|major|院系/i,
      状态: /状态|考勤|status/i,
      备注: /备注|说明|note|remark/i,
      序号: /序号|^no\.?$|编号|index|序/i
    };
    ["学号", "姓名", "专业", "状态", "备注", "序号"].forEach(function(k){
      for(var i = 0; i < parsed.header.length; i++){
        if(g[k] === undefined && patterns[k].test(trim(parsed.header[i]))) g[k] = i;
      }
    });
    if(!parsed.hasHeader){
      if(parsed.header.length >= 4){ g.序号 = 0; g.学号 = 1; g.姓名 = 2; g.专业 = 3; }
      else if(parsed.header.length === 3){ g.学号 = 0; g.姓名 = 1; g.专业 = 2; }
      else if(parsed.header.length === 2){ g.学号 = 0; g.姓名 = 1; }
    }
    return g;
  }

  /* ---- A1 名单健壮性：逐行校验（重复学号 / 学号格式 / 专业缺失） ---- */
  /* 纯函数，输入数据行与列映射，输出逐行诊断；供预览高亮与导入汇总共用，也供测试直接核验。 */
  var SID_RE = /^\d{8,12}$/;
  function validateRows(rows, mapping, hasHeader){
    var seen = Object.create(null);   /* 学号 -> 首次出现的源文件行号 */
    var issues = [];
    (rows || []).forEach(function(row, idx){
      var line = idx + 1 + (hasHeader ? 1 : 0);   /* 源文件行号：含表头则 +1 */
      var sid = mapping.学号 !== undefined ? trim(row[mapping.学号]) : "";
      var name = mapping.姓名 !== undefined ? trim(row[mapping.姓名]) : "";
      var major = mapping.专业 !== undefined ? trim(row[mapping.专业]) : "";
      var msgs = [];
      var skip = false;
      if(!sid && !name){ msgs.push({level:"error", text:"学号与姓名均为空，跳过"}); skip = true; }
      if(sid){
        if(!SID_RE.test(sid)){
          msgs.push({level:"error", text:"学号“" + sid + "”格式非法（须为 8–12 位数字），跳过"});
          skip = true;
        }
        if(seen[sid]){
          msgs.push({level:"error", text:"学号“" + sid + "”与第 " + seen[sid] + " 行重复，跳过"});
          skip = true;
        }else{
          seen[sid] = line;
        }
      }
      if(!skip && !major){ msgs.push({level:"warn", text:"专业为空，导入时填“未填写”"}); }
      issues.push({line:line, sid:sid, name:name, major:major, msgs:msgs, skip:skip});
    });
    return issues;
  }

  /* ---------------- 存取与 JSON ---------------- */
  function loadLocal(){
    try {
      var raw = localStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      return data && Array.isArray(data.学生) ? data : null;
    } catch(e){ return null; }
  }
  function saveLocal(){
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state.roster));
      return true;
    } catch(e){
      toast("本机存储不可用，状态可能无法保留", "warn");
      return false;
    }
  }
  function hasRoster(){ return state.roster.学生.length > 0; }
  function rosterJson(){
    return JSON.stringify({
      课程: state.roster.课程 || "信息系统分析与设计",
      更新时间: state.roster.更新时间 || "",
      学生: state.roster.学生.map(function(s){
        return {
          序号: Number(s.序号) || 0,
          学号: String(s.学号 || ""),
          姓名: String(s.姓名 || ""),
          专业: String(s.专业 || ""),
          状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
          备注: String(s.备注 || "")
        };
      })
    }, null, 2);
  }
  function downloadJson(text){
    try {
      var blob = new Blob([text], {type:"application/json;charset=utf-8"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "选课名单.json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function(){ URL.revokeObjectURL(url); }, 1500);
      return true;
    } catch(e){ return false; }
  }
  /* ---- 导出到仓库：绑定目录后可一键写入 ---- */
  function openDb(){
    return new Promise(function(resolve, reject){
      if(!window.indexedDB){ reject(new Error("浏览器不支持目录记忆")); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("settings"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error || new Error("数据库打开失败")); };
    });
  }
  function getRepoHandle(){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var req = db.transaction("settings", "readonly").objectStore("settings").get("repoDir");
        req.onsuccess = function(){ resolve(req.result || null); };
        req.onerror = function(){ reject(req.error); };
      });
    }).catch(function(){ return null; });
  }
  function setRepoHandle(handle){
    return openDb().then(function(db){
      return new Promise(function(resolve, reject){
        var tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put(handle, "repoDir");
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ reject(tx.error); };
      });
    }).catch(function(){ return false; });
  }
  function canWrite(handle){
    if(!handle || !handle.queryPermission) return Promise.resolve(false);
    return handle.queryPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function askWrite(handle){
    if(!handle || !handle.requestPermission) return Promise.resolve(false);
    return handle.requestPermission({mode:"readwrite"}).then(function(p){ return p === "granted"; }).catch(function(){ return false; });
  }
  function writeToDir(handle, text){
    return handle.getFileHandle(REPO_FILE, {create:true})
      .then(function(fh){ return fh.createWritable(); })
      .then(function(w){ return w.write(text).then(function(){ return w.close(); }); });
  }
  function updateRepoState(){
    var el = byId("cfRepoState");
    if(!el) return;
    if(!window.showDirectoryPicker){ el.textContent = "本地目录：当前浏览器不支持直接写入，可使用下载方式。"; return; }
    getRepoHandle().then(function(h){
      if(!h){ el.textContent = "本地目录：尚未绑定，点「写入本地目录」时选择 ISAD 仓库根目录。"; return; }
      canWrite(h).then(function(ok){
        el.textContent = ok ? "本地目录：已绑定，可一键写入 " + REPO_FILE + "。" : "本地目录：已绑定，写入时会请求重新授权。";
      });
    });
  }
  function saveToRepo(forcePick){
    var text = rosterJson();
    if(!hasRoster()){ openImport(); return; }
    if(!window.showDirectoryPicker){
      downloadJson(text);
      toast("当前浏览器不支持直接写入目录，已下载 " + REPO_FILE);
      return;
    }
    getRepoHandle().then(function(handle){
      if(forcePick || !handle) return null;
      return canWrite(handle).then(function(ok){
        if(ok) return handle;
        return askWrite(handle).then(function(ok2){ return ok2 ? handle : null; });
      });
    }).then(function(handle){
      if(handle) return handle;
      return window.showDirectoryPicker({id:"isad-repo", mode:"readwrite"}).then(function(picked){
        return setRepoHandle(picked).then(function(){ return picked; });
      });
    }).then(function(handle){
      if(!handle) return;
      return writeToDir(handle, text).then(function(){
        toast("已写入仓库目录：" + REPO_FILE);
        updateRepoState();
      });
    }).catch(function(e){
      if(e && e.name === "AbortError"){ toast("已取消导出", "warn"); return; }
      downloadJson(text);
      toast("直接写入失败，已改为下载 JSON", "warn");
    });
  }
  function loadXlsxLib(){
    if(window.XLSX) return Promise.resolve(window.XLSX);
    if(state.xlsxPromise) return state.xlsxPromise;
    state.xlsxPromise = new Promise(function(resolve, reject){
      var s = document.createElement("script");
      s.src = XLSX_LIB;
      s.onload = function(){ window.XLSX ? resolve(window.XLSX) : reject(new Error("解析库未就绪")); };
      s.onerror = function(){ state.xlsxPromise = null; reject(new Error("解析库加载失败")); };
      document.head.appendChild(s);
    });
    return state.xlsxPromise;
  }
  function loadFromRepo(silent){
    return fetch(ROSTER_URL + "?t=" + Date.now(), {cache:"no-store"})
      .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function(data){
        var arr = normalizeData(data);
        if(!arr.length) throw new Error("仓库名单为空");
        state.roster.学生 = arr.map(function(s, i){
          return {
            序号: s.序号 || (i + 1),
            学号: trim(s.学号),
            姓名: trim(s.姓名),
            专业: trim(s.专业),
            状态: STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常",
            备注: trim(s.备注)
          };
        });
        state.roster.更新时间 = (data && data.更新时间) || new Date().toLocaleString("zh-CN");
        saveLocal();
        refreshRosterRows();
        if(!silent) toast("已从仓库载入 " + arr.length + " 人");
        return arr.length;
      })
      .catch(function(e){
        if(!silent) toast("读取仓库名单失败：" + e.message, "warn");
        throw e;
      });
  }

  /* ---------------- 上传到线上仓库（GitHub Contents API） ---------------- */
  function toBase64(str){
    if(window.TextEncoder){
      var bytes = new TextEncoder().encode(str), bin = "";
      for(var i = 0; i < bytes.length; i += 0x8000){
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    }
    return btoa(unescape(encodeURIComponent(str)));
  }
  function ghHeaders(token){
    return {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json"
    };
  }
  function ghPath(){ return encodeURIComponent(REPO_FILE); }
  function getOnlineSha(token){
    return fetch(GH_API + "/contents/" + ghPath() + "?ref=" + GH_BRANCH, {headers:ghHeaders(token)})
      .then(function(r){
        if(r.status === 200) return r.json().then(function(j){ return j.sha || null; });
        if(r.status === 404) return null;
        if(r.status === 401) throw new Error("令牌无效或已过期");
        if(r.status === 403) throw new Error("没有访问权限或请求过于频繁");
        throw new Error("HTTP " + r.status);
      });
  }
  function putOnline(token, text, sha){
    var payload = {message:"ClassFlow: 更新选课名单", content:toBase64(text), branch:GH_BRANCH};
    if(sha) payload.sha = sha;
    return fetch(GH_API + "/contents/" + ghPath(), {
      method:"PUT", headers:ghHeaders(token), body:JSON.stringify(payload)
    }).then(function(r){
      return r.json().then(function(j){
        var failed = (typeof r.status === "number") ? (r.status >= 400) : !r.ok;
        if(failed) throw new Error(j.message || ("HTTP " + (r.status || "")));
        return j;
      });
    });
  }
  function getToken(){
    if(state.githubToken) return state.githubToken;
    try { return sessionStorage.getItem(GH_TOKEN_KEY) || ""; } catch(e){ return ""; }
  }
  function openUploadModal(){
    var token = getToken();
    var body =
      '<p class="cf-sub">将当前名单直接提交到线上仓库 <code>DSDH-Python/ISAD</code> → <code>' + REPO_FILE + '</code>（<code>' + GH_BRANCH + '</code> 分支）。</p>' +
      '<label class="cf-field"><span>GitHub Personal Access Token</span>' +
        '<input type="password" id="cfToken" autocomplete="off" spellcheck="false" placeholder="ghp_… 或 github_pat_…" value="' + esc(token) + '">' +
      '</label>' +
      '<label class="cf-check"><input type="checkbox" id="cfRememberToken"' + (token ? " checked" : "") + '> 本次会话记住令牌（只存于浏览器会话，不写入本地文件）</label>' +
      '<p class="cf-sub">令牌需对该仓库有 Contents 写权限：经典 token 勾选 <code>repo</code>；fine-grained token 授予该仓库 <code>Contents: write</code>。' +
        '<a href="https://github.com/settings/tokens/new?scopes=repo&description=ISAD%20ClassFlow" target="_blank" rel="noopener noreferrer">创建令牌 →</a></p>' +
      '<p class="cf-sub" id="cfUploadStatus">令牌只用于调用 GitHub API，不会随名单内容上传。</p>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="doUpload">上传并提交</button>';
    openModal("上传到线上仓库", body, foot);
  }
  function performUpload(){
    var input = byId("cfToken");
    var token = input ? input.value.trim() : "";
    if(!token){ toast("请输入 GitHub 令牌", "warn"); return; }
    state.githubToken = token;
    try {
      if(byId("cfRememberToken").checked) sessionStorage.setItem(GH_TOKEN_KEY, token);
      else sessionStorage.removeItem(GH_TOKEN_KEY);
    } catch(e){}
    var status = byId("cfUploadStatus");
    status.textContent = "正在检查线上文件…";
    var text = rosterJson();
    getOnlineSha(token).then(function(sha){
      status.textContent = "正在提交到 GitHub…";
      return putOnline(token, text, sha);
    }).then(function(res){
      var url = res.html_url || ("https://github.com/DSDH-Python/ISAD/blob/" + GH_BRANCH + "/" + ghPath());
      status.innerHTML = '✓ 已上传并提交 · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">查看线上文件 →</a>';
      status.className = "cf-sub cf-ok-inline";
      toast("已上传到线上仓库");
    }).catch(function(e){
      var msg = (e && e.message) || "未知错误";
      if(msg.indexOf("fetch") > -1 || msg.indexOf("Failed") > -1) msg = "网络请求失败，请检查网络后重试";
      status.textContent = "上传失败：" + msg;
      status.className = "cf-sub";
      toast("上传失败：" + msg, "warn");
    });
  }

  /* ---------------- 悬浮条 ---------------- */
  function initDock(){
    if(byId("cfDock")) return;
    var dock = document.createElement("aside");
    dock.id = "cfDock";
    dock.className = "cf-dock";
    dock.setAttribute("aria-label", "ClassFlow 课堂工具");
    dock.innerHTML =
      '<div class="cf-tools" id="cfTools" hidden>' +
        '<button type="button" class="cf-tool" data-cf="roster"><span class="cf-ico">名</span><span>名单</span></button>' +
        '<button type="button" class="cf-tool" data-cf="live"><span class="cf-ico">互</span><span>互动</span></button>' +
        '<button type="button" class="cf-tool" data-cf="danmaku" aria-pressed="false"><span class="cf-ico">弹</span><span>弹幕</span></button>' +
        '<button type="button" class="cf-tool" data-cf="practice"><span class="cf-ico">练</span><span>练习</span></button>' +
        '<button type="button" class="cf-tool" data-cf="export" title="上传到线上仓库（GitHub）"><span class="cf-ico">云</span><span>上传</span></button>' +
      '</div>' +
      '<button type="button" class="cf-toggle" id="cfToggle" aria-expanded="false" aria-controls="cfTools" aria-label="展开 ClassFlow 课堂工具">' +
        '<span class="cf-mark">CF</span><span class="cf-name">ClassFlow</span><span class="cf-arrow" aria-hidden="true">›</span>' +
      '</button>';
    document.body.appendChild(dock);

    byId("cfToggle").addEventListener("click", function(){
      var tools = byId("cfTools");
      var open = tools.hidden;
      tools.hidden = !open;
      dock.classList.toggle("open", open);
      this.setAttribute("aria-expanded", String(open));
      this.setAttribute("aria-label", (open ? "收起" : "展开") + " ClassFlow 课堂工具");
      if(open && !hasRoster() && isHomepage()){
        var prompted = false;
        try { prompted = sessionStorage.getItem(SESSION_KEY) === "1"; } catch(e){}
        if(!prompted){
          try { sessionStorage.setItem(SESSION_KEY, "1"); } catch(e){}
          openImport();
        }
      }
    });

    dock.addEventListener("click", function(e){
      var btn = e.target.closest ? e.target.closest(".cf-tool") : null;
      if(!btn) return;
      var action = btn.getAttribute("data-cf");
      if(action === "roster"){ hasRoster() ? openRoster() : openImport(); }
      else if(action === "live") openLiveEntry();
      else if(action === "danmaku") toggleDanmaku(btn);
      else if(action === "practice") openPractice();
      else if(action === "export") openUploadModal();
    });
  }

  /* ---------------- 弹窗 ---------------- */
  function ensureModal(){
    if(state.modal) return state.modal;
    var m = document.createElement("div");
    m.className = "cf-modal";
    m.id = "cfModal";
    m.hidden = true;
    m.setAttribute("role", "dialog");
    m.setAttribute("aria-modal", "true");
    m.setAttribute("aria-labelledby", "cfModalTitle");
    m.innerHTML =
      '<div class="cf-modal-card">' +
        '<header class="cf-modal-head"><h3 class="cf-modal-title" id="cfModalTitle"></h3>' +
        '<button type="button" class="cf-modal-close" data-cf-modal="close" aria-label="关闭弹窗">×</button></header>' +
        '<div class="cf-modal-body"></div><footer class="cf-modal-foot"></footer>' +
      '</div>';
    document.body.appendChild(m);
    state.modal = m;
    m.addEventListener("click", function(e){
      if(e.target === m) closeModal();
    });
    m.querySelector(".cf-modal-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", function(e){
      if(!state.modal || state.modal.hidden) return;
      if(e.key === "Escape"){ closeModal(); return; }
      if(e.key !== "Tab") return;
      var f = state.modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]');
      if(!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if(e.shiftKey && document.activeElement === first){ e.preventDefault(); last.focus(); }
      else if(!e.shiftKey && document.activeElement === last){ e.preventDefault(); first.focus(); }
    });
    return m;
  }
  function wireFoot(){
    var foot = state.modal.querySelector(".cf-modal-foot");
    function handle(e){
      var b = e.target.closest ? e.target.closest("[data-cf-modal]") : null;
      if(!b) return;
      var a = b.getAttribute("data-cf-modal");
      if(a === "close") closeModal();
      else if(a === "liveEnter") enterLive();
      else if(a === "liveSwitch"){ cloud().clearIdentity(); stopLiveSync(); closeModal(); openLiveEntry(); }
      else if(a === "livePublish"){
        var stem = byId("cfQStem"), opts = byId("cfQOpts"), ans = byId("cfQAnswer");
        if(!stem || !stem.value.trim()){ toast("请输入题干", "warn"); return; }
        var list = opts.value.split(/\r?\n/).map(function(x){ return x.trim(); }).filter(Boolean);
        if(list.length < 2){ toast("至少填写两个选项", "warn"); return; }
        cloud().publishQuestion({stem:stem.value, options:list, answer_index:ans.value}).then(function(){
          toast("题目已发布给学生端"); stem.value = ""; opts.value = ""; refreshTeacherList();
        }).catch(function(err){ toast(err.message, "warn"); });
      }
      else if(a === "liveSend") sendLive();
      else if(a === "liveBack") openTeacherPanel(liveIdentity());
      else if(a === "save") openUploadModal();
      else if(a === "doUpload") performUpload();
      else if(a === "localSave") saveToRepo();
      else if(a === "download"){ downloadJson(rosterJson()); toast("已下载 选课名单.json"); }
      else if(a === "roster") openRoster();
      else if(a === "import") openImport();
      else if(a === "reload") loadFromRepo(false).catch(function(){});
      else if(a === "rebind") saveToRepo(true);  /* 本地目录备用路径 */
      else if(a === "send"){
        var input = byId("cfDanmakuText");
        if(input && input.value.trim()){ submitDanmaku(input.value.trim(), state.dmColor); input.value = ""; input.focus(); }
        else toast("请输入弹幕内容", "warn");
      }
      else if(a === "stop"){
        var dockBtn = document.querySelector('#cfDock [data-cf="danmaku"]');
        closeModal();
        toggleDanmaku(dockBtn);
      }
      else if(a === "clear"){
        if(confirm("确定清空本机名单吗？仓库中的 JSON 文件不会被删除。")){
          state.roster.学生 = [];
          state.roster.更新时间 = "";
          saveLocal();
          closeModal();
          toast("名单已清空");
        }
      }
    }
    foot.onclick = handle;
    var mb = state.modal.querySelector(".cf-modal-body");
    if(mb) mb.addEventListener("click", handle);
  }
  function openModal(title, bodyHtml, footHtml){
    var m = ensureModal();
    state.lastFocus = document.activeElement;
    m.querySelector(".cf-modal-title").textContent = title;
    var oldBody = m.querySelector(".cf-modal-body");
    var freshBody = oldBody.cloneNode(false);
    oldBody.parentNode.replaceChild(freshBody, oldBody);
    freshBody.innerHTML = bodyHtml;
    m.querySelector(".cf-modal-foot").innerHTML = footHtml || "";
    m.hidden = false;
    document.body.classList.add("cf-lock");
    wireFoot();
    var f = m.querySelector(".cf-modal-body button, .cf-modal-body input, .cf-modal-body textarea, .cf-modal-body select");
    if(f) f.focus();
    return m;
  }
  function closeModal(){
    if(!state.modal || state.modal.hidden) return;
    state.modal.hidden = true;
    document.body.classList.remove("cf-lock");
    if(state.lastFocus && typeof state.lastFocus.focus === "function") state.lastFocus.focus();
    state.lastFocus = null;
  }

  /* ---------------- 导入名单 ---------------- */
  function openImport(){
    var body =
      '<p class="cf-sub">支持 Excel 复制粘贴（制表符分隔）、<b>.xls / .xlsx</b> 工作簿、CSV / TSV / TXT / JSON 文件；首行可以是表头。导入后生成 <code>选课名单.json</code>。</p>' +
      '<label class="cf-field"><span>粘贴名单</span><textarea id="cfInput" rows="8" spellcheck="false" placeholder="序号,学号,姓名,专业&#10;1,2503408001,张三,信息资源管理&#10;2,2503408002,李四,图书馆学"></textarea></label>' +
      '<label class="cf-field"><span>或选择文件（.xls / .xlsx / .csv / .tsv / .txt / .json）</span><input type="file" id="cfFile" accept=".xls,.xlsx,.csv,.tsv,.txt,.json,text/csv,application/json,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<div id="cfPreview" class="cf-preview" hidden></div>';
    var foot =
      '<label class="cf-check"><input type="radio" name="cfMode" value="replace" checked> 替换现有名单</label>' +
      '<label class="cf-check"><input type="radio" name="cfMode" value="append"' + (hasRoster() ? "" : " disabled") + '> 追加到现有名单</label>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" id="cfParse">解析并预览</button>';
    var m = openModal("导入选课名单", body, foot);
    updateRepoState();

    byId("cfFile").addEventListener("change", function(e){
      var file = e.target.files && e.target.files[0];
      if(!file) return;
      var name = file.name.toLowerCase();
      var reader = new FileReader();
      if(/\.(xls|xlsx)$/.test(name)){
        reader.onload = function(){
          loadXlsxLib().then(function(XLSX){
            var wb = XLSX.read(new Uint8Array(reader.result), {type:"array"});
            var sheet = wb.SheetNames[0];
            if(!sheet) throw new Error("工作簿中没有工作表");
            var csv = XLSX.utils.sheet_to_csv(wb.Sheets[sheet], {blankrows:false});
            byId("cfInput").value = csv;
            toast("已读取工作表“" + sheet + "”，请点击“解析并预览”");
          }).catch(function(err){
            toast("Excel 读取失败：" + err.message + "；可另存为 CSV 后导入", "warn");
          });
        };
        reader.onerror = function(){ toast("文件读取失败", "warn"); };
        reader.readAsArrayBuffer(file);
        return;
      }
      reader.onload = function(){ byId("cfInput").value = String(reader.result || ""); toast("文件已读入，请点击“解析并预览”"); };
      reader.onerror = function(){ toast("文件读取失败", "warn"); };
      reader.readAsText(file, "UTF-8");
    });
    byId("cfParse").addEventListener("click", function(){
      var text = byId("cfInput").value;
      if(!text.trim()){ toast("请先粘贴名单或选择文件", "warn"); return; }
      var parsed;
      try { parsed = parseRosterText(text); }
      catch(err){ toast(err.message, "warn"); return; }
      if(!parsed.rows.length){ toast("没有读到数据行", "warn"); return; }
      renderPreview(parsed);
    });
  }
  function renderPreview(parsed, overrideMapping){
    var box = byId("cfPreview");
    if(!box) return;
    var guess = overrideMapping || guessMapping(parsed);
    var keys = ["序号", "学号", "姓名", "专业", "状态", "备注"];
    var selects = parsed.header.map(function(h, i){
      return '<select data-col="' + i + '" aria-label="第' + (i + 1) + '列映射">' +
        '<option value="">不使用</option>' +
        keys.map(function(k){ return '<option value="' + k + '"' + (guess[k] === i ? " selected" : "") + '>' + k + "</option>"; }).join("") +
        "</select>";
    }).join("");
    var head = "<tr>" + selects + "</tr><tr>" + parsed.header.map(function(h){ return "<th>" + esc(h) + "</th>"; }).join("") + '<th>校验</th></tr>';
    /* A1：按当前映射逐行校验，预览阶段即显示行号与问题原因 */
    var issues = validateRows(parsed.rows, guess, parsed.hasHeader);
    var errCount = issues.filter(function(x){ return x.skip; }).length;
    var warnCount = issues.reduce(function(n, x){ return n + x.msgs.filter(function(m){ return m.level === "warn"; }).length; }, 0);
    var body = parsed.rows.slice(0, 8).map(function(row, idx){
      var it = issues[idx];
      var hasErr = it && it.msgs.some(function(m){ return m.level === "error"; });
      var hasWarn = it && it.msgs.some(function(m){ return m.level === "warn"; });
      var rowCls = hasErr ? ' class="cf-row-invalid"' : (hasWarn ? ' class="cf-row-warn"' : "");
      var cells = row.map(function(c){ return "<td>" + esc(c) + "</td>"; }).join("");
      var note = it && it.msgs.length
        ? '<td class="cf-issue">' + it.msgs.map(function(m){
            return '<span class="cf-issue-' + m.level + '">行' + it.line + "·" + esc(m.text) + "</span>";
          }).join("<br>") + "</td>"
        : '<td class="cf-issue"><span class="cf-issue-ok">正常</span></td>';
      return "<tr" + rowCls + ">" + cells + note + "</tr>";
    }).join("");
    var summary = '<div class="cf-validate-summary">A1 校验：共 ' + parsed.rows.length +
      " 行 · <b>" + errCount + "</b> 行将被跳过 · <b>" + warnCount + "</b> 处专业缺省将自动填“未填写”" +
      (errCount ? " · 问题行已在下表高亮并标注源文件行号" : "") + "</div>";
    box.innerHTML =
      '<div class="cf-preview-head">识别到 ' + parsed.rows.length + " 行 · 请在第一行下拉框确认列对应关系（下方预览前 8 行）</div>" +
      summary +
      '<div class="cf-table-scroll"><table class="cf-table cf-preview-table"><thead>' + head + "</thead><tbody>" + body + "</tbody></table></div>" +
      '<button type="button" class="cf-btn" id="cfConfirm">确认导入</button>';
    box.hidden = false;
    byId("cfConfirm").addEventListener("click", function(){ confirmImport(parsed); });
    /* 列映射变化时保留当前选择并重算校验高亮 */
    var selEls = box.querySelectorAll("select[data-col]");
    Array.prototype.forEach.call(selEls, function(s){
      s.addEventListener("change", function(){
        var kept = {};
        Array.prototype.forEach.call(box.querySelectorAll("select[data-col]"), function(x){
          if(x.value) kept[x.value] = parseInt(x.getAttribute("data-col"), 10);
        });
        renderPreview(parsed, kept);
      });
    });
    box.scrollIntoView({behavior:"smooth", block:"nearest"});
  }
  function confirmImport(parsed){
    var mapping = {};
    var sels = byId("cfPreview").querySelectorAll("select[data-col]");
    Array.prototype.forEach.call(sels, function(s){
      if(s.value) mapping[s.value] = parseInt(s.getAttribute("data-col"), 10);
    });
    if(mapping.学号 === undefined && mapping.姓名 === undefined){
      toast("请至少指定“学号”或“姓名”列", "warn"); return;
    }
    var mode = "replace";
    var checked = document.querySelector('input[name="cfMode"]:checked');
    if(checked) mode = checked.value;
    if(mode === "append" && !hasRoster()) mode = "replace";

    var list = mode === "append" ? state.roster.学生.slice() : [];
    var seen = {};
    list.forEach(function(s){ if(s.学号) seen[String(s.学号)] = true; });
    /* A1：先用统一校验器诊断本次导入的全部行 */
    var issues = validateRows(parsed.rows, mapping, parsed.hasHeader);
    var added = 0, skipped = 0, filledMajor = 0;
    parsed.rows.forEach(function(row, idx){
      var it = issues[idx];
      /* 与已有名单（append 模式）重复同样跳过 */
      if(it.sid && seen[it.sid] && !it.skip){ it.skip = true; it.msgs.push({level:"error", text:"学号已存在于当前名单，跳过"}); }
      if(it.skip){ skipped++; return; }
      var rawStatus = mapping.状态 !== undefined ? trim(row[mapping.状态]) : "";
      var major = it.major;
      if(!major){ major = "未填写"; filledMajor++; }
      var remark = mapping.备注 !== undefined ? trim(row[mapping.备注]) : "";
      var no = mapping.序号 !== undefined ? trim(row[mapping.序号]) : "";
      list.push({
        序号: no || (list.length + 1),
        学号: it.sid || ("—" + (list.length + 1)),
        姓名: it.name || "（未填）",
        专业: major,
        状态: STATUS.indexOf(rawStatus) > -1 ? rawStatus : "正常",
        备注: remark
      });
      if(it.sid) seen[it.sid] = true;
      added++;
    });
    if(!added){ toast("没有可导入的有效行，请检查列映射或校验提示", "warn"); return; }
    list.forEach(function(s, i){ s.序号 = i + 1; });
    state.roster.学生 = list;
    state.roster.更新时间 = new Date().toLocaleString("zh-CN");
    saveLocal();
    var json = rosterJson();
    downloadJson(json);
    showImportSuccess(added, json, skipped, filledMajor);
  }
  function showImportSuccess(added, json, skipped, filledMajor){
    var m = state.modal;
    m.querySelector(".cf-modal-title").textContent = "导入完成";
    m.querySelector(".cf-modal-body").innerHTML =
      '<div class="cf-ok"><b>✓ 成功导入 ' + added + " 行 / 跳过 " + (skipped || 0) + " 行</b>" +
      "<p>跳过原因：重复学号、学号非 8–12 位数字、（学号与姓名均）为空。" +
      (filledMajor ? "其中 " + filledMajor + " 行专业为空，已自动填“未填写”。" : "") + "</p>" +
      "<p>已生成 <code>选课名单.json</code>，包含序号、学号、姓名、专业（另含状态、备注），并自动下载了一份。</p>" +
      '<p class="cf-sub">点击下方「上传到线上仓库」，用有写权限的 GitHub 令牌即可把 <code>选课名单.json</code> 直接提交到线上仓库；也可写入本地目录或下载后手动提交。</p></div>' +
      '<pre class="cf-json-preview">' + esc(json.slice(0, 1200)) + (json.length > 1200 ? "\n…" : "") + "</pre>";
    m.querySelector(".cf-modal-foot").innerHTML =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">重新下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="roster">查看全班名单</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    wireFoot();
  }

  /* ---------------- 全班名单与考勤状态 ---------------- */
  function statsHtml(){
    var c = {全部:state.roster.学生.length};
    STATUS.forEach(function(s){ c[s] = 0; });
    state.roster.学生.forEach(function(s){
      var k = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      c[k]++;
    });
    var keys = ["全部"].concat(STATUS);
    return '<div class="cf-stats">' + keys.map(function(k){
      return '<span class="cf-stat">' + k + " <b>" + c[k] + "</b></span>";
    }).join("") + "</div>";
  }
  function rowsHtml(){
    var kw = state.rosterView.keyword.toLowerCase();
    var filter = state.rosterView.filter;
    var rows = [];
    state.roster.学生.forEach(function(s, i){
      if(filter !== "全部" && (STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常") !== filter) return;
      var hay = [s.序号, s.学号, s.姓名, s.专业, s.备注].join(" ").toLowerCase();
      if(kw && hay.indexOf(kw) < 0) return;
      rows.push({i:i, s:s});
    });
    if(!rows.length) return '<tr><td colspan="6" class="cf-empty">没有符合条件的学生</td></tr>';
    return rows.map(function(r){
      var s = r.s, st = STATUS.indexOf(s.状态) > -1 ? s.状态 : "正常";
      return "<tr>" +
        "<td>" + esc(s.序号) + "</td>" +
        "<td>" + esc(s.学号) + "</td>" +
        "<td><b>" + esc(s.姓名) + "</b></td>" +
        "<td>" + esc(s.专业) + "</td>" +
        '<td><select class="cf-status cf-s-' + STATUS_CODE[st] + '" data-status="' + r.i + '" aria-label="' + esc(s.姓名) + '的考勤状态">' +
          STATUS.map(function(k){ return '<option value="' + k + '"' + (k === st ? " selected" : "") + ">" + k + "</option>"; }).join("") +
        "</select></td>" +
        '<td><input class="cf-remark" data-remark="' + r.i + '" value="' + esc(s.备注) + '" placeholder="备注" aria-label="' + esc(s.姓名) + '的备注"></td>' +
      "</tr>";
    }).join("");
  }
  function refreshRosterRows(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var body = m.querySelector(".cf-modal-body");
    var tbody = byId("cfRosterRows");
    if(!body || !tbody) return;
    tbody.innerHTML = rowsHtml();
    var stats = byId("cfStats");
    if(stats) stats.innerHTML = statsHtml();
    Array.prototype.forEach.call(body.querySelectorAll(".cf-chip"), function(chip){
      chip.classList.toggle("on", chip.getAttribute("data-filter") === state.rosterView.filter);
    });
  }
  function openRoster(){
    state.rosterView = {filter:"全部", keyword:""};
    var body =
      '<div id="cfStats">' + statsHtml() + "</div>" +
      '<div class="cf-toolbar"><input id="cfSearch" class="cf-search" type="search" placeholder="搜索学号 / 姓名 / 专业" aria-label="搜索名单">' +
      '<div class="cf-chips">' + ["全部"].concat(STATUS).map(function(k){
        return '<button type="button" class="cf-chip' + (k === "全部" ? " on" : "") + '" data-filter="' + k + '">' + k + "</button>";
      }).join("") + "</div></div>" +
      '<div class="cf-table-scroll"><table class="cf-table"><thead><tr>' +
        "<th>序号</th><th>学号</th><th>姓名</th><th>专业</th><th>状态</th><th>备注</th>" +
      "</tr></thead><tbody id=\"cfRosterRows\">" + rowsHtml() + "</tbody></table></div>" +
      '<p class="cf-sub" id="cfRepoState"></p>' +
      '<p class="cf-sub">状态与备注保存在本机浏览器；上传到线上仓库后全班可见。更新时间：' + esc(state.roster.更新时间 || "—") + "</p>";
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="save">上传到线上仓库</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="localSave">写入本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="download">下载 JSON</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="rebind">换本地目录</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="reload">从仓库载入</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="import">重新导入</button>' +
      '<button type="button" class="cf-btn danger" data-cf-modal="clear">清空名单</button>';
    var m = openModal("全班名单 · 考勤标记", body, foot);
    updateRepoState();
    var mb = m.querySelector(".cf-modal-body");
    mb.addEventListener("input", function(e){
      if(e.target.id === "cfSearch"){
        state.rosterView.keyword = e.target.value.trim();
        refreshRosterRows();
      }
      if(e.target.matches && e.target.matches("[data-remark]")){
        var i = parseInt(e.target.getAttribute("data-remark"), 10);
        if(state.roster.学生[i]){
          state.roster.学生[i].备注 = e.target.value;
          state.roster.更新时间 = new Date().toLocaleString("zh-CN");
          saveLocal();
        }
      }
    });
    mb.addEventListener("change", function(e){
      if(!e.target.matches || !e.target.matches("[data-status]")) return;
      var i = parseInt(e.target.getAttribute("data-status"), 10);
      var s = state.roster.学生[i];
      if(!s) return;
      s.状态 = e.target.value;
      s.备注 = s.备注 || "";
      state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      saveLocal();
      e.target.className = "cf-status cf-s-" + (STATUS_CODE[s.状态] || "other");
      refreshRosterRows();
      toast(s.姓名 + " 已标记为“" + s.状态 + "”");
    });
    mb.addEventListener("click", function(e){
      var chip = e.target.closest ? e.target.closest("[data-filter]") : null;
      if(!chip) return;
      state.rosterView.filter = chip.getAttribute("data-filter");
      refreshRosterRows();
    });
  }

  /* ---------------- 云端师生互动 ---------------- */
  function hasCloud(){ return !!cloud(); }
  function liveIdentity(){ return hasCloud() ? cloud().getIdentity() : null; }

  function openLiveEntry(){
    if(!hasCloud()){ toast("互动模块未加载", "warn"); return; }
    var id = liveIdentity();
    if(id){ openLivePanel(); return; }
    var body =
      '<p class="cf-sub">输入课堂号与昵称即可进入；同一课堂号内学生弹幕与答题实时汇聚到教师端（约 2 秒同步）。</p>' +
      '<label class="cf-field"><span>身份</span><select id="cfLiveRole">' +
        '<option value="student">学生（发弹幕 / 答题）</option>' +
        '<option value="teacher">教师（发布题目 / 管理弹幕）</option>' +
      '</select></label>' +
      '<label class="cf-field"><span>课堂号</span><input id="cfLiveRoom" type="text" maxlength="24" value="' + esc(cloud().config.defaultRoom) + '" placeholder="ISAD"></label>' +
      '<label class="cf-field"><span>昵称 / 姓名</span><input id="cfLiveName" type="text" maxlength="40" placeholder="例如：张三"></label>' +
      '<div id="cfTeacherGate" hidden><label class="cf-field"><span>教师口令</span><input id="cfTeacherCode" type="password" autocomplete="off" placeholder="教师演示口令"></label>' +
      '<p class="cf-sub">A3 安全边界：口令在源码中仅以「加盐 SHA-256 摘要」保存，校验不可逆、不会回传云端或打印到控制台；' +
      '但前端校验仍可被绕过，属演示级角色区分，并非服务端鉴权。正式上线须接入服务端登录与一次性课堂码。</p></div>';
    var foot =
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">取消</button>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveEnter">进入课堂</button>';
    openModal("进入课堂互动", body, foot);
    var role = byId("cfLiveRole");
    role.addEventListener("change", function(){ byId("cfTeacherGate").hidden = role.value !== "teacher"; });
  }
  function enterLive(){
    var role = byId("cfLiveRole").value;
    var room = byId("cfLiveRoom").value.trim();
    var name = byId("cfLiveName").value.trim();
    if(!name){ toast("请输入昵称", "warn"); return; }
    if(role === "teacher" && !cloud().checkTeacherCode(byId("cfTeacherCode").value)){
      toast("教师口令不正确", "warn"); return;
    }
    cloud().setIdentity(role, room, name);
    startLiveSync();
    openLivePanel();
    toast("已进入课堂：" + (room || cloud().config.defaultRoom));
  }
  function stopLiveSync(){
    if(state.live.dmStop){ state.live.dmStop(); state.live.dmStop = null; }
    if(state.live.qStop){ state.live.qStop(); state.live.qStop = null; }
    /* A2：窗口可见性监听随同步停止一并解绑，避免重复绑定 */
    if(state.live.visHandler){
      document.removeEventListener("visibilitychange", state.live.visHandler);
      state.live.visHandler = null;
    }
    state.live.degraded = false;
  }
  /* A2：失败降级 —— 仅首次提示，停止空转由 poll 内部完成 */
  function liveOnFail(tag){
    return function(err, n){
      if(n === 1) toast(tag + "同步失败，正在重试（" + n + "/" + (cloud().config.maxPollFails || 4) + "）", "warn");
    };
  }
  function liveOnDegrade(tag){
    return function(){
      if(state.live.degraded) return;
      state.live.degraded = true;
      toast(tag + "同步连续失败，已暂停自动刷新；切回窗口或重新进入课堂可恢复", "warn");
    };
  }
  function liveOnRecover(){
    if(state.live.degraded){ state.live.degraded = false; toast("互动同步已恢复"); }
  }
  function startLiveSync(){
    stopLiveSync();   /* 先彻底清理，避免定时器叠加 */
    var id = liveIdentity();
    if(!id || !hasCloud()) return;
    state.live.lastDm = 0;
    state.live.lastQ = 0;
    state.live.seenDm = Object.create(null);
    state.live.seenQ = Object.create(null);
    state.live.degraded = false;
    var opts = {
      onFail: liveOnFail("互动"),
      onRecover: liveOnRecover,
      onDegrade: liveOnDegrade("互动")
    };
    state.live.dmStop = cloud().poll(function(){
      return cloud().fetchDanmaku(state.live.lastDm).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastDm = Math.max(state.live.lastDm, r.id);
          /* A2：以已见最大 id + 集合双重去重，杜绝重复弹幕 */
          if(state.live.seenDm[r.id]) return;
          state.live.seenDm[r.id] = true;
          if(r.visible !== false && (id.role === "teacher" || r.nickname !== id.nickname)) shoot(r.content);
        });
        if(id.role === "teacher") refreshTeacherList();
      });
    }, cloud().config.pollMs, opts);
    state.live.qStop = cloud().poll(function(){
      return cloud().fetchQuestions(state.live.lastQ).then(function(rows){
        if(!rows.length) return;
        rows.forEach(function(r){
          state.live.lastQ = Math.max(state.live.lastQ, r.id);
          state.live.seenQ[r.id] = true;   /* A2：题目去重集合，供统计与审计读取 */
        });
        if(id.role === "student" && rows.length) showIncomingQuestion(rows[rows.length - 1]);
        else refreshTeacherList();
      });
    }, cloud().config.pollMs, opts);
    /* A2：窗口重新可见时补拉一次（若已降级则 resume 恢复定时器） */
    state.live.visHandler = function(){
      if(document.visibilityState !== "visible") return;
      if(state.live.dmStop && state.live.dmStop.resume) state.live.dmStop.resume();
      if(state.live.qStop && state.live.qStop.resume) state.live.qStop.resume();
    };
    document.addEventListener("visibilitychange", state.live.visHandler);
  }
  function refreshTeacherList(){
    var m = state.modal;
    if(!m || m.hidden) return;
    var box = byId("cfLiveDmList");
    if(box){
      cloud().fetchDanmaku(0, 100).then(function(rows){
        box.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.nickname) + "</span>" +
            '<span class="cf-dm-text">' + esc(r.content) + "</span>" +
            (r.visible !== false ? '<button type="button" class="cf-dm-hide" data-hide="' + r.id + '">隐藏</button>' : '<span class="cf-dm-hidden">已隐藏</span>') +
            "</div>";
        }).join("") : '<div class="cf-empty">暂无弹幕</div>';
      }).catch(function(){});
    }
    var qbox = byId("cfLiveQuestionList");
    if(qbox){
      cloud().fetchQuestions(0).then(function(rows){
        qbox.innerHTML = rows.length ? rows.slice().reverse().map(function(r){
          var opts = parseOptions(r.options);
          return '<div class="cf-q-row"><b>#' + r.id + " " + esc(r.stem) + "</b>" +
            '<span class="cf-sub">' + opts.map(function(o, i){ return "ABCD"[i] + ". " + esc(o); }).join(" · ") + "</span>" +
            '<button type="button" class="cf-btn ghost" data-stats="' + r.id + '">答题统计</button>' +
            '<button type="button" class="cf-btn ghost" data-withdraw="' + r.id + '">撤回</button></div>';
        }).join("") : '<div class="cf-empty">暂无已发布题目</div>';
      }).catch(function(){});
    }
  }
  function parseOptions(raw){
    if(Array.isArray(raw)) return raw;
    try { var a = JSON.parse(raw || "[]"); return Array.isArray(a) ? a : []; } catch(e){ return []; }
  }
  function openLivePanel(){
    var id = liveIdentity();
    if(!id) return openLiveEntry();
    if(id.role === "teacher") openTeacherPanel(id);
    else openStudentPanel(id);
  }
  function openTeacherPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge teacher">教师端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<h4 class="cf-h4">发布随堂题</h4>' +
      '<label class="cf-field"><span>题干</span><textarea id="cfQStem" rows="2" maxlength="500" placeholder="例如：需求分析阶段的核心产出是什么？"></textarea></label>' +
      '<label class="cf-field"><span>选项（每行一个，A/B/C/D）</span><textarea id="cfQOpts" rows="4" placeholder="需求规格说明书&#10;项目计划&#10;测试报告&#10;用户手册"></textarea></label>' +
      '<label class="cf-field"><span>正确答案</span><select id="cfQAnswer"><option value="0">A</option><option value="1">B</option><option value="2">C</option><option value="3">D</option></select></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="livePublish">发布题目</button>' +
      '<h4 class="cf-h4">弹幕管理</h4><div id="cfLiveDmList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>' +
      '<h4 class="cf-h4">已发布题目</h4><div id="cfLiveQuestionList" class="cf-live-list"><div class="cf-empty">加载中…</div></div>';
    var foot = '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>';
    openModal("课堂互动 · 教师端", body, foot);
    refreshTeacherList();
    var mb = state.modal.querySelector(".cf-modal-body");
    mb.addEventListener("click", function(e){
      var t = e.target;
      if(t.matches && t.matches("[data-hide]")){
        cloud().hideDanmaku(t.getAttribute("data-hide")).then(function(){ toast("已隐藏该弹幕"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-withdraw]")){
        cloud().withdrawQuestion(t.getAttribute("data-withdraw")).then(function(){ toast("题目已撤回"); refreshTeacherList(); }).catch(function(err){ toast(err.message, "warn"); });
      }
      if(t.matches && t.matches("[data-stats]")) showStats(t.getAttribute("data-stats"));
    });
  }
  function showStats(qid){
    cloud().fetchAnswers(qid).then(function(rows){
      var counts = [0, 0, 0, 0];
      rows.forEach(function(r){ if(r.choice >= 0 && r.choice < 4) counts[r.choice]++; });
      var total = rows.length;
      var body = '<p class="cf-sub">题目 #' + esc(qid) + " · 共 " + total + " 份作答</p><div class=\"cf-stats\">" +
        ["A", "B", "C", "D"].map(function(k, i){
          return '<span class="cf-stat">' + k + " <b>" + counts[i] + "</b> 人" + (total ? "（" + Math.round(counts[i] * 100 / total) + "%）" : "") + "</span>";
        }).join("") + "</div>" +
        '<div class="cf-live-list">' + rows.slice(-20).map(function(r){
          return '<div class="cf-dm-row"><span class="cf-dm-nick">' + esc(r.display_name) + "</span><span class=\"cf-dm-text\">" + "ABCD"[r.choice] + "</span></div>";
        }).join("") + "</div>";
      openModal("答题统计", body, '<button type="button" class="cf-btn ghost" data-cf-modal="liveBack">返回教师端</button>');
    }).catch(function(err){ toast(err.message, "warn"); });
  }
  function openStudentPanel(id){
    var body =
      '<div class="cf-live-head"><span class="cf-badge">学生端</span> 课堂 ' + esc(id.room || cloud().config.defaultRoom) + ' · ' + esc(id.nickname) +
      ' <button type="button" class="cf-btn ghost" data-cf-modal="liveSwitch">切换身份</button></div>' +
      '<label class="cf-field"><span>发送弹幕到教师端</span><input id="cfLiveDmText" type="text" maxlength="200" placeholder="输入弹幕，回车发送"></label>' +
      '<button type="button" class="cf-btn" data-cf-modal="liveSend">发送弹幕</button>' +
      '<h4 class="cf-h4">当前题目</h4><div id="cfLiveQuestion" class="cf-q-card"><div class="cf-empty">等待教师发布题目…</div></div>' +
      '<p class="cf-sub">弹幕与题目每 2 秒自动同步；无需刷新页面。</p>';
    openModal("课堂互动 · 学生端", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
    var f = byId("cfLiveDmText");
    f.addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); sendLive(); } });
  }
  function sendLive(){
    var f = byId("cfLiveDmText");
    if(!f || !f.value.trim()){ toast("请输入弹幕内容", "warn"); return; }
    var text = f.value.trim();
    cloud().sendDanmaku(text).then(function(){ f.value = ""; shoot(text); f.focus(); }).catch(function(err){ toast(err.message, "warn"); });
  }
  function showIncomingQuestion(q){
    var box = byId("cfLiveQuestion");
    if(!box) return;
    if(state.live.currentQ === q.id) return;
    state.live.currentQ = q.id;
    var opts = parseOptions(q.options);
    box.innerHTML = '<div class="cf-q-stem">#' + q.id + " " + esc(q.stem) + "</div>" +
      opts.map(function(o, i){
        return '<button type="button" class="cf-q-opt" data-answer="' + q.id + ":" + i + '">' + "ABCD"[i] + ". " + esc(o) + "</button>";
      }).join("");
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(!mb) return;
    mb.onclick = function(e){
      var b = e.target.closest ? e.target.closest("[data-answer]") : null;
      if(!b) return;
      var parts = b.getAttribute("data-answer").split(":");
      cloud().submitAnswer(parts[0], parts[1]).then(function(){
        toast("已提交答案 " + "ABCD"[parseInt(parts[1], 10)]);
        Array.prototype.forEach.call(box.querySelectorAll(".cf-q-opt"), function(x){ x.classList.remove("picked"); });
        b.classList.add("picked");
      }).catch(function(err){ toast(err.message, "warn"); });
    };
  }

  /* ---------------- 弹幕（支持自选颜色与 emoji） ---------------- */
  var DM_COLOR_KEY = "isad_classflow_dm_color_v1";
  try {
    var savedColor = localStorage.getItem(DM_COLOR_KEY);
    if(savedColor && /^#[0-9a-fA-F]{6}$/.test(savedColor)) state.dmColor = savedColor;
  } catch(e){}
  function setDanmakuColor(color){
    if(!/^#[0-9a-fA-F]{6}$/.test(String(color || ""))) return false;
    state.dmColor = color;
    try { localStorage.setItem(DM_COLOR_KEY, color); } catch(e){}
    var box = byId("cfDmColor"), input = byId("cfDanmakuText"), i, btns;
    if(box && box.querySelectorAll){
      btns = box.querySelectorAll("[data-dm-color]");
      for(i=0;i<btns.length;i++){
        btns[i].classList.toggle("on", String(btns[i].getAttribute("data-dm-color")).toLowerCase() === color.toLowerCase());
      }
    }
    if(input) input.style.color = color;
    return true;
  }
  /* v1.6：课堂弹幕署名入口，委托给 ISADClassroom/ISADLive 记录身份与活跃度；
     未加载课堂模块或处于独立 ClassFlow 工具时，回退为本机飞屏 */
  function submitDanmaku(text, color){
    if(window.ISADLive && window.ISADLive.sendDanmaku) return window.ISADLive.sendDanmaku(text, color);
    return shoot(text, color);
  }
  /* ---------------- 弹幕渲染引擎（Canvas 高并发 + 速度调节 + DOM 降级） ----------------
     设计目标：同时飞行上限 500 条；速度 0.5×–3.0× 可调并记忆；超量进入队列；
     浏览器无 Canvas 2D（如测试脚本的最小 DOM）时自动降级为逐条 DOM 动画。 */
  var DM_MAX_ACTIVE = 500;
  var DM_QUEUE_LIMIT = 2400;
  var DM_BURST_WORDS = ["需求规格说明书很重要","RAG 先检索再生成","可行性四维度","高内聚低耦合",
    "RTM 需求追踪矩阵","这道题我会","老师这里再讲一遍","重点已记下","签退也要同位置","太精彩了"];
  var DM_BURST_COLORS = ["#2F4F58","#5A4A63","#7D4E49","#3E6150","#8A5A2B","#2D3440"];
  var dmEng = { mode:"idle", layer:null, canvas:null, ctx:null, w:0, h:0, dpr:0,
    active:[], queue:[], raf:0, lastTs:0, lanes:0, laneH:30, laneTop:0, laneTail:null,
    spawned:0, peak:0, dropped:0, drawn:0, domActive:0 };

  function dmSpeedLabel(v){
    v = Number(v);
    if(v < 0.85) return "慢速";
    if(v < 1.25) return "标准";
    if(v < 1.9) return "快速";
    return "极速";
  }
  function setDanmakuSpeed(v){
    v = Number(v);
    if(!isFinite(v)) return false;
    v = Math.max(0.5, Math.min(3, Math.round(v * 10) / 10));
    state.dmSpeed = v;
    try { localStorage.setItem(DM_SPEED_KEY, String(v)); } catch(e){}
    try {
      var r = byId("cfDmSpeed");
      if(r && Math.abs(Number(r.value) - v) > 0.001) r.value = String(v);
      var t = byId("cfDmSpeedText");
      if(t) t.textContent = v.toFixed(1) + "×（" + dmSpeedLabel(v) + "）";
    } catch(e){}
    return true;
  }
  function getDanmakuSpeed(){ return state.dmSpeed; }

  function dmEnsureLayer(){
    var layer = byId("cfDanmaku");
    if(!layer){
      layer = document.createElement("div");
      layer.id = "cfDanmaku";
      layer.className = "cf-danmaku";
      layer.setAttribute("aria-hidden", "true");
      document.body.appendChild(layer);
    }
    dmEng.layer = layer;
    return layer;
  }
  function dmResize(){
    var cv = dmEng.canvas, ctx = dmEng.ctx;
    if(!cv || !ctx) return;
    var w = Math.max(320, Number(window.innerWidth) || 1280);
    var h = Math.max(240, Number(window.innerHeight) || 720);
    var dpr = Math.min(2, Number(window.devicePixelRatio) || 1);
    if(dmEng.w === w && dmEng.h === h && dmEng.dpr === dpr) return;
    dmEng.w = w; dmEng.h = h; dmEng.dpr = dpr;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    try { cv.style.width = w + "px"; cv.style.height = h + "px"; } catch(e){}
    try { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); } catch(e){}
  }
  function dmSetupCanvas(){
    if(dmEng.ctx) { dmResize(); return dmEng.ctx; }
    var layer = dmEnsureLayer(), cv = null, ctx = null;
    try {
      cv = document.createElement("canvas");
      cv.className = "cf-dm-canvas";
      if(cv && typeof cv.getContext === "function"){
        ctx = cv.getContext("2d");
        if(ctx){ layer.innerHTML = ""; layer.appendChild(cv); }
      }
    } catch(e){ ctx = null; }
    if(!ctx){ dmEng.mode = "dom"; dmEng.canvas = null; dmEng.ctx = null; return null; }
    dmEng.canvas = cv; dmEng.ctx = ctx; dmEng.mode = "canvas";
    dmEng.laneTail = null;
    dmResize();
    return ctx;
  }
  function dmLaneLayout(){
    var h = dmEng.h || 720;
    var pending = dmEng.active.length + dmEng.queue.length;
    var laneH = pending > 380 ? 20 : (pending > 140 ? 26 : (pending > 50 ? 30 : 34));
    var top = Math.round(h * 0.06), bottom = Math.round(h * 0.88);
    var lanes = Math.max(6, Math.floor((bottom - top) / laneH));
    var span = bottom - top;
    dmEng.lanes = lanes;
    dmEng.laneH = span / lanes;
    dmEng.laneTop = top;
    if(!dmEng.laneTail || dmEng.laneTail.length !== lanes){
      var arr = [];
      for(var i = 0; i < lanes; i++) arr.push(0);
      dmEng.laneTail = arr;
    }
  }
  function dmMakeBullet(text, color){
    var ctx = dmEng.ctx;
    var font = '700 16px "PingFang SC","Microsoft YaHei",system-ui,sans-serif';
    ctx.font = font;
    var tw = 0;
    try { tw = ctx.measureText(text).width; } catch(e){ tw = String(text).length * 16; }
    var w = Math.ceil(Math.max(28, tw) + 28);
    var base = (dmEng.w || 1280) / 11;   /* 标准速度约 11 秒横穿整屏 */
    var spd = base * state.dmSpeed * (0.92 + Math.random() * 0.16);
    return { text:String(text), color:color || "#2F4F58", font:font, w:w, h:28, padX:14,
      x:dmEng.w + 8, y:0, lane:0, v:spd };
  }
  function dmSpawnNext(){
    dmLaneLayout();
    var w = dmEng.w || 1280, lanes = dmEng.lanes || 8, gap = 34;
    var startX = w + 8;
    while(dmEng.queue.length && dmEng.active.length < DM_MAX_ACTIVE){
      var head = dmEng.queue[0];
      var b = dmMakeBullet(head.text, head.color);
      /* 选轨：优先选尾部已让出间距的轨道；否则选最不拥挤的轨道（高并发时允许同轨重叠） */
      var best = -1, bestTail = Infinity;
      for(var i = 0; i < lanes; i++){
        var tail = dmEng.laneTail[i] || 0;
        if(tail <= startX - gap && best < 0){ best = i; break; }
        if(tail < bestTail){ best = i; bestTail = tail; }
      }
      if(best < 0) best = 0;
      b.lane = best;
      b.y = dmEng.laneTop + best * dmEng.laneH + Math.max(0, (dmEng.laneH - b.h) / 2);
      dmEng.laneTail[best] = b.x + b.w;
      dmEng.queue.shift();
      dmEng.active.push(b);
      dmEng.spawned++;
    }
    if(dmEng.active.length > dmEng.peak) dmEng.peak = dmEng.active.length;
  }
  function dmDrawFrame(){
    var ctx = dmEng.ctx;
    if(!ctx) return;
    ctx.clearRect(0, 0, dmEng.w, dmEng.h);
    for(var i = 0; i < dmEng.active.length; i++){
      var b = dmEng.active[i];
      var x = b.x, y = b.y, w = b.w, h = b.h, r = h / 2;
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + w - r, y);
      ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r);
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h);
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
      ctx.fillStyle = "rgba(252,250,247,0.94)";
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "rgba(110,135,142,0.45)";
      ctx.stroke();
      ctx.font = b.font;
      ctx.textBaseline = "middle";
      ctx.fillStyle = b.color;
      ctx.fillText(b.text, x + b.padX, y + h / 2 + 1);
      dmEng.drawn++;
    }
  }
  function dmRequestFrame(){
    var raf = window.requestAnimationFrame;
    if(typeof raf === "function") return raf(dmTick);
    try { return setTimeout(function(){ dmTick(Date.now()); }, 16); } catch(e){ return 0; }
  }
  function dmCancelFrame(){
    var caf = window.cancelAnimationFrame;
    if(dmEng.raf && typeof caf === "function"){ try { caf(dmEng.raf); } catch(e){} }
    dmEng.raf = 0;
  }
  function dmTick(ts){
    if(!dmEng.ctx || !state.danmakuOn){ dmEng.raf = 0; return; }
    ts = Number(ts) || Date.now();
    if(!dmEng.lastTs) dmEng.lastTs = ts;
    var dt = Math.min(0.05, Math.max(0.001, (ts - dmEng.lastTs) / 1000));
    dmEng.lastTs = ts;
    dmSpawnNext();
    var alive = [];
    for(var i = 0; i < dmEng.active.length; i++){
      var b = dmEng.active[i];
      b.x -= b.v * dt;
      if(b.x + b.w > -4) alive.push(b);
    }
    dmEng.active = alive;
    dmDrawFrame();
    if(dmEng.active.length || dmEng.queue.length){
      dmEng.raf = dmRequestFrame();
    } else {
      dmEng.raf = 0; dmEng.lastTs = 0;
      try { dmEng.ctx.clearRect(0, 0, dmEng.w, dmEng.h); } catch(e){}
    }
  }
  function dmShootDom(layer, text, color){
    if(dmEng.domActive >= DM_MAX_ACTIVE){ dmEng.dropped++; return false; }
    var item = document.createElement("span");
    item.className = "cf-danmaku-item";
    item.textContent = text;
    item.style.color = color;
    item.style.top = (6 + Math.random() * 76) + "%";
    var dur = (10 + Math.random() * 5) / Math.max(0.5, state.dmSpeed);
    item.style.animationDuration = dur + "s";
    layer.appendChild(item);
    dmEng.domActive++; dmEng.spawned++;
    if(dmEng.domActive > dmEng.peak) dmEng.peak = dmEng.domActive;
    item.addEventListener("animationend", function(){
      item.remove();
      dmEng.domActive = Math.max(0, dmEng.domActive - 1);
      dmUpdateStatsUi();
    });
    return true;
  }
  function dmStats(){
    var canvasMode = !!dmEng.ctx;
    return { mode: canvasMode ? "canvas" : "dom",
      active: canvasMode ? dmEng.active.length : dmEng.domActive,
      queued: dmEng.queue.length, peak: dmEng.peak, spawned: dmEng.spawned,
      dropped: dmEng.dropped, speed: state.dmSpeed, maxActive: DM_MAX_ACTIVE,
      lanes: dmEng.lanes || 0, on: !!state.danmakuOn };
  }
  function dmUpdateStatsUi(){
    var n = byId("cfDmStats");
    if(!n) return;
    var s = dmStats();
    var txt = (s.mode === "canvas" ? "Canvas 引擎" : "DOM 降级") + " · 同时飞行 " + s.active +
      " / " + s.maxActive + " · 排队 " + s.queued + " · 峰值 " + s.peak +
      " · 速度 " + Number(s.speed).toFixed(1) + "×";
    try { n.textContent = txt; } catch(e){}
  }
  function dmReset(keepCounters){
    dmCancelFrame();
    dmEng.active = []; dmEng.queue = []; dmEng.laneTail = null;
    dmEng.domActive = 0; dmEng.lastTs = 0;
    if(dmEng.layer) { try { dmEng.layer.innerHTML = ""; } catch(e){} }
    if(!keepCounters){ dmEng.spawned = 0; dmEng.peak = 0; dmEng.dropped = 0; dmEng.drawn = 0; }
    dmUpdateStatsUi();
  }
  function clearDanmaku(){ dmReset(false); return true; }
  function shoot(text, color){
    if(!text) return false;
    var layer = dmEnsureLayer();
    if(!state.danmakuOn){ layer.hidden = true; return false; }
    var c = color || state.dmColor || "#2F4F58";
    var ctx = dmSetupCanvas();
    if(ctx){
      if(dmEng.queue.length >= DM_QUEUE_LIMIT){ dmEng.dropped++; return false; }
      dmResize();
      dmEng.queue.push({ text:String(text), color:c });
      if(!dmEng.raf){ dmEng.lastTs = 0; dmEng.raf = dmRequestFrame(); }
    } else {
      dmShootDom(layer, String(text), c);
    }
    dmUpdateStatsUi();
    return true;
  }
  /* 并发压测：一次投放 n 条（n ≤ 1000，同时飞行上限 500，超出排队） */
  function burstDanmaku(n, prefix){
    n = parseInt(n, 10);
    if(!(n > 0)) return 0;
    n = Math.min(1000, n);
    if(!state.danmakuOn) return 0;
    var layer = dmEnsureLayer(), ctx = dmSetupCanvas(), pushed = 0, i;
    for(i = 0; i < n; i++){
      var text = (prefix || "并发弹幕") + " #" + (i + 1) + " · " + DM_BURST_WORDS[i % DM_BURST_WORDS.length];
      var color = DM_BURST_COLORS[i % DM_BURST_COLORS.length];
      if(ctx){
        if(dmEng.queue.length >= DM_QUEUE_LIMIT){ dmEng.dropped++; continue; }
        dmEng.queue.push({ text:text, color:color });
        pushed++;
      } else if(dmShootDom(layer, text, color)){
        pushed++;
      }
    }
    if(ctx){ dmResize(); if(!dmEng.raf){ dmEng.lastTs = 0; dmEng.raf = dmRequestFrame(); } }
    dmUpdateStatsUi();
    return pushed;
  }
  function toggleDanmaku(btn){
    state.danmakuOn = !state.danmakuOn;
    var layer = dmEnsureLayer();
    layer.hidden = !state.danmakuOn;
    if(btn){
      btn.classList.toggle("on", state.danmakuOn);
      btn.setAttribute("aria-pressed", String(state.danmakuOn));
    }
    if(state.danmakuOn){
      dmReset(false);
      shoot("ClassFlow 弹幕已开启");
      state.danmakuTimer = setInterval(function(){
        shoot(SEEDS[Math.floor(Math.random() * SEEDS.length)]);
      }, 2800);
      openDanmakuInput();
    }else{
      clearInterval(state.danmakuTimer);
      state.danmakuTimer = null;
      dmReset(false);
      toast("弹幕已关闭");
    }
  }
  function openDanmakuInput(){
    var swatches = state.dmPalette.map(function(c){
      return '<button type="button" class="cf-dm-swatch' +
        (String(c.v).toLowerCase() === String(state.dmColor).toLowerCase() ? ' on' : '') +
        '" data-dm-color="' + c.v + '" style="background:' + c.v + '" title="' + c.n + '" aria-label="' + c.n + '"></button>';
    }).join("");
    var emojis = state.dmEmojis.map(function(e){
      return '<button type="button" class="cf-dm-emoji-btn" data-dm-emoji="' + e + '" title="插入 ' + e + '">' + e + '</button>';
    }).join("");
    var speedBlock =
      '<div class="cf-dm-speed"><span>弹幕速度</span>' +
        '<input type="range" id="cfDmSpeed" min="0.5" max="3" step="0.1" value="' + Number(state.dmSpeed).toFixed(1) + '" aria-label="弹幕速度">' +
        '<b id="cfDmSpeedText">' + Number(state.dmSpeed).toFixed(1) + '×（' + dmSpeedLabel(state.dmSpeed) + '）</b>' +
        '<span class="cf-dm-presets">' +
          '<button type="button" data-dm-speed="0.6">慢</button>' +
          '<button type="button" data-dm-speed="1">标准</button>' +
          '<button type="button" data-dm-speed="1.8">快</button>' +
          '<button type="button" data-dm-speed="2.6">极速</button>' +
        '</span>' +
        '<button type="button" class="cf-dm-burst" id="cfDmBurst">并发演示 500 条</button>' +
      '</div>' +
      '<p class="cf-sub" id="cfDmStats">' +
        (dmEng.ctx ? 'Canvas 引擎' : 'DOM 降级') + ' · 同时飞行上限 ' + DM_MAX_ACTIVE +
        ' 条 · 速度 ' + Number(state.dmSpeed).toFixed(1) + '×</p>';
    var body =
      '<p class="cf-sub">已核验身份发送的弹幕会署名（姓名 + 学号）并记录；<b>只有同一内容达到全班至少 15% 同学发送，才计入弹幕活跃度</b>，统计仅本班教师可见；未核验身份仅在本机显示。可自选高对比文字颜色与 emoji。</p>' +
      speedBlock +
      '<div class="cf-dm-pick"><span>弹幕颜色</span><div class="cf-dm-color" id="cfDmColor">' + swatches + '</div></div>' +
      '<label class="cf-field"><span>弹幕内容</span><input id="cfDanmakuText" type="text" maxlength="80" placeholder="例如：这道题我选 B，对吗？💡"></label>' +
      '<div class="cf-dm-pick"><span>常用 emoji</span><div class="cf-dm-emoji" id="cfDmEmoji">' + emojis + '</div></div>';
    var foot =
      '<button type="button" class="cf-btn" data-cf-modal="send">发送弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="stop">关闭弹幕</button>' +
      '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭面板</button>';
    openModal("课堂弹幕 · 颜色与 emoji", body, foot);
    var f = byId("cfDanmakuText");
    if(f){
      f.style.color = state.dmColor;
      f.addEventListener("keydown", function(e){
        if(e.key === "Enter"){
          e.preventDefault();
          if(f.value.trim()){ submitDanmaku(f.value.trim(), state.dmColor); f.value = ""; f.focus(); }
          else toast("请输入弹幕内容", "warn");
        }
      });
    }
    var mb = state.modal && state.modal.querySelector(".cf-modal-body");
    if(mb){
      var speed = byId("cfDmSpeed");
      if(speed && speed.addEventListener){
        speed.addEventListener("input", function(){ setDanmakuSpeed(speed.value); });
      }
      var burst = byId("cfDmBurst");
      if(burst && burst.addEventListener){
        burst.addEventListener("click", function(){
          var n = burstDanmaku(500, "并发弹幕");
          toast("已同时投放 " + n + " 条弹幕（上限 " + DM_MAX_ACTIVE + " 条同时飞行）");
          dmUpdateStatsUi();
        });
      }
      mb.addEventListener("click", function(e){
        var t = e && e.target;
        if(!t || !t.getAttribute) return;
        var c = t.getAttribute("data-dm-color");
        if(c){ setDanmakuColor(c); return; }
        var spd = t.getAttribute("data-dm-speed");
        if(spd){ setDanmakuSpeed(spd); return; }
        var em = t.getAttribute("data-dm-emoji");
        if(em && f){
          f.value = (f.value + em).slice(0, 80);
          f.focus();
        }
      });
    }
  }

  /* ---------------- 练习入口 ---------------- */
  function openPractice(){
    var titles = [
      "信息系统与智能体概述", "规划与可行性", "需求分析", "总体设计与架构",
      "知识库与提示词", "记忆与多模态", "工作流与多智能体", "低代码与 AI 编程", "实施测试与项目管理"
    ];
    var cards = titles.map(function(t, i){
      var n = i + 1 < 10 ? "0" + (i + 1) : String(i + 1);
      return '<a class="cf-practice-card" href="' + baseHref() + 'ch' + n + '.html"><b>第 ' + n + " 章</b>" + esc(t) + "</a>";
    }).join("");
    var body =
      '<p class="cf-sub">九章练习与实验入口均来自教材现有页面，点击即可打开。</p>' +
      '<div class="cf-practice-grid">' + cards +
        '<a class="cf-practice-card" href="' + baseHref() + 'lab-redesign.html"><b>实验体系</b>抗 AI 代做四机制</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + 'project-packs.html"><b>场景项目包</b>三套贯穿式项目</a>' +
        '<a class="cf-practice-card" href="' + baseHref() + '课程实验环境.html"><b>实验环境</b>平台与工具说明</a>' +
      "</div>";
    openModal("练习入口", body, '<button type="button" class="cf-btn ghost" data-cf-modal="close">关闭</button>');
  }

  /* ---------------- 启动 ---------------- */
  document.addEventListener("DOMContentLoaded", function(){
    var local = loadLocal();
    if(local) state.roster = local;
    else loadFromRepo(true).catch(function(){});
    initDock();
    if(cloud() && cloud().getIdentity()){
      cloud().ready().then(startLiveSync).catch(function(){});
    }
  });

  /* 供自动化检查使用（A1/A2 暴露纯函数与只读状态，便于测试脚本核验） */
  window.ClassFlow = {
    parseText: parseRosterText,
    guessMapping: guessMapping,
    validateRows: validateRows,
    rosterJson: rosterJson,
    getRoster: function(){ return state.roster; },
    getLiveState: function(){ return state.live; },
    setDanmakuColor: setDanmakuColor,
    getDanmakuColor: function(){ return state.dmColor; },
    setDanmakuSpeed: setDanmakuSpeed,
    getDanmakuSpeed: getDanmakuSpeed,
    getDanmakuStats: dmStats,
    burstDanmaku: burstDanmaku,
    clearDanmaku: clearDanmaku,
    shootDanmaku: function(text, color){ return shoot(text, color); },
    openDanmaku: function(){
      if(!state.danmakuOn){
        var btn = null;
        try { btn = document.querySelector('#cfDock [data-cf="danmaku"]'); } catch(e){}
        toggleDanmaku(btn);
      } else {
        openDanmakuInput();
      }
    }
  };
})();
