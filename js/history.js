/* 成绩历史与 Chart.js 趋势图 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const S = QZ.store;

  const HI = QZ.history = {};
  const el = id => document.getElementById(id);

  HI.chart = null;
  HI.metric = 'score';

  HI.bind = function () {
    if (HI._bound) return;
    HI._bound = true;
    el('historyScope').addEventListener('change', () => HI.render());
    el('chartMetric').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      HI.metric = btn.dataset.metric;
      el('chartMetric').querySelectorAll('.seg-btn').forEach(b =>
        b.classList.toggle('active', b.dataset.metric === HI.metric));
      HI.render();
    });
    el('btnHistoryExport').addEventListener('click', () => HI.exportHistory());
    el('btnHistoryImport').addEventListener('click', () => el('historyImportInput').click());
    el('historyImportInput').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) HI.importHistory(f);
      e.target.value = '';
    });
    el('btnHistoryClear').addEventListener('click', () => HI.clearFiltered());
    el('historyList').addEventListener('click', async e => {
      const btn = e.target.closest('[data-del]');
      if (!btn) return;
      const ok = await U.confirm({
        title: '删除这条成绩记录？',
        message: '删除成绩不会影响错题本，也不会影响其他模考记录。',
        confirmText: '删除', danger: true
      });
      if (!ok) return;
      S.removeHistory(btn.dataset.del);
      HI.render();
      U.toast('已删除该成绩记录', 'success');
    });
  };

  function filteredRecords() {
    const scope = el('historyScope').value;
    let list = S.getHistory();
    if (scope === 'paper') {
      if (!QZ.app.paperId) {
        el('historyScope').value = 'all';
        return S.getHistory();
      }
      list = list.filter(r => r.paperId === QZ.app.paperId);
    }
    return list;
  }

  HI.render = function () {
    if (!el('historyList')) return;
    if (!QZ.app.paperId && el('historyScope').value === 'paper') el('historyScope').value = 'all';
    const list = filteredRecords();
    const scopeLabel = el('historyScope').value === 'paper'
      ? ((QZ.app.paper && QZ.app.paper.paperName) || '当前试卷')
      : '全部试卷';

    if (!list.length) {
      el('chartCaption').textContent = scopeLabel + ' · 暂无模考记录';
      el('chartEmpty').hidden = false;
      if (HI.chart) { HI.chart.destroy(); HI.chart = null; }
      el('historyList').innerHTML = '';
      return;
    }
    el('chartEmpty').hidden = true;

    const asc = list.slice().sort((a, b) => String(a.time).localeCompare(String(b.time)));
    const avgScore = Math.round(asc.reduce((n, r) => n + (r.score || 0), 0) / asc.length);
    el('chartCaption').textContent = `${scopeLabel} · 共 ${asc.length} 次模考 · 平均 ${avgScore} 分`;

    HI.drawChart(asc, scopeLabel);

    const desc = list.slice().sort((a, b) => String(b.time).localeCompare(String(a.time)));
    el('historyList').innerHTML = desc.map(r => {
      const pass = (r.score || 0) >= 60;
      return `<article class="history-entry">
        <div class="history-score">${r.score}<small>分</small></div>
        <div class="history-main">
          <strong>${U.escape(r.paperName || '未知试卷')}</strong>
          <span>${U.escape(r.time)} · ${r.total} 题 · 用时 ${QZ.app.fmtClock(r.usedSeconds || 0)}</span>
        </div>
        <div class="history-tags"><span class="pass-chip ${pass ? '' : 'fail'}">${pass ? '合格' : '未达标'}</span></div>
        <div class="history-metrics">
          <span>正确率 ${r.accuracy}%</span>
          <span>答对 ${r.correct}</span>
          <span>答错 ${r.wrong}</span>
          <span>未答 ${r.unanswered}</span>
        </div>
        <button class="icon-btn" data-del="${U.escape(r.recordId)}" title="删除该记录">×</button>
      </article>`;
    }).join('');
  };

  HI.drawChart = function (records, scopeLabel) {
    const canvas = el('historyChart');
    if (!canvas) return;
    if (HI.chart) { HI.chart.destroy(); HI.chart = null; }
    if (!window.Chart) {
      el('chartEmpty').hidden = false;
      el('chartEmpty').querySelector('span').textContent = '图表库未加载';
      el('chartEmpty').querySelector('p').textContent = '请确认 libs/chart.umd.js 存在于项目目录。';
      return;
    }
    const isScore = HI.metric === 'score';
    const data = records.map(r => isScore ? (Number(r.score) || 0) : (Number(r.accuracy) || 0));
    const labels = records.map((r, i) => `#${i + 1} ${String(r.time || '').slice(5, 10)}`);

    const refLine = {
      id: 'refLine',
      afterDatasetsDraw(chart) {
        if (!isScore) return;
        const scale = chart.scales.y;
        const y = scale.getPixelForValue(60);
        const area = chart.chartArea;
        const ctx = chart.ctx;
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = 'rgba(168, 93, 10, .55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(area.left, y);
        ctx.lineTo(area.right, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(168, 93, 10, .85)';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('合格线 60', area.right, y - 4);
        ctx.restore();
      }
    };

    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const axisColor = dark ? '#8b9a92' : '#7b887f';
    const gridColor = dark ? 'rgba(56, 72, 64, .85)' : 'rgba(224, 230, 220, .9)';
    const lineColor = dark ? '#3fbd95' : '#0e6b55';
    const lineFill = dark ? 'rgba(63, 189, 149, .14)' : 'rgba(14, 107, 85, .10)';

    HI.chart = new Chart(canvas.getContext('2d'), {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: isScore ? '得分' : '正确率',
          data,
          borderColor: lineColor,
          backgroundColor: lineFill,
          pointBackgroundColor: lineColor,
          pointBorderColor: dark ? '#17201c' : '#fff',
          pointBorderWidth: 2,
          pointRadius: 4,
          pointHoverRadius: 6,
          borderWidth: 2,
          tension: 0.28,
          fill: true
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: 'index' },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: items => `${scopeLabel} · ${records[items[0].dataIndex].time}`,
              label: item => `${isScore ? '得分' : '正确率'} ${item.parsed.y}${isScore ? ' 分' : '%'}`
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            max: 100,
            ticks: { stepSize: 20, color: axisColor, font: { size: 11 } },
            grid: { color: gridColor }
          },
          x: {
            ticks: { color: axisColor, font: { size: 10.5 }, maxRotation: 0, autoSkipPadding: 12 },
            grid: { display: false }
          }
        }
      },
      plugins: [refLine]
    });
  };

  HI.exportHistory = function () {
    const records = S.getHistory();
    if (!records.length) return U.toast('暂无成绩记录', 'warn');
    U.downloadJSON({
      schemaVersion: 1,
      type: 'quiz-history',
      exportedAt: U.now(),
      records
    }, '成绩历史_' + U.dateStamp() + '.json');
    U.toast('成绩历史已导出', 'success');
  };

  HI.importHistory = async function (file) {
    let data;
    try {
      data = JSON.parse(await U.readText(file));
    } catch (e) {
      return U.alert('导入失败', '文件不是有效的 JSON：' + e.message);
    }
    const incoming = Array.isArray(data) ? data
      : (data && Array.isArray(data.records)) ? data.records
        : (data && Array.isArray(data.history)) ? data.history : null;
    if (!incoming || !incoming.length) return U.alert('导入失败', '未找到成绩记录。');
    const ok = await U.confirm({
      title: '导入成绩历史',
      message: `将合并 ${incoming.length} 条模考记录（相同记录 ID 会自动跳过）。`,
      confirmText: '合并导入'
    });
    if (!ok) return;
    const list = S.getHistory();
    let added = 0;
    incoming.forEach(rec => {
      if (!rec) return;
      if (!rec.recordId) rec.recordId = U.uid('rec');
      if (!list.some(x => x.recordId === rec.recordId)) { list.push(rec); added++; }
    });
    list.sort((a, b) => String(b.time).localeCompare(String(a.time)));
    S.saveHistory(list);
    HI.render();
    U.toast('已导入 ' + added + ' 条成绩记录', 'success');
  };

  HI.clearFiltered = async function () {
    const list = filteredRecords();
    if (!list.length) return U.toast('当前筛选没有成绩记录', 'warn');
    const scope = el('historyScope').value === 'paper' ? '当前试卷' : '全部试卷';
    const ok = await U.confirm({
      title: '清空成绩记录？',
      message: `将删除${scope}下的 ${list.length} 条模考记录，此操作不可撤销。`,
      note: '删除历史不会影响错题本与试卷题库。',
      confirmText: '清空记录', danger: true
    });
    if (!ok) return;
    const ids = new Set(list.map(r => r.recordId));
    S.saveHistory(S.getHistory().filter(r => !ids.has(r.recordId)));
    HI.render();
    U.toast('已清空所选成绩记录', 'success');
  };
})();
