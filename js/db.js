/* 本地存储层：localStorage + IndexedDB（无网络、无后端） */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;

  const KEYS = {
    index: 'quiz_paper_index',
    prefs: 'quiz_prefs',
    wrong: 'quiz_wrong_book',
    marks: 'quiz_marks',
    history: 'quiz_exam_history',
    practice: pid => 'quiz_practice_snapshot_' + pid,
    exam: pid => 'quiz_exam_snapshot_' + pid,
    paperFallback: pid => 'quiz_paper_data_' + pid
  };
  const DB_NAME = 'quizWorkbenchDB';
  const DB_VERSION = 1;

  const S = QZ.store = { KEYS };
  let dbPromise = null;
  let dbFailed = false;
  const imageCache = new Map();

  function lsGet(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      console.warn('读取本地数据失败：', key, e);
      return fallback;
    }
  }
  function lsSet(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  }
  function lsRemove(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }
  S.lsGet = lsGet;
  S.lsSet = lsSet;
  S.lsRemove = lsRemove;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        dbFailed = true;
        reject(new Error('当前浏览器不支持 IndexedDB'));
        return;
      }
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { dbFailed = true; reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('papers')) db.createObjectStore('papers', { keyPath: 'paperId' });
        if (!db.objectStoreNames.contains('images')) db.createObjectStore('images', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { dbFailed = true; reject(req.error); };
      req.onblocked = () => { dbFailed = true; reject(new Error('IndexedDB 被其他页面占用')); };
    });
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
  }
  S.openDB = openDB;
  S.idbAvailable = function () { return !dbFailed; };

  function withStore(storeName, mode, fn) {
    return openDB().then(db => new Promise((resolve, reject) => {
      let tx;
      try { tx = db.transaction(storeName, mode); }
      catch (e) { reject(e); return; }
      const store = tx.objectStore(storeName);
      let result;
      try { result = fn(store); } catch (e) { reject(e); return; }
      tx.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 事务中止'));
    }));
  }

  // ---------- 试卷索引 ----------
  S.getIndex = function () {
    const list = lsGet(KEYS.index, []);
    return Array.isArray(list) ? list : [];
  };
  S.saveIndex = function (list) {
    const ok = lsSet(KEYS.index, list);
    S.touchData();
    return ok;
  };
  S.upsertIndex = function (entry) {
    const list = S.getIndex();
    const i = list.findIndex(p => p.paperId === entry.paperId);
    if (i >= 0) list[i] = Object.assign({}, list[i], entry);
    else list.unshift(entry);
    S.saveIndex(list);
    return list;
  };
  S.removeIndex = function (paperId) {
    const list = S.getIndex().filter(p => p.paperId !== paperId);
    S.saveIndex(list);
    return list;
  };

  // ---------- 偏好 ----------
  S.getPrefs = function () {
    return lsGet(KEYS.prefs, { lastPaperId: '', imageScheme: 'inline', skipMastered: false, shuffleOptions: false });
  };
  S.setPrefs = function (patch) {
    const prefs = Object.assign(S.getPrefs(), patch || {});
    lsSet(KEYS.prefs, prefs);
    return prefs;
  };

  // ---------- 数据规范 ----------
  S.normalizeQuestion = function (q, index) {
    const raw = q || {};
    const options = Array.isArray(raw.options) ? raw.options.map(o => String(o == null ? '' : o)) : [];
    const answer = U.normalizeAnswer(raw.answer);
    let qid = raw.qid == null ? '' : String(raw.qid).trim();
    if (!qid) qid = String(index + 1);
    const imgList = Array.isArray(raw.imgList) ? raw.imgList.filter(Boolean) : [];
    const imgIdList = Array.isArray(raw.imgIdList) ? raw.imgIdList.filter(Boolean) : [];
    return {
      qid,
      title: String(raw.title == null ? '' : raw.title).trim(),
      remark: String(raw.remark == null ? '' : raw.remark).trim(),
      options,
      answer,
      answerText: String(raw.answerText == null ? '' : raw.answerText).trim(),
      analysis: String(raw.analysis == null ? '' : raw.analysis).trim(),
      needImg: !!raw.needImg,
      imgList,
      imgIdList,
      type: U.questionType({ qid, title: raw.title || '', answer, remark: raw.remark || '', type: raw.type }),
      imgMeta: Array.isArray(raw.imgMeta) ? raw.imgMeta : []
    };
  };

  S.normalizePaper = function (raw, opts) {
    const o = opts || {};
    const paper = Object.assign({}, raw || {});
    paper.paperId = String(paper.paperId || o.generateId || U.uid('paper'));
    paper.paperName = String(paper.paperName || paper.name || '未命名试卷').trim();
    paper.remark = String(paper.remark || '').trim();
    paper.importTime = paper.importTime || U.now();
    paper.imageStorage = paper.imageStorage === 'idb' ? 'idb' : 'inline';
    const list = Array.isArray(paper.questionList) ? paper.questionList : [];
    paper.questionList = list.map((q, i) => S.normalizeQuestion(q, i));
    return paper;
  };

  S.normalizeWrongEntry = function (raw) {
    const e = Object.assign({}, raw || {});
    e.paperId = String(e.paperId || '');
    e.qid = String(e.qid == null ? '' : e.qid);
    e.paperName = String(e.paperName || '未知试卷');
    e.title = String(e.title || '');
    e.remark = String(e.remark || '');
    e.options = Array.isArray(e.options) ? e.options.map(String) : [];
    e.answer = U.normalizeAnswer(e.answer);
    e.answerText = String(e.answerText || '');
    e.analysis = String(e.analysis || '');
    e.imgList = Array.isArray(e.imgList) ? e.imgList.filter(Boolean) : [];
    e.imgIdList = Array.isArray(e.imgIdList) ? e.imgIdList.filter(Boolean) : [];
    e.wrongCount = Math.max(1, Number(e.wrongCount) || 1);
    e.lastWrongTime = e.lastWrongTime || U.now();
    e.mastered = !!e.mastered;
    e.type = (!e.options.length && (e.answerText || e.answer)) ? 'fill' : U.questionType(e);
    return e;
  };

  // ---------- 试卷正文（IndexedDB，失败时回退 localStorage） ----------
  S.putPaper = async function (paper) {
    try {
      await withStore('papers', 'readwrite', store => store.put(paper));
      lsRemove(KEYS.paperFallback(paper.paperId));
      return true;
    } catch (e) {
      console.warn('IndexedDB 写入失败，回退 localStorage：', e);
      lsSet(KEYS.paperFallback(paper.paperId), paper);
      return false;
    }
  };
  S.getPaper = async function (paperId) {
    try {
      const paper = await withStore('papers', 'readonly', store => {
        const req = store.get(paperId);
        return { __req: req };
      });
      if (paper) return S.normalizePaper(paper);
    } catch (e) {
      console.warn('IndexedDB 读取失败，尝试 localStorage：', e);
    }
    const fallback = lsGet(KEYS.paperFallback(paperId), null);
    return fallback ? S.normalizePaper(fallback) : null;
  };
  S.deletePaperData = async function (paperId) {
    try {
      await withStore('papers', 'readwrite', store => store.delete(paperId));
    } catch (e) { /* ignore */ }
    lsRemove(KEYS.paperFallback(paperId));
    await S.deletePaperImages(paperId);
    imageCache.clear();
  };

  // ---------- 图片（方案 B：IndexedDB Blob） ----------
  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl).split(',');
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/png';
    const bin = atob(parts[1] || '');
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  S.saveImage = async function (paperId, dataUrl) {
    const imgId = U.uid('img');
    const key = paperId + '::' + imgId;
    const blob = dataUrlToBlob(dataUrl);
    await withStore('images', 'readwrite', store => store.put({ id: key, paperId, blob }));
    imageCache.set(key, dataUrl);
    return imgId;
  };
  S.getImageDataUrl = async function (paperId, imgId) {
    const key = paperId + '::' + imgId;
    if (imageCache.has(key)) return imageCache.get(key);
    try {
      const rec = await withStore('images', 'readonly', store => {
        const req = store.get(key);
        return { __req: req };
      });
      if (rec && rec.blob) {
        const url = await blobToDataUrl(rec.blob);
        imageCache.set(key, url);
        return url;
      }
    } catch (e) {
      console.warn('读取图片失败：', key, e);
    }
    return '';
  };
  S.deletePaperImages = async function (paperId) {
    try {
      await withStore('images', 'readwrite', store => {
        const range = IDBKeyRange.bound(paperId + '::', paperId + '::\uffff');
        store.delete(range);
      });
    } catch (e) { /* ignore */ }
  };
  S.resolveImages = async function (paperId, question) {
    const out = [];
    if (question.imgList && question.imgList.length) return question.imgList.slice();
    if (question.imgIdList && question.imgIdList.length) {
      for (const id of question.imgIdList) {
        const url = await S.getImageDataUrl(paperId, id);
        if (url) out.push(url);
      }
    }
    return out;
  };
  S.exportPaper = async function (paper) {
    const copy = JSON.parse(JSON.stringify(paper));
    copy.imageStorage = 'inline';
    const tasks = (copy.questionList || []).map(async q => {
      if ((!q.imgList || !q.imgList.length) && q.imgIdList && q.imgIdList.length) {
        const urls = await S.resolveImages(paper.paperId, q);
        q.imgList = urls;
      }
      q.imgIdList = [];
      return q;
    });
    await Promise.all(tasks);
    return copy;
  };

  // ---------- 常规刷题快照 ----------
  S.getPracticeSnapshot = function (paperId) {
    const snap = lsGet(KEYS.practice(paperId), null);
    if (!snap || !Array.isArray(snap.orderedQidList)) return null;
    return snap;
  };
  S.setPracticeSnapshot = function (snap) {
    return lsSet(KEYS.practice(snap.paperId), snap);
  };
  S.removePracticeSnapshot = function (paperId) {
    lsRemove(KEYS.practice(paperId));
  };

  // ---------- 模考快照 ----------
  S.getExamSnapshot = function (paperId) {
    const snap = lsGet(KEYS.exam(paperId), null);
    if (!snap || !Array.isArray(snap.examQidList)) return null;
    return snap;
  };
  S.setExamSnapshot = function (snap) {
    return lsSet(KEYS.exam(snap.paperId), snap);
  };
  S.removeExamSnapshot = function (paperId) {
    lsRemove(KEYS.exam(paperId));
  };

  // ---------- 错题本 ----------
  S.getWrongBook = function () {
    const list = lsGet(KEYS.wrong, []);
    return Array.isArray(list) ? list.map(S.normalizeWrongEntry) : [];
  };
  S.saveWrongBook = function (list) {
    let result;
    try {
      lsSet(KEYS.wrong, list);
      result = 'ok';
    } catch (e) {
      // 容量不足时丢弃内嵌图片，保住题目与解析
      const slim = list.map(x => Object.assign({}, x, { imgList: [] }));
      lsSet(KEYS.wrong, slim);
      result = 'slim';
    }
    S.touchData();
    return result;
  };
  S.findWrong = function (list, paperId, qid) {
    return list.findIndex(e => e.paperId === paperId && e.qid === String(qid));
  };
  S.upsertWrong = function (paper, question) {
    const list = S.getWrongBook();
    const idx = S.findWrong(list, paper.paperId, question.qid);
    const value = {
      paperId: paper.paperId,
      paperName: paper.paperName,
      qid: String(question.qid),
      title: question.title,
      remark: question.remark,
      options: question.options.slice(),
      answer: question.answer,
      answerText: question.answerText || '',
      analysis: question.analysis,
      imgList: paper.imageStorage === 'inline' ? (question.imgList || []).slice() : [],
      imgIdList: paper.imageStorage === 'idb' ? (question.imgIdList || []).slice() : [],
      wrongCount: 1,
      lastWrongTime: U.now(),
      mastered: false,
      type: U.questionType(question)
    };
    if (idx >= 0) {
      const old = list[idx];
      list[idx] = Object.assign(old, {
        paperName: value.paperName,
        title: value.title,
        remark: value.remark,
        options: value.options,
        answer: value.answer,
        answerText: value.answerText,
        analysis: value.analysis,
        imgList: value.imgList.length ? value.imgList : old.imgList,
        imgIdList: value.imgIdList.length ? value.imgIdList : old.imgIdList,
        wrongCount: Number(old.wrongCount || 0) + 1,
        lastWrongTime: value.lastWrongTime,
        type: value.type
      });
    } else {
      list.unshift(value);
    }
    return S.saveWrongBook(list);
  };
  S.updateWrong = function (paperId, qid, patch) {
    const list = S.getWrongBook();
    const idx = S.findWrong(list, paperId, qid);
    if (idx < 0) return 'missing';
    list[idx] = Object.assign(list[idx], patch || {});
    return S.saveWrongBook(list);
  };
  S.removeWrong = function (paperId, qid) {
    const list = S.getWrongBook();
    const idx = S.findWrong(list, paperId, qid);
    if (idx < 0) return 'missing';
    list.splice(idx, 1);
    return S.saveWrongBook(list);
  };
  S.clearWrong = function (paperId) {
    let list = S.getWrongBook();
    if (paperId) list = list.filter(e => e.paperId !== paperId);
    return S.saveWrongBook(list);
  };

  // ---------- 标记题（手动收藏，与错题本独立） ----------
  S.normalizeMarkEntry = function (raw) {
    if (!raw) return null;
    return {
      key: raw.key || String(raw.paperId || '') + '::' + String(raw.qid || ''),
      paperId: String(raw.paperId || ''),
      paperName: raw.paperName || '',
      qid: String(raw.qid || ''),
      title: raw.title || '',
      remark: raw.remark || '',
      options: Array.isArray(raw.options) ? raw.options.slice() : [],
      answer: raw.answer || '',
      answerText: raw.answerText || '',
      analysis: raw.analysis || '',
      imgList: Array.isArray(raw.imgList) ? raw.imgList.slice() : [],
      imgIdList: Array.isArray(raw.imgIdList) ? raw.imgIdList.slice() : [],
      type: raw.type || 'single',
      markedAt: raw.markedAt || ''
    };
  };
  S.getMarks = function () {
    const list = lsGet(KEYS.marks, []);
    return Array.isArray(list) ? list.map(S.normalizeMarkEntry).filter(Boolean) : [];
  };
  S.saveMarks = function (list) {
    let result;
    try {
      lsSet(KEYS.marks, list);
      result = 'ok';
    } catch (e) {
      const slim = list.map(x => Object.assign({}, x, { imgList: [] }));
      lsSet(KEYS.marks, slim);
      result = 'slim';
    }
    S.touchData();
    return result;
  };
  S.findMark = function (list, paperId, qid) {
    return list.findIndex(e => e.paperId === paperId && e.qid === String(qid));
  };
  S.isMarked = function (paperId, qid) {
    return S.findMark(S.getMarks(), paperId, qid) >= 0;
  };
  S.addMark = function (paper, question) {
    const list = S.getMarks();
    if (S.findMark(list, paper.paperId, question.qid) >= 0) return 'exists';
    const entry = {
      paperId: String(paper.paperId),
      paperName: paper.paperName || '',
      qid: String(question.qid),
      title: question.title,
      remark: question.remark,
      options: (question.options || []).slice(),
      answer: question.answer,
      answerText: question.answerText || '',
      analysis: question.analysis,
      imgList: paper.imageStorage === 'inline' ? (question.imgList || []).slice() : [],
      imgIdList: paper.imageStorage === 'idb' ? (question.imgIdList || []).slice() : [],
      type: U.questionType(question),
      markedAt: U.now()
    };
    list.unshift(entry);
    return S.saveMarks(list);
  };
  S.removeMark = function (paperId, qid) {
    const list = S.getMarks();
    const idx = S.findMark(list, paperId, qid);
    if (idx < 0) return 'missing';
    list.splice(idx, 1);
    return S.saveMarks(list);
  };
  S.clearMarks = function (paperId) {
    let list = S.getMarks();
    if (paperId) list = list.filter(e => e.paperId !== paperId);
    return S.saveMarks(list);
  };

  // ---------- 考试历史 ----------
  S.getHistory = function () {
    const list = lsGet(KEYS.history, []);
    return Array.isArray(list) ? list : [];
  };
  S.saveHistory = function (list) {
    lsSet(KEYS.history, list);
    S.touchData();
    return list;
  };
  S.addHistory = function (record) {
    const list = S.getHistory();
    list.unshift(record);
    S.saveHistory(list);
    return list;
  };
  S.removeHistory = function (recordId) {
    const list = S.getHistory().filter(r => r.recordId !== recordId);
    S.saveHistory(list);
    return list;
  };
  S.clearHistory = function (paperId) {
    let list = S.getHistory();
    if (paperId) list = list.filter(r => r.paperId !== paperId);
    S.saveHistory(list);
    return list;
  };

  // ---------- 删除试卷的本地数据 ----------
  S.deletePaperLocal = async function (paperId) {
    await S.deletePaperData(paperId);
    S.removePracticeSnapshot(paperId);
    S.removeExamSnapshot(paperId);
  };

  S.storageInfo = function () {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.indexOf('quiz_') === 0) bytes += (localStorage.getItem(k) || '').length * 2;
    }
    return { bytes };
  };

  /* 各数据项的占用明细，用于容量面板 */
  S.storageBreakdown = function () {
    const rows = [];
    const add = (label, key) => {
      try {
        const raw = localStorage.getItem(key);
        if (raw == null) return;
        rows.push({ label, bytes: (key.length + raw.length) * 2 });
      } catch (e) { /* ignore */ }
    };
    add('试卷索引', KEYS.index);
    add('错题本', KEYS.wrong);
    add('标记题', KEYS.marks);
    add('成绩历史', KEYS.history);
    add('复习计划', 'quiz_review');
    const group = (label, prefix) => {
      let bytes = 0;
      let count = 0;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.indexOf(prefix) === 0) {
            bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
            count++;
          }
        }
      } catch (e) { /* ignore */ }
      if (count) rows.push({ label: label + '（' + count + '）', bytes });
    };
    group('练习进度', 'quiz_practice_snapshot_');
    group('模考进度', 'quiz_exam_snapshot_');
    const total = rows.reduce((n, r) => n + r.bytes, 0);
    return { rows, total, quota: 5 * 1024 * 1024 };
  };

  // ---------- 备份状态与提醒 ----------
  const DAY_MS = 24 * 60 * 60 * 1000;
  S.touchData = function () {
    lsSet(KEYS.prefs, Object.assign(S.getPrefs(), { lastChangeAtMs: Date.now() }));
  };
  S.getBackupStatus = function () {
    const prefs = S.getPrefs();
    const now = Date.now();
    const paperCount = S.getIndex().length;
    const wrongCount = S.getWrongBook().length;
    const markCount = S.getMarks().length;
    const historyCount = S.getHistory().length;
    const hasData = !!(paperCount || wrongCount || markCount || historyCount);
    const lastBackupAtMs = Number(prefs.lastBackupAtMs) || 0;
    const lastChangeAtMs = Number(prefs.lastChangeAtMs) || 0;
    const backedUpChangeAtMs = Number(prefs.backupChangeAtMs) || 0;
    const dirty = hasData && !!lastBackupAtMs && lastChangeAtMs > backedUpChangeAtMs;
    const daysSinceBackup = lastBackupAtMs ? Math.floor((now - lastBackupAtMs) / DAY_MS) : -1;
    const snoozed = (Number(prefs.backupSnoozeUntilMs) || 0) > now;
    const due = hasData && !snoozed && (!lastBackupAtMs || (dirty && daysSinceBackup >= 3));
    return {
      paperCount, wrongCount, markCount, historyCount, hasData,
      lastBackupAtMs, lastChangeAtMs, dirty, daysSinceBackup, snoozed, due
    };
  };
  S.markBackupDone = function () {
    const prefs = S.getPrefs();
    S.setPrefs({
      lastBackupAtMs: Date.now(),
      backupChangeAtMs: Number(prefs.lastChangeAtMs) || 0,
      backupSnoozeUntilMs: 0
    });
  };
  S.snoozeBackup = function (hours) {
    S.setPrefs({ backupSnoozeUntilMs: Date.now() + (hours || 24) * 60 * 60 * 1000 });
  };
})();
