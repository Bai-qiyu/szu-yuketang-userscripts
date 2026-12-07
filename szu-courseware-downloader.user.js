// ==UserScript==
// @name         深大畅课 课件批量下载
// @namespace    szu-lms-dl
// @version      1.0
// @description  在课程页面右下角添加按钮，批量下载本课程学习活动里的课件附件
// @match        https://lms.szu.edu.cn/course/*
// @grant        GM_xmlhttpRequest
// @connect      media2.szu.edu.cn
// @connect      szu.edu.cn
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const courseId = (location.pathname.match(/course\/(\d+)/) || [])[1];
  if (!courseId) return;

  const getJSON = async (u) => {
    const r = await fetch(u, { credentials: 'include' });
    if (!r.ok) throw new Error(r.status + ' ' + u);
    return r.json();
  };
  const unwrap = (u) => {
    if (!u) return null;
    try {
      const x = new URL(u, location.origin);
      return x.searchParams.get('file') || x.href;
    } catch { return u; }
  };
  const safe = (s) => String(s).replace(/[\\/:*?"<>|]/g, '_').trim();

  async function resolveUrl(act, up) {
    const q = `preview=true&refer_id=${act.id}&refer_type=learning_activity`;
    const cands = [
      `/api/uploads/reference/${up.reference_id}/url?${q}`,
      `/api/uploads/${up.id}/url?${q}`,
      `/api/uploads/reference/document/${up.reference_id}/url?${q}`,
    ];
    for (const c of cands) {
      try {
        const r = await getJSON(c);
        const u = unwrap(r.url || (r.data && r.data.url));
        if (u) return u;
      } catch (e) { /* next */ }
    }
    return null;
  }

  function saveCrossOrigin(url, filename) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        onload: (res) => {
          if (res.status !== 200) return reject(new Error('HTTP ' + res.status));
          const a = document.createElement('a');
          a.href = URL.createObjectURL(res.response);
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
          resolve();
        },
        onerror: reject,
      });
    });
  }

  async function collect(log) {
    const data = await getJSON(`/api/courses/${courseId}/activities?sub_course_id=0`);
    const acts = data.activities || data;
    const list = [];
    for (const a of acts) for (const up of a.uploads || []) list.push({ a, up });
    log(`发现 ${list.length} 个附件`);
    return list;
  }

  // ---------- UI ----------
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;background:#fff;border:1px solid #ccc;border-radius:8px;padding:8px;box-shadow:0 2px 8px rgba(0,0,0,.2);font-size:12px;width:280px';
  box.innerHTML = `
    <div style="font-weight:bold;margin-bottom:6px">📥 课件批量下载</div>
    <input id="szu-filter" placeholder="文件名过滤(可留空，如 pdf 或 第五章)" style="width:100%;box-sizing:border-box;margin-bottom:6px">
    <button id="szu-dl">下载全部</button>
    <button id="szu-cur">只下当前活动</button>
    <div id="szu-log" style="max-height:160px;overflow:auto;margin-top:6px;white-space:pre-wrap;color:#333"></div>`;
  document.body.appendChild(box);
  const logEl = box.querySelector('#szu-log');
  const log = (t) => { logEl.textContent += t + '\n'; logEl.scrollTop = 1e9; };

  async function run(onlyCurrent) {
    logEl.textContent = '';
    try {
      const kw = box.querySelector('#szu-filter').value.trim().toLowerCase();
      const curId = (location.hash.match(/\/(\d+)/) || [])[1];
      let list = await collect(log);
      if (onlyCurrent) list = list.filter(({ a }) => String(a.id) === curId);
      if (kw) list = list.filter(({ up, a }) => (up.name + a.title).toLowerCase().includes(kw));
      log(`准备下载 ${list.length} 个`);
      let ok = 0;
      for (const { a, up } of list) {
        const url = await resolveUrl(a, up);
        if (!url) { log('✘ 无链接: ' + up.name); continue; }
        try {
          await saveCrossOrigin(url, safe(up.name));
          ok++; log('✔ ' + up.name);
        } catch (e) { log('✘ ' + up.name + ' ' + e.message); }
        await new Promise((r) => setTimeout(r, 800));
      }
      log(`完成：成功 ${ok}/${list.length}`);
    } catch (e) {
      log('出错: ' + e.message);
    }
  }
  box.querySelector('#szu-dl').onclick = () => run(false);
  box.querySelector('#szu-cur').onclick = () => run(true);
})();
