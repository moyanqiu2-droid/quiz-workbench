/* PDF 导入 · 解析进度 · 预览校对 · 确认入库 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const P = QZ.parserCore;
  const S = QZ.store;

  const IM = QZ.importer = {};
  const PAGE_SIZE = 8;
  const el = id => document.getElementById(id);

  IM.state = null;
  IM.parsing = false;
  IM.cancelled = false;

  function newState() {
    return {
      source: 'pdf',
      file: null,
      paperId: '',
      paperName: '',
      remark: '',
      scheme: 'inline',
      questions: [],
      meta: null,
      page: 0,
      warnings: [],
      diagDismissed: false
    };
  }

  IM.open = function () {
    IM.reset();
    el('importLayout').hidden = false;
    el('importSetupPanel').hidden = false;
    el('importPreview').hidden = true;
  };

  IM.reset = function () {
    IM.state = null;
    IM.parsing = false;
    IM.cancelled = false;
    IM._abnormalList = [];
    IM._abnormalPos = null;
    el('dropZone').hidden = false;
    el('importMetaForm').hidden = true;
    el('fileMeta').hidden = true;
    el('parseProgress').hidden = true;
    el('btnStartParse').hidden = false;
    el('btnCancelParse').hidden = true;
    el('btnStartParse').disabled = false;
    el('importPreview').hidden = true;
    IM._abnormalList = [];
    IM.syncDock();
    el('previewList').innerHTML = '';
    el('previewPager').innerHTML = '';
    el('previewSummary').innerHTML = '';
    el('previewAbnormal').textContent = '';
    el('pdfFileInput').value = '';
    el('jsonFileInput').value = '';
    el('paperNameInput').value = '';
    el('paperRemarkInput').value = '';
    const seg = el('storageScheme');
    if (seg) {
      seg.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b.dataset.scheme === 'inline'));
    }
    el('importTitle').textContent = '导入题库';
    el('importSubtitle').textContent = 'PDF 只在本机浏览器内解析，不会上传到任何服务器';
  };

  IM.selectFile = function (file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name)) {
      U.toast('请选择 PDF 文件', 'warn');
      return;
    }
    IM.state = newState();
    IM.state.file = file;
    IM.state.paperName = file.name.replace(/\.pdf$/i, '').replace(/_/g, ' ').trim().slice(0, 80);
    IM.state.paperId = 'p-' + U.dateStamp() + '-' + Math.random().toString(36).slice(2, 6);
    IM.state.scheme = 'inline';
    el('paperNameInput').value = IM.state.paperName;
    el('paperRemarkInput').value = '';
    el('fileNameText').textContent = file.name;
    el('fileSizeText').textContent = U.fmtSize(file.size);
    el('fileMeta').hidden = false;
    el('importMetaForm').hidden = false;
    el('dropZone').hidden = false;
    el('importPreview').hidden = true;
    el('parseProgress').hidden = true;
    el('importTitle').textContent = '解析 PDF 题库';
    el('importSubtitle').textContent = '确认试卷信息后开始解析，所有处理都在当前浏览器内完成';
  };

  IM.setScheme = function (scheme) {
    if (!IM.state) return;
    IM.state.scheme = scheme;
    el('storageScheme').querySelectorAll('.seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.scheme === scheme);
    });
  };

  IM.setName = function (value) {
    if (!IM.state) return;
    IM.state.paperName = value.trim();
  };
  IM.setRemark = function (value) {
    if (!IM.state) return;
    IM.state.remark = value.trim();
  };

  // ---------- 解析 ----------
  /* 生成可复制的诊断信息，便于定位解析失败原因 */
  IM.buildDiag = function (err) {
    const file = IM.state && IM.state.file;
    const prog = IM._progress || {};
    const out = [];
    out.push('【答题工作台 诊断信息】');
    out.push('时间: ' + U.now());
    const brand = document.querySelector('.brand-text small');
    out.push('版本: ' + (brand ? brand.textContent.trim() : '未知'));
    out.push('浏览器: ' + (navigator.userAgent || '未知'));
    if (file) out.push('文件: ' + file.name + ' · ' + U.fmtSize(file.size));
    if (prog.label) {
      out.push('阶段: ' + Math.round(Number(prog.pct) || 0) + '% · ' + prog.label + (prog.detail ? ' · ' + prog.detail : ''));
    }
    out.push('错误码: ' + ((err && err.code) || 'UNKNOWN'));
    out.push('错误信息: ' + ((err && err.message) || ''));
    const meta = IM.state && IM.state.meta;
    if (meta) {
      out.push('页数: ' + (meta.pageCount || 0));
      out.push('答案标记: ' + (meta.answerMarkers || 0) + ' · 解析标记: ' + (meta.analysisMarkers || 0));
    }
    const warns = (IM.state && IM.state.warnings) || [];
    if (warns.length) {
      out.push('提醒:');
      warns.slice(0, 8).forEach(w => out.push('  - ' + w));
    }
    return out.join('\n');
  };

  IM.parse = async function () {
    if (!IM.state || !IM.state.file || IM.parsing) return;
    if (!IM.state.paperName) {
      U.toast('请填写试卷名称', 'warn');
      el('paperNameInput').focus();
      return;
    }
    IM.parsing = true;
    IM.cancelled = false;
    el('btnStartParse').disabled = true;
    el('btnCancelParse').hidden = false;
    el('parseProgress').hidden = false;
    el('progressBar').style.width = '0%';
    el('progressPercent').textContent = '0%';
    el('progressLabel').textContent = '正在解析 PDF…';
    el('progressDetail').textContent = '准备中';
    el('dropZone').hidden = true;
    el('importMetaForm').hidden = true;

    try {
      const result = await QZ.pdf.parseFile(IM.state.file, {
        onProgress: (pct, label, detail) => {
          IM._progress = { pct, label, detail };
          el('progressBar').style.width = Math.max(0, Math.min(100, pct)) + '%';
          el('progressPercent').textContent = Math.round(pct) + '%';
          if (label) el('progressLabel').textContent = label;
          if (detail) el('progressDetail').textContent = detail;
        },
        shouldCancel: () => IM.cancelled,
        getPassword: (pwdState) => {
          const retry = !!(pwdState && pwdState.retry);
          el('progressLabel').textContent = retry ? '打开密码不正确' : '该 PDF 已加密';
          el('progressDetail').textContent = '密码仅用于本次解密，不会被保存或上传';
          return U.passwordPrompt({
            title: retry ? '密码不正确，请重试' : '输入 PDF 打开密码',
            retry
          });
        }
      });
      IM.state.questions = result.questions;
      IM.state.meta = result;
      IM.state.warnings = result.warnings || [];
      IM.state.page = 0;
      IM.parsing = false;
      IM.showPreview();
      if (result.warnings && result.warnings.length) {
        U.toast('解析完成，有 ' + result.warnings.length + ' 条提醒', 'warn', 3500);
      } else {
        U.toast('解析完成，共 ' + result.questions.length + ' 题', 'success');
      }
    } catch (e) {
      IM.parsing = false;
      el('btnStartParse').disabled = false;
      el('btnCancelParse').hidden = true;
      el('parseProgress').hidden = true;
      el('dropZone').hidden = false;
      el('importMetaForm').hidden = false;
      if (e.code === 'CANCELLED') {
        U.toast('已停止解析', 'warn');
      } else if (e.code === 'PASSWORD_CANCELLED') {
        U.toast('已取消 PDF 解锁', 'warn');
      } else {
        const diag = IM.buildDiag(e);
        await U.modal({
          title: '无法解析该 PDF',
          body: `<p>${U.escape(e.message || '未知错误')}</p>
            <p class="modal-note">支持范围：带文本层、单栏或双栏、连体版式；加密 PDF 会弹出窗口让你输入打开密码（不支持暴力破解）；纯扫描件不支持。</p>
            <details class="diag-details"><summary>查看诊断信息</summary><pre>${U.escape(diag)}</pre></details>`,
          buttons: [
            {
              label: '复制诊断信息', variant: 'btn-soft', value: false,
              onClick: async () => {
                const ok = await U.copyText(diag);
                U.toast(ok ? '诊断信息已复制，可直接粘贴反馈' : '复制失败，请展开下方文本手动复制', ok ? 'success' : 'warn', 3200);
                return false;
              }
            },
            { label: '我知道了', variant: 'btn-primary', value: true }
          ]
        });
      }
    }
  };

  IM.cancel = function () {
    IM.cancelled = true;
    el('progressLabel').textContent = '正在停止…';
    el('btnCancelParse').disabled = true;
  };

  IM.showPreview = function () {
    el('importLayout').hidden = true;
    el('importPreview').hidden = false;
    IM.renderPreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // ---------- 预览渲染 ----------
  /* 导入前诊断：区分「文件本身没有答案」与「有标记但解析失败」 */
  IM.diagnose = function (questions, meta) {
    const total = questions.length;
    if (!total) return null;
    const withAnswer = questions.filter(q => U.hasAnswer(q)).length;
    const withText = questions.filter(q => !U.hasAnswer(q) && U.answerText(q)).length;
    const markers = (meta && meta.answerMarkers) || 0;
    if (!withAnswer && markers === 0) {
      return {
        kind: 'no-answer',
        title: '这份文件看起来只有题目，没有答案与解析',
        detail: `共 ${total} 题，未检测到任何答案标记${withText ? `；其中 ${withText} 题带有文字答案` : ''}。导入后可以浏览、标记和练习，但这套题无法自动判分，也不会收录错题。`,
        actions: 'no-answer'
      };
    }
    if (markers >= 3 && withAnswer / markers < 0.3) {
      return {
        kind: 'extract-failed',
        title: '检测到答案标记，但大部分没有成功提取',
        detail: `全文出现 ${markers} 处答案标记，仅解析出 ${withAnswer} 题答案。更可能是版式不兼容，而不是文件本身缺答案。建议先定位异常题核对。`,
        actions: 'locate'
      };
    }
    return null;
  };

  IM.diagnoseHTML = function (diag) {
    if (!diag) return '';
    const btns = diag.actions === 'no-answer'
      ? `<button type="button" class="btn btn-sm btn-ghost" data-diag="back">更换文件</button>
         <button type="button" class="btn btn-sm btn-primary" data-diag="continue">仍然导入</button>`
      : `<button type="button" class="btn btn-sm btn-ghost" data-diag="continue">知道了</button>
         <button type="button" class="btn btn-sm btn-primary" data-diag="locate">定位异常题</button>`;
    return `<div class="diag-banner ${diag.kind}">
      <div class="diag-body"><b>${U.escape(diag.title)}</b><p>${U.escape(diag.detail)}</p></div>
      <div class="diag-actions">${btns}</div>
    </div>`;
  };

  IM.renderPreview = function () {
    if (!IM.state) return;
    const questions = IM.state.questions;
    P.validateQuestions(questions);
    const sum = P.summarize(questions);
    const imageCount = questions.reduce((n, q) => n + (q.imgList ? q.imgList.length : 0), 0);
    const blocks = [
      ['总题数', sum.total, ''],
      ['异常题', sum.abnormalCount, sum.abnormalCount ? 'warn' : '', 'stat-jump'],
      ['配图', imageCount, ''],
      ['缺失答案', sum.missingAnswer, sum.missingAnswer ? 'bad' : ''],
      ['缺失解析', sum.missingAnalysis, sum.missingAnalysis ? 'bad' : '']
    ];
    if (sum.fill) blocks.push(['填空', sum.fill, '']);
    el('previewSummary').innerHTML = blocks.map(b =>
      `<div class="summary-stat ${b[2]} ${b[3] || ''}" ${b[3] === 'stat-jump' ? 'data-jump-abnormal title="点击定位到第一处异常"' : ''}><b>${b[1]}</b><span>${b[0]}</span></div>`
    ).join('') + (IM.state.meta ? `<div class="summary-stat"><b>${IM.state.meta.pageCount}</b><span>PDF 页数</span></div>` : '') +
      (IM.state.meta && IM.state.meta.garbled && IM.state.meta.garbled.warn ? `<div class="summary-stat bad"><b>${IM.state.meta.garbled.count}</b><span>疑似乱码字符</span></div>` : '');

    const warningHtml = (IM.state.warnings || []).map(w => `<div class="warn-banner">${U.escape(w)}</div>`).join('');
    const dupWarning = sum.duplicateQids.length
      ? `<div class="warn-banner">发现重复题号：${sum.duplicateQids.map(U.escape).join('、')}。请手动修改，或点击右上角「自动区分重复题号」。</div>` : '';
    const splitWarning = sum.inlineSplit
      ? `<div class="warn-banner soft">有 ${sum.inlineSplit} 道题的题号原本和上一行粘连，已自动拆成独立题目并高亮，请核对题干是否完整。</div>` : '';
    const issueWarning = sum.abnormalCount
      ? `<div class="warn-banner soft">有 ${sum.abnormalCount} 道题存在异常（重复题号、无选项、缺失答案/解析、空题干或待配图），已在下方高亮。可用右上角「上一异常 / 下一异常」或在统计区点击「异常题」快速定位。异常题不会静默丢弃，可修改后再确认导入。</div>` : '';
    const anchor = el('previewSummary');
    if (anchor) {
      const holderId = 'previewWarningsBox';
      let holder = document.getElementById(holderId);
      if (!holder) {
        holder = document.createElement('div');
        holder.id = holderId;
        holder.style.marginBottom = '12px';
        anchor.parentNode.insertBefore(holder, anchor.nextSibling);
      }
      const diag = IM.state.diagDismissed ? null : IM.diagnose(questions, IM.state.meta);
      holder.innerHTML = IM.diagnoseHTML(diag) + warningHtml + dupWarning + splitWarning + issueWarning;
    }

    const totalPages = Math.max(1, Math.ceil(questions.length / PAGE_SIZE));
    if (IM.state.page >= totalPages) IM.state.page = totalPages - 1;
    if (IM.state.page < 0) IM.state.page = 0;
    const start = IM.state.page * PAGE_SIZE;
    const slice = questions.slice(start, start + PAGE_SIZE);
    el('previewList').innerHTML = slice.map((q, i) => IM.cardHTML(q, start + i)).join('') ||
      `<div class="empty-panel" style="padding:36px"><h3>没有题目</h3><p>请返回重新解析。</p></div>`;

    el('previewPager').innerHTML = IM.pagerHTML(totalPages);
    const abnormal = sum.abnormalCount;
    el('previewAbnormal').textContent = abnormal
      ? `仍有 ${abnormal} 道异常题，确认导入前请核对高亮项。`
      : `全部 ${questions.length} 道题校验通过，可以入库。`;

    // 异常题索引列表与定位控件状态
    IM._abnormalList = [];
    questions.forEach((q, i) => { if (q._issues && q._issues.length) IM._abnormalList.push(i); });
    if (IM._abnormalPos != null && IM._abnormalPos >= IM._abnormalList.length) {
      IM._abnormalPos = IM._abnormalList.length ? IM._abnormalList.length - 1 : null;
    }
    const navN = IM._abnormalList.length;
    el('btnPrevAbnormal').disabled = navN === 0;
    el('btnNextAbnormal').disabled = navN === 0;
    el('abnormalLocator').textContent = navN
      ? ((IM._abnormalPos == null ? 0 : IM._abnormalPos + 1) + ' / ' + navN)
      : '0 / 0';
    IM.syncDock();
  };

  // 底部异常定位条：仅在预览可见且存在异常题时展示
  IM.syncDock = function () {
    const dock = el('abnormalDock');
    if (!dock) return;
    const previewVisible = !el('importPreview').hidden;
    const navN = (IM._abnormalList || []).length;
    const show = previewVisible && navN > 0;
    dock.hidden = !show;
    document.body.classList.toggle('dock-visible', show);
  };

  // 快速定位异常题：dir=1 下一处 / -1 上一处（循环）；absolute 指定序号
  IM.gotoAbnormal = function (dir, absolute) {
    const list = IM._abnormalList || [];
    const n = list.length;
    if (!n) {
      U.toast('当前没有异常题', 'success');
      return;
    }
    let pos = IM._abnormalPos == null ? (dir > 0 ? 0 : n - 1) : IM._abnormalPos + dir;
    if (absolute != null) pos = Math.max(0, Math.min(n - 1, absolute));
    if (pos >= n) pos = 0;
    if (pos < 0) pos = n - 1;
    IM._abnormalPos = pos;
    const idx = list[pos];
    IM.state.page = Math.floor(idx / PAGE_SIZE);
    IM.renderPreview();
    requestAnimationFrame(() => {
      const card = el('previewList').querySelector(`[data-card="${idx}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('flash-target');
        setTimeout(() => card.classList.remove('flash-target'), 1800);
      }
    });
    U.toast(`异常题 ${pos + 1} / ${n}（总第 ${idx + 1} 题）`, 'warn');
  };

  IM.cardHTML = function (q, idx) {
    const issues = q._issues || [];
    const hasIssue = issues.length > 0;
    const type = U.questionType(q);
    const issueChips = issues.map(i => `<span class="issue-chip">${U.escape(P.ISSUE_LABELS[i] || i)}</span>`).join('');
    const pendingImg = (q.imgMeta || []).some(m => m.pending) ? `<span class="pending-chip">配图待确认</span>` : '';
    const options = (q.options || []).map((opt, oi) => `
      <div class="option-row">
        <span class="option-label">${String.fromCharCode(65 + oi)}</span>
        <input type="text" data-idx="${idx}" data-opt="${oi}" value="${U.escape(opt)}" placeholder="选项内容">
        <button class="icon-btn" type="button" data-act="remove-option" data-idx="${idx}" data-opt="${oi}" title="删除选项">×</button>
      </div>`).join('');
    const imgs = (q.imgList || []).map((src, ii) => {
      const meta = (q.imgMeta || [])[ii];
      const pending = meta && meta.pending ? ' · 待确认' : '';
      const source = meta && meta.source === 'vector' ? ' · 矢量' : '';
      return `<div class="img-thumb" draggable="true" data-idx="${idx}" data-img="${ii}" title="${U.escape((meta ? '第 ' + meta.page + ' 页' : '') + pending + source)}">
        <img src="${src}" alt="配图">
        <div class="img-ops">
          <button type="button" data-act="preview-img" data-idx="${idx}" data-img="${ii}">看</button>
          <button type="button" data-act="unbind-img" data-idx="${idx}" data-img="${ii}">解绑</button>
          <button type="button" data-act="del-img" data-idx="${idx}" data-img="${ii}">删</button>
        </div>
      </div>`;
    }).join('');
    return `<article class="edit-card ${hasIssue ? 'has-issue' : ''}" data-card="${idx}">
      <div class="edit-card-head">
        <span class="q-index">#${idx + 1}</span>
        <label class="qid-field">题号 <input type="text" data-idx="${idx}" data-field="qid" value="${U.escape(q.qid)}"></label>
        <span class="type-chip ${type === 'multi' ? 'multi' : ''}">${U.typeLabel(q)}</span>
        <span class="qid-field" style="color:var(--muted)">${(q.imgList || []).length} 图</span>
        ${pendingImg}${issueChips}
        <span class="spacer"></span>
        <div class="edit-card-actions">
          <button class="btn btn-sm btn-ghost" type="button" data-act="copy-img" data-idx="${idx}" ${(q.imgList || []).length ? '' : 'disabled'}>复制图片</button>
          <button class="icon-btn" type="button" data-act="move-up" data-idx="${idx}" title="上移">↑</button>
          <button class="icon-btn" type="button" data-act="move-down" data-idx="${idx}" title="下移">↓</button>
          <button class="icon-btn" type="button" data-act="delete-question" data-idx="${idx}" title="删除题目">×</button>
        </div>
      </div>
      <div class="edit-card-body">
        <div class="field edit-title">
          <label>题干</label>
          <textarea data-idx="${idx}" data-field="title" placeholder="题干内容">${U.escape(q.title)}</textarea>
        </div>
        <div class="field">
          <label>选项（支持 A 以后更多选项）</label>
          ${options}
          <div><button class="btn btn-sm btn-ghost" type="button" data-act="add-option" data-idx="${idx}" style="margin-top:6px">+ 添加选项</button></div>
        </div>
        <div class="edit-grid">
          <div class="field">
            <label>答案（多选写成 ABD）</label>
            <div class="answer-row"><input type="text" data-idx="${idx}" data-field="answer" value="${U.escape(q.answer)}" placeholder="如 A 或 ABD"></div>
          </div>
          <div class="field">
            <label>考点标记（可选）</label>
            <input type="text" data-idx="${idx}" data-field="remark" value="${U.escape(q.remark)}" placeholder="如 网络考点">
          </div>
        </div>
        <div class="field">
          <label>解析</label>
          <textarea data-idx="${idx}" data-field="analysis" placeholder="解析内容">${U.escape(q.analysis)}</textarea>
        </div>
        <div class="field">
          <label>配图</label>
          <div class="edit-images" data-drop-idx="${idx}">
            ${imgs}
            <label class="img-add" title="手动上传本地图片">
              <span style="font-size:18px">＋</span>
              <span>补图</span>
              <input type="file" accept="image/*" data-act="upload-img" data-idx="${idx}" hidden>
            </label>
          </div>
          <p class="field-hint">可拖拽图片到其他题目重新绑定；同一图片复制到多题时请用「复制图片」。</p>
        </div>
      </div>
    </article>`;
  };

  IM.pagerHTML = function (totalPages) {
    const cur = IM.state.page;
    let html = `<button class="pager-btn" data-page="${cur - 1}" ${cur === 0 ? 'disabled' : ''}>‹</button>`;
    const pages = [];
    for (let i = 0; i < totalPages; i++) {
      if (i === 0 || i === totalPages - 1 || Math.abs(i - cur) <= 2) pages.push(i);
      else if (pages[pages.length - 1] !== 'gap') pages.push('gap');
    }
    pages.forEach(p => {
      if (p === 'gap') html += `<span class="muted" style="padding:0 4px">…</span>`;
      else html += `<button class="pager-btn ${p === cur ? 'active' : ''}" data-page="${p}">${p + 1}</button>`;
    });
    html += `<button class="pager-btn" data-page="${cur + 1}" ${cur === totalPages - 1 ? 'disabled' : ''}>›</button>`;
    return html;
  };

  // ---------- 图片压缩（手动补图） ----------
  IM.compressImage = function (file, maxWidth, quality) {
    return U.readDataURL(file).then(src => new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const max = maxWidth || 1000;
        const scale = Math.min(1, max / Math.max(1, img.naturalWidth));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality || 0.86));
      };
      img.onerror = () => reject(new Error('图片读取失败'));
      img.src = src;
    }));
  };

  function questionAt(idx) {
    if (!IM.state) return null;
    return IM.state.questions[idx] || null;
  }

  // ---------- 预览交互 ----------
  IM.bind = function () {
    if (IM._bound) return;
    IM._bound = true;
    const preview = el('importPreview');

    el('btnChoosePDF').addEventListener('click', () => el('pdfFileInput').click());
    el('btnChooseJSON2').addEventListener('click', () => el('jsonFileInput').click());
    el('pdfFileInput').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) IM.selectFile(f);
    });
    el('jsonFileInput').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) IM.selectJSONFile(f);
      e.target.value = '';
    });
    el('dropZone').addEventListener('click', e => {
      if (e.target.closest('button') || e.target.closest('input')) return;
      el('pdfFileInput').click();
    });
    let dragDepth = 0;
    el('dropZone').addEventListener('dragenter', e => {
      e.preventDefault();
      dragDepth++;
      el('dropZone').classList.add('dragging');
    });
    el('dropZone').addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    el('dropZone').addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) el('dropZone').classList.remove('dragging');
    });
    el('dropZone').addEventListener('drop', e => {
      e.preventDefault();
      dragDepth = 0;
      el('dropZone').classList.remove('dragging');
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      if (/\.json$/i.test(f.name)) IM.selectJSONFile(f);
      else if (/\.pdf$/i.test(f.name)) IM.selectFile(f);
      else U.toast('只支持 PDF 或 JSON 文件', 'warn');
    });

    el('storageScheme').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (btn) IM.setScheme(btn.dataset.scheme);
    });
    el('paperNameInput').addEventListener('input', e => IM.setName(e.target.value));
    el('paperRemarkInput').addEventListener('input', e => IM.setRemark(e.target.value));
    el('btnStartParse').addEventListener('click', () => IM.parse());
    el('btnCancelParse').addEventListener('click', () => IM.cancel());
    el('btnImportBack').addEventListener('click', () => {
      IM.reset();
      QZ.app.go('home');
    });

    preview.addEventListener('click', async e => {
      const diagBtn = e.target.closest('[data-diag]');
      if (diagBtn && IM.state) {
        const act = diagBtn.dataset.diag;
        if (act === 'continue') {
          IM.state.diagDismissed = true;
          IM.renderPreview();
        } else if (act === 'back') {
          IM.reset();
          el('importLayout').hidden = false;
        } else if (act === 'locate') {
          IM.gotoAbnormal(1, 0);
        }
        return;
      }
      const pager = e.target.closest('.pager-btn');
      if (pager && !pager.disabled) {
        IM.state.page = Number(pager.dataset.page);
        IM.renderPreview();
        window.scrollTo({ top: el('importPreview').offsetTop - 80, behavior: 'smooth' });
        return;
      }
      const actBtn = e.target.closest('[data-act]');
      if (!actBtn || !IM.state) return;
      const idx = Number(actBtn.dataset.idx);
      const oi = Number(actBtn.dataset.opt);
      const ii = Number(actBtn.dataset.img);
      switch (actBtn.dataset.act) {
        case 'add-option': {
          const q = questionAt(idx);
          if (!q) return;
          q.options = q.options || [];
          if (q.options.length >= 8) return U.toast('最多支持 8 个选项', 'warn');
          q.options.push('');
          IM.renderPreview();
          const input = el('previewList').querySelector(`input[data-idx="${idx}"][data-opt="${q.options.length - 1}"]`);
          if (input) input.focus();
          break;
        }
        case 'remove-option': {
          const q = questionAt(idx);
          if (!q) return;
          q.options.splice(oi, 1);
          IM.renderPreview();
          break;
        }
        case 'move-up':
        case 'move-down': {
          const dir = actBtn.dataset.act === 'move-up' ? -1 : 1;
          const target = idx + dir;
          if (!questionAt(target)) return;
          const list = IM.state.questions;
          const tmp = list[idx];
          list[idx] = list[target];
          list[target] = tmp;
          const pageStart = IM.state.page * PAGE_SIZE;
          if (target < pageStart) IM.state.page -= 1;
          else if (target >= pageStart + PAGE_SIZE) IM.state.page += 1;
          IM.renderPreview();
          break;
        }
        case 'delete-question': {
          const q = questionAt(idx);
          if (!q) return;
          const ok = await U.confirm({
            title: '删除这道题？',
            message: '删除后不会写入题库。',
            confirmText: '删除', danger: true
          });
          if (!ok) return;
          IM.state.questions.splice(idx, 1);
          IM.renderPreview();
          break;
        }
        case 'copy-img': await IM.copyImage(idx); break;
        case 'preview-img': {
          const q = questionAt(idx);
          const src = q && q.imgList && q.imgList[ii];
          if (src) U.imageViewer(src);
          break;
        }
        case 'unbind-img': {
          const q = questionAt(idx);
          if (!q || !q.imgList) return;
          q.imgList.splice(ii, 1);
          if (q.imgMeta) q.imgMeta.splice(ii, 1);
          if (q.imgIdList) q.imgIdList.splice(ii, 1);
          IM.renderPreview();
          U.toast('已解绑该图片', 'success');
          break;
        }
        case 'del-img': {
          const q = questionAt(idx);
          if (!q || !q.imgList) return;
          const ok = await U.confirm({ title: '删除这张配图？', message: '删除后可在预览中重新上传。', confirmText: '删除', danger: true });
          if (!ok) return;
          q.imgList.splice(ii, 1);
          if (q.imgMeta) q.imgMeta.splice(ii, 1);
          if (q.imgIdList) q.imgIdList.splice(ii, 1);
          IM.renderPreview();
          break;
        }
      }
    });

    preview.addEventListener('input', e => {
      const t = e.target;
      const idx = Number(t.dataset.idx);
      if (!Number.isInteger(idx)) return;
      const q = questionAt(idx);
      if (!q) return;
      if (t.dataset.field === 'qid') q.qid = t.value.trim();
      else if (t.dataset.field === 'title') q.title = t.value;
      else if (t.dataset.field === 'analysis') q.analysis = t.value;
      else if (t.dataset.field === 'remark') q.remark = t.value;
      else if (t.dataset.field === 'answer') q.answer = t.value;
      else if (t.dataset.opt != null) {
        q.options = q.options || [];
        q.options[Number(t.dataset.opt)] = t.value;
      }
    });

    preview.addEventListener('change', async e => {
      const t = e.target;
      if (t.dataset.act === 'upload-img') {
        const idx = Number(t.dataset.idx);
        const file = t.files && t.files[0];
        t.value = '';
        if (!file) return;
        const q = questionAt(idx);
        if (!q) return;
        if (!/^image\//.test(file.type)) return U.toast('请选择图片文件', 'warn');
        try {
          const dataUrl = await IM.compressImage(file, 1000, 0.86);
          if (!q.imgList) q.imgList = [];
          if (!q.imgMeta) q.imgMeta = [];
          q.imgList.push(dataUrl);
          q.imgMeta.push({ page: 0, bbox: null, source: 'manual', pending: false });
          IM.renderPreview();
          U.toast('已添加配图', 'success');
        } catch (err) {
          U.toast('图片处理失败：' + err.message, 'warn');
        }
        return;
      }
      const idx = Number(t.dataset.idx);
      if (!Number.isInteger(idx)) return;
      const q = questionAt(idx);
      if (!q) return;
      if (t.dataset.field === 'answer') q.answer = U.normalizeAnswer(t.value);
      if (t.dataset.field === 'qid') q.qid = t.value.trim();
      IM.renderPreview();
    });

    let dragSrc = null;
    preview.addEventListener('dragstart', e => {
      const thumb = e.target.closest('.img-thumb');
      if (!thumb) return;
      dragSrc = { idx: Number(thumb.dataset.idx), img: Number(thumb.dataset.img) };
      try { e.dataTransfer.setData('text/plain', 'quiz-img'); } catch (err) { /* ignore */ }
      e.dataTransfer.effectAllowed = 'move';
    });
    preview.addEventListener('dragend', () => {
      dragSrc = null;
      preview.querySelectorAll('.edit-images.drag-over').forEach(x => x.classList.remove('drag-over'));
    });
    preview.addEventListener('dragover', e => {
      const zone = e.target.closest('.edit-images');
      if (!zone || !dragSrc) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      preview.querySelectorAll('.edit-images.drag-over').forEach(x => {
        if (x !== zone) x.classList.remove('drag-over');
      });
      zone.classList.add('drag-over');
    });
    preview.addEventListener('drop', e => {
      const zone = e.target.closest('.edit-images');
      if (!zone || !dragSrc) return;
      e.preventDefault();
      zone.classList.remove('drag-over');
      const targetIdx = Number(zone.dataset.dropIdx);
      if (targetIdx === dragSrc.idx) return;
      const src = questionAt(dragSrc.idx);
      const target = questionAt(targetIdx);
      const srcUrl = src && src.imgList && src.imgList[dragSrc.img];
      if (!srcUrl || !target) return;
      if (!target.imgList) target.imgList = [];
      if (!target.imgMeta) target.imgMeta = [];
      const meta = (src.imgMeta && src.imgMeta[dragSrc.img])
        ? Object.assign({}, src.imgMeta[dragSrc.img], { pending: false })
        : { page: 0, bbox: null, source: 'manual', pending: false };
      target.imgList.push(srcUrl);
      target.imgMeta.push(meta);
      src.imgList.splice(dragSrc.img, 1);
      if (src.imgMeta) src.imgMeta.splice(dragSrc.img, 1);
      dragSrc = null;
      IM.renderPreview();
      U.toast('已重新绑定到第 ' + (targetIdx + 1) + ' 题', 'success');
    });

    el('btnFixDupQid').addEventListener('click', () => IM.fixDuplicateQids());
    el('btnExportPreview').addEventListener('click', () => IM.exportPreview());
    el('btnDiscardPreview').addEventListener('click', () => IM.discard());
    el('btnConfirmImport').addEventListener('click', () => IM.confirmImport());
    el('btnPrevAbnormal').addEventListener('click', () => IM.gotoAbnormal(-1));
    el('btnNextAbnormal').addEventListener('click', () => IM.gotoAbnormal(1));
    el('previewSummary').addEventListener('click', e => {
      if (e.target.closest('[data-jump-abnormal]')) IM.gotoAbnormal(1, 0);
    });
  };

  IM.copyImage = async function (idx) {
    const q = questionAt(idx);
    if (!q || !q.imgList || !q.imgList.length) return;
    const others = [];
    IM.state.questions.forEach((item, i) => { if (i !== idx) others.push({ q: item, i }); });
    if (!others.length) return U.toast('没有其他题目可复制', 'warn');
    const picked = [];
    const body = `<p class="modal-note">将第 ${idx + 1} 题的 ${q.imgList.length} 张配图复制到：</p>
      <div class="pick-list">${others.map(o => `
        <label class="pick-item">
          <input type="checkbox" value="${o.i}">
          <span>#${o.i + 1}${o.q.qid ? ' · 题号 ' + U.escape(o.q.qid) : ''} ${U.escape(String(o.q.title || '').slice(0, 42))}</span>
        </label>`).join('')}</div>`;
    await U.modal({
      title: '复制配图',
      wide: true,
      body,
      buttons: [
        { label: '取消', variant: 'btn-ghost', value: false },
        {
          label: '复制', variant: 'btn-primary', value: true,
          onClick: () => {
            const root = document.getElementById('modalRoot');
            const boxes = root.querySelectorAll('.modal-card:last-child input[type="checkbox"]');
            boxes.forEach(b => { if (b.checked) picked.push(Number(b.value)); });
            if (!picked.length) { U.toast('请至少选择一道题', 'warn'); return false; }
            return true;
          }
        }
      ]
    });
    if (!picked.length) return;
    picked.forEach(i => {
      const t = IM.state.questions[i];
      if (!t) return;
      t.imgList = (t.imgList || []).concat(q.imgList.slice());
      t.imgMeta = (t.imgMeta || []).concat((q.imgMeta || []).map(m => Object.assign({}, m, { pending: false })));
    });
    P.validateQuestions(IM.state.questions);
    IM.renderPreview();
    U.toast('已复制到 ' + picked.length + ' 道题', 'success');
  };

  IM.fixDuplicateQids = function () {
    if (!IM.state) return;
    const seen = new Map();
    IM.state.questions.forEach((q, i) => {
      const base = q.qid || String(i + 1);
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      if (n > 0) {
        let candidate = base + '-' + (n + 1);
        let k = n + 2;
        while (seen.has(candidate)) { candidate = base + '-' + k; k++; }
        q.qid = candidate;
        seen.set(candidate, 1);
      } else if (!q.qid) {
        q.qid = base;
      }
    });
    P.validateQuestions(IM.state.questions);
    IM.renderPreview();
    U.toast('已自动区分重复题号', 'success');
  };

  IM.exportPreview = function () {
    if (!IM.state || !IM.state.questions.length) return U.toast('没有可导出的题目', 'warn');
    const payload = {
      schemaVersion: 1,
      paperId: IM.state.paperId,
      paperName: IM.state.paperName || '未命名试卷',
      remark: IM.state.remark || '',
      source: IM.state.source,
      imageStorage: 'inline',
      exportedAt: U.now(),
      questionList: IM.state.questions.map((q, i) => S.normalizeQuestion(q, i))
    };
    U.downloadJSON(payload, U.sanitizeFileName(payload.paperName) + '_preview.json');
    U.toast('预览 JSON 已导出', 'success');
  };

  IM.discard = async function () {
    const ok = await U.confirm({
      title: '取消本次导入？',
      message: '当前识别与校对结果将全部丢弃，不会写入题库。',
      confirmText: '取消导入', danger: true
    });
    if (!ok) return;
    IM.reset();
    if (QZ.app) QZ.app.go('home');
  };

  // ---------- JSON 题库导入 ----------
  IM.selectJSONFile = async function (file) {
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await U.readText(file));
    } catch (e) {
      await U.alert('JSON 解析失败', '文件不是有效的 JSON：' + e.message);
      return;
    }
    let list = null;
    let paperName = '';
    let paperId = '';
    let remark = '';
    if (Array.isArray(data)) list = data;
    else if (data && Array.isArray(data.questionList)) {
      list = data.questionList;
      paperName = data.paperName || data.name || '';
      paperId = data.paperId || '';
      remark = data.remark || '';
    } else if (data && Array.isArray(data.questions)) {
      list = data.questions;
      paperName = data.paperName || data.name || '';
      paperId = data.paperId || '';
      remark = data.remark || '';
    }
    if (!list || !list.length) {
      await U.alert('题库内容为空', 'JSON 需要包含 questionList / questions 数组，或直接是题目数组。');
      return;
    }
    const paper = S.normalizePaper({
      paperId: paperId || ('p-' + U.dateStamp() + '-' + Math.random().toString(36).slice(2, 6)),
      paperName: paperName || file.name.replace(/\.json$/i, ''),
      remark,
      imageStorage: 'inline',
      questionList: list
    });
    IM.state = newState();
    IM.state.source = 'json';
    IM.state.file = file;
    IM.state.paperId = paper.paperId;
    IM.state.paperName = paper.paperName;
    IM.state.remark = paper.remark;
    IM.state.scheme = 'inline';
    IM.state.questions = paper.questionList;
    IM.state.meta = { pageCount: 0 };
    IM.state.warnings = [];
    P.validateQuestions(IM.state.questions);
    el('importTitle').textContent = '导入 JSON 题库';
    el('importSubtitle').textContent = '结构已校验，请在下方核对后确认导入';
    IM.showPreview();
  };

  // ---------- 确认入库 ----------
  IM.confirmImport = async function () {
    if (!IM.state || IM.parsing || IM.state.questions.length === 0) {
      U.toast('没有可导入的题目', 'warn');
      return;
    }
    const btn = el('btnConfirmImport');
    if (btn.disabled) return;
    const questions = IM.state.questions;
    P.validateQuestions(questions);
    let sum = P.summarize(questions);

    if (sum.duplicateQids.length) {
      const fix = await U.confirm({
        title: '存在重复题号',
        message: '重复题号会导致错题与答题记录混淆。建议自动为重复题号追加序号。',
        confirmText: '自动区分', cancelText: '返回修改'
      });
      if (!fix) return;
      IM.fixDuplicateQids();
      sum = P.summarize(questions);
    }
    if (questions.length === 0) {
      U.toast('题目已全部删除', 'warn');
      return;
    }
    if (sum.abnormalCount) {
      const parts = [];
      if (sum.missingAnswer) parts.push(sum.missingAnswer + ' 题缺答案');
      if (sum.missingAnalysis) parts.push(sum.missingAnalysis + ' 题缺解析');
      if (sum.noOptions) parts.push(sum.noOptions + ' 题无选项');
      if (sum.pendingImg) parts.push(sum.pendingImg + ' 题待配图');
      const ok = await U.confirm({
        title: '仍有异常题',
        message: '共 ' + sum.abnormalCount + ' 道题存在异常（' + parts.join('、') + '）。异常题会照常入库并标记，是否继续？',
        confirmText: '仍然导入'
      });
      if (!ok) return;
    }

    const paperName = (IM.state.paperName || '').trim();
    if (!paperName) {
      U.toast('请填写试卷名称', 'warn');
      return;
    }

    let paperId = IM.state.paperId;
    const existing = S.getIndex().some(p => p.paperId === paperId);
    if (existing) {
      const choice = await U.modal({
        title: '试卷已存在',
        body: `<p>已有试卷使用相同标识（${U.escape(paperName)}）。</p><p class="modal-note">覆盖会更新题目内容，并使该卷的刷题/模考进度失效；错题与成绩历史会保留。</p>`,
        buttons: [
          { label: '取消', variant: 'btn-ghost', value: 'cancel' },
          { label: '作为新试卷导入', variant: 'btn-soft', value: 'new' },
          { label: '覆盖原试卷', variant: 'btn-danger', value: 'overwrite' }
        ]
      });
      if (choice === 'cancel' || choice == null) return;
      if (choice === 'new') {
        paperId = 'p-' + U.dateStamp() + '-' + Math.random().toString(36).slice(2, 6);
      } else {
        await S.deletePaperImages(paperId);
        S.removePracticeSnapshot(paperId);
        S.removeExamSnapshot(paperId);
      }
    }

    btn.disabled = true;
    btn.textContent = '正在写入…';
    const backups = new Map();
    if (IM.state.scheme === 'idb') {
      questions.forEach(q => backups.set(q, (q.imgList || []).slice()));
    }

    try {
      let imageCount = 0;
      questions.forEach(q => { imageCount += (q.imgList || []).length; });
      let scheme = IM.state.scheme;

      // 方案 B：图片转 Blob 存 IndexedDB；任一失败整体回退方案 A
      if (scheme === 'idb' && imageCount > 0) {
        try {
          for (const q of questions) {
            const src = q.imgList || [];
            if (!src.length) continue;
            const ids = [];
            for (const s of src) ids.push(await S.saveImage(paperId, s));
            q.imgIdList = ids;
            q.imgList = [];
          }
          scheme = 'idb';
        } catch (e) {
          console.warn('图片转存 IndexedDB 失败，回退内嵌方案', e);
          await S.deletePaperImages(paperId);
          questions.forEach(q => {
            const b = backups.get(q);
            if (b) { q.imgList = b; q.imgIdList = []; }
          });
          scheme = 'inline';
          U.toast('图片存储切换失败，已回退方案 A（Base64 内嵌）', 'warn', 3600);
        }
      }

      const paper = S.normalizePaper({
        paperId,
        paperName,
        remark: IM.state.remark || '',
        importTime: U.now(),
        imageStorage: scheme,
        source: IM.state.source,
        pageCount: (IM.state.meta && IM.state.meta.pageCount) || 0,
        questionList: questions.map((q, i) => S.normalizeQuestion(q, i))
      });

      const stored = await S.putPaper(paper);
      if (stored === false) {
        U.toast('IndexedDB 不可用，题库已写入 localStorage（容量有限）', 'warn', 4000);
      }
      S.upsertIndex({
        paperId,
        paperName: paper.paperName,
        remark: paper.remark,
        importTime: paper.importTime,
        questionCount: paper.questionList.length,
        judgeableCount: paper.questionList.filter(q => U.isJudgeable(q)).length,
        imageCount,
        pageCount: paper.pageCount,
        imageStorage: paper.imageStorage,
        source: paper.source || 'pdf'
      });
      S.setPrefs({ lastPaperId: paperId, imageScheme: paper.imageStorage });

      U.toast('已导入「' + paper.paperName + '」，共 ' + paper.questionList.length + ' 题', 'success', 3200);
      IM.reset();
      if (QZ.app && QZ.app.openPaper) await QZ.app.openPaper(paperId);
      else if (QZ.app) QZ.app.go('modes');
    } catch (e) {
      console.error(e);
      await U.alert('导入失败', '写入本地存储时出错：' + (e && e.message ? e.message : '未知错误') + '\n可尝试改用方案 A，或减少题库体积。');
    } finally {
      btn.disabled = false;
      btn.textContent = '确认导入';
    }
  };
})();
