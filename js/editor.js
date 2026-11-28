/* 入库后题目编辑：就地修改题干、选项、答案与解析，并同步错题本/标记题 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;
  const ED = QZ.editor = {};
  const el = id => document.getElementById(id);

  let paper = null;
  let current = -1;

  function list() {
    return (paper && paper.questionList) || [];
  }

  function visibleIndexes() {
    const all = list();
    const box = el('edSearch');
    const kw = box ? String(box.value || '').trim().toLowerCase() : '';
    if (!kw) return all.map((_, i) => i);
    return all.map((_, i) => i).filter(i => {
      const q = all[i];
      return (q.qid + ' ' + (q.title || '') + ' ' + (q.analysis || '')).toLowerCase().indexOf(kw) >= 0;
    });
  }

  ED.renderList = function () {
    const host = el('edList');
    if (!host) return;
    const idxs = visibleIndexes();
    if (!idxs.length) {
      host.innerHTML = '<p class="muted" style="padding:12px">没有匹配的题目</p>';
      return;
    }
    host.innerHTML = idxs.map(i => {
      const q = list()[i];
      return `<button type="button" class="ed-item${i === current ? ' active' : ''}" data-idx="${i}">
        <b>${U.escape(q.qid)}</b>
        <span>${U.escape((q.title || '（空题干）').slice(0, 34))}</span>
      </button>`;
    }).join('');
    host.querySelectorAll('.ed-item').forEach(btn => {
      btn.addEventListener('click', () => {
        current = Number(btn.dataset.idx);
        ED.renderList();
        ED.renderForm();
      });
    });
  };

  ED.renderForm = function () {
    const host = el('edForm');
    if (!host) return;
    const all = list();
    if (current < 0 || !all[current]) {
      host.innerHTML = '<p class="muted" style="padding:12px">没有可编辑的题目</p>';
      return;
    }
    const q = all[current];
    const options = q.options || [];
    const optsHtml = options.map((o, i) => `
      <div class="ed-opt-row">
        <span class="ed-opt-label">${String.fromCharCode(65 + i)}</span>
        <input class="ed-opt" data-oi="${i}" value="${U.escape(o)}">
        <button type="button" class="btn btn-sm btn-danger-ghost" data-opt-del="${i}">删除</button>
      </div>`).join('');
    host.innerHTML = `
      <div class="ed-row"><label>题号</label><input value="${U.escape(q.qid)}" disabled></div>
      <div class="ed-row"><label>题干</label><textarea id="edTitle" rows="5">${U.escape(q.title || '')}</textarea></div>
      <div class="ed-row"><label>选项</label>
        <div class="ed-opts">${optsHtml || '<p class="muted">当前没有选项（按填空题处理）</p>'}</div>
        ${options.length < 8 ? '<button type="button" class="btn btn-sm btn-ghost" id="edAddOpt">添加选项</button>' : ''}
      </div>
      <div class="ed-row"><label>字母答案</label><input id="edAnswer" value="${U.escape(q.answer || '')}" placeholder="如 A 或 ABD，留空表示非选项题"></div>
      <div class="ed-row"><label>文字答案</label><input id="edAnswerText" value="${U.escape(q.answerText || '')}" placeholder="填空题/主观题的参考答案"></div>
      <div class="ed-row"><label>解析</label><textarea id="edAnalysis" rows="4">${U.escape(q.analysis || '')}</textarea></div>
      <div class="ed-actions">
        <button type="button" class="btn btn-primary" id="edSave">保存本题</button>
        <span class="muted">保存后同步更新错题本与标记题中的同一道题</span>
      </div>`;
    el('edSave').addEventListener('click', ED.save);
    const add = el('edAddOpt');
    if (add) add.addEventListener('click', () => {
      q.options = (q.options || []).concat(['']);
      ED.renderForm();
    });
    host.querySelectorAll('[data-opt-del]').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.optDel);
        q.options.splice(i, 1);
        ED.renderForm();
      });
    });
  };

  ED.syncCopies = function (q) {
    try {
      const wrong = S.getWrongBook();
      const wi = S.findWrong(wrong, paper.paperId, q.qid);
      if (wi >= 0) {
        Object.assign(wrong[wi], {
          title: q.title,
          options: q.options.slice(),
          answer: q.answer,
          answerText: q.answerText || '',
          analysis: q.analysis,
          type: q.type
        });
        S.saveWrongBook(wrong);
      }
      const marks = S.getMarks();
      const mi = S.findMark(marks, paper.paperId, q.qid);
      if (mi >= 0) {
        Object.assign(marks[mi], {
          title: q.title,
          options: q.options.slice(),
          answer: q.answer,
          answerText: q.answerText || '',
          analysis: q.analysis,
          type: q.type
        });
        S.saveMarks(marks);
      }
    } catch (e) { /* 同步失败不影响主流程 */ }
  };

  ED.save = async function () {
    const q = list()[current];
    if (!q) return;
    const title = String(el('edTitle').value || '').trim();
    if (!title) {
      U.toast('题干不能为空', 'warn');
      return;
    }
    const opts = Array.prototype.map.call(
      document.querySelectorAll('#edForm .ed-opt'),
      input => String(input.value || '').trim()
    ).filter(v => v !== '');
    const answer = U.normalizeAnswer(el('edAnswer').value);
    const answerText = String(el('edAnswerText').value || '').trim();
    q.title = title;
    q.options = opts;
    q.answer = answer;
    q.answerText = answer ? '' : answerText;
    q.analysis = String(el('edAnalysis').value || '').trim();
    q.type = opts.length
      ? U.questionType({ title: q.title, remark: q.remark, answer: answer })
      : ((answer || q.answerText) ? 'fill' : 'single');

    try {
      const ok = await S.putPaper(paper);
      if (ok === false) U.toast('IndexedDB 不可用，已写入 localStorage（容量有限）', 'warn', 3200);
      S.upsertIndex({
        paperId: paper.paperId,
        questionCount: list().length,
        judgeableCount: list().filter(x => U.isJudgeable(x)).length
      });
      ED.syncCopies(q);
      if (QZ.app && QZ.app.paper && QZ.app.paper.paperId === paper.paperId) {
        QZ.app.paper = paper;
        if (QZ.app.renderModes) QZ.app.renderModes();
      }
      U.toast('已保存本题', 'success');
      ED.renderList();
      ED.renderForm();
    } catch (e) {
      U.toast('保存失败：' + (e && e.message ? e.message : '未知错误'), 'danger', 3600);
    }
  };

  ED.open = async function (paperId) {
    const pid = paperId || (QZ.app && QZ.app.paperId);
    if (!pid) return U.toast('请先选择试卷', 'warn');
    const p = await S.getPaper(pid);
    if (!p) return U.toast('试卷不存在', 'warn');
    paper = p;
    current = (p.questionList && p.questionList.length) ? 0 : -1;
    U.modal({
      title: '编辑题目 · ' + (p.paperName || ''),
      wide: true,
      className: 'editor-modal',
      body: `<div class="ed-wrap">
        <div class="ed-side">
          <input id="edSearch" class="ed-search" type="search" placeholder="搜索题号、题干或解析">
          <div class="ed-list" id="edList"></div>
        </div>
        <div class="ed-main" id="edForm"></div>
      </div>`,
      buttons: [{ label: '关闭', variant: 'btn-primary', value: true }]
    });
    ED.renderList();
    ED.renderForm();
    const search = el('edSearch');
    if (search) search.addEventListener('input', () => ED.renderList());
  };
})();
