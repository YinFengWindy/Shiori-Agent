"""Fixed same-origin pairing resources; the shared chat client arrives in A3."""

PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>连接 Shiori</title><link rel="stylesheet" href="/pair.css"><script src="/pair.js" defer></script></head>
<body><main><h1>连接 Shiori</h1><p id="status" role="status">正在检查连接…</p>
<form id="pair" hidden><label for="name">设备名称</label><input id="name" name="name" value="我的手机" maxlength="80" required autocomplete="off">
<button type="submit">配对此设备</button></form><button id="retry" type="button" hidden>重新检查</button></main></body></html>"""

SCRIPT = """'use strict';
(() => {
  let ticket = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  const status = document.getElementById('status');
  const form = document.getElementById('pair');
  const retry = document.getElementById('retry');
  async function check() {
    retry.hidden = true;
    try {
      const response = await fetch('/api/session', {credentials: 'same-origin', cache: 'no-store'});
      if (response.ok) {
        const data = await response.json();
        status.textContent = `已连接 · ${data.device.name}`;
        form.hidden = true;
        ticket = '';
      } else if (response.status === 401) {
        status.textContent = ticket ? '请确认配对此设备' : '未配对，请在电脑端生成新的二维码';
        form.hidden = !ticket;
      } else {
        throw new Error('连接不可用');
      }
    } catch {
      status.textContent = '无法连接电脑，请检查电脑和网络';
      form.hidden = true;
      retry.hidden = false;
    }
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const response = await fetch('/api/pair', {method:'POST', credentials:'same-origin', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ticket, name:document.getElementById('name').value})});
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '配对失败');
      ticket = '';
      await check();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : '配对失败，请重新生成二维码';
    } finally {
      button.disabled = false;
    }
  });
  retry.addEventListener('click', check);
  check();
})();"""

STYLE = """:root{color-scheme:light dark;font:16px system-ui,sans-serif}
body{margin:0;min-height:100dvh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{width:min(24rem,calc(100% - 3rem));padding-block:2rem}h1{font-size:1.5rem}
form:not([hidden]){display:grid;gap:1rem}input,button{font:inherit;min-height:3rem;padding:.5rem .75rem;border:1px solid GrayText;border-radius:.5rem;background:Field;color:FieldText}
button{cursor:pointer}button:disabled{opacity:.6}input:focus-visible,button:focus-visible{outline:3px solid Highlight;outline-offset:3px}
#status{line-height:1.6;overflow-wrap:anywhere}[hidden]{display:none!important}"""
