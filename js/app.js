/* 应用主控：视图路由、试卷管理、备份恢复 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;
  const IM = QZ.importer;

  const App = QZ.app = {};
  const el = id => document.getElementById(id);
  const VIEWS = ['home', 'import', 'modes', 'practice', 'exam', 'result', 'wrongbook', 'marks', 'history'];

  App.view = 'home';
  App.paper = null;
  App.paperId = '';
  App.index = [];
  App._loading = false;

  // ---------- 主题（明 / 暗） ----------
  const THEME_KEY = 'quiz_theme';
  App.getTheme = function () {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  };
  App.setTheme = function (theme) {
    const next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
    const btn = el('btnTheme');
    if (btn) {
      btn.title = next === 'dark' ? '切换到浅色模式' : '切换到深色模式';
      btn.setAttribute('aria-label', btn.title);
    }
    if (App.view === 'history' && QZ.history && QZ.history.render) QZ.history.render();
  };
  App.toggleTheme = function () {
    App.setTheme(App.getTheme() === 'dark' ? 'light' : 'dark');
  };

  // ---------- 路由 ----------
  App.go = function (name, opts) {
    if (VIEWS.indexOf(name) === -1) name = 'home';
    if (App.view === 'exam' && name !== 'exam' && QZ.exam && QZ.exam.freezeOnLeave) {
      QZ.exam.freezeOnLeave();
    }
    VIEWS.forEach(v => {
      const node = el('view-' + v);
      if (node) node.classList.toggle('active', v === name);
    });
    App.view = name;
    document.querySelectorAll('.navlink').forEach(btn => {
      const t = btn.dataset.nav;
      const active = (name === 'home' && t === 'home') ||
        (name === 'wrongbook' && t === 'wrongbook') ||
        (name === 'marks' && t === 'marks') ||
        (name === 'history' && t === 'history');
      btn.classList.toggle('active', active);
    });
    if (name === 'import' && QZ.importer && QZ.importer.syncDock) {
      QZ.importer.syncDock();
    } else {
      const dock = document.getElementById('abnormalDock');
      if (dock) { dock.hidden = true; document.body.classList.remove('dock-visible'); }
    }
    App.updateTopbar();
    if (!(opts && opts.keepScroll)) window.scrollTo(0, 0);
    if (name === 'home') App.refreshHome();
    if (name === 'modes' && App.paper) App.renderModes();
    if (name === 'wrongbook' && QZ.wrongbook) QZ.wrongbook.render();
    if (name === 'marks' && QZ.marks) QZ.marks.render();
    if (name === 'history' && QZ.history) QZ.history.render();
  };

  App.updateTopbar = function () {
    const box = el('paperSwitch');
    if (box) box.hidden = !App.paper;
    if (el('currentPaperName')) el('currentPaperName').textContent = App.paper ? App.paper.paperName : '未选择试卷';
  };

  // ---------- 首页 ----------
  App.refreshHome = function () {
    App.renderBackupBanner();
    App.index = S.getIndex();
    const grid = el('paperGrid');
    const empty = el('homeEmpty');
    const summary = el('paperSummary');
    if (!App.index.length) {
      grid.innerHTML = '';
      if (empty) empty.hidden = false;
      if (summary) summary.textContent = '还没有导入试卷';
      return;
    }
    if (empty) empty.hidden = true;
    const info = S.storageInfo();
    if (summary) summary.textContent = `共 ${App.index.length} 份试卷 · 本地数据约 ${U.fmtSize(info.bytes)}`;
    grid.innerHTML = App.index.map(p => {
      const count = p.questionCount || 0;
      const judgeable = p.judgeableCount == null ? count : p.judgeableCount;
      const imgs = p.imageCount || 0;
      const scheme = p.imageStorage === 'idb' ? 'IndexedDB' : '内嵌';
      return `<article class="paper-card" data-open="${U.escape(p.paperId)}">
        <div class="paper-card-top">
          <div>
            <h3>${U.escape(p.paperName)}</h3>
            ${p.remark ? `<p class="paper-remark">${U.escape(p.remark)}</p>` : ''}
          </div>
          <span class="paper-badge">${count} 题</span>
        </div>
        <div class="paper-meta">
          <span>导入 <b>${U.escape(U.shortTime(p.importTime || ''))}</b></span>
          <span>配图 <b>${imgs}</b></span>
          ${judgeable < count ? `<span>可判分 <b>${judgeable}</b></span>` : ''}
          <span>${scheme}</span>
        </div>
        <div class="paper-actions">
          <button class="btn btn-sm btn-primary" data-act="open" data-paper="${U.escape(p.paperId)}">进入答题</button>
          <button class="btn btn-sm btn-ghost" data-act="export" data-paper="${U.escape(p.paperId)}">导出</button>
          <button class="btn btn-sm btn-danger-ghost" data-act="delete" data-paper="${U.escape(p.paperId)}">删除</button>
        </div>
      </article>`;
    }).join('');
  };

  // ---------- 备份提醒 ----------
  App.renderBackupBanner = function () {
    const banner = el('backupBanner');
    if (!banner) return;
    const st = S.getBackupStatus();
    if (!st.due) {
      banner.hidden = true;
      return;
    }
    const parts = [];
    if (st.paperCount) parts.push(st.paperCount + ' 份试卷');
    if (st.wrongCount) parts.push(st.wrongCount + ' 道错题');
    if (st.markCount) parts.push(st.markCount + ' 道标记题');
    if (st.historyCount) parts.push(st.historyCount + ' 条成绩');
    el('backupBannerTitle').textContent = st.lastBackupAtMs ? '数据有更新，建议重新备份' : '本地数据还没有备份';
    el('backupBannerText').textContent = st.lastBackupAtMs
      ? `上次备份于 ${U.now(st.lastBackupAtMs)}，已过去 ${st.daysSinceBackup} 天，之后又产生了新的题库或练习数据。`
      : `当前浏览器已保存 ${parts.join('、')}。清理浏览器缓存、换电脑或重装系统都会导致数据丢失。`;
    banner.hidden = false;
  };

  App.snoozeBackup = function () {
    S.snoozeBackup(24);
    App.renderBackupBanner();
    U.toast('已延后提醒，24 小时后再次提示', 'success');
  };

  // ---------- 打开试卷 ----------
  App.openPaper = async function (paperId, silent) {
    if (App._loading) return;
    App._loading = true;
    try {
      const paper = await S.getPaper(paperId);
      if (!paper) {
        S.removeIndex(paperId);
        if (S.getPrefs().lastPaperId === paperId) S.setPrefs({ lastPaperId: '' });
        if (!silent) {
          U.toast('试卷数据丢失，已从列表移除', 'warn');
          App.refreshHome();
        }
        return;
      }
      App.paper = paper;
      App.paperId = paper.paperId;
      S.setPrefs({ lastPaperId: paperId });
      App.updateTopbar();
      if (!silent) {
        App.renderModes();
        App.go('modes');
      }
    } finally {
      App._loading = false;
    }
  };

  App.requirePaper = function () {
    if (App.paper) return true;
    U.toast('请先在试卷库中选择一份试卷', 'warn');
    App.go('home');
    return false;
  };

  // ---------- 模式面板 ----------
  App.renderModes = function () {
    const paper = App.paper;
    if (!paper) return;
    el('modePaperName').textContent = paper.paperName;
    el('modePaperRemark').textContent = paper.remark || '本地题库 · 数据仅保存在当前浏览器';
    const questions = paper.questionList || [];
    const judgeableCount = questions.filter(q => U.isJudgeable(q)).length;
    const multi = questions.filter(q => U.questionType(q) === 'multi').length;
    const wrong = S.getWrongBook().filter(e => e.paperId === paper.paperId);
    const history = S.getHistory().filter(r => r.paperId === paper.paperId);
    const last = history.slice().sort((a, b) => String(b.time).localeCompare(String(a.time)))[0];
    el('modeStats').innerHTML = `
      <div class="stat-cell"><span>${judgeableCount === questions.length ? '题目总数' : '可判分题目'}</span><b>${judgeableCount}${judgeableCount === questions.length ? '' : '<small> / ' + questions.length + '</small>'}<small>题</small></b></div>
      <div class="stat-cell"><span>单选 / 多选</span><b>${questions.length - multi}<small>/</small>${multi}</b></div>
      <div class="stat-cell"><span>本卷错题</span><b>${wrong.length}<small>题</small></b></div>
      <div class="stat-cell"><span>最近模考</span><b>${last ? last.score : '—'}${last ? '<small>分</small>' : ''}</b></div>`;

    const prefs = S.getPrefs();
    el('shuffleOptionsToggle').checked = !!prefs.shuffleOptions;
    el('skipMasteredToggle').checked = !!prefs.skipMastered;

    const snap = S.getPracticeSnapshot(paper.paperId);
    if (snap && snap.orderedQidList) {
      const total = snap.orderedQidList.length;
      const cur = Math.min(total, (Number(snap.currentIndex) || 0) + 1);
      el('practiceSnapshotInfo').innerHTML = `上次进度：第 <b>${cur}</b> / ${total} 题 · ${U.escape(U.shortTime(snap.updatedAt || ''))}`;
    } else {
      el('practiceSnapshotInfo').textContent = '尚未开始本卷练习';
    }

    const examSnap = S.getExamSnapshot(paper.paperId);
    const info = el('examSnapshotInfo');
    if (examSnap) {
      info.hidden = false;
      info.innerHTML = `未完成的模拟考试：剩余 <b>${App.fmtClock(examSnap.remainSeconds)}</b> · 已答 ${Object.keys(examSnap.answers || {}).length} / ${examSnap.examQidList.length} 题`;
      el('btnStartExam').textContent = '继续 / 重新开始模考';
    } else {
      info.hidden = true;
      info.textContent = '';
      el('btnStartExam').textContent = '进入模拟考试';
    }

    const examTotal = history.length;
    const best = history.reduce((m, r) => Math.max(m, r.score || 0), 0);
    el('examInfo').textContent = examTotal
      ? `已完成 ${examTotal} 次模考 · 最高 ${best} 分`
      : '首次模考将按配置随机组卷，交卷后计入成绩历史';

    App.updateTrainInfo();
    App.updateReviewInfo();
  };

  App.updateReviewInfo = function () {
    if (!QZ.srs) return;
    if (QZ.srs.countAll() === 0) QZ.srs.seedFromRecords();
    const info = el('reviewInfo');
    const btn = el('btnStartReview');
    const due = QZ.srs.countDue();
    const all = QZ.srs.countAll();
    if (btn) btn.disabled = due === 0;
    if (!info) return;
    if (!all) {
      info.textContent = '暂时没有可复习的题目；答错或标记题目后会自动排期';
      return;
    }
    info.textContent = due
      ? `今日到期 ${due} 题 · 复习计划共 ${all} 题`
      : `今天没有到期题目 · 复习计划共 ${all} 题`;
  };

  App.manageReview = async function () {
    if (!QZ.srs) return;
    const list = QZ.srs.listAll();
    if (!list.length) {
      U.toast('复习计划还是空的', 'warn');
      return;
    }
    const nameMap = new Map(S.getIndex().map(p => [p.paperId, p.paperName]));
    const wrongMap = new Map(S.getWrongBook().map(e => [e.paperId + '::' + e.qid, e]));
    const markMap = new Map(S.getMarks().map(e => [e.paperId + '::' + e.qid, e]));
    const now = Date.now();
    const rows = list.slice(0, 300).map(r => {
      const key = r.paperId + '::' + r.qid;
      const item = wrongMap.get(key) || markMap.get(key);
      const title = item ? (item.title || '') : '（内容已移除）';
      const due = new Date(r.due).getTime();
      const dueText = due <= now ? '已到期' : U.now(new Date(r.due));
      return `<div class="rev-row">
        <div class="rev-main">
          <b>题号 ${U.escape(r.qid)}</b>
          <span class="rev-paper">${U.escape(nameMap.get(r.paperId) || '未知试卷')}</span>
          <span class="rev-title">${U.escape(String(title).slice(0, 40))}</span>
        </div>
        <span class="rev-due${due <= now ? ' due' : ''}">${U.escape(dueText)}</span>
        <button type="button" class="btn btn-sm btn-danger-ghost" data-rev-remove="${U.escape(r.paperId)}" data-rev-qid="${U.escape(r.qid)}">移出</button>
      </div>`;
    }).join('');
    const modal = U.modal({
      title: '复习计划（' + list.length + ' 题）',
      wide: true,
      body: `<p class="modal-note">按记忆曲线自动排期：答错立即重排，答对后推迟到下一次。移出只影响排期，不会删除错题本或标记题。</p>
        <div class="rev-list">${rows}</div>
        ${list.length > 300 ? '<p class="modal-note">仅显示前 300 条，可用「清空复习计划」整体重置。</p>' : ''}`,
      buttons: [
        { label: '关闭', variant: 'btn-ghost', value: false },
        { label: '清空复习计划', variant: 'btn-danger-ghost', value: 'clear' }
      ]
    });
    document.querySelectorAll('#modalRoot [data-rev-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (QZ.srs.removeCard(btn.dataset.revRemove, btn.dataset.revQid)) {
          const row = btn.closest('.rev-row');
          if (row) row.remove();
          U.toast('已移出复习计划', 'success');
          App.updateReviewInfo();
        }
      });
    });
    const v = await modal;
    if (v === 'clear') {
      const ok = await U.confirm({
        title: '清空复习计划？',
        message: '只清除排期记录，错题本与标记题不受影响。',
        danger: true,
        confirmText: '清空'
      });
      if (ok) {
        QZ.srs.clearAll();
        U.toast('复习计划已清空', 'success');
        App.updateReviewInfo();
      }
    }
  };

  App.updateTrainInfo = function () {
    const paper = App.paper;
    if (!paper) return;
    const scope = el('wrongSourceSelect').value;
    const skip = el('skipMasteredToggle').checked;
    let list = S.getWrongBook();
    if (scope === 'paper') list = list.filter(e => e.paperId === paper.paperId);
    if (skip) list = list.filter(e => !e.mastered);
    const info = el('trainInfo');
    if (!list.length) {
      info.textContent = scope === 'paper'
        ? '本卷暂无错题，先去做几道题吧'
        : '错题本为空，刷题或模考答错后会自动收录';
    } else {
      info.textContent = `可训练 ${list.length} 题${scope === 'paper' ? '（本卷）' : '（全部试卷）'}${skip ? ' · 已排除掌握题' : ''}`;
    }
  };

  App.fmtClock = function (seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const p = n => String(n).padStart(2, '0');
    return h > 0 ? `${p(h)}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
  };

  // ---------- 试卷切换 ----------
  App.pickPaper = async function (title) {
    const list = S.getIndex();
    if (!list.length) {
      U.toast('还没有可选择的试卷', 'warn');
      return;
    }
    let picked = '';
    const body = `<p class="modal-note">${U.escape(title || '选择一份试卷继续')}</p>
      <div class="pick-list">${list.map(p => `
        <label class="pick-item">
          <input type="radio" name="paperPick" value="${U.escape(p.paperId)}" ${p.paperId === App.paperId ? 'checked' : ''}>
          <span><b>${U.escape(p.paperName)}</b><br><small class="muted">${p.questionCount || 0} 题 · ${U.escape(U.shortTime(p.importTime || ''))}</small></span>
        </label>`).join('')}</div>`;
    await U.modal({
      title: '切换试卷',
      wide: true,
      body,
      buttons: [
        { label: '取消', variant: 'btn-ghost', value: false },
        {
          label: '打开', variant: 'btn-primary', value: true,
          onClick: () => {
            const root = document.getElementById('modalRoot');
            const sel = root.querySelector('.modal-card:last-child input[name="paperPick"]:checked');
            if (!sel) { U.toast('请选择一份试卷', 'warn'); return false; }
            picked = sel.value;
            return true;
          }
        }
      ]
    });
    if (picked) await App.openPaper(picked);
  };

  // ---------- 导出 / 删除 ----------
  App.exportPaper = async function (paperId) {
    const id = paperId || App.paperId;
    const paper = App.paper && App.paper.paperId === id ? App.paper : await S.getPaper(id);
    if (!paper) return U.toast('试卷不存在', 'warn');
    const overlay = U.modal({
      title: '正在打包题库…',
      closable: false,
      body: '<p class="muted">正在把 IndexedDB 中的配图内联到 JSON，请稍候…</p>',
      buttons: []
    });
    try {
      const data = await S.exportPaper(paper);
      overlay.close(null);
      U.downloadJSON(data, U.sanitizeFileName(paper.paperName) + '_题库.json');
      U.toast('题库已导出（含配图）', 'success');
    } catch (e) {
      overlay.close(null);
      U.toast('导出失败：' + e.message, 'error');
    }
  };

  App.deletePaper = async function (paperId) {
    const entry = S.getIndex().find(p => p.paperId === paperId);
    if (!entry) return;
    let alsoRelated = false;
    const body = `<p>确定删除试卷「${U.escape(entry.paperName)}」吗？题库正文与配图将立即从本机删除。</p>
      <label class="check-line"><input type="checkbox" id="delRelatedRecords"> 同时删除该卷的错题、标记题与成绩记录</label>
      <p class="modal-note">不勾选时，错题本、标记题与成绩历史会继续保留（但无法再从该卷出题训练）。</p>`;
    await U.modal({
      title: '删除试卷',
      body,
      buttons: [
        { label: '取消', variant: 'btn-ghost', value: false },
        {
          label: '删除', variant: 'btn-danger', value: true,
          onClick: () => {
            const box = document.getElementById('delRelatedRecords');
            alsoRelated = !!(box && box.checked);
            return true;
          }
        }
      ]
    }).then(async v => {
      if (!v) return;
      await S.deletePaperLocal(paperId);
      S.removeIndex(paperId);
      if (QZ.srs) QZ.srs.removePaper(paperId);
      if (alsoRelated) {
        S.clearWrong(paperId);
        S.clearMarks(paperId);
        S.clearHistory(paperId);
      }
      if (App.paperId === paperId) {
        App.paper = null;
        App.paperId = '';
        S.setPrefs({ lastPaperId: '' });
        App.updateTopbar();
      }
      App.refreshHome();
      if (App.view === 'modes') App.go('home');
      U.toast('已删除试卷', 'success');
    });
  };

  // ---------- 备份与恢复 ----------
  App.backupCenter = async function () {
    const st = S.getBackupStatus();
    const statusText = !st.hasData
      ? '暂无数据'
      : (!st.lastBackupAtMs ? '从未备份' : (st.dirty ? '有更新尚未备份' : '已是最新'));
    const sb = S.storageBreakdown();
    const pct = Math.min(100, Math.round(sb.total / sb.quota * 100));
    const barColor = pct >= 85 ? 'var(--danger)' : (pct >= 65 ? 'var(--warm)' : 'var(--accent)');
    const capRows = sb.rows.slice().sort((a, b) => b.bytes - a.bytes)
      .map(r => `<div class="cap-row"><span>${U.escape(r.label)}</span><b>${U.fmtSize(r.bytes)}</b></div>`).join('');
    const capNote = pct >= 85
      ? '<p class="modal-note cap-alert">存储接近浏览器上限。建议先导出备份，再到错题本清理已掌握的题目，否则新增错题会因容量不足丢弃配图。</p>'
      : (pct >= 65 ? '<p class="modal-note">存储已使用过半，建议定期导出备份。</p>' : '');
    const capHtml = `<div class="cap-block">
        <div class="cap-head"><b>本地存储占用</b><span>${U.fmtSize(sb.total)} / 约 ${U.fmtSize(sb.quota)}</span></div>
        <div class="cap-bar"><i style="width:${pct}%;background:${barColor}"></i></div>
        <div class="cap-list">${capRows || '<span class="muted">暂无数据</span>'}</div>
        ${capNote}
      </div>`;
    const answer = await U.modal({
      title: '备份与恢复',
      body: `<p>所有数据都只保存在当前浏览器。换电脑、清理浏览器缓存或重装系统前，请先导出一份完整备份。</p>
        <div class="modal-kv">
          <span>试卷数量</span><b>${S.getIndex().length}</b>
          <span>错题条目</span><b>${S.getWrongBook().length}</b>
          <span>标记题数</span><b>${S.getMarks().length}</b>
          <span>模考记录</span><b>${S.getHistory().length}</b>
          <span>本地占用</span><b>${U.fmtSize(S.storageInfo().bytes)}</b>
          <span>上次备份</span><b>${st.lastBackupAtMs ? U.now(st.lastBackupAtMs) : '从未备份'}</b>
          <span>备份状态</span><b>${statusText}</b>
        </div>
        ${capHtml}
        <p class="modal-note">备份文件包含题库正文、内嵌配图、错题本、标记题与成绩历史，请妥善保管。</p>`,
      buttons: [
        { label: '关闭', variant: 'btn-ghost', value: 'close' },
        { label: '恢复备份', variant: 'btn-soft', value: 'restore' },
        { label: '导出完整备份', variant: 'btn-primary', value: 'export' }
      ]
    });
    if (answer === 'export') await App.exportBackup();
    else if (answer === 'restore') await App.restoreBackup();
  };

  App.exportBackup = async function () {
    const overlay = U.modal({
      title: '正在打包备份…',
      closable: false,
      body: '<p class="muted">正在读取所有试卷与配图，题库较大时需要一点时间。</p>',
      buttons: []
    });
    try {
      const papers = [];
      const index = S.getIndex();
      for (const entry of index) {
        const paper = await S.getPaper(entry.paperId);
        if (paper) papers.push(await S.exportPaper(paper));
      }
      const payload = {
        schemaVersion: 1,
        type: 'quiz-workbench-backup',
        exportedAt: U.now(),
        papers,
        index,
        wrongBook: S.getWrongBook(),
        marks: S.getMarks(),
        history: S.getHistory(),
        prefs: S.getPrefs()
      };
      overlay.close(null);
      U.downloadJSON(payload, '答题工作台_备份_' + U.dateStamp() + '.json');
      S.markBackupDone();
      App.renderBackupBanner();
      U.toast('完整备份已导出', 'success');
    } catch (e) {
      overlay.close(null);
      await U.alert('备份失败', e.message || '读取本地数据时出错');
    }
  };

  App.restoreBackup = async function () {
    const file = await U.pickFile('application/json,.json');
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await U.readText(file));
    } catch (e) {
      return U.alert('备份文件无效', '无法解析为 JSON：' + e.message);
    }
    const papers = Array.isArray(data.papers) ? data.papers : (Array.isArray(data.questionList) ? [data] : []);
    if (!papers.length && !Array.isArray(data.wrongBook) && !Array.isArray(data.history)) {
      return U.alert('备份文件无效', '未找到 papers / wrongBook / history 字段。');
    }
    const ok = await U.confirm({
      title: '确认恢复备份',
      message: `将导入 ${papers.length} 份试卷、${(data.wrongBook || []).length} 条错题、${(data.marks || []).length} 条标记题、${(data.history || []).length} 条成绩记录。同 ID 的试卷会被覆盖。`,
      confirmText: '开始恢复'
    });
    if (!ok) return;

    for (const raw of papers) {
      const paper = S.normalizePaper(raw);
      await S.putPaper(paper);
      const qCount = paper.questionList.length;
      S.upsertIndex({
        paperId: paper.paperId,
        paperName: paper.paperName,
        remark: paper.remark,
        importTime: paper.importTime,
        questionCount: qCount,
        imageCount: paper.questionList.reduce((n, q) => n + (q.imgList || []).length, 0),
        pageCount: paper.pageCount || 0,
        imageStorage: 'inline',
        source: paper.source || 'json'
      });
    }

    if (Array.isArray(data.wrongBook)) {
      const current = S.getWrongBook();
      (data.wrongBook).forEach(raw => {
        const entry = S.normalizeWrongEntry(raw);
        const i = S.findWrong(current, entry.paperId, entry.qid);
        if (i >= 0) {
          current[i] = Object.assign(current[i], {
            title: entry.title || current[i].title,
            options: entry.options.length ? entry.options : current[i].options,
            answer: entry.answer || current[i].answer,
            analysis: entry.analysis || current[i].analysis,
            imgList: entry.imgList.length ? entry.imgList : current[i].imgList,
            imgIdList: entry.imgIdList.length ? entry.imgIdList : current[i].imgIdList,
            wrongCount: Math.max(current[i].wrongCount || 1, entry.wrongCount),
            lastWrongTime: entry.lastWrongTime || current[i].lastWrongTime,
            mastered: !!entry.mastered
          });
        } else {
          current.unshift(entry);
        }
      });
      S.saveWrongBook(current);
    }

    if (Array.isArray(data.history)) {
      const current = S.getHistory();
      data.history.forEach(rec => {
        if (!rec) return;
        if (!rec.recordId) rec.recordId = U.uid('rec');
        if (!current.some(x => x.recordId === rec.recordId)) current.push(rec);
      });
      current.sort((a, b) => String(b.time).localeCompare(String(a.time)));
      S.saveHistory(current);
    }

    if (Array.isArray(data.marks)) {
      const current = S.getMarks();
      data.marks.forEach(raw => {
        const entry = S.normalizeMarkEntry(raw);
        if (!entry) return;
        const i = S.findMark(current, entry.paperId, entry.qid);
        if (i < 0) current.unshift(entry);
      });
      S.saveMarks(current);
    }

    if (QZ.srs) QZ.srs.seedFromRecords();
    App.refreshHome();
    U.toast('备份已恢复', 'success', 3200);
    if (App.paperId) await App.openPaper(App.paperId);
  };

  // ---------- 事件绑定 ----------
  App.bind = function () {
    el('brandHome').addEventListener('click', () => {
      IM.reset();
      App.go('home');
    });
    document.querySelectorAll('.navlink').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.nav;
        if (target === 'home') { IM.reset(); App.go('home'); }
        else if (target === 'wrongbook' && QZ.wrongbook) { App.go('wrongbook'); }
        else if (target === 'marks' && QZ.marks) { App.go('marks'); }
        else if (target === 'history' && QZ.history) { App.go('history'); }
      });
    });
    el('btnSwitchPaper').addEventListener('click', () => App.pickPaper());
    el('btnModeChangePaper').addEventListener('click', () => App.pickPaper());
    el('btnModeEdit').addEventListener('click', () => { if (QZ.editor) QZ.editor.open(); });
    el('btnModeBackup').addEventListener('click', () => App.exportPaper());
    el('btnBackupCenter').addEventListener('click', () => App.backupCenter());
    el('btnTheme').addEventListener('click', () => App.toggleTheme());
    el('btnFooterBackup').addEventListener('click', () => App.backupCenter());
    el('btnBackupNow').addEventListener('click', () => App.exportBackup());
    el('btnBackupSnooze').addEventListener('click', () => App.snoozeBackup());

    // 首页导入入口
    const openImport = () => { IM.open(); App.go('import'); };
    el('btnImportPDF').addEventListener('click', openImport);
    el('btnImportPDF2').addEventListener('click', openImport);
    el('btnImportJSON').addEventListener('click', () => {
      openImport();
      setTimeout(() => el('jsonFileInput').click(), 60);
    });

    // 首页试卷卡片
    el('paperGrid').addEventListener('click', e => {
      const btn = e.target.closest('[data-act]');
      if (btn) {
        const pid = btn.dataset.paper;
        if (btn.dataset.act === 'open') App.openPaper(pid);
        else if (btn.dataset.act === 'export') App.exportPaper(pid);
        else if (btn.dataset.act === 'delete') App.deletePaper(pid);
        return;
      }
      const card = e.target.closest('[data-open]');
      if (card) App.openPaper(card.dataset.open);
    });

    // 模式面板
    el('shuffleOptionsToggle').addEventListener('change', e => S.setPrefs({ shuffleOptions: e.target.checked }));
    el('skipMasteredToggle').addEventListener('change', e => {
      S.setPrefs({ skipMastered: e.target.checked });
      App.updateTrainInfo();
    });
    el('wrongSourceSelect').addEventListener('change', () => App.updateTrainInfo());
    el('btnPracticeSequence').addEventListener('click', () => QZ.practice.startPaper('sequence'));
    el('btnPracticeRandom').addEventListener('click', () => QZ.practice.startPaper('random'));
    el('btnTrainSequence').addEventListener('click', () => App.startTraining('sequence'));
    el('btnTrainRandom').addEventListener('click', () => App.startTraining('random'));
    el('btnStartReview').addEventListener('click', () => { if (QZ.srs) QZ.srs.startReview(); });
    el('btnManageReview').addEventListener('click', () => App.manageReview());
    el('btnStartExam').addEventListener('click', () => QZ.exam.enter());
    el('btnOpenHistory').addEventListener('click', () => App.go('history'));
    el('btnOpenWrongbook').addEventListener('click', () => App.go('wrongbook'));
    el('btnClearPractice').addEventListener('click', async () => {
      if (!App.paper) return;
      const ok = await U.confirm({
        title: '清除本卷刷题进度？',
        message: '只会清除常规刷题的作答进度，错题本不会受到影响。',
        confirmText: '清除进度'
      });
      if (!ok) return;
      S.removePracticeSnapshot(App.paper.paperId);
      App.renderModes();
      U.toast('已清除本卷刷题进度', 'success');
    });
    el('btnExportPaper').addEventListener('click', () => App.exportPaper());
    el('btnDeletePaper').addEventListener('click', () => App.deletePaper(App.paperId));

    el('btnResultBack').addEventListener('click', () => App.go('modes'));
    el('btnResultHistory').addEventListener('click', () => App.go('history'));

    el('btnWrongBack').addEventListener('click', () => App.go(App.paper ? 'modes' : 'home'));
    el('btnMarksBack').addEventListener('click', () => App.go(App.paper ? 'modes' : 'home'));
    el('btnHistoryBack').addEventListener('click', () => App.go(App.paper ? 'modes' : 'home'));
  };

  App.startTraining = function (mode) {
    if (!App.requirePaper()) return;
    const scope = el('wrongSourceSelect').value;
    const skip = el('skipMasteredToggle').checked;
    let list = S.getWrongBook();
    if (scope === 'paper') list = list.filter(e => e.paperId === App.paperId);
    if (skip) list = list.filter(e => !e.mastered);
    if (!list.length) {
      U.toast(scope === 'paper' ? '本卷暂无错题可训练' : '错题本为空，答错题目后会自动收录', 'warn');
      return;
    }
    QZ.practice.startTraining(list, mode, 'modes');
  };

  // ---------- 初始化 ----------
  App.init = async function () {
    try {
      if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = '';
    } catch (e) { /* ignore */ }

    IM.bind();
    if (QZ.practice) QZ.practice.bind();
    if (QZ.wrongbook) QZ.wrongbook.bind();
    if (QZ.marks) QZ.marks.bind();
    if (QZ.exam) QZ.exam.bind();
    if (QZ.history) QZ.history.bind();
    App.bind();
    App.setTheme(App.getTheme());

    if (QZ.srs) QZ.srs.seedFromRecords();

    App.refreshHome();
    App.go('home');

    const lastId = S.getPrefs().lastPaperId;
    if (lastId && S.getIndex().some(p => p.paperId === lastId)) {
      await App.openPaper(lastId, true);
    } else if (lastId) {
      S.setPrefs({ lastPaperId: '' });
    }
    App.updateTopbar();
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => App.init());
  } else {
    App.init();
  }
})();
