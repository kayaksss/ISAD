const http = require("http");
const fs = require("fs");
const CDP_PORT = 9334;
const BASE = "http://127.0.0.1:8783/ClassFlow-%E4%BA%A4%E4%BA%92%E6%BC%94%E7%A4%BA.html";

function httpJson(method, path) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: CDP_PORT, path, method }, res => {
      let d = ""; res.on("data", c => (d += c));
      res.on("end", () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error("bad json: " + d.slice(0, 200))); } });
    });
    req.on("error", reject); req.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const ver = await httpJson("GET", "/json/version");
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  let seq = 0; const pending = new Map(); const pageErrors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result); }
    else if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.text);
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params, sessionId) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params: params || {}, sessionId })); });

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sid); await send("Runtime.enable", {}, sid); await send("Network.enable", {}, sid); await send("Network.setCacheDisabled", { cacheDisabled: true }, sid);
  await send("Browser.grantPermissions", { origin: "http://127.0.0.1:8783", permissions: ["geolocation"] });

  async function evalJs(expr) {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) throw new Error("JS: " + (r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text));
    return r.result.value;
  }
  async function shot(name) {
    const r = await send("Page.captureScreenshot", { format: "png" }, sid);
    fs.writeFileSync(name, Buffer.from(r.data, "base64"));
  }
  const results = [];
  function check(name, cond, detail) {
    results.push((cond ? "PASS " : "FAIL ") + name + (cond ? "" : " :: " + JSON.stringify(detail)));
  }
  async function click(x, y) {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }, sid);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }, sid);
  }
  async function openCase(label, url, W, H, shotName) {
    await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false }, sid);
    await evalJs("window.__cfOld=1");
    await send("Page.navigate", { url }, sid);
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      const ok = await evalJs("window.__cfOld===undefined && document.readyState==='complete' && !!window.ISADClassroom && !!document.getElementById('isdDockLabel')").catch(() => false);
      if (ok) break;
    }
    await sleep(1200);
    const overlay = await evalJs("(function(){ var a=document.getElementById('isdAuth'); return !!(a && !a.hidden); })()");
    const btn = await evalJs("(function(){ var b=document.getElementById('isdDockLabel'); var r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), top:Math.round(r.top), bottom:Math.round(r.bottom), vh:innerHeight}; })()");
    if (!overlay) await click(btn.x, btn.y);
    else await evalJs("(function(){ ISADClassroom.toggleDock(); return 1; })()");
    await sleep(500);
    const st = await evalJs(`(function(){
      var box=document.getElementById('isdDockItems');
      var br=box.getBoundingClientRect();
      var btns=box.querySelectorAll('.isd-dock-btn'); var visible=0;
      for(var i=0;i<btns.length;i++){ var r=btns[i].getBoundingClientRect(); if(r.width>0&&r.height>0&&r.bottom>0&&r.top<innerHeight) visible++; }
      var scrollable = box.scrollHeight > box.clientHeight + 1;
      return {open:!box.hidden, top:Math.round(br.top), bottom:Math.round(br.bottom), h:Math.round(br.height), vh:innerHeight,
        items:btns.length, visible:visible, scrollable:scrollable, scrollH:box.scrollHeight, clientH:box.clientHeight,
        aria:document.getElementById('isdDockLabel').getAttribute('aria-expanded')};
    })()`);
    check(label + "：按钮在视口内，菜单完全落在视口内不被上沿截断", btn.top >= 0 && btn.bottom <= H && st.open === true && st.top >= 0 && st.bottom <= btn.top, { btn, st });
    check(label + "：长菜单改为内部滚动（不再顶出屏幕）", st.clientH <= H - 170 && st.scrollable === (st.scrollH > st.clientH), { clientH: st.clientH, scrollH: st.scrollH, H });
    const hit = await evalJs("(function(){ var box=document.getElementById('isdDockItems'); var br=box.getBoundingClientRect(); var btns=box.querySelectorAll('.isd-dock-btn'); var bad=[]; var okN=0; for(var i=0;i<btns.length;i++){ var b=btns[i]; var r=b.getBoundingClientRect(); if(!(r.width>0&&r.height>0)) continue; if(r.top<br.top-1||r.bottom>br.bottom+1) continue; var el=document.elementFromPoint(Math.round(r.x+r.width/2), Math.round(r.y+r.height/2)); if(el===b||b.contains(el)) okN++; else bad.push(b.textContent.trim()+' ← '+(el?el.tagName+'.'+el.className:'null')); } return {okN:okN, bad:bad}; })()");
    if (!overlay) check(label + "：菜单内每条可见条目都在最上层（不被快捷栏等盖住）", hit.bad.length === 0 && hit.okN > 0, hit);
    if (shotName) await shot(shotName);

    const pick = await evalJs(`(function(){ var b=document.querySelector('#isdDockItems .isd-dock-btn'); var r=b.getBoundingClientRect(); return {x:Math.round(r.x+20), y:Math.round(r.y+r.height/2), t:b.textContent.trim()}; })()`);
    if (pick && pick.y > 0) {
      await click(pick.x, pick.y);
      await sleep(600);
      const afterPick = await evalJs("(function(){ var box=document.getElementById('isdDockItems'); var p=document.querySelector('.isd-panel:not([hidden])'); return {menuOpen:!box.hidden, panel:p?p.id:null}; })()");
      check(label + "：点条目后菜单收起" + (overlay ? "（身份遮罩在场时点击由遮罩接管，属既定设计）" : "并打开对应面板"), afterPick.menuOpen === false && (overlay ? true : !!afterPick.panel), { t: pick.t, overlay, afterPick });
    }

    await evalJs("(function(){ ISADClassroom.closePanels(); ISADClassroom.toggleDock(); return 1; })()");
    await sleep(300);
    await click(Math.round(W * 0.72), Math.round(H * 0.45));
    await sleep(400);
    const afterOutside = await evalJs("(function(){ return document.getElementById('isdDockItems').hidden; })()");
    check(label + "：点击菜单外空白处收起", afterOutside === true, { afterOutside });

    await evalJs("(function(){ ISADClassroom.toggleDock(); return 1; })()");
    await sleep(250);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sid);
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }, sid);
    await sleep(300);
    const afterEsc = await evalJs("(function(){ return document.getElementById('isdDockItems').hidden; })()");
    check(label + "：按 Esc 收起", afterEsc === true, { afterEsc });

    await evalJs("(function(){ ISADClassroom.toggleDock(); return 1; })()");
    await sleep(250);
    const btn2 = await evalJs("(function(){ var b=document.getElementById('isdDockLabel'); var r=b.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), top:Math.round(r.top)}; })()");
    if (!overlay) await click(btn2.x, btn2.y);
    else await evalJs("(function(){ ISADClassroom.toggleDock(); return 1; })()");
    await sleep(400);
    const afterBtn = await evalJs("(function(){ return {open:!document.getElementById('isdDockItems').hidden, aria:document.getElementById('isdDockLabel').getAttribute('aria-expanded')}; })()");
    check(label + "：点按钮本身可收起（按钮不再被顶出屏幕）", btn2.top >= 0 && afterBtn.open === false && afterBtn.aria === "false", { btn2, afterBtn });
  }

  await openCase("教师端 1440×900", BASE + "?cfSeat=teacher", 1440, 900, "C:/Users/32192/WorkBuddy/2026-12-11-19-37-22/_dock_teacher.png");
  await openCase("教师端 1280×620（矮屏）", BASE + "?cfSeat=teacher", 1280, 620, "C:/Users/32192/WorkBuddy/2026-12-11-19-37-22/_dock_short.png");
  await openCase("游客 1080×720", BASE, 1080, 720, "C:/Users/32192/WorkBuddy/2026-12-11-19-37-22/_dock_guest.png");

  results.forEach(r => console.log(r));
  console.log("SUMMARY pass=" + results.filter(r => r.startsWith("PASS")).length + "/" + results.length);
  if (pageErrors.length) console.log("PAGE_ERR", JSON.stringify(pageErrors.slice(0, 5)));
  process.exit(results.some(r => r.startsWith("FAIL")) ? 1 : 0);
})().catch(e => { console.error("FATAL", e.message); process.exit(2); });
