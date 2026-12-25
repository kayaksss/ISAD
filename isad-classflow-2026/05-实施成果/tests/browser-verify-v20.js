/* v2.0 真实浏览器验证（Chrome headless + CDP）
   验证：Canvas 弹幕 500 并发与调速 / 设备绑定与教师审批 / 签到窗口与超时 / 线下补签 / 签退位置核验 / 出勤总览 */
const http = require("http");
const fs = require("fs");
const CDP_PORT = 9333;
const PAGE = "http://127.0.0.1:8782/ClassFlow-%E4%BA%A4%E4%BA%92%E6%BC%94%E7%A4%BA.html";
const GEO = { lat: 31.2304, lng: 121.4737 };
const CC = "ISAD-2026";

function httpJson(method, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: CDP_PORT, path, method }, res => {
      let d = "";
      res.on("data", c => (d += c));
      res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("bad json: " + d.slice(0, 200))); } });
    });
    req.on("error", reject);
    req.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const ver = await httpJson("GET", "/json/version");
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  const pageErrors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.reject(new Error(m.method + " " + JSON.stringify(m.error)));
      else p.resolve(m.result);
    } else if (m.method === "Runtime.exceptionThrown") {
      pageErrors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params: params || {}, sessionId }));
  });

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sid);
  await send("Runtime.enable", {}, sid);
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sid);
  await send("Browser.grantPermissions", { origin: "http://127.0.0.1:8782", permissions: ["geolocation"] });

  async function evalJs(expr) {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) throw new Error("JS异常: " + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    return r.result.value;
  }
  async function waitFor(fn, timeout, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { const v = await fn(); if (v) return v; } catch (e) {}
      await sleep(150);
    }
    throw new Error("等待超时: " + label);
  }
  async function geo(lat, lng, acc) {
    await send("Emulation.setGeolocationOverride", { latitude: lat, longitude: lng, accuracy: acc == null ? 12 : acc }, sid);
  }
  async function goto(url) {
    await evalJs("window.__cfOld = 1");
    await send("Page.navigate", { url }, sid);
    await waitFor(async () => await evalJs("window.__cfOld === undefined && document.readyState === 'complete' && !!window.ISADClassroom && !!window.ClassFlow"), 30000, "页面加载 " + url);
    await geo(GEO.lat, GEO.lng);
    await sleep(350);
  }
  const results = [];
  function check(name, cond, detail) {
    results.push({ name, ok: !!cond, detail });
    console.log((cond ? "PASS" : "FAIL") + " | " + name + (detail !== undefined ? " | " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
  }

  /* ================= 一、教师端：Canvas 弹幕 500 并发 + 调速 ================= */
  await goto(PAGE + "?cfSeat=teacher");
  const role0 = await evalJs("(function(){ ISADClassroom.resetDemo(); return ISADClassroom._state().identity.role; })()");
  check("教师座位入座并重置演示数据", role0 === "teacher", role0);

  await evalJs("(function(){ ClassFlow.openDanmaku(); return true; })()");
  await sleep(400);
  const dm1 = await evalJs("(function(){ var s=ClassFlow.getDanmakuStats(); return {mode:s.mode, on:s.on, canvas:!!document.querySelector('canvas.cf-dm-canvas'), max:s.maxActive}; })()");
  check("弹幕引擎在真实 Chrome 中运行于 Canvas 模式", dm1.mode === "canvas" && dm1.canvas && dm1.on === true, dm1);

  const speed = await evalJs('(function(){ var a=ClassFlow.setDanmakuSpeed(3); var hi=ClassFlow.getDanmakuSpeed(); var t=document.getElementById("cfDmSpeedText"); var txt=t?t.textContent:""; var ls=null; try{ls=localStorage.getItem("isad_classflow_dm_speed_v1");}catch(e){} var b=ClassFlow.setDanmakuSpeed(0.5); var lo=ClassFlow.getDanmakuSpeed(); ClassFlow.setDanmakuSpeed(1.5); return {a:a, hi:hi, txt:txt, ls:ls, lo:lo, now:ClassFlow.getDanmakuSpeed(), hasSlider:!!document.getElementById("cfDmSpeed")}; })()');
  check("弹幕速度可调（0.5×–3.0×，含滑杆/读数/持久化）", speed.a === true && speed.hi === 3 && speed.lo === 0.5 && speed.now === 1.5 && speed.hasSlider && speed.txt.indexOf("3.0×") === 0 && speed.ls === "3", speed);

  const pushed = await evalJs("(function(){ return ClassFlow.burstDanmaku(520, '并发压测'); })()");
  await sleep(700);
  const st1 = await evalJs("(function(){ return ClassFlow.getDanmakuStats(); })()");
  check("同时飞行弹幕达到 500 条上限且队列排队不丢", pushed === 520 && st1.active >= 450 && st1.active <= 500 && st1.peak <= 500 && st1.peak >= 450 && st1.queued >= 10 && st1.mode === "canvas", { pushed, active: st1.active, peak: st1.peak, queued: st1.queued, dropped: st1.dropped });

  const painted = await evalJs("(function(){ var c=document.querySelector('canvas.cf-dm-canvas'); if(!c) return -1; var g=c.getContext('2d'); var y=Math.floor(c.height*0.25); var h=Math.min(160,c.height-y); var d=g.getImageData(0,y,c.width,h).data; var n=0; for(var i=3;i<d.length;i+=4){ if(d[i]>0) n++; } return n; })()");
  check("Canvas 实际绘制出弹幕像素（非空层）", painted > 0, { nonTransparentPixelsInStrip: painted });

  await evalJs("(function(){ ClassFlow.clearDanmaku(); return ClassFlow.getDanmakuStats().queued; })()");
  await sleep(200);

  /* ================= 二、教师端：签到窗口默认 10 分钟 / 可自由设置 ================= */
  const pub = async (min, extra) => {
    await evalJs("(function(){ var d=document.getElementById('isdSignDuration'); d.value=" + JSON.stringify(String(min)) + "; var cb=document.getElementById('isdSignLocOn'); if(cb) cb.checked=true; var r=document.getElementById('isdSignRadius'); if(r) r.value='80';; return true; })()");
    const prevCode = await evalJs("(function(){ var t=ISADClassroom._state().signin['" + CC + "']; return t?t.code:''; })()");
    const r = await evalJs("(function(){ return ISADClassroom.publishSignin(); })()");
    await waitFor(async () => {
      const t = await evalJs("(function(){ var t=ISADClassroom._state().signin['" + CC + "']; return t?{code:t.code, d:t.durationMin, span:t.expiresAt-t.issuedAtMs, anchor:t.anchor, active:t.active, loc:t.locOn}:null; })()");
      return t && t.code !== prevCode ? t : null;
    }, 12000, "签到发布 " + min + " 分钟");
    return evalJs("(function(){ var t=ISADClassroom._state().signin['" + CC + "']; return {code:t.code, durationMin:t.durationMin, span:t.expiresAt-t.issuedAtMs, anchor:t.anchor, active:t.active, loc:t.locOn, issuedAtMs:t.issuedAtMs, expiresAt:t.expiresAt}; })()");
  };
  const t10 = await pub(10);
  check("签到默认窗口 10 分钟（expiresAt-issuedAtMs = 600000）", t10.durationMin === 10 && t10.span === 600000 && t10.loc === true && Math.abs(t10.anchor.lat - GEO.lat) < 0.0005, { durationMin: t10.durationMin, span: t10.span, code: t10.code, anchor: t10.anchor });
  const t3 = await pub(3);
  check("教师可自由设置签到时长为 3 分钟", t3.durationMin === 3 && t3.span === 180000 && t3.code !== t10.code, { durationMin: t3.durationMin, span: t3.span, code: t3.code });
  const tBad = await pub(999);
  check("非法时长（999 分钟）回退到上次有效设置而非写坏", tBad.durationMin === 3 && tBad.span === 180000, { durationMin: tBad.durationMin, span: tBad.span });
  const tKeep = await pub(10);
  check("重新发布 10 分钟窗口并生成新动态密码", tKeep.durationMin === 10 && tKeep.span === 600000 && tKeep.code !== tBad.code, { durationMin: tKeep.durationMin, code: tKeep.code });

  /* ================= 三、学生端：同设备绑定 2503408007 并签到 ================= */
  await goto(PAGE + "?cfSeat=student&cfSid=2503408007");
  const stuA = await evalJs("(function(){ var s=ISADClassroom._state(); var b=ISADClassroom.deviceBinding(); var c=s.signin['" + CC + "']; var left=null; var el=document.getElementById('isdStuSignLeft'); if(el) left=el.textContent; return {role:s.identity&&s.identity.role, sid:s.identity&&s.identity.sid, dev:ISADClassroom.deviceId(), bind:b&&b.sid, code:c&&c.code, left:left, hasCard:!!document.getElementById('isdStuSignoutBtn')}; })()");
  check("学生端入座后本设备绑定到 2503408007", stuA.role === "student" && stuA.sid === "2503408007" && stuA.bind === "2503408007" && /^DEV-[A-Z0-9]{6,}/.test(stuA.dev || ""), { role: stuA.role, sid: stuA.sid, dev: stuA.dev, bind: stuA.bind, left: stuA.left });

  const wrongRes = await evalJs("(function(){ var open=ISADClassroom.openSigninModal(); var t=ISADClassroom._state().signin['" + CC + "']; var bad=(t.code==='0000')?'1111':'0000'; document.getElementById('isdSignInput').value=bad; var res=ISADClassroom.submitSignin(); var err=document.getElementById('isdSignError'); return {open:open, res:res, err:err?err.textContent:''}; })()");
  check("错误动态密码被拒绝并给出提示", wrongRes.open === true && wrongRes.res === false && wrongRes.err.indexOf("密码") > -1, wrongRes);

  const rightRes = await evalJs("(function(){ var t=ISADClassroom._state().signin['" + CC + "']; document.getElementById('isdSignInput').value=t.code; var res=ISADClassroom.submitSignin(); return res; })()");
  await waitFor(async () => await evalJs("(function(){ var t=ISADClassroom._state().signin['" + CC + "']; return !!(t && t.records && t.records['2503408007']); })()"), 12000, "学生签到落库");
  const recA = await evalJs("(function(){ var r=ISADClassroom._state().signin['" + CC + "'].records['2503408007']; return {name:r.name, locOk:r.locOk, method:r.method, distance:r.distance}; })()");
  check("正确密码 + 教室位置内签到成功（含距离核验）", rightRes === true && recA.locOk === true && recA.distance <= 5, recA);

  /* ================= 四、设备一机一号：换号被拦截 → 申请 → 教师同意 ================= */
  await goto(PAGE + "?cfSeat=student&cfSid=2503408001");
  const blocked = await evalJs("(function(){ var s=ISADClassroom._state(); return {auto:ISADClassroom.autoSeat(), role:s.identity?s.identity.role:null, sid:s.identity?s.identity.sid:null, bind:ISADClassroom.deviceBinding()&&ISADClassroom.deviceBinding().sid}; })()");
  check("同一设备登录第二个学号 2503408001 被拦截", blocked.auto === false && blocked.sid !== "2503408001" && blocked.bind === "2503408007", blocked);

  const reqRes = await evalJs("(function(){ var bad=ISADClassroom.requestDeviceChangeFor('2503408001','张三','" + CC + "',''); var ok=ISADClassroom.requestDeviceChangeFor('2503408001','张三','" + CC + "','原账号为室友代领，本人需用自己的学号完成课堂互动'); var list=ISADClassroom.pendingDeviceRequests(); return {bad:bad?bad.status:'rejected', ok:ok&&ok.status, id:ok&&ok.id, dev:ok&&ok.deviceId, from:ok&&ok.fromSid, to:ok&&ok.toSid, reason:ok&&ok.reason, pending:list.length}; })()");
  check("换绑必须填写原因（空原因被拒绝，≥4 字生成待审批申请）", reqRes.bad === "rejected" && reqRes.ok === "pending" && reqRes.from === "2503408007" && reqRes.to === "2503408001" && reqRes.pending >= 1, reqRes);
  const reqId = reqRes.id;

  const notYet = await evalJs("(function(){ return ISADClassroom.autoSeat(); })()");
  check("提交申请但教师未同意前仍不可登录新账号", notYet === false, notYet);

  /* 教师端：审批通过 + 另一条申请被拒绝 */
  await goto(PAGE + "?cfSeat=teacher");
  const dec = await evalJs("(function(){ var pending=ISADClassroom.pendingDeviceRequests(); var target=null; for(var i=0;i<pending.length;i++){ if(pending[i].id==='" + reqId + "') target=pending[i]; } var ok=target?ISADClassroom.approveDeviceChange(target.id):false; var b2=ISADClassroom.deviceBinding(); var st=ISADClassroom._state(); var r=null; for(var j=0;j<st.deviceRequests.length;j++){ if(st.deviceRequests[j].id===target.id) r=st.deviceRequests[j]; } var rej=ISADClassroom.requestDeviceChangeFor('2503408002','李四','" + CC + "','测试拒绝路径：重复提交的申请'); var okRej=ISADClassroom.rejectDeviceChange(rej.id); var b3=ISADClassroom.deviceBinding(); return {ok:ok, bindAfterApprove:b2&&b2.sid, name:b2&&b2.name, from:b2&&b2.fromSid, reason:b2&&b2.reason, approvedBy:b2&&b2.approvedBy, reqStatus:r&&r.status, okRej:okRej, bindAfterReject:b3&&b3.sid}; })()");
  check("教师端同意换绑后本设备绑定更新为 2503408001（记录原因与审批人）", dec.ok === true && dec.bindAfterApprove === "2503408001" && dec.name === "张三" && dec.from === "2503408007" && dec.reqStatus === "approved" && dec.approvedBy === "演示教师" && (dec.reason || "").length >= 4, dec);
  check("教师拒绝的申请不改变绑定（另一条申请）", dec.okRej === true && dec.bindAfterReject === "2503408001", { okRej: dec.okRej, bindAfterReject: dec.bindAfterReject });

  /* ================= 五、签到超时 → 线下补签 ================= */
  await evalJs("(function(){ var s=ISADClassroom._state(); var t=s.signin['" + CC + "']; t.expiresAt=Date.now()-1500; ISADClassroom._save(); return true; })()");
  await goto(PAGE + "?cfSeat=student&cfSid=2503408001");
  const afterApprove = await evalJs("(function(){ var s=ISADClassroom._state(); return {sid:s.identity&&s.identity.sid, bind:ISADClassroom.deviceBinding()&&ISADClassroom.deviceBinding().sid}; })()");
  check("教师同意后新账号 2503408001 可在原设备登录", afterApprove.sid === "2503408001" && afterApprove.bind === "2503408001", afterApprove);

  const expired = await evalJs("(function(){ var s=ISADClassroom._state(); var t=s.signin['" + CC + "']; var open=ISADClassroom.openSigninModal(); var el=document.getElementById('isdSignInput'); if(el) el.value=t.code; var res=ISADClassroom.submitSignin(); var err=document.getElementById('isdSignError'); var modal=document.getElementById('isdSignModal'); return {open:open, res:res, err:err?err.textContent:'', rec:!!(t.records&&t.records['2503408001']), signinOpen:ISADClassroom.signinOpen(t), modalHidden:modal?!!modal.hidden:null}; })()");
  check("签到窗口超时后学生无法签到（拒绝并提示线下找老师）", expired.open === false && expired.res === false && expired.rec === false && expired.signinOpen === false, expired);

  await goto(PAGE + "?cfSeat=teacher");
  const man = await evalJs("(function(){ var ok=ISADClassroom.manualSignin('2503408001'); var t=ISADClassroom._state().signin['" + CC + "']; var r=t.records['2503408001']; var sm=ISADClassroom.attendanceSummary(ISADClassroom._state().classes['" + CC + "']); var row=null; for(var i=0;i<sm.rows.length;i++){ if(sm.rows[i].sid==='2503408001') row=sm.rows[i]; } return {ok:ok, rec:r&&{manual:r.manual, method:r.method, name:r.name}, state:row&&row.state, manualCount:sm.manual, att:row&&row.att}; })()");
  check("教师线下补签写入出勤（记录方式=教师线下补签）", man.ok === true && man.rec && man.rec.manual === true && man.rec.method.indexOf("线下补签") > -1 && man.att === "正常" && man.manualCount >= 1 && man.state === "已签到", man);

  /* ================= 六、签退：仅位置核验（免密码），窗口/半径教师可设 ================= */
  const outPub = await evalJs("(function(){ var d=document.getElementById('isdOutDuration'); d.value='5'; var r=document.getElementById('isdOutRadius'); r.value='100'; var res=ISADClassroom.publishSignout(); return res; })()");
  await waitFor(async () => await evalJs("(function(){ var o=ISADClassroom._state().signout['" + CC + "']; return !!(o && o.active && o.startAtMs); })()"), 12000, "签退发布");
  const so = await evalJs("(function(){ var o=ISADClassroom._state().signout['" + CC + "']; return {active:o.active, durationMin:o.durationMin, span:o.expiresAt-o.startAtMs, radius:o.radius, anchor:o.anchor, method:o.method}; })()");
  check("教师发布签退（窗口 5 分钟可自设、半径 100 米、免密码同位置核验）", outPub === true && so.active === true && so.durationMin === 5 && so.span === 300000 && so.radius === 100 && so.anchor && String(so.method).indexOf("免") > -1, so);

  /* 学生 2503408001：先远处（约 1.1km）签退失败 */
  await goto(PAGE + "?cfSeat=student&cfSid=2503408001");
  const far = { lat: so.anchor.lat + 0.01, lng: so.anchor.lng };
  await geo(far.lat, far.lng, 10);
  await sleep(200);
  const farCall = await evalJs("(function(){ var res=ISADClassroom.submitSignout(); return res; })()");
  await waitFor(async () => await evalJs("(function(){ var o=ISADClassroom._state().signout['" + CC + "']; var msg=document.getElementById('isdStuSignoutText'); return (!!(o.records&&o.records['2503408001'])) || !!(msg && msg.textContent); })()"), 15000, "签退远端核验回调");
  const farRes = await evalJs("(function(){ var o=ISADClassroom._state().signout['" + CC + "']; var msg=document.getElementById('isdStuSignoutText'); return {rec:!!(o.records&&o.records['2503408001']), msg:msg?msg.textContent:''}; })()");
  check("签退位置不在教室范围（约 1.1 公里外）时核验失败", farCall === true && farRes.rec === false && farRes.msg.indexOf("未通过") > -1, farRes);

  /* 回到教室附近再签退 */
  const near = { lat: so.anchor.lat + 0.0002, lng: so.anchor.lng };
  await geo(near.lat, near.lng, 8);
  await sleep(250);
  await evalJs("(function(){ return ISADClassroom.submitSignout(); })()");
  await waitFor(async () => await evalJs("(function(){ var o=ISADClassroom._state().signout['" + CC + "']; return !!(o.records && o.records['2503408001']); })()"), 12000, "签退落库");
  const outRec = await evalJs("(function(){ var o=ISADClassroom._state().signout['" + CC + "']; var r=o.records['2503408001']; var msg=document.getElementById('isdStuSignoutText'); return {name:r.name, locOk:r.locOk, distance:r.distance, accuracy:r.accuracy, method:r.method, msg:msg?msg.textContent:''}; })()");
  check("回到教室位置后仅点击签退即成功（无动态密码校验，记录距离/精度）", outRec.locOk === true && outRec.distance <= 60 && String(outRec.method).indexOf("免密码") > -1, outRec);

  /* ================= 七、教师端：出勤总览统计 ================= */
  await goto(PAGE + "?cfSeat=teacher");
  const sum = await evalJs("(function(){ var s=ISADClassroom._state(); var c=s.classes['" + CC + "']; var a=ISADClassroom.attendanceSummary(c); var rows={}; for(var i=0;i<a.rows.length;i++){ rows[a.rows[i].sid]={state:a.rows[i].state, manual:!!(a.rows[i].signin&&a.rows[i].signin.manual), out:!!a.rows[i].signout}; } var box=document.querySelector('.isd-att-overview'); var tbody=document.querySelector('.isd-att-table tbody'); return {total:a.total, signed:a.signed, manual:a.manual, signedOut:a.signedOut, full:a.full, signOnly:a.signOnly, unsigned:a.unsigned, unsignedOut:a.unsignedOut, absent:a.absent, signoutPublished:a.signoutPublished, r1:rows['2503408001'], r7:rows['2503408007'], hasOverview:!!box, tableRows:tbody?tbody.querySelectorAll('tr').length:-1, text:box?box.textContent.replace(/\\s+/g,' ').slice(0,160):''}; })()");
  check("出勤总览实时统计正确（完整出勤/已签到未签退/未签到/线下补签）",
    sum.signoutPublished === true && sum.signed >= 2 && sum.manual >= 1 && sum.signedOut === 1 && sum.full === 1 && sum.signOnly === 1 && sum.absent === sum.unsigned && sum.r1 && sum.r1.state === "完整出勤" && sum.r1.manual === true && sum.r1.out === true && sum.r7 && sum.r7.state === "已签到未签退",
    { total: sum.total, signed: sum.signed, manual: sum.manual, signedOut: sum.signedOut, full: sum.full, signOnly: sum.signOnly, unsigned: sum.unsigned, absent: sum.absent, r1: sum.r1, r7: sum.r7 });
  check("教师端页面渲染出勤总览表格（DOM 明细行数=班级人数）", sum.hasOverview === true && sum.tableRows === sum.total && sum.text.indexOf("出勤总览") > -1, { tableRows: sum.tableRows, total: sum.total, text: sum.text });

  /* 补丁入仓字段 */
  const patch = await evalJs("(function(){ var p=ISADClassroom.buildPatch(); var o=p['出勤总览']||{}; var so=(p['课堂签退']||[])[0]||{}; var db=(p['设备绑定']||[])[0]||{}; var rq=(p['设备更换申请']||[]); var st=rq.map(function(r){return r['状态'];}); return {keys:Object.keys(p), signCount:o['已签到'], full:o['完整出勤'], manual:o['线下补签'], detail:(o['名单明细']||[]).length, outMethod:so['核验方式'], outWin:so['窗口分钟'], bindSid:db['绑定学号'], bindReason:db['更换原因'], reqStatuses:st}; })()");
  check("过程化数据补丁包含 课堂签退/出勤总览/设备绑定/更换申请（含审批结果）",
    patch.keys.indexOf("课堂签退") > -1 && patch.keys.indexOf("出勤总览") > -1 && patch.keys.indexOf("设备绑定") > -1 &&
    patch.signCount >= 2 && patch.full >= 1 && patch.manual >= 1 && patch.detail === 2 &&
    String(patch.outMethod).indexOf("免动态密码") > -1 && patch.outWin === 5 &&
    patch.bindSid === "2503408001" && (patch.bindReason || "").length >= 4 &&
    patch.reqStatuses.indexOf("教师已同意") > -1 && patch.reqStatuses.indexOf("教师已拒绝") > -1, patch);

  /* 截图佐证 */
  try {
    const shot = await send("Page.captureScreenshot", { format: "png" }, sid);
    fs.writeFileSync(process.argv[2] || "v20-teacher-overview.png", Buffer.from(shot.data, "base64"));
  } catch (e) { console.log("WARN screenshot: " + e.message); }

  if (pageErrors.length) console.log("PAGE_EXCEPTIONS: " + JSON.stringify(pageErrors.slice(0, 5)));
  const failed = results.filter(r => !r.ok);
  console.log("SUMMARY: " + (results.length - failed.length) + "/" + results.length + " 通过" + (pageErrors.length ? "（页面异常 " + pageErrors.length + " 条）" : ""));
  await send("Browser.close");
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error("FATAL: " + e.message); process.exit(2); });
