/* 常规刷题 / 错题训练 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;

  const PR = QZ.practice = {};
  const el = id => document.getElementById(id);

  PR.session = null;
  PR._token = 0;

  PR.bind = function () {
    if (PR._bound) return;
    PR._bound = true;
    el('btnPracticeExit').addEventListener('click', () => PR.exit());
    el('btnPracticePrev').addEventListener('click', () => PR.move(-1));
    el('btnPracticeNext').addEventListener('click', () => PR.move(1));
    el('btnPracticeCheck').addEventListener('click', () => PR.submit());
    el('btnPracticeFinish').addEventListener('click', () => PR.finish());
    el('btnPracticeCard').addEventListener('click', () => PR.answerSheet());
    el('practiceBody').addEventListener('click', e => {
      const opt = e.target.closest('.option-item');
      if (opt && !opt.classList.contains('locked')) PR.toggleOption(opt.dataset.letter);
      else if (e.target.closest('#practiceMarkBtn')) PR.toggleMark();
      else if (e.target.closest('#selfAssessRight')) PR.selfAssess(true);
      else if (e.target.closest('#selfAssessWrong')) PR.selfAssess(false);
    });
    el('practiceBody').addEventListener('input', e => {
      if (!e.target || e.target.id !== 'practiceFillInput') return;
      const q = current();
      if (!q) return;
      getState(q).fill = e.target.value;
    });
  };

  function keyOf(q) {
    return q._paperId ? q._paperId + '::' + q.qid : String(q.qid);
  }
  function answerKey(s, q) {
    return s.kind === 'practice' ? String(q.qid) : keyOf(q);
  }
  function getState(q) {
    const s = PR.session;
    const k = answerKey(s, q);
    if (!s.answers[k]) s.answers[k] = { value: '', submitted: false, correct: false, fill: '' };
    if (s.answers[k].fill == null) s.answers[k].fill = '';
    return s.answers[k];
  }
  function current() {
    const s = PR.session;
    if (!s) return null;
    return s.questions[s.order[s.pos]] || null;
  }

  // ---------- 启动 ----------
  PR.startPaper = async function (mode) {
    const paper = QZ.app.paper;
    if (!paper) return U.toast('请先选择试卷', 'warn');
    if (!paper.questionList || !paper.questionList.length) return U.toast('该试卷没有题目', 'warn');
    const snap = S.getPracticeSnapshot(paper.paperId);
    if (snap && snap.orderedQidList && snap.orderedQidList.length) {
      const total = snap.orderedQidList.length;
      const cur = Math.min(total, (Number(snap.currentIndex) || 0) + 1);
      const choice = await U.modal({
        title: '继续上次练习？',
        body: `<p>检测到「${U.escape(paper.paperName)}」有未完成的刷题进度。</p>
          <div class="modal-kv"><span>题目数量</span><b>${total} 题</b><span>上次进度</span><b>第 ${cur} 题</b><span>记录时间</span><b>${U.escape(snap.updatedAt || '')}</b></div>`,
        buttons: [
          { label: '取消', variant: 'btn-ghost', value: 'cancel' },
          { label: '重新开始', variant: 'btn-soft', value: 'restart' },
          { label: '继续上次', variant: 'btn-primary', value: 'resume' }
        ]
      });
      if (!choice || choice === 'cancel') return;
      if (choice === 'resume' && PR.resumePaper(paper, snap)) return;
      S.removePracticeSnapshot(paper.paperId);
    }
    PR.buildPaper(paper, mode);
  };

  PR.buildPaper = function (paper, mode) {
    const questions = paper.questionList.slice();
    let order = questions.map((_, i) => i);
    if (mode === 'random') order = U.shuffle(order);
    const shuffleOptions = mode === 'random' && !!S.getPrefs().shuffleOptions;
    const optionOrders = {};
    if (shuffleOptions) {
      questions.forEach(q => {
        if (q.options && q.options.length) optionOrders[q.qid] = U.buildOptionOrder(q.options.length, true);
      });
    }
    PR.session = {
      kind: 'practice',
      paperId: paper.paperId,
      paperName: paper.paperName,
      mode,
      label: mode === 'random' ? '混序刷题' : '顺序刷题',
      questions,
      order,
      optionOrders,
      answers: {},
      pos: 0,
      right: 0,
      wrong: 0,
      shuffleOptions,
      returnTo: 'modes',
      snapshot: true
    };
    QZ.app.go('practice');
    PR.render();
    PR.save();
  };

  PR.resumePaper = function (paper, snap) {
    const byQid = new Map(paper.questionList.map((q, i) => [String(q.qid), i]));
    const order = [];
    for (const qid of snap.orderedQidList) {
      const idx = byQid.get(String(qid));
      if (idx == null) {
        U.toast('题库已变化，旧的练习进度无法继续', 'warn');
        return false;
      }
      order.push(idx);
    }
    PR.session = {
      kind: 'practice',
      paperId: paper.paperId,
      paperName: paper.paperName,
      mode: snap.mode === 'random' ? 'random' : 'sequence',
      label: snap.mode === 'random' ? '混序刷题' : '顺序刷题',
      questions: paper.questionList.slice(),
      order,
      optionOrders: snap.optionOrders || {},
      answers: snap.answers || {},
      pos: Math.max(0, Math.min(order.length - 1, Number(snap.currentIndex) || 0)),
      right: 0,
      wrong: 0,
      shuffleOptions: !!snap.shuffleOptions,
      returnTo: 'modes',
      snapshot: true
    };
    Object.keys(PR.session.answers).forEach(k => {
      const a = PR.session.answers[k];
      if (a && a.submitted) {
        if (a.ungraded || a.selfPending) return;
        a.correct ? PR.session.right++ : PR.session.wrong++;
      }
    });
    QZ.app.go('practice');
    PR.render();
    U.toast('已恢复上次练习进度', 'success');
    return true;
  };

  PR.startTraining = function (entries, mode, returnTo, opts) {
    if (!entries || !entries.length) return U.toast('没有可训练的题目', 'warn');
    const options = opts || {};
    const questions = entries.map(e => ({
      qid: String(e.qid),
      title: e.title,
      remark: e.remark,
      options: (e.options || []).slice(),
      answer: e.answer,
      answerText: e.answerText || '',
      analysis: e.analysis,
      needImg: false,
      imgList: (e.imgList || []).slice(),
      imgIdList: (e.imgIdList || []).slice(),
      type: e.type,
      _paperId: e.paperId,
      _paperName: e.paperName
    }));
    let order = questions.map((_, i) => i);
    if (mode === 'random') order = U.shuffle(order);
    PR.session = {
      kind: options.kind || 'training',
      paperId: QZ.app.paperId,
      paperName: options.paperName || '错题专项训练',
      mode,
      label: options.label || ('错题训练 · ' + (mode === 'random' ? '混序' : '顺序')),
      questions,
      order,
      optionOrders: {},
      answers: {},
      pos: 0,
      right: 0,
      wrong: 0,
      shuffleOptions: false,
      returnTo: returnTo || 'modes',
      snapshot: false
    };
    QZ.app.go('practice');
    PR.render();
  };

  // ---------- 标记 ----------
  PR.qPaperId = function (q) {
    const s = PR.session;
    return (q && q._paperId) || (s && s.paperId) || '';
  };
  PR.qMarked = function (q) {
    const pid = PR.qPaperId(q);
    return pid ? S.isMarked(pid, q.qid) : false;
  };
  PR.toggleMark = function () {
    const s = PR.session;
    const q = current();
    if (!s || !q) return;
    const pid = PR.qPaperId(q);
    const pname = q._paperName || s.paperName || '';
    if (S.isMarked(pid, q.qid)) {
      S.removeMark(pid, q.qid);
      U.toast('已取消标记', 'success');
    } else {
      const paper = QZ.app.paper;
      const schema = (paper && paper.paperId === pid) ? paper.imageStorage : ((q.imgList || []).length ? 'inline' : 'idb');
      const res = S.addMark({ paperId: pid, paperName: pname, imageStorage: schema }, q);
      if (QZ.srs) QZ.srs.ensure(pid, q.qid);
      U.toast(res === 'slim' ? '已标记（存储接近上限，省略部分配图）' : '已标记，可在顶栏「标记」中查看', 'success');
    }
    PR.render();
  };
  PR.refreshMark = function () {
    if (PR.session && QZ.app.view === 'practice') PR.render();
  };

  // ---------- 渲染 ----------
  PR.render = function () {
    const s = PR.session;
    if (!s) return;
    const q = current();
    if (!q) return;
    const st = getState(q);
    const total = s.order.length;
    el('practiceModeLabel').textContent = s.label;
    el('practiceProgressText').textContent = (s.pos + 1) + ' / ' + total;
    el('practiceProgressBar').style.width = ((s.pos + 1) / total * 100) + '%';
    el('practiceRight').textContent = s.right;
    el('practiceWrong').textContent = s.wrong;

    const type = U.questionType(q);
    const judgeable = U.isJudgeable(q);
    const letters = U.letters(q.options ? q.options.length : 0);
    const order = (s.kind === 'practice' && s.optionOrders[q.qid]) || letters.map((_, i) => i);
    const selected = U.answerArray(st.value);
    const isFill = type === 'fill';
    const optionsHtml = isFill
      ? `<div class="fill-box"><input type="text" id="practiceFillInput" class="fill-input" autocomplete="off" placeholder="输入你的答案（可留空，查看参考答案后自评）" value="${U.escape(st.fill || '')}" ${st.submitted ? 'disabled' : ''}></div>`
      : ((q.options || []).length ? order.map(oi => {
      const letter = letters[oi];
      const text = q.options[oi] == null ? '' : q.options[oi];
      if (!letter) return '';
      const isSel = selected.indexOf(letter) >= 0;
      let cls = 'option-item';
      let mark = '';
      if (st.submitted) {
        cls += ' locked';
        if (!st.ungraded) {
          const isCorrect = U.answerArray(q.answer).indexOf(letter) >= 0;
          if (isCorrect) { cls += ' correct'; mark = '✓'; }
          else if (isSel) { cls += ' wrong'; mark = '✗'; }
        } else if (isSel) {
          mark = '●';
        }
      } else if (isSel) {
        cls += ' selected';
        mark = '●';
      }
      return `<button type="button" class="${cls}" data-letter="${letter}">
        <span class="option-letter">${letter}</span>
        <span class="option-text">${QZ.fmt.render(text)}</span>
        <span class="option-mark">${mark}</span>
      </button>`;
    }).join('') : `<p class="analysis-empty">${judgeable ? '该题未识别到选项，可在导入校对时补全后重新导入。' : '该题未提供选项，本题不计分。'}</p>`);

    let analysis = '';
    if (st.submitted) {
      const refAnswer = U.normalizeAnswer(q.answer) || U.answerText(q) || '文件未提供答案';
      const isLetterAnswer = /^[A-H]+$/.test(refAnswer);
      let verdict;
      let note = '';
      if (st.selfPending) {
        verdict = '<span class="analysis-verdict ungraded">请自评</span>';
        note = '<p class="modal-note">填空题没有选项答案，请对照参考答案后自行判定。</p>';
      } else if (st.ungraded) {
        verdict = '<span class="analysis-verdict ungraded">未判分</span>';
        note = '<p class="modal-note">本题缺少选项形式的答案，不计入正确率，也不会收录到错题本。</p>';
      } else {
        verdict = `<span class="analysis-verdict ${st.correct ? 'right' : 'wrong'}">${st.correct ? '回答正确' : '回答错误'}</span>`;
      }
      const selfBtns = st.selfPending
        ? `<div class="self-assess">
             <span>我的作答：${U.escape(st.fill || '（未填写）')}</span>
             <button type="button" class="btn btn-sm btn-ghost" id="selfAssessWrong">我答错了</button>
             <button type="button" class="btn btn-sm btn-primary" id="selfAssessRight">我答对了</button>
           </div>`
        : '';
      analysis = `<div class="analysis-box">
        <div class="analysis-head">
          <b>${st.ungraded || st.selfPending ? '参考答案' : '正确答案'}</b>
          <span class="analysis-answer${isLetterAnswer ? '' : ' answer-text'}">${U.escape(refAnswer)}</span>
          ${verdict}
        </div>
        ${note}
        ${selfBtns}
        <div class="analysis-text">${q.analysis ? QZ.fmt.render(q.analysis) : '<span class="analysis-empty">该题没有解析内容</span>'}</div>
      </div>`;
    }

    el('practiceBody').innerHTML = `<article class="question-card">
      <div class="question-meta">
        <span class="qnum">第 ${s.pos + 1} 题</span>
        ${q.remark ? `<span class="remark-chip">${U.escape(q.remark)}</span>` : ''}
        <span class="remark-chip" style="background:var(--surface-3);color:var(--ink-2);border-color:var(--line)">${U.typeLabel(q)}</span>
        ${judgeable ? '' : '<span class="remark-chip ungraded-chip">不可判分</span>'}
        <span class="q-source">${s.kind === 'training' ? U.escape(q._paperName || '') + ' · ' : ''}题号 ${U.escape(q.qid)}</span>
        <span class="spacer"></span>
        <button type="button" class="mark-btn ${PR.qMarked(q) ? 'marked' : ''}" id="practiceMarkBtn" title="${PR.qMarked(q) ? '取消标记' : '标记此题'}">${PR.qMarked(q) ? '★ 已标记' : '☆ 标记'}</button>
      </div>
      <div class="question-title">${QZ.fmt.render(q.title || '（题干为空）')}</div>
      <div class="question-images" id="practiceImages"></div>
      <div class="option-list">${optionsHtml}</div>
      ${analysis}
    </article>`;

    el('btnPracticePrev').disabled = s.pos === 0;
    el('btnPracticeNext').disabled = s.pos >= total - 1;
    el('btnPracticeCheck').disabled = st.submitted;
    el('btnPracticeCheck').textContent = st.submitted
      ? (st.selfPending ? '等待自评' : (st.ungraded ? '本题未判分' : (st.correct ? '已答对' : '已答错')))
      : (isFill ? '查看参考答案' : (!judgeable ? '跳过本题' : (type === 'multi' ? '提交多选答案' : '提交答案')));

    PR.renderImages(q);
  };

  PR.renderImages = async function (q) {
    const token = ++PR._token;
    const host = el('practiceImages');
    if (!host) return;
    const pid = q._paperId || PR.session.paperId;
    let urls = [];
    try {
      urls = await S.resolveImages(pid, q);
    } catch (e) {
      urls = (q.imgList || []).slice();
    }
    if (token !== PR._token || !el('practiceImages')) return;
    el('practiceImages').innerHTML = urls.map(src =>
      `<div class="q-image"><img src="${src}" alt="配图"></div>`
    ).join('');
    el('practiceImages').querySelectorAll('.q-image').forEach(box => {
      box.addEventListener('click', () => {
        const img = box.querySelector('img');
        if (img) U.imageViewer(img.getAttribute('src'));
      });
    });
  };

  // ---------- 交互 ----------
  PR.toggleOption = function (letter) {
    const s = PR.session;
    const q = current();
    if (!s || !q || !letter) return;
    const st = getState(q);
    if (st.submitted) return;
    if (U.questionType(q) === 'multi') {
      const arr = U.answerArray(st.value);
      const i = arr.indexOf(letter);
      if (i >= 0) arr.splice(i, 1);
      else arr.push(letter);
      st.value = arr.sort().join('');
    } else {
      st.value = st.value === letter ? '' : letter;
    }
    PR.render();
  };

  PR.submit = function () {
    const s = PR.session;
    const q = current();
    if (!s || !q) return;
    const st = getState(q);
    if (st.submitted) return;
    if (U.questionType(q) === 'fill') {
      st.submitted = true;
      st.selfPending = true;
      PR.render();
      PR.save();
      return;
    }
    const judgeable = U.isJudgeable(q);
    if (!st.value && judgeable) {
      U.toast('请先选择一个答案', 'warn');
      return;
    }
    st.submitted = true;
    if (!judgeable) {
      st.ungraded = true;
      st.correct = false;
    } else {
      st.correct = U.isCorrect(q, st.value);
      if (st.correct) s.right++;
      else {
        s.wrong++;
        PR.recordWrong(q);
      }
      if (s.kind === 'review' && QZ.srs) {
        QZ.srs.rateCard(q._paperId || s.paperId, q.qid, st.correct);
      }
    }
    PR.render();
    PR.save();
  };

  /* 填空题自评：用户对照参考答案后判定对错 */
  PR.selfAssess = function (ok) {
    const s = PR.session;
    const q = current();
    if (!s || !q) return;
    const st = getState(q);
    if (!st.submitted || !st.selfPending) return;
    st.selfPending = false;
    st.correct = !!ok;
    if (ok) s.right++;
    else {
      s.wrong++;
      PR.recordWrong(q);
    }
    if (s.kind === 'review' && QZ.srs) QZ.srs.rateCard(q._paperId || s.paperId, q.qid, !!ok);
    PR.render();
    PR.save();
  };

  PR.recordWrong = function (q) {
    const s = PR.session;
    const paper = QZ.app.paper;
    const pid = q._paperId || s.paperId;
    const pname = q._paperName || s.paperName;
    const hasInline = (q.imgList || []).length > 0;
    const schema = (paper && paper.paperId === pid) ? paper.imageStorage : (hasInline ? 'inline' : 'idb');
    const res = S.upsertWrong(
      { paperId: pid, paperName: pname, imageStorage: schema },
      q
    );
    if (QZ.srs) QZ.srs.ensure(pid, q.qid);
    if (res === 'slim') {
      U.toast('错题本接近存储上限，已省略部分配图', 'warn', 3200);
    }
  };

  PR.move = function (delta) {
    const s = PR.session;
    if (!s) return;
    const next = s.pos + delta;
    if (next < 0 || next >= s.order.length) return;
    s.pos = next;
    PR.render();
    PR.save();
  };

  PR.save = function () {
    const s = PR.session;
    if (!s || !s.snapshot) return;
    const payload = {
      paperId: s.paperId,
      paperName: s.paperName,
      mode: s.mode,
      orderedQidList: s.order.map(i => s.questions[i].qid),
      optionOrders: s.optionOrders,
      currentIndex: s.pos,
      answers: s.answers,
      shuffleOptions: s.shuffleOptions,
      updatedAt: U.now()
    };
    S.setPracticeSnapshot(payload);
  };

  PR.exit = function () {
    const s = PR.session;
    if (!s) return;
    if (s.snapshot) PR.save();
    const wasPaper = s.kind === 'practice';
    PR.session = null;
    if (wasPaper) U.toast('进度已保存，可随时继续', 'success');
    QZ.app.go(s.returnTo);
  };

  // ---------- 答题卡 ----------
  PR.answerSheet = function () {
    const s = PR.session;
    if (!s) return;
    const cells = s.order.map((qi, i) => {
      const q = s.questions[qi];
      const st = s.answers[answerKey(s, q)] || {};
      let cls = 'answer-cell';
      if (st.submitted) {
        if (st.selfPending) cls += ' answered';
        else if (st.ungraded) cls += ' ungraded';
        else cls += st.correct ? ' right' : ' wrong';
      } else if (st.value) cls += ' answered';
      if (i === s.pos) cls += ' current';
      return `<button type="button" class="${cls}" data-jump="${i}">${i + 1}</button>`;
    }).join('');
    const answered = s.order.filter((qi, i) => {
      const st = s.answers[answerKey(s, s.questions[qi])] || {};
      return st.submitted;
    }).length;
    const ungraded = s.order.filter(qi => {
      const st = s.answers[answerKey(s, s.questions[qi])] || {};
      return st.submitted && (st.ungraded || st.selfPending);
    }).length;
    const modal = U.modal({
      title: '答题卡',
      className: 'sheet-modal',
      wide: true,
      body: `<div class="sheet-progress"><span>共 ${s.order.length} 题</span><span>已判分 ${answered - ungraded} 题 · 对 ${s.right} / 错 ${s.wrong}${ungraded ? ` · 未判分 ${ungraded}` : ''}</span></div>
        <div class="answer-grid">${cells}</div>
        <div class="answer-legend">
          <span><i class="legend-dot answered"></i>已选未提交</span>
          <span><i class="legend-dot right"></i>答对</span>
          <span><i class="legend-dot wrong"></i>答错</span>
          ${ungraded ? '<span><i class="legend-dot ungraded"></i>不可判分</span>' : ''}
        </div>`,
      buttons: [{ label: '关闭', variant: 'btn-ghost', value: true }]
    });
    document.querySelectorAll('#modalRoot .answer-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        s.pos = Number(cell.dataset.jump);
        PR.render();
        PR.save();
        modal.close(true);
      });
    });
  };

  // ---------- 结束 ----------
  PR.finish = async function () {
    const s = PR.session;
    if (!s) return;
    const answered = s.order.filter(qi => {
      const st = s.answers[answerKey(s, s.questions[qi])] || {};
      return st.submitted;
    }).length;
    const ungraded = s.order.filter(qi => {
      const st = s.answers[answerKey(s, s.questions[qi])] || {};
      return st.submitted && (st.ungraded || st.selfPending);
    }).length;
    const graded = answered - ungraded;
    if (!answered) {
      const ok = await U.confirm({ title: '还没有作答', message: '确定要结束本次练习吗？', confirmText: '结束练习' });
      if (!ok) return;
      if (s.snapshot) S.removePracticeSnapshot(s.paperId);
      const back = s.returnTo;
      PR.session = null;
      QZ.app.go(back);
      return;
    }
    const accuracy = graded ? Math.round(s.right / graded * 1000) / 10 : 0;
    const choice = await U.modal({
      title: answered === s.order.length ? '本次练习完成' : '结束本次练习？',
      body: `<p>本轮共 ${s.order.length} 题，已判分 ${graded} 题${ungraded ? `，${ungraded} 题因缺少答案未判分` : ''}。</p>
        <div class="result-grid" style="grid-template-columns:repeat(3,1fr);margin:14px 0 0">
          <div class="result-stat"><span>答对</span><b style="color:var(--accent-strong)">${s.right}</b></div>
          <div class="result-stat"><span>答错</span><b style="color:var(--danger)">${s.wrong}</b></div>
          <div class="result-stat"><span>正确率</span><b>${accuracy}<small>%</small></b></div>
        </div>
        <p class="modal-note">常规练习成绩不计入成绩历史；答错的题目已收录到错题本。${answered < s.order.length ? '未作答的题不会判分。' : ''}${ungraded ? '缺少答案的题不计入正确率，也不会收录到错题本。' : ''}</p>`,
      buttons: [
        { label: '继续练习', variant: 'btn-ghost', value: 'stay' },
        { label: '查看错题本', variant: 'btn-soft', value: 'wrong' },
        { label: '结束练习', variant: 'btn-primary', value: 'exit' }
      ]
    });
    if (!choice || choice === 'stay') return;
    if (s.snapshot) S.removePracticeSnapshot(s.paperId);
    PR.session = null;
    if (choice === 'wrong') {
      QZ.app.go('wrongbook');
    } else {
      QZ.app.go(s.returnTo);
    }
  };
})();
