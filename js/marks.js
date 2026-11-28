/* 标记题：手动收藏的题目集合，与错题本独立 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;

  const MK = QZ.marks = {};
  const el = id => document.getElementById(id);

  MK.filtered = [];
  MK.selected = new Set();
  MK.keyOf = e => e.key || (String(e.paperId || '') + '::' + String(e.qid || ''));

  MK.bind = function () {
    if (MK._bound) return;
    MK._bound = true;
    el('marksPaperFilter').addEventListener('change', () => { MK.selected.clear(); MK.render(); });
    el('marksSearch').addEventListener('input', () => { MK.selected.clear(); MK.render(); });
    el('btnMarksTrain').addEventListener('click', () => MK.train());
    el('btnMarksUnmarkSel').addEventListener('click', () => MK.unmarkSelected());
    el('btnMarksClear').addEventListener('click', () => MK.clearAll());

    el('marksList').addEventListener('change', e => {
      const cb = e.target.closest('.mark-check');
      if (!cb) return;
      if (cb.checked) MK.selected.add(cb.dataset.key);
      else MK.selected.delete(cb.dataset.key);
      const card = cb.closest('.wrong-entry');
      if (card) card.classList.toggle('picked', cb.checked);
      MK.updateSelUI();
    });

    el('marksList').addEventListener('click', async e => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const pid = btn.dataset.paper;
      const qid = btn.dataset.qid;
      const act = btn.dataset.act;
      if (act === 'unmark') {
        S.removeMark(pid, qid);
        MK.selected.delete(String(pid) + '::' + String(qid));
        MK.render();
        U.toast('已取消标记', 'success');
        if (QZ.practice && QZ.practice.session) QZ.practice.refreshMark();
      } else if (act === 'images') {
        MK.showImages(pid, qid);
      } else if (act === 'train-one') {
        const entry = S.getMarks().find(x => x.paperId === pid && x.qid === qid);
        if (entry) MK.trainOne(entry);
      }
    });
  };

  MK.updateSelUI = function () {
    const btn = el('btnMarksUnmarkSel');
    if (!btn) return;
    const n = MK.selected.size;
    btn.disabled = n === 0;
    btn.textContent = n ? `取消所选（${n}）` : '取消所选（0）';
  };

  MK.populatePapers = function (entries) {
    const sel = el('marksPaperFilter');
    const current = sel.value || 'all';
    const map = new Map();
    entries.forEach(e => {
      if (!map.has(e.paperId)) map.set(e.paperId, e.paperName || '未知试卷');
    });
    sel.innerHTML = ['<option value="all">全部试卷</option>'].concat(
      Array.from(map.entries()).map(([pid, name]) =>
        `<option value="${U.escape(pid)}">${U.escape(name)}</option>`)
    ).join('');
    sel.value = map.has(current) || current === 'all' ? current : 'all';
  };

  MK.render = function () {
    if (!el('marksList')) return;
    const all = S.getMarks();
    MK.populatePapers(all);
    const pid = el('marksPaperFilter').value;
    const keyword = el('marksSearch').value.trim().toLowerCase();

    let list = all.slice();
    if (pid && pid !== 'all') list = list.filter(e => e.paperId === pid);
    if (keyword) {
      list = list.filter(e =>
        String(e.title || '').toLowerCase().indexOf(keyword) >= 0 ||
        String(e.qid || '').toLowerCase().indexOf(keyword) >= 0 ||
        String(e.analysis || '').toLowerCase().indexOf(keyword) >= 0
      );
    }
    MK.filtered = list;

    // 移除已不存在的选中项
    const validKeys = new Set(all.map(MK.keyOf));
    Array.from(MK.selected).forEach(k => { if (!validKeys.has(k)) MK.selected.delete(k); });
    MK.updateSelUI();

    const empty = el('marksEmpty');
    if (!list.length) {
      el('marksList').innerHTML = '';
      empty.hidden = false;
      empty.querySelector('h3').textContent = all.length ? '没有符合筛选的标记题' : '还没有标记题目';
      empty.querySelector('p').textContent = all.length
        ? '试试调整试卷或搜索关键词。'
        : '刷题时点击题目右上角的「☆ 标记」，重点题目就会收集到这里。';
      return;
    }
    empty.hidden = true;

    el('marksList').innerHTML = list.map(entry => {
      const letters = U.letters((entry.options || []).length);
      const opts = letters.map((l, i) =>
        `<span>${l}. ${QZ.fmt.render(entry.options[i] || '')}</span>`
      ).join('');
      const images = (entry.imgList || []).length || (entry.imgIdList || []).length;
      const key = MK.keyOf(entry);
      const picked = MK.selected.has(key);
      return `<article class="wrong-entry${picked ? ' picked' : ''}">
        <div class="wrong-entry-main">
          <div class="wrong-entry-head">
            <label class="mark-pick" title="选择该题">
              <input type="checkbox" class="mark-check" data-key="${U.escape(key)}" aria-label="选择该题" ${picked ? 'checked' : ''}>
            </label>
            <span class="mark-star">★</span>
            <span class="wrong-qid">题号 ${U.escape(entry.qid)}</span>
            <span class="wrong-paper">${U.escape(entry.paperName)}</span>
            <span class="wrong-time">${U.escape(U.shortTime(entry.markedAt || ''))}</span>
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
          <button class="btn btn-sm btn-primary" data-act="train-one" data-paper="${U.escape(entry.paperId)}" data-qid="${U.escape(entry.qid)}">答这道题</button>
          ${images ? `<button class="btn btn-sm btn-ghost" data-act="images" data-paper="${U.escape(entry.paperId)}" data-qid="${U.escape(entry.qid)}">查看配图（${images}）</button>` : ''}
          <button class="btn btn-sm btn-danger-ghost" data-act="unmark" data-paper="${U.escape(entry.paperId)}" data-qid="${U.escape(entry.qid)}">取消标记</button>
        </div>
      </article>`;
    }).join('');
  };

  MK.showImages = async function (paperId, qid) {
    const entry = S.getMarks().find(x => x.paperId === paperId && x.qid === qid);
    if (!entry) return;
    const urls = await S.resolveImages(paperId, entry);
    if (!urls.length) return U.toast('这条标记题没有配图', 'warn');
    await U.modal({
      title: '标记题配图',
      wide: true,
      body: `<div style="display:flex;flex-direction:column;gap:12px">${urls.map(src => `<img src="${src}" alt="配图" style="display:block;max-width:100%;border:1px solid var(--line);border-radius:8px">`).join('')}</div>`,
      buttons: [{ label: '关闭', variant: 'btn-ghost', value: true }]
    });
  };

  MK.train = function () {
    if (!MK.filtered.length) {
      U.toast('当前筛选没有标记题可刷', 'warn');
      return;
    }
    QZ.practice.startTraining(MK.filtered, 'sequence', 'marks', {
      label: '标记题训练',
      paperName: '标记题专项训练'
    });
  };

  MK.trainOne = function (entry) {
    if (!entry) return;
    QZ.practice.startTraining([entry], 'sequence', 'marks', {
      label: '标记题训练',
      paperName: '标记题专项训练'
    });
  };

  MK.unmarkSelected = async function () {
    const keys = Array.from(MK.selected);
    if (!keys.length) return U.toast('请先勾选要取消标记的题目', 'warn');
    const ok = await U.confirm({
      title: '取消所选标记？',
      message: `将取消 ${keys.length} 道题的标记，不会影响题库与错题本。`,
      confirmText: '取消标记', danger: true
    });
    if (!ok) return;
    const list = S.getMarks().filter(e => keys.indexOf(MK.keyOf(e)) < 0);
    S.saveMarks(list);
    MK.selected.clear();
    MK.render();
    if (QZ.practice && QZ.practice.session) QZ.practice.refreshMark();
    U.toast('已取消所选标记', 'success');
  };

  MK.clearAll = async function () {
    const entries = S.getMarks();
    if (!entries.length) return U.toast('还没有标记题目', 'warn');
    const ok = await U.confirm({
      title: '清空标记题？',
      message: `将移除全部 ${entries.length} 条标记（不会影响题库与错题本）。`,
      confirmText: '全部清空', danger: true
    });
    if (!ok) return;
    S.clearMarks();
    MK.selected.clear();
    MK.render();
    U.toast('标记题已清空', 'success');
  };
})();