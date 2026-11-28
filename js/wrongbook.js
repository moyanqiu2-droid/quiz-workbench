/* 错题本：筛选、掌握标记、导出导入、专项训练入口 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;

  const WB = QZ.wrongbook = {};
  const el = id => document.getElementById(id);

  WB.filtered = [];

  WB.bind = function () {
    if (WB._bound) return;
    WB._bound = true;
    el('wrongPaperFilter').addEventListener('change', () => WB.render());
    el('wrongStatusFilter').addEventListener('change', () => WB.render());
    el('wrongSearch').addEventListener('input', () => WB.render());
    el('btnWrongTrain').addEventListener('click', () => WB.train());
    el('btnWrongExport').addEventListener('click', () => WB.exportBook());
    el('btnWrongImport').addEventListener('click', () => el('wrongImportInput').click());
    el('wrongImportInput').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) WB.importBook(f);
      e.target.value = '';
    });
    el('btnWrongClear').addEventListener('click', () => WB.clearAll());

    el('wrongList').addEventListener('click', async e => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const pid = btn.dataset.paper;
      const qid = btn.dataset.qid;
      const act = btn.dataset.act;
      if (act === 'master') {
        const entry = S.getWrongBook().find(x => x.paperId === pid && x.qid === qid);
        if (!entry) return;
        S.updateWrong(pid, qid, { mastered: !entry.mastered });
        WB.render();
        U.toast(entry.mastered ? '已取消掌握标记' : '已标记为掌握', 'success');
      } else if (act === 'delete') {
        const ok = await U.confirm({
          title: '删除这条错题？',
          message: '错题只有在手动删除时才会移除，删除后不可恢复。',
          confirmText: '删除', danger: true
        });
        if (!ok) return;
        S.removeWrong(pid, qid);
        WB.render();
        U.toast('已删除该错题', 'success');
      } else if (act === 'images') {
        WB.showImages(pid, qid);
      }
    });
  };

  WB.populatePapers = function (entries) {
    const sel = el('wrongPaperFilter');
    const current = sel.value || 'all';
    const map = new Map();
    entries.forEach(e => {
      if (!map.has(e.paperId)) map.set(e.paperId, e.paperName || '未知试卷');
    });
    const options = ['<option value="all">全部试卷</option>'].concat(
      Array.from(map.entries()).map(([pid, name]) =>
        `<option value="${U.escape(pid)}">${U.escape(name)}</option>`)
    );
    sel.innerHTML = options.join('');
    sel.value = map.has(current) || current === 'all' ? current : 'all';
  };

  WB.render = function () {
    if (!el('wrongList')) return;
    const all = S.getWrongBook();
    WB.populatePapers(all);
    const pid = el('wrongPaperFilter').value;
    const status = el('wrongStatusFilter').value;
    const keyword = el('wrongSearch').value.trim().toLowerCase();

    let list = all.slice();
    if (pid && pid !== 'all') list = list.filter(e => e.paperId === pid);
    if (status === 'mastered') list = list.filter(e => e.mastered);
    else if (status === 'unmastered') list = list.filter(e => !e.mastered);
    if (keyword) {
      list = list.filter(e =>
        String(e.title || '').toLowerCase().indexOf(keyword) >= 0 ||
        String(e.qid || '').toLowerCase().indexOf(keyword) >= 0 ||
        String(e.analysis || '').toLowerCase().indexOf(keyword) >= 0 ||
        String(e.remark || '').toLowerCase().indexOf(keyword) >= 0
      );
    }
    WB.filtered = list;

    const empty = el('wrongEmpty');
    if (!list.length) {
      el('wrongList').innerHTML = '';
      empty.hidden = false;
      empty.querySelector('h3').textContent = all.length ? '没有符合筛选的错题' : '错题本是空的';
      empty.querySelector('p').textContent = all.length
        ? '试试调整试卷、状态或搜索关键词。'
        : '刷题或模考中答错的题目会自动收录在这里，供你反复训练。';
      return;
    }
    empty.hidden = true;

    el('wrongList').innerHTML = list.map(entry => {
      const letters = U.letters((entry.options || []).length);
      const opts = letters.map((l, i) =>
        `<span>${l}. ${QZ.fmt.render(entry.options[i] || '')}</span>`
      ).join('');
      const images = (entry.imgList || []).length || (entry.imgIdList || []).length;
      return `<article class="wrong-entry ${entry.mastered ? 'mastered' : ''}">
        <div class="wrong-entry-main">
          <div class="wrong-entry-head">
            <span class="wrong-qid">题号 ${U.escape(entry.qid)}</span>
            <span class="wrong-paper">${U.escape(entry.paperName)}</span>
            ${entry.mastered ? '<span class="mastered-chip">已掌握</span>' : ''}
            <span class="wrong-count">错 ${entry.wrongCount || 1} 次</span>
            <span class="wrong-time">${U.escape(U.shortTime(entry.lastWrongTime || ''))}</span>
          </div>
          <div class="wrong-title">${QZ.fmt.render(entry.title || '（题干为空）')}</div>
          ${opts ? `<div class="wrong-options-line">${opts}</div>` : ''}
          <details class="wrong-detail">
            <summary>查看答案与解析</summary>
            <div class="wrong-detail-body"><b>正确答案：${U.escape(entry.answer || U.answerText(entry) || '未标注')}</b>
              ${entry.analysis ? '<br>' + QZ.fmt.render(entry.analysis) : '<br>（无解析）'}</div>
          </details>
        </div>
        <div class="wrong-entry-actions">
          ${images ? `<button class="btn btn-sm btn-ghost" data-act="images" data-paper="${U.escape(entry.paperId)}" data-qid="${U.escape(entry.qid)}">查看配图（${images}）</button>` : ''}
          <button class="btn btn-sm btn-ghost" data-act="master" data-paper="${U.escape(entry.paperId)}" data-qid="${U.escape(entry.qid)}">${entry.mastered ? '取消掌握' : '标记已掌握'}</button>
          <button class="btn btn-sm btn-danger-ghost" data-act="delete" data-paper="${U.escape(entry.paperId)}" data-qid="${U.escape(entry.qid)}">删除</button>
        </div>
      </article>`;
    }).join('');
  };

  WB.showImages = async function (paperId, qid) {
    const entry = S.getWrongBook().find(x => x.paperId === paperId && x.qid === qid);
    if (!entry) return;
    const urls = await S.resolveImages(paperId, entry);
    if (!urls.length) return U.toast('这条错题没有配图', 'warn');
    await U.modal({
      title: '错题配图',
      wide: true,
      body: `<div style="display:flex;flex-direction:column;gap:12px">${urls.map(src => `<img src="${src}" alt="配图" style="display:block;max-width:100%;border:1px solid var(--line);border-radius:8px">`).join('')}</div>`,
      buttons: [{ label: '关闭', variant: 'btn-ghost', value: true }]
    });
  };

  WB.train = function () {
    if (!WB.filtered.length) {
      U.toast('当前筛选没有错题可训练', 'warn');
      return;
    }
    QZ.practice.startTraining(WB.filtered, 'sequence', 'wrongbook');
  };

  WB.exportBook = function () {
    const entries = S.getWrongBook();
    if (!entries.length) return U.toast('错题本为空，无需导出', 'warn');
    U.downloadJSON({
      schemaVersion: 1,
      type: 'quiz-wrong-book',
      exportedAt: U.now(),
      entries
    }, '错题本_' + U.dateStamp() + '.json');
    U.toast('错题本已导出', 'success');
  };

  WB.importBook = async function (file) {
    let data;
    try {
      data = JSON.parse(await U.readText(file));
    } catch (e) {
      return U.alert('导入失败', '文件不是有效的 JSON：' + e.message);
    }
    const incoming = Array.isArray(data) ? data
      : (data && Array.isArray(data.entries)) ? data.entries
        : (data && Array.isArray(data.wrongBook)) ? data.wrongBook : null;
    if (!incoming || !incoming.length) return U.alert('导入失败', '未找到错题条目。');
    const ok = await U.confirm({
      title: '导入错题本',
      message: `将合并 ${incoming.length} 条错题记录。同一试卷同一题号会保留错误次数较多的一份，原有错题不会被清空。`,
      confirmText: '合并导入'
    });
    if (!ok) return;

    const list = S.getWrongBook();
    incoming.forEach(raw => {
      const entry = S.normalizeWrongEntry(raw);
      const i = S.findWrong(list, entry.paperId, entry.qid);
      if (i >= 0) {
        const old = list[i];
        list[i] = Object.assign(old, {
          title: entry.title || old.title,
          remark: entry.remark || old.remark,
          options: entry.options.length ? entry.options : old.options,
          answer: entry.answer || old.answer,
          analysis: entry.analysis || old.analysis,
          imgList: entry.imgList.length ? entry.imgList : old.imgList,
          imgIdList: entry.imgIdList.length ? entry.imgIdList : old.imgIdList,
          wrongCount: Math.max(old.wrongCount || 1, entry.wrongCount),
          lastWrongTime: entry.lastWrongTime || old.lastWrongTime,
          mastered: !!entry.mastered
        });
      } else {
        list.unshift(entry);
      }
    });
    const res = S.saveWrongBook(list);
    WB.render();
    U.toast(res === 'slim' ? '已导入（存储接近上限，已省略部分配图）' : '错题本已导入', 'success', 3200);
  };

  WB.clearAll = async function () {
    const entries = S.getWrongBook();
    if (!entries.length) return U.toast('错题本已经是空的', 'warn');
    const ok = await U.confirm({
      title: '清空错题本？',
      message: `将永久删除全部 ${entries.length} 条错题记录，此操作无法撤销。`,
      note: '只有你主动删除时错题才会消失；重置练习或重新模考不会清空错题本。',
      confirmText: '全部清空', danger: true
    });
    if (!ok) return;
    S.clearWrong();
    WB.render();
    U.toast('错题本已清空', 'success');
  };
})();
