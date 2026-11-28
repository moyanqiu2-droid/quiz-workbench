/* 模拟考试：组卷、冻结倒计时、续考、交卷统计 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;

  const EX = QZ.exam = {};
  const el = id => document.getElementById(id);

  EX.session = null;
  EX.lastResult = null;
  EX.timer = null;
  EX._token = 0;
  EX._prompting = false;

  EX.bind = function () {
    if (EX._bound) return;
    EX._bound = true;
    el('btnExamExit').addEventListener('click', () => EX.exit());
    el('btnExamPrev').addEventListener('click', () => EX.move(-1));
    el('btnExamNext').addEventListener('click', () => EX.move(1));
    el('btnExamSubmit').addEventListener('click', () => EX.submit(false));
    el('btnExamCard').addEventListener('click', () => EX.answerSheet());
    el('examBody').addEventListener('click', e => {
      const opt = e.target.closest('.option-item');
      if (opt) EX.toggleOption(opt.dataset.letter);
      else if (e.target.closest('#examMarkBtn')) EX.toggleMark();
    });

    document.addEventListener('visibilitychange', () => {
      if (!EX.session) return;
      if (document.hidden) {
        EX.freeze();
      } else if (QZ.app.view === 'exam' && !EX.session.active) {
        EX.promptResume();
      }
    });
    window.addEventListener('pagehide', () => {
      if (EX.session) EX.freeze();
    });
  };

  function current() {
    const s = EX.session;
    if (!s) return null;
    return s.questions[s.pos] || null;
  }
  function getState(q) {
    if (!EX.session.answers[q.qid]) EX.session.answers[q.qid] = { value: '' };
    return EX.session.answers[q.qid];
  }

  /* 分值方案：未填每题分值按总分均分；填写后按题型累计，满分随实际抽题变化 */
  function buildScoring(questions, cfg) {
    const list = questions || [];
    const c = cfg || {};
    const singleN = list.filter(q => U.questionType(q) === 'single').length;
    const multiN = list.length - singleN;
    let perSingle = Number(c.perSingle) || 0;
    let perMulti = Number(c.perMulti) || 0;
    const totalScore = Number(c.totalScore) || 0;
    if (!perSingle && !perMulti) {
      const base = (totalScore || list.length || 1) / Math.max(1, list.length);
      perSingle = base;
      perMulti = base;
    } else if (!perSingle) {
      perSingle = perMulti;
    } else if (!perMulti) {
      perMulti = perSingle;
    }
    const full = Math.round((singleN * perSingle + multiN * perMulti) * 100) / 100;
    return {
      perSingle,
      perMulti,
      singleN,
      multiN,
      fullScore: full > 0 ? full : Math.max(1, list.length)
    };
  }

  // ---------- 进入 ----------
  EX.enter = async function () {
    const paper = QZ.app.paper;
    if (!paper) return U.toast('请先选择试卷', 'warn');
    if (!paper.questionList || !paper.questionList.length) return U.toast('该试卷没有题目，无法开始模考', 'warn');
    const snap = S.getExamSnapshot(paper.paperId);
    if (snap && snap.examQidList && snap.examQidList.length) {
      const choice = await U.modal({
        title: '发现未完成的模拟考试',
        body: `<p>「${U.escape(paper.paperName)}」有一次暂停的模考。</p>
          <div class="modal-kv">
            <span>剩余时间</span><b>${QZ.app.fmtClock(snap.remainSeconds)}</b>
            <span>题目数量</span><b>${snap.examQidList.length} 题</b>
            <span>已作答</span><b>${Object.keys(snap.answers || {}).filter(k => snap.answers[k] && snap.answers[k].value).length} 题</b>
            <span>暂停时间</span><b>${U.escape(snap.updatedAt || '')}</b>
          </div>
          <p class="modal-note">继续将沿用原题目顺序与作答记录；重新开始会丢弃本次模考进度（不会清除错题本）。</p>`,
        buttons: [
          { label: '取消', variant: 'btn-ghost', value: 'cancel' },
          { label: '重新开始', variant: 'btn-soft', value: 'restart' },
          { label: '继续考试', variant: 'btn-primary', value: 'resume' }
        ]
      });
      if (!choice || choice === 'cancel') return;
      if (choice === 'resume' && EX.resume(paper, snap)) return;
      S.removeExamSnapshot(paper.paperId);
      EX.openConfig();
      return;
    }
    EX.openConfig();
  };

  EX.openConfig = async function () {
    const paper = QZ.app.paper;
    if (!paper) return;
    const usable = paper.questionList.filter(q => U.isJudgeable(q));
    const total = usable.length;
    const skipped = paper.questionList.length - total;
    if (!total) return U.toast('该试卷没有可用于模考的题目（均缺少选项答案）', 'warn');
    const single = usable.filter(q => U.questionType(q) === 'single').length;
    const multi = total - single;
    let cfg = null;
    await U.modal({
      title: '模拟考试配置',
      wide: true,
      body: `<div class="form-grid" style="margin-top:2px">
        <div class="field">
          <label for="examScope">抽题范围</label>
          <select id="examScope">
            <option value="all">全部题目（${total} 题）</option>
            <option value="single">仅单选（${single} 题）</option>
            <option value="multi">仅多选（${multi} 题）</option>
          </select>
        </div>
        <div class="field">
          <label for="examCount">题目数量</label>
          <input id="examCount" type="number" min="1" max="${total}" value="${Math.min(30, total)}">
        </div>
        <div class="field">
          <label for="examMinutes">考试时长（分钟）</label>
          <input id="examMinutes" type="number" min="5" max="240" value="45">
        </div>
        <div class="field">
          <label for="examTotalScore">总分</label>
          <input id="examTotalScore" type="number" min="1" max="1000" step="1" value="100">
        </div>
        <div class="field">
          <label for="examPerSingle">单选每题分</label>
          <input id="examPerSingle" type="number" min="0.5" max="100" step="0.5" placeholder="留空按总分均分">
        </div>
        <div class="field">
          <label for="examPerMulti">多选每题分</label>
          <input id="examPerMulti" type="number" min="0.5" max="100" step="0.5" placeholder="留空同单选">
        </div>
        <div class="field">
          <label>选项乱序</label>
          <div class="switch-row" style="padding-top:6px">
            <span>打乱选项顺序（字母仍对应原选项）</span>
            <label class="switch"><input type="checkbox" id="examShuffleOptions" aria-label="打乱选项顺序"><span class="switch-track"></span></label>
          </div>
        </div>
      </div>
      <p class="modal-note">未填写每题分值时，按总分为每道题均分；填写后按「答对题数 × 每题分值」累计，满分随实际抽到的题型数量变化，交卷页会同时显示得分与满分。同一次考试内题目随机抽取且不重复；考试中不显示对错与解析。离开页面或切换标签页会立即冻结倒计时。${skipped ? `本卷有 ${skipped} 道题缺少选项答案，已排除在模考范围外。` : ''}</p>`,
      buttons: [
        { label: '取消', variant: 'btn-ghost', value: false },
        {
          label: '开始考试', variant: 'btn-primary', value: true,
          onClick: () => {
            const scope = document.getElementById('examScope').value;
            const count = Number(document.getElementById('examCount').value);
            const minutes = Number(document.getElementById('examMinutes').value);
            const shuffle = document.getElementById('examShuffleOptions').checked;
            const totalScore = Number(document.getElementById('examTotalScore').value) || 100;
            const perSingleRaw = document.getElementById('examPerSingle').value;
            const perMultiRaw = document.getElementById('examPerMulti').value;
            const perSingle = perSingleRaw === '' ? 0 : Number(perSingleRaw);
            const perMulti = perMultiRaw === '' ? 0 : Number(perMultiRaw);
            const pool = paper.questionList.filter(q => U.isJudgeable(q) && (scope === 'all' || U.questionType(q) === scope));
            if (!pool.length) { U.toast('该范围内没有题目', 'warn'); return false; }
            if (!Number.isInteger(count) || count < 1) { U.toast('题目数量至少为 1', 'warn'); return false; }
            if (count > pool.length) { U.toast('该范围只有 ' + pool.length + ' 题', 'warn'); return false; }
            if (!Number.isFinite(minutes) || minutes < 5 || minutes > 240) { U.toast('考试时长需在 5–240 分钟之间', 'warn'); return false; }
            if (!Number.isFinite(totalScore) || totalScore < 1 || totalScore > 1000) { U.toast('总分需在 1–1000 之间', 'warn'); return false; }
            if (!Number.isFinite(perSingle) || perSingle < 0 || perSingle > 100) { U.toast('单选每题分需在 0–100 之间', 'warn'); return false; }
            if (!Number.isFinite(perMulti) || perMulti < 0 || perMulti > 100) { U.toast('多选每题分需在 0–100 之间', 'warn'); return false; }
            cfg = { scope, count, minutes, shuffle, totalScore, perSingle, perMulti };
            return true;
          }
        }
      ]
    });
    if (!cfg) return;
    EX.startNew(paper, cfg);
  };

  EX.startNew = function (paper, cfg) {
    const pool = paper.questionList.filter(q => U.isJudgeable(q) && (cfg.scope === 'all' || U.questionType(q) === cfg.scope));
    const questions = U.shuffle(pool).slice(0, cfg.count);
    const optionOrders = {};
    if (cfg.shuffle) {
      questions.forEach(q => {
        if (q.options && q.options.length) optionOrders[q.qid] = U.buildOptionOrder(q.options.length, true);
      });
    }
    EX.session = {
      paperId: paper.paperId,
      paperName: paper.paperName,
      questions,
      answers: {},
      pos: 0,
      remain: cfg.minutes * 60,
      durationMinutes: cfg.minutes,
      startedAt: U.now(),
      optionOrders,
      config: {
        scope: cfg.scope,
        count: cfg.count,
        minutes: cfg.minutes,
        shuffle: cfg.shuffle,
        totalScore: cfg.totalScore,
        perSingle: cfg.perSingle,
        perMulti: cfg.perMulti
      },
      scoring: buildScoring(questions, cfg),
      active: false
    };
    EX.begin();
  };

  EX.resume = function (paper, snap) {
    const byQid = new Map(paper.questionList.map(q => [String(q.qid), q]));
    const questions = [];
    for (const qid of snap.examQidList) {
      const q = byQid.get(String(qid));
      if (!q) {
        U.toast('题库已变化，无法继续该次模考', 'warn');
        return false;
      }
      questions.push(q);
    }
    EX.session = {
      paperId: paper.paperId,
      paperName: paper.paperName,
      questions,
      answers: snap.answers || {},
      pos: Math.max(0, Math.min(questions.length - 1, Number(snap.currentIndex) || 0)),
      remain: Math.max(0, Number(snap.remainSeconds) || 0),
      durationMinutes: Number(snap.durationMinutes) || 45,
      startedAt: snap.startedAt || U.now(),
      optionOrders: snap.optionOrders || {},
      config: snap.config || {},
      scoring: buildScoring(questions, snap.config || {}),
      active: false
    };
    EX.begin(true);
    return true;
  };

  EX.begin = function (resumed) {
    QZ.app.go('exam');
    EX.render();
    EX.save();
    EX.startClock();
    U.toast(resumed ? '已恢复模考，计时继续' : '考试开始，计时进行中', 'success');
  };

  // ---------- 渲染 ----------
  EX.render = function () {
    const s = EX.session;
    if (!s) return;
    const q = current();
    if (!q) return;
    el('examPaperName').textContent = s.paperName;
    EX.updateTimer();
    const total = s.questions.length;
    const answered = s.questions.filter(item => {
      const a = s.answers[item.qid];
      return a && a.value;
    }).length;
    const full = s.scoring ? s.scoring.fullScore : 0;
    el('examTip').textContent = `已答 ${answered} / ${total}${full ? ' · 满分 ' + (Math.round(full * 100) / 100) + ' 分' : ''} · 考试中不显示对错与解析`;

    const letters = U.letters(q.options ? q.options.length : 0);
    const order = s.optionOrders[q.qid] || letters.map((_, i) => i);
    const st = getState(q);
    const selected = U.answerArray(st.value);
    const optionsHtml = (q.options || []).length ? order.map(oi => {
      const letter = letters[oi];
      if (!letter) return '';
      const isSel = selected.indexOf(letter) >= 0;
      return `<button type="button" class="option-item ${isSel ? 'selected' : ''}" data-letter="${letter}">
        <span class="option-letter">${letter}</span>
        <span class="option-text">${QZ.fmt.render(q.options[oi] == null ? '' : q.options[oi])}</span>
        <span class="option-mark">${isSel ? '●' : ''}</span>
      </button>`;
    }).join('') : `<p class="analysis-empty">该题未识别到选项。</p>`;

    el('examBody').innerHTML = `<article class="question-card">
      <div class="question-meta">
        <span class="qnum">第 ${s.pos + 1} 题</span>
        <span class="q-source">题号 ${U.escape(q.qid)}</span>
        <span class="spacer"></span>
        <button type="button" class="mark-btn ${EX.qMarked(q) ? 'marked' : ''}" id="examMarkBtn" title="${EX.qMarked(q) ? '取消标记' : '标记此题'}">${EX.qMarked(q) ? '★ 已标记' : '☆ 标记'}</button>
      </div>
      <div class="question-title">${QZ.fmt.render(q.title || '（题干为空）')}</div>
      <div class="question-images" id="examImages"></div>
      <div class="option-list">${optionsHtml}</div>
    </article>`;

    el('btnExamPrev').disabled = s.pos === 0;
    el('btnExamNext').disabled = s.pos >= total - 1;
    EX.renderImages(q);
  };

  EX.renderImages = async function (q) {
    const token = ++EX._token;
    const host = el('examImages');
    if (!host) return;
    let urls = [];
    try {
      urls = await S.resolveImages(EX.session.paperId, q);
    } catch (e) {
      urls = (q.imgList || []).slice();
    }
    if (token !== EX._token || !el('examImages')) return;
    el('examImages').innerHTML = urls.map(src => `<div class="q-image"><img src="${src}" alt="配图"></div>`).join('');
    el('examImages').querySelectorAll('.q-image').forEach(box => {
      box.addEventListener('click', () => {
        const img = box.querySelector('img');
        if (img) U.imageViewer(img.getAttribute('src'));
      });
    });
  };

  // ---------- 标记 ----------
  EX.qMarked = function (q) {
    const pid = EX.session ? EX.session.paperId : '';
    return pid ? S.isMarked(pid, q.qid) : false;
  };
  EX.toggleMark = function () {
    const s = EX.session;
    const q = current();
    if (!s || !q) return;
    const paper = QZ.app.paper;
    if (S.isMarked(s.paperId, q.qid)) {
      S.removeMark(s.paperId, q.qid);
      U.toast('已取消标记', 'success');
    } else {
      const res = S.addMark({ paperId: s.paperId, paperName: s.paperName || (paper && paper.paperName) || '', imageStorage: (paper && paper.imageStorage) || 'inline' }, q);
      U.toast(res === 'slim' ? '已标记（存储接近上限，省略部分配图）' : '已标记，可在顶栏「标记」中查看', 'success');
    }
    EX.render();
  };

  // ---------- 交互 ----------
  EX.toggleOption = function (letter) {
    const s = EX.session;
    const q = current();
    if (!s || !q || !letter) return;
    const st = getState(q);
    if (U.questionType(q) === 'multi') {
      const arr = U.answerArray(st.value);
      const i = arr.indexOf(letter);
      if (i >= 0) arr.splice(i, 1);
      else arr.push(letter);
      st.value = arr.sort().join('');
    } else {
      st.value = st.value === letter ? '' : letter;
    }
    EX.save();
    EX.render();
  };

  EX.move = function (delta) {
    const s = EX.session;
    if (!s) return;
    const next = s.pos + delta;
    if (next < 0 || next >= s.questions.length) return;
    s.pos = next;
    EX.save();
    EX.render();
  };

  // ---------- 计时 ----------
  EX.updateTimer = function () {
    const s = EX.session;
    if (!s) return;
    const node = el('examTimer');
    node.textContent = QZ.app.fmtClock(s.remain);
    node.classList.toggle('danger', s.remain <= 300);
  };

  EX.startClock = function () {
    EX.stopClock();
    const s = EX.session;
    if (!s) return;
    s.active = true;
    EX.timer = setInterval(() => {
      const cur = EX.session;
      if (!cur || !cur.active) return;
      if (document.hidden || QZ.app.view !== 'exam') {
        EX.freeze();
        return;
      }
      cur.remain -= 1;
      if (cur.remain <= 0) {
        cur.remain = 0;
        EX.updateTimer();
        EX.stopClock();
        U.toast('考试时间到，正在自动交卷…', 'warn', 3200);
        EX.submit(true);
        return;
      }
      EX.updateTimer();
      if (cur.remain % 5 === 0) EX.save();
    }, 1000);
  };

  EX.stopClock = function () {
    if (EX.timer) {
      clearInterval(EX.timer);
      EX.timer = null;
    }
    if (EX.session) EX.session.active = false;
  };

  EX.freeze = function () {
    if (!EX.session) return;
    EX.stopClock();
    EX.save();
  };

  EX.freezeOnLeave = function () {
    if (!EX.session) return;
    EX.freeze();
    EX.session = null;
  };

  EX.exit = function () {
    if (!EX.session) {
      QZ.app.go('modes');
      return;
    }
    EX.freeze();
    EX.session = null;
    U.toast('计时已冻结并保存，下次进入可继续', 'success', 3200);
    QZ.app.go('modes');
  };

  EX.save = function () {
    const s = EX.session;
    if (!s) return;
    S.setExamSnapshot({
      paperId: s.paperId,
      paperName: s.paperName,
      examQidList: s.questions.map(q => q.qid),
      answers: s.answers,
      optionOrders: s.optionOrders,
      currentIndex: s.pos,
      remainSeconds: Math.max(0, s.remain),
      durationMinutes: s.durationMinutes,
      startedAt: s.startedAt,
      config: s.config,
      updatedAt: U.now()
    });
  };

  EX.promptResume = async function () {
    if (EX._prompting || !EX.session) return;
    EX._prompting = true;
    const s = EX.session;
    const choice = await U.modal({
      title: '计时已暂停',
      body: `<p>你离开了当前页面，倒计时已冻结，剩余 <b>${QZ.app.fmtClock(s.remain)}</b>。</p><p class="modal-note">继续考试将从冻结处恢复；重新开始会放弃本次作答记录。</p>`,
      closable: false,
      buttons: [
        { label: '重新开始', variant: 'btn-soft', value: 'restart' },
        { label: '继续考试', variant: 'btn-primary', value: 'resume' }
      ]
    });
    EX._prompting = false;
    if (!EX.session) return;
    if (choice === 'restart') {
      S.removeExamSnapshot(EX.session.paperId);
      EX.session = null;
      EX.openConfig();
    } else {
      EX.startClock();
      EX.render();
    }
  };

  // ---------- 答题卡 ----------
  EX.answerSheet = function () {
    const s = EX.session;
    if (!s) return;
    const cells = s.questions.map((q, i) => {
      const a = s.answers[q.qid];
      let cls = 'answer-cell';
      if (a && a.value) cls += ' answered';
      if (i === s.pos) cls += ' current';
      return `<button type="button" class="${cls}" data-jump="${i}">${i + 1}</button>`;
    }).join('');
    const answered = s.questions.filter(q => s.answers[q.qid] && s.answers[q.qid].value).length;
    const modal = U.modal({
      title: '答题卡',
      className: 'sheet-modal',
      wide: true,
      body: `<div class="sheet-progress"><span>共 ${s.questions.length} 题</span><span>已答 ${answered} 题 · 剩余 ${QZ.app.fmtClock(s.remain)}</span></div>
        <div class="answer-grid">${cells}</div>
        <div class="answer-legend"><span><i class="legend-dot answered"></i>已作答</span><span><i class="legend-dot"></i>未作答</span></div>`,
      buttons: [
        { label: '继续答题', variant: 'btn-ghost', value: true },
        { label: '交卷', variant: 'btn-primary', value: 'submit' }
      ]
    });
    document.querySelectorAll('#modalRoot .answer-cell').forEach(cell => {
      cell.addEventListener('click', () => {
        s.pos = Number(cell.dataset.jump);
        EX.save();
        EX.render();
        modal.close(true);
      });
    });
    modal.then(v => {
      if (v === 'submit') EX.submit(false);
    });
  };

  // ---------- 交卷 ----------
  EX.submit = async function (auto) {
    const s = EX.session;
    if (!s) return;
    const total = s.questions.length;
    const answeredCount = s.questions.filter(q => s.answers[q.qid] && s.answers[q.qid].value).length;
    if (!auto) {
      const ok = await U.confirm({
        title: '确认交卷？',
        message: `已作答 ${answeredCount} / ${total} 题${total - answeredCount > 0 ? `，还有 ${total - answeredCount} 题未作答（将按错误计）` : ''}。交卷后答案锁定，并计入成绩历史。`,
        confirmText: '确认交卷'
      });
      if (!ok) return;
    }
    EX.stopClock();

    let correct = 0;
    let wrong = 0;
    let unanswered = 0;
    let ungraded = 0;
    let points = 0;
    const sc = s.scoring || buildScoring(s.questions, s.config);
    s.questions.forEach((q, i) => {
      if (!U.isJudgeable(q)) {
        ungraded++;
        return;
      }
      const a = s.answers[q.qid];
      const value = a && a.value;
      if (!value) {
        unanswered++;
        return;
      }
      if (U.isCorrect(q, value)) {
        correct++;
        points += U.questionType(q) === 'multi' ? sc.perMulti : sc.perSingle;
      } else {
        wrong++;
        const paper = QZ.app.paper;
        const schema = paper && paper.imageStorage ? paper.imageStorage : ((q.imgList || []).length ? 'inline' : 'idb');
        S.upsertWrong({ paperId: s.paperId, paperName: s.paperName, imageStorage: schema }, q);
      }
    });

    const graded = Math.max(1, total - ungraded);
    points = Math.round(points * 100) / 100;
    const fullScore = Math.max(1, sc.fullScore);
    const score = Math.round(points / fullScore * 100);
    const accuracy = Math.round(correct / graded * 1000) / 10;
    const usedSeconds = Math.max(0, s.durationMinutes * 60 - s.remain);
    const record = {
      recordId: U.uid('rec'),
      paperId: s.paperId,
      paperName: s.paperName,
      time: U.now(),
      total,
      graded: total - ungraded,
      ungraded,
      correct,
      wrong,
      unanswered,
      points,
      fullScore,
      perSingle: Math.round(sc.perSingle * 100) / 100,
      perMulti: Math.round(sc.perMulti * 100) / 100,
      totalScore: (s.config && s.config.totalScore) || 0,
      score,
      accuracy,
      durationMinutes: s.durationMinutes,
      usedSeconds,
      config: s.config
    };
    S.addHistory(record);
    S.removeExamSnapshot(s.paperId);

    const questions = s.questions.slice();
    const answers = JSON.parse(JSON.stringify(s.answers));
    EX.lastResult = { record, questions, answers };
    EX.session = null;
    EX.renderResult();
    QZ.app.go('result');
    if (auto) U.toast('已自动交卷', 'success', 3200);
  };

  EX.renderResult = function () {
    const res = EX.lastResult;
    if (!res) return;
    const { record, questions, answers } = res;
    const pass = record.score >= 60;
    el('resultHero').innerHTML = `
      <div class="result-hero-main">
        <div class="result-score-ring" style="--pct:${record.score}%"><span>${record.score}<small>分</small></span></div>
        <div>
          <span class="eyebrow" style="color:rgba(255,255,255,.72)">EXAM RESULT</span>
          <h1>${pass ? '达到合格线，继续保持' : '还差一点，再来一次'}</h1>
          <p>${U.escape(record.paperName)} · ${U.escape(record.time)}</p>
          <span class="result-pass ${pass ? '' : 'fail'}">${pass ? '合格' : '未达标'} · 正确率 ${record.accuracy}%</span>
        </div>
      </div>
      <div class="result-hero-side">
        <div class="result-mini"><span>用时</span><b>${QZ.app.fmtClock(record.usedSeconds)}</b></div>
        <div class="result-mini"><span>考试时长</span><b>${record.durationMinutes} 分钟</b></div>
      </div>`;

    el('resultStats').innerHTML = `
      <div class="result-stat"><span>得分</span><b>${record.points == null ? record.score : record.points}<small>/ ${record.fullScore || 100} 分</small></b></div>
      <div class="result-stat"><span>总题数</span><b>${record.total}<small>题</small></b></div>
      <div class="result-stat"><span>答对</span><b style="color:var(--accent-strong)">${record.correct}<small>题</small></b></div>
      <div class="result-stat"><span>答错</span><b style="color:var(--danger)">${record.wrong}<small>题</small></b></div>
      <div class="result-stat"><span>未作答</span><b style="color:var(--warm)">${record.unanswered}<small>题</small></b></div>` +
      (record.ungraded ? `<div class="result-stat"><span>未判分</span><b>${record.ungraded}<small>题</small></b></div>` : '');

    el('resultReview').innerHTML = questions.map((q, i) => {
      const given = (answers[q.qid] && answers[q.qid].value) || '';
      const ungraded = !U.isJudgeable(q);
      const ok = U.isCorrect(q, given);
      const empty = !given;
      const cls = ungraded ? 'empty' : (empty ? 'empty' : (ok ? 'right' : 'wrong'));
      const label = ungraded ? '未判分' : (empty ? '未作答' : (ok ? '答对' : '答错'));
      const letters = U.letters(q.options ? q.options.length : 0);
      const correctArr = U.answerArray(q.answer);
      const givenArr = U.answerArray(given);
      const options = letters.map((letter, oi) => {
        const isCorrect = correctArr.indexOf(letter) >= 0;
        const isChosenWrong = !ungraded && !isCorrect && givenArr.indexOf(letter) >= 0;
        let ocls = 'review-option';
        if (isCorrect) ocls += ' correct';
        else if (isChosenWrong) ocls += ' chosen-wrong';
        return `<div class="${ocls}">${letter}. ${QZ.fmt.render(q.options[oi] == null ? '' : q.options[oi])}${isChosenWrong ? ' ← 你的选择' : ''}</div>`;
      }).join('');
      const refAnswer = q.answer || U.answerText(q) || '未标注';
      return `<article class="review-card ${cls}">
        <div class="review-head">
          <b>第 ${i + 1} 题</b><span>题号 ${U.escape(q.qid)}</span>
          ${q.remark ? `<span class="remark-chip">${U.escape(q.remark)}</span>` : ''}
          <span class="verdict ${cls}">${label}</span>
        </div>
        <div class="review-title">${QZ.fmt.render(q.title || '（题干为空）')}</div>
        <div class="review-options">${options}</div>
        <div class="review-analysis"><b>正确答案：${U.escape(refAnswer)}</b>　你的答案：${U.escape(given || '未作答')}${ungraded ? '（本题缺少选项答案，未计分）' : ''}<br>${q.analysis ? QZ.fmt.render(q.analysis) : '（无解析）'}</div>
      </article>`;
    }).join('') || '<p class="muted">没有可回看的题目。</p>';
  };
})();
