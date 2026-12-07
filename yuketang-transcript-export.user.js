// ==UserScript==
// @name         雨课堂讲稿导出
// @namespace    local.yuketang.transcripts
// @version      1.0.1
// @description  将当前课程的视频讲稿批量导出为 Markdown
// @match        https://www.yuketang.cn/ai-workspace/lms-graph/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  let running = false;
  let cancelled = false;

  const panel = document.createElement('div');
  panel.style.cssText = [
    'position:fixed', 'right:20px', 'bottom:24px', 'z-index:2147483647',
    'background:white', 'color:#222', 'padding:12px', 'border-radius:8px',
    'box-shadow:0 2px 12px #0003', 'font:14px sans-serif', 'max-width:300px'
  ].join(';');

  const button = document.createElement('button');
  button.textContent = '导出课程讲稿 MD';
  button.style.cssText = 'background:#1d4ed8;color:white;padding:8px 12px;border:0;border-radius:5px;cursor:pointer';

  const status = document.createElement('div');
  status.style.marginTop = '6px';
  status.setAttribute('role', 'status');
  panel.append(button, status);
  document.body.append(panel);

  function getLessons() {
    return [...document.querySelectorAll('.nav-item-leaf-box .leaf-item')]
      .filter(item => item.querySelector('.leaf-item-tag')?.textContent.trim() === '视频')
      .map(element => ({
        element,
        name: element.querySelector('.leaf-item-title')?.textContent.trim()
      }))
      .filter(lesson => lesson.name);
  }

  function getRows() {
    const lists = [...document.querySelectorAll('.draft-list')];
    const drafts = lists.map(list =>
      [...list.querySelectorAll('.draft-item')]
        .map(item => ({
          time: item.querySelector('.draft-time')?.textContent.trim(),
          text: item.querySelector('.draft-content')?.textContent.trim()
        }))
        .filter(row => row.time && row.text)
    );
    return drafts.sort((a, b) => b.length - a.length)[0] || [];
  }

  function fingerprint(rows) {
    return JSON.stringify([rows.length, ...rows.slice(0, 3), rows.at(-1)]);
  }

  async function waitFor(read, timeout) {
    const deadline = Date.now() + timeout;
    while (!cancelled && Date.now() < deadline) {
      const result = read();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return null;
  }

  function pauseOnPlay(event) {
    if (event.target instanceof HTMLVideoElement) {
      event.target.pause();
    }
  }

  function saveMarkdown(results, failures, total) {
    const lines = [
      '# 雨课堂课程讲稿', '',
      `已导出 ${results.length} / ${total} 节讲稿。`, '',
      '## 目录', ''
    ];

    for (const lesson of results) {
      const label = lesson.name.replace(/[\\[\]]/g, '\\$&');
      lines.push(`- [${label}](#lesson-${lesson.number})`);
    }

    if (failures.length) {
      lines.push('', '## 未导出的课节', '');
      for (const { name, reason } of failures) {
        lines.push(`- ${name}（${reason}）`);
      }
    }

    for (const { number, name, url, rows } of results) {
      lines.push(
        '', `<a id="lesson-${number}"></a>`, '',
        `## ${number}. ${name}`, '',
        `[雨课堂原视频](${url})`, ''
      );

      for (const { time, text } of rows) {
        lines.push(`- **${time}** ${text.replace(/\r?\n/g, '\n  ')}`);
      }
    }

    const blob = new Blob([lines.join('\n') + '\n'], {
      type: 'text/markdown;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = '雨课堂-课程讲稿.md';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  button.addEventListener('click', async () => {
    if (running) {
      cancelled = true;
      status.textContent = '正在保存已读取的讲稿…';
      return;
    }

    const lessons = getLessons();
    if (!lessons.length) {
      status.textContent = '请先打开视频页并展开左侧课程目录。';
      return;
    }

    running = true;
    cancelled = false;
    button.textContent = '停止并保存';

    const results = [];
    const failures = [];

    document.addEventListener('play', pauseOnPlay, true);
    document.querySelectorAll('video').forEach(video => video.pause());

    try {
      // 从末节开始切换，让第一节也能通过网址变化确认身份。
      if (lessons.length > 1) {
        const initialUrl = location.href;
        const initialDraft = fingerprint(getRows());
        lessons.at(-1).element.click();

        const switched = await waitFor(() => location.href !== initialUrl, 3500);
        if (switched) {
          await waitFor(() => {
            const rows = getRows();
            return rows.length && fingerprint(rows) !== initialDraft;
          }, 8000);
        }
      }

      for (const [index, lesson] of lessons.entries()) {
        const { name } = lesson;
        const number = index + 1;

        if (cancelled) {
          failures.push({ name, reason: '已停止，尚未读取' });
          continue;
        }

        status.textContent = `正在读取 ${number}/${lessons.length}：${name}`;
        const current = getLessons()[index];
        if (current?.name !== name) {
          failures.push({ name, reason: '目录已变化' });
          continue;
        }

        const oldUrl = location.href;
        const oldDraft = fingerprint(getRows());
        current.element.click();

        const changedUrl = await waitFor(() => {
          return location.href !== oldUrl ? location.href : null;
        }, 3500);

        if (!changedUrl && lessons.length > 1) {
          failures.push({ name, reason: '未切换到该视频' });
          continue;
        }

        const url = changedUrl || location.href;
        let lastDraft = '';
        let readyAt = 0;

        const rows = await waitFor(() => {
          if (location.href !== url) return null;

          const currentRows = getRows();
          const signature = fingerprint(currentRows);
          // 切课后页面可能短暂保留上一节的讲稿。
          if (!currentRows.length || (changedUrl && signature === oldDraft)) {
            readyAt = 0;
            return null;
          }
          if (!readyAt || signature !== lastDraft) {
            readyAt = Date.now();
            lastDraft = signature;
          }
          return Date.now() - readyAt >= 400 ? currentRows : null;
        }, 15000);

        if (rows) {
          results.push({ number, name, url, rows });
        } else {
          failures.push({ name, reason: cancelled ? '读取中止' : '讲稿未加载或不可用' });
        }
      }

      if (results.length) {
        saveMarkdown(results, failures, lessons.length);
      }
      status.textContent = `已读取 ${results.length}/${lessons.length} 节，${failures.length} 节未导出。`;
    } catch (error) {
      if (results.length) saveMarkdown(results, failures, lessons.length);
      status.textContent = `导出中断，已读取 ${results.length} 节。`;
      console.error('雨课堂讲稿导出', error);
    } finally {
      document.removeEventListener('play', pauseOnPlay, true);
      button.textContent = '导出课程讲稿 MD';
      running = false;
    }
  });
})();