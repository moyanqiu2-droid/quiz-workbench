/* 间隔重复调度（FSRS）：只保存排期，题目内容在复习时按 paperId::qid 回查 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;
  const SRS = QZ.srs = {};

  const KEY = 'quiz_review';
  const MAX_QUEUE = 60;

  let scheduler = null;
  function sched() {
    if (scheduler) return scheduler;
    if (!window.FSRS) return null;
    scheduler = window.FSRS.fsrs();
    return scheduler;
  }

  function load() {
    const raw = S.lsGet(KEY, {});
    return raw && typeof raw === 'object' ? raw : {};
  }
  function save(map) {
    try { S.lsSet(KEY, map); return true; } catch (e) { return false; }
  }
  function keyOf(paperId, qid) {
    return String(paperId) + '::' + String(qid);
  }

  function serialize(card, paperId, qid) {
    return {
      paperId: String(paperId),
      qid: String(qid),
      due: card.due instanceof Date ? card.due.toISOString() : card.due,
      stability: card.stability,
      difficulty: card.difficulty,
      scheduled_days: card.scheduled_days,
      reps: card.reps,
      lapses: card.lapses,
      learning_steps: card.learning_steps,
      state: card.state,
      last_review: card.last_review instanceof Date ? card.last_review.toISOString() : card.last_review
    };
  }

  function deserialize(rec) {
    const card = {
      due: new Date(rec.due || Date.now()),
      stability: Number(rec.stability) || 0,
      difficulty: Number(rec.difficulty) || 0,
      scheduled_days: Number(rec.scheduled_days) || 0,
      reps: Number(rec.reps) || 0,
      lapses: Number(rec.lapses) || 0,
      learning_steps: Number(rec.learning_steps) || 0,
      state: Number(rec.state) || 0
    };
    if (rec.last_review) card.last_review = new Date(rec.last_review);
    return card;
  }

  /* 是否有可用于判分/自评的答案 */
  SRS.reviewable = function (q) {
    if (!q) return false;
    return !!U.normalizeAnswer(q.answer) || !!U.answerText(q);
  };

  /* 把已有的错题与标记题补进复习计划（首次使用或恢复备份后调用） */
  SRS.seedFromRecords = function () {
    if (!window.FSRS) return 0;
    const wrongList = S.getWrongBook ? S.getWrongBook() : [];
    const markList = S.getMarks ? S.getMarks() : [];
    const map = load();
    let added = 0;
    const seed = list => (list || []).forEach(e => {
      if (!e || !e.paperId || e.qid == null) return;
      if (!SRS.reviewable(e)) return;
      const k = keyOf(e.paperId, e.qid);
      if (map[k]) return;
      map[k] = serialize(window.FSRS.createEmptyCard(new Date()), e.paperId, e.qid);
      added++;
    });
    seed(wrongList);
    seed(markList);
    if (added) save(map);
    return added;
  };

  /* 把题目纳入复习计划（已存在则跳过） */
  SRS.ensure = function (paperId, qid) {
    if (!paperId || qid == null) return;
    if (!window.FSRS) return;
    const map = load();
    const k = keyOf(paperId, qid);
    if (map[k]) return;
    map[k] = serialize(window.FSRS.createEmptyCard(new Date()), paperId, qid);
    save(map);
  };

  /* 记录一次复习结果：答对走 Good，答错走 Again */
  SRS.rateCard = function (paperId, qid, correct) {
    if (!paperId || qid == null) return;
    const s = sched();
    if (!s) return;
    const map = load();
    const k = keyOf(paperId, qid);
    const base = map[k] ? deserialize(map[k]) : window.FSRS.createEmptyCard(new Date());
    const rating = correct ? window.FSRS.Rating.Good : window.FSRS.Rating.Again;
    let next = base;
    try {
      const out = s.repeat(base, new Date());
      next = out[rating].card;
    } catch (e) {
      next = base;
    }
    map[k] = serialize(next, paperId, qid);
    save(map);
  };

  SRS.removePaper = function (paperId) {
    const map = load();
    let changed = false;
    Object.keys(map).forEach(k => {
      if (map[k] && map[k].paperId === paperId) { delete map[k]; changed = true; }
    });
    if (changed) save(map);
  };

  SRS.clearAll = function () {
    save({});
  };

  SRS.dueList = function (now) {
    const t = (now || new Date()).getTime();
    const map = load();
    return Object.keys(map)
      .map(k => map[k])
      .filter(r => r && r.due && new Date(r.due).getTime() <= t)
      .sort((a, b) => new Date(a.due) - new Date(b.due));
  };

  SRS.countDue = function () {
    return SRS.dueList().length;
  };

  SRS.countAll = function () {
    return Object.keys(load()).length;
  };

  /* 全部排期，按到期时间升序 */
  SRS.listAll = function () {
    const map = load();
    return Object.keys(map)
      .map(k => map[k])
      .filter(Boolean)
      .sort((a, b) => new Date(a.due) - new Date(b.due));
  };

  SRS.removeCard = function (paperId, qid) {
    const map = load();
    const k = keyOf(paperId, qid);
    if (!map[k]) return false;
    delete map[k];
    save(map);
    return true;
  };

  /* 组卷：从错题本/标记题取出到期题目，按到期时间顺序复习 */
  SRS.startReview = function () {
    const due = SRS.dueList();
    if (!due.length) {
      U.toast('今天没有需要复习的题目', 'success');
      return;
    }
    const wrongMap = new Map((S.getWrongBook ? S.getWrongBook() : []).map(e => [keyOf(e.paperId, e.qid), e]));
    const markMap = new Map((S.getMarks ? S.getMarks() : []).map(e => [keyOf(e.paperId, e.qid), e]));
    const entries = [];
    const missing = [];
    due.forEach(r => {
      const k = keyOf(r.paperId, r.qid);
      const src = wrongMap.get(k) || markMap.get(k);
      if (!src) { missing.push(k); return; }
      if (!SRS.reviewable(src)) return;
      entries.push({
        paperId: src.paperId,
        paperName: src.paperName,
        qid: src.qid,
        title: src.title,
        remark: src.remark,
        options: src.options || [],
        answer: src.answer,
        answerText: src.answerText || '',
        analysis: src.analysis,
        imgList: src.imgList || [],
        imgIdList: src.imgIdList || [],
        type: src.type
      });
    });
    // 内容已不存在的排期直接清理，避免一直占着「到期」
    if (missing.length) {
      const map = load();
      missing.forEach(k => { delete map[k]; });
      save(map);
    }
    if (!entries.length) {
      U.toast('到期题目缺少内容，可能错题本已被清空', 'warn');
      return;
    }
    const list = entries.slice(0, MAX_QUEUE);
    QZ.practice.startTraining(list, 'sequence', 'modes', {
      label: '今日复习 · ' + list.length + ' 题',
      paperName: '今日复习',
      kind: 'review'
    });
  };
})();
