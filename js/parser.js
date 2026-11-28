/* PDF 解析：文本提取、坐标重排、图片提取与题目绑定 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const P = QZ.parserCore;

  const MAX_IMAGES_PER_PAGE = 14;
  const MAX_IMAGES_TOTAL = 260;
  const MAX_VECTOR_PER_PAGE = 4;

  function fail(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function multiply(m1, m2) {
    return [
      m1[0] * m2[0] + m1[2] * m2[1],
      m1[1] * m2[0] + m1[3] * m2[1],
      m1[0] * m2[2] + m1[2] * m2[3],
      m1[1] * m2[2] + m1[3] * m2[3],
      m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
      m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
    ];
  }
  function applyPoint(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  }
  function unitSquareBBox(m) {
    const pts = [applyPoint(m, 0, 0), applyPoint(m, 1, 0), applyPoint(m, 0, 1), applyPoint(m, 1, 1)];
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    return [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
  }
  function normBBox(bb, pageW, pageH) {
    let [x0, y0, x1, y1] = bb;
    if (x0 > x1) { const t = x0; x0 = x1; x1 = t; }
    if (y0 > y1) { const t = y0; y0 = y1; y1 = t; }
    x0 = Math.max(0, Math.min(pageW, x0));
    x1 = Math.max(0, Math.min(pageW, x1));
    y0 = Math.max(0, Math.min(pageH, y0));
    y1 = Math.max(0, Math.min(pageH, y1));
    return [x0, y0, x1, y1];
  }
  function bboxSize(bb) {
    return Math.max(0, bb[2] - bb[0]) * Math.max(0, bb[3] - bb[1]);
  }
  function transformRectBBox(m, x0, y0, x1, y1) {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(p => applyPoint(m, p[0], p[1]));
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    return [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
  }
  function iou(a, b) {
    const inter = P.intersectArea(a, b);
    if (!inter) return 0;
    const union = bboxSize(a) + bboxSize(b) - inter;
    return union > 0 ? inter / union : 0;
  }

  // ---------- 文本 ----------
  async function extractPageLines(page, pageNo) {
    const textContent = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
    const viewport = page.getViewport({ scale: 1 });
    const items = [];
    textContent.items.forEach(item => {
      const str = String(item.str || '');
      const t = item.transform || [1, 0, 0, 1, 0, 0];
      const fontSize = Math.hypot(t[2], t[3]) || Math.abs(t[3]) || item.height || 10;
      if (str.trim()) {
        const x = t[4];
        const y = t[5];
        const w = item.width || 0;
        items.push({
          text: str,
          x,
          y: y,
          endX: x + w,
          fontSize,
          bbox: [x, y - fontSize * 0.28, x + Math.max(w, fontSize * 0.35), y + fontSize * 0.82],
          hasEOL: !!item.hasEOL
        });
      } else if (item.hasEOL && items.length) {
        items[items.length - 1].hasEOL = true;
      }
    });
    const orderedItems = P.orderItems(items, viewport.width).items;

    const lines = [];
    let current = null;
    let forceBreak = false;
    orderedItems.forEach(item => {
      const tol = Math.max(3, Math.min(9, item.fontSize * 0.5));
      const sameCol = !!current && item.col === current.col;
      if (current && !forceBreak && sameCol && Math.abs(item.y - current.baseY) <= tol) {
        const prev = current.items[current.items.length - 1];
        const gap = item.x - prev.endX;
        let joinText = item.text;
        if (gap > Math.max(2, item.fontSize * 0.28)) {
          const leftAl = /[A-Za-z0-9%]$/.test(prev.text);
          const rightAl = /^[A-Za-z0-9(（]/.test(item.text);
          const leftCJK = /[\u4e00-\u9fff]$/.test(prev.text);
          const rightCJK = /^[\u4e00-\u9fff]/.test(item.text);
          // 字母/数字接字母/数字，或中文与字母数字相接（如选项标签 A. B.），都补空格
          if ((leftAl && rightAl) || (leftCJK && rightAl) || (leftAl && rightCJK)) joinText = ' ' + item.text;
        }
        current.items.push(Object.assign({}, item, { text: joinText }));
        current.bbox = P.unionBBox(current.bbox, item.bbox);
        current.endX = Math.max(current.endX, item.endX);
        current.baseY = (current.baseY + item.y) / 2;
        forceBreak = false;
      } else {
        current = { page: pageNo, col: item.col, baseY: item.y, bbox: item.bbox.slice(), endX: item.endX, items: [Object.assign({}, item)] };
        lines.push(current);
        forceBreak = false;
      }
      if (item.hasEOL) forceBreak = true;
    });

    return lines.map(line => {
      let text = '';
      line.items.forEach((it, i) => {
        text += i ? it.text : it.text;
      });
      return {
        page: pageNo,
        text: text.replace(/\s+/g, ' ').trim(),
        bbox: line.bbox,
        y: line.baseY,
        x: line.items[0].x,
        pageWidth: viewport.width,
        pageHeight: viewport.height
      };
    }).filter(l => l.text);
  }

  // ---------- 图片区域 ----------
  async function collectPageRegions(page, pageNo, pageW, pageH, warnings) {
    const OPS = window.pdfjsLib && window.pdfjsLib.OPS;
    if (!OPS) return [];
    let ops;
    try { ops = await page.getOperatorList(); }
    catch (e) { warnings.push('第 ' + pageNo + ' 页图片解析失败：' + e.message); return []; }

    const regions = [];
    const pathBoxes = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const fnArray = ops.fnArray;
    const argsArray = ops.argsArray;

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i];
      if (fn === OPS.save) {
        stack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform) {
        ctm = multiply(ctm, args);
      } else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm.slice());
        if (Array.isArray(args) && Array.isArray(args[0]) && args[0].length === 6) ctm = multiply(ctm, args[0]);
      } else if (fn === OPS.paintFormXObjectEnd) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject ||
                 fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
        const bb = normBBox(unitSquareBBox(ctm), pageW, pageH);
        const w = bb[2] - bb[0];
        const h = bb[3] - bb[1];
        if (w >= 30 && h >= 30 && w * h >= 2500) {
          regions.push({ page: pageNo, bbox: bb, source: 'bitmap', order: regions.length });
        }
      } else if (fn === OPS.constructPath) {
        const mm = args && args[2];
        if (mm && isFinite(mm[0]) && isFinite(mm[1]) && isFinite(mm[2]) && isFinite(mm[3])) {
          // minMax 为路径自身坐标，需叠加当前 CTM 才能得到页面坐标
          const tb = transformRectBBox(ctm, mm[0], mm[2], mm[1], mm[3]);
          if (tb[2] < 0 || tb[3] < 0 || tb[0] > pageW || tb[1] > pageH) continue;
          const bb = normBBox(tb, pageW, pageH);
          const w = bb[2] - bb[0];
          const h = bb[3] - bb[1];
          if (w >= 1 && h >= 1 && w * h >= 30 &&
              !(w >= pageW * 0.85 && h >= pageH * 0.8)) pathBoxes.push(bb);
        }
      }
    }

    // 过滤整页大图（多半是扫描件或页面背景）
    const filtered = [];
    regions.forEach(r => {
      const w = r.bbox[2] - r.bbox[0];
      const h = r.bbox[3] - r.bbox[1];
      if (w >= pageW * 0.94 && h >= pageH * 0.9) return;
      if (filtered.some(f => iou(f.bbox, r.bbox) > 0.72)) return;
      filtered.push(r);
    });

    // 矢量图形聚簇
    if (pathBoxes.length) {
      const clusters = [];
      pathBoxes.forEach(bb => {
        let merged = false;
        for (const c of clusters) {
          if (P.intersectArea(c.bbox, growBBox(bb, 22)) > 0) {
            c.bbox = P.unionBBox(c.bbox, bb);
            c.count += 1;
            merged = true;
            break;
          }
        }
        if (!merged) clusters.push({ bbox: bb.slice(), count: 1 });
      });
      let changed = true;
      let passes = 0;
      while (changed && passes < 3) {
        changed = false;
        passes++;
        for (let i = 0; i < clusters.length; i++) {
          for (let j = i + 1; j < clusters.length; j++) {
            if (P.intersectArea(growBBox(clusters[i].bbox, 26), clusters[j].bbox) > 0) {
              clusters[i].bbox = P.unionBBox(clusters[i].bbox, clusters[j].bbox);
              clusters[i].count += clusters[j].count;
              clusters.splice(j, 1);
              changed = true;
              j--;
            }
          }
        }
      }
      clusters.sort((a, b) => b.count - a.count);
      let vectorCount = 0;
      clusters.forEach(c => {
        if (vectorCount >= MAX_VECTOR_PER_PAGE) return;
        const w = c.bbox[2] - c.bbox[0];
        const h = c.bbox[3] - c.bbox[1];
        if (c.count < 2 || w < 100 || h < 70) return;
        if (w > pageW * 0.92 || h > pageH * 0.86) return;
        if (w * h < 20000) return;
        if (filtered.some(r => iou(r.bbox, c.bbox) > 0.6)) return;
        filtered.push({ page: pageNo, bbox: c.bbox, source: 'vector', order: filtered.length });
        vectorCount++;
      });
    }

    filtered.sort((a, b) => b.bbox[1] - a.bbox[1]);
    if (filtered.length > MAX_IMAGES_PER_PAGE) {
      warnings.push('第 ' + pageNo + ' 页配图过多，仅取前 ' + MAX_IMAGES_PER_PAGE + ' 张');
    }
    return filtered.slice(0, MAX_IMAGES_PER_PAGE);
  }

  function growBBox(bb, pad) {
    return [bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad];
  }

  async function renderRegion(page, region, maxWidth) {
    const viewport = page.getViewport({ scale: 1 });
    const widthPt = region.bbox[2] - region.bbox[0];
    const heightPt = region.bbox[3] - region.bbox[1];
    let scale = Math.min(2.5, (maxWidth || 1200) / Math.max(1, widthPt), 1600 / Math.max(1, heightPt));
    scale = Math.max(1.1, scale);
    const vp = page.getViewport({ scale });
    const p1 = vp.convertToViewportPoint(region.bbox[0], region.bbox[3]);
    const p2 = vp.convertToViewportPoint(region.bbox[2], region.bbox[1]);
    const left = Math.floor(Math.min(p1[0], p2[0]));
    const top = Math.floor(Math.min(p1[1], p2[1]));
    const width = Math.max(1, Math.ceil(Math.abs(p2[0] - p1[0])));
    const height = Math.max(1, Math.ceil(Math.abs(p2[1] - p1[1])));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.translate(-left, -top);
    await page.render({ canvasContext: ctx, viewport: vp, intent: 'display' }).promise;
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  // ---------- 无关页面剔除 ----------
  const COVER_KEYWORDS = /目录|前言|序\s*言|版权|出版|编著|主编|书号|ISBN|印张|版次|定价|网址|http|版权所有|声明|扫码|公众号|须\s*知|考试说明|使用说明/;

  // 目录条目判定：题号锚点开头 + 点线领导符或行尾页码
  function tocEntryScore(text) {
    const t = P.cleanText(text);
    if (!P.isQuestionAnchor(t)) return 0;
    const body = t.replace(/^\d{1,5}\s*[.．]\s*/, '');
    if (/[.·…]{3,}/.test(body)) return 1;
    if (/\d{1,4}\s*$/.test(body) && body.length < 40) return 1;
    return 0;
  }

  function pageProfile(pageNo, lines, text) {
    let hasQ = false;
    let hasOpt = false;
    let hasAns = false;
    let hasAna = false;
    let tocScore = 0;
    let stemLike = 0;
    lines.forEach(l => {
      if (P.isQuestionAnchor(l.text)) {
        hasQ = true;
        // 像题干的行：题号锚点 + 出现问号或括号（过滤「1. 按知识点刷题：…」这类说明列表）
        if (/[？?（(]/.test(l.text)) stemLike++;
      }
      if (P.isOptionAnchor(l.text)) hasOpt = true;
      if (P.hasAnswerMarker(l.text)) hasAns = true;
      if (P.hasAnalysisMarker(l.text)) hasAna = true;
      tocScore += tocEntryScore(l.text);
    });
    const contentMarkers = hasQ || hasOpt || hasAns || hasAna;
    return {
      pageNo,
      text,
      lineCount: lines.length,
      hasQ,
      hasOpt,
      hasAns,
      hasAna,
      stemLike,
      contentMarkers,
      tocLike: hasQ && !hasOpt && !hasAns && !hasAna &&
        lines.length >= 3 && tocScore >= Math.max(2, Math.round(lines.length * 0.5)),
      coverLike: !contentMarkers && COVER_KEYWORDS.test(text)
    };
  }

  function formatPageRanges(nums) {
    if (!nums.length) return '';
    const parts = [];
    let start = nums[0];
    let prev = nums[0];
    for (let i = 1; i <= nums.length; i++) {
      const cur = nums[i];
      if (cur === prev + 1) { prev = cur; continue; }
      parts.push(start === prev ? String(start) : start + '-' + prev);
      start = cur;
      prev = cur;
    }
    return parts.join('、');
  }

  // ---------- 主流程 ----------
  QZ.pdf = {};

  function isPasswordException(e) {
    if (!e) return false;
    if (e.name === 'PasswordException') return true;
    if (e.code === 1 || e.code === 2) return true; // NEED_PASSWORD / INCORRECT_PASSWORD
    return /password/i.test(String(e.message || ''));
  }

  function failOpen(e) {
    if (/InvalidPDF|format|damage|header|xref/i.test(String(e && e.message || ''))) {
      return fail('INVALID_PDF', '无法读取该 PDF：' + (e && e.message ? e.message : '文件可能损坏或不是有效 PDF'));
    }
    return fail('INVALID_PDF', '无法读取该 PDF：' + (e && e.message ? e.message : '文件可能损坏或不是有效 PDF'));
  }

  // 打开 PDF 文档（含加密件密码解密）；getPassword({retry}) → Promise<string|null>
  QZ.pdf.openDocument = async function (arrayBuffer, opts) {
    const options = opts || {};
    const getPassword = options.getPassword;
    const shouldCancel = options.shouldCancel || function () { return false; };

    async function attempt(password) {
      const task = window.pdfjsLib.getDocument({
        data: arrayBuffer.slice(0),
        isEvalSupported: false,
        password: password == null ? '' : password
      });
      try {
        return await task.promise;
      } catch (e) {
        try { task.destroy(); } catch (ignore) { /* noop */ }
        throw e;
      }
    }

    try {
      return await attempt('');
    } catch (e) {
      if (!isPasswordException(e)) throw failOpen(e);
      if (!getPassword) {
        throw fail('PASSWORD_REQUIRED', '该 PDF 已加密，需要输入打开密码才能解析。');
      }
      // 需要密码：循环询问直到成功或用户取消
      let retry = false;
      for (;;) {
        if (shouldCancel()) throw fail('CANCELLED', '已停止解析');
        const pw = await getPassword({ retry });
        if (pw == null || pw === '') throw fail('PASSWORD_CANCELLED', '已取消密码输入');
        try {
          return await attempt(pw);
        } catch (err) {
          if (shouldCancel()) throw fail('CANCELLED', '已停止解析');
          if (isPasswordException(err)) { retry = true; continue; }
          throw failOpen(err);
        }
      }
    }
  };

  QZ.pdf.parseFile = async function (file, opts) {
    const options = opts || {};
    const onProgress = options.onProgress || function () {};
    const shouldCancel = options.shouldCancel || function () { return false; };
    const maxWidth = options.maxImageWidth || 1200;

    const buffer = await U.readArrayBuffer(file);
    onProgress(2, '正在读取 PDF', '文件大小 ' + U.fmtSize(file.size));
    let pdf;
    try {
      pdf = await QZ.pdf.openDocument(buffer, {
        getPassword: options.getPassword,
        shouldCancel
      });
    } catch (e) {
      throw e;
    }
    const pageCount = pdf.numPages;
    const perPageLines = [];
    const regions = [];
    const warnings = [];

    for (let i = 1; i <= pageCount; i++) {
      if (shouldCancel()) throw fail('CANCELLED', '已停止解析');
      onProgress(3 + ((i - 1) / pageCount) * 52, '提取文本与图片区域（' + i + '/' + pageCount + '）', '第 ' + i + ' 页');
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const lines = await extractPageLines(page, i);
      perPageLines.push(lines);
      const pageRegions = await collectPageRegions(page, i, viewport.width, viewport.height, warnings);
      regions.push.apply(regions, pageRegions);
      page.cleanup();
    }

    if (shouldCancel()) throw fail('CANCELLED', '已停止解析');

    // 剔除与题目无关的页面（封面、目录、章节分隔页、版权页等）
    onProgress(55, '筛选题目页面', '跳过封面、目录等无关页面');
    const profiles = perPageLines.map((lines, idx) =>
      pageProfile(idx + 1, lines, lines.map(l => l.text).join(' ')));
    // 真正的题目页：有题号锚点，且带选项 / 【答案】 / 【解析】至少其一（排目录页的条目干扰）
    const firstContentPage = profiles.reduce((first, p) =>
      (first ? first : (p.hasQ && (p.hasOpt || p.hasAns || p.hasAna) ? p.pageNo : 0)), 0);
    const lastQPage = profiles.reduce((last, p) => (p.hasQ ? p.pageNo : last), 0);
    const skippedPages = [];
    const allLines = [];
    const keptRegions = [];
    profiles.forEach(p => {
      let drop = false;
      if (firstContentPage && p.pageNo < firstContentPage) {
        // 正文之前的页面（封面、目录、使用说明等）默认剔除；仅当该页有题号且像题干
        // （问号/括号）或带选项/答案/解析时保留（可能是题干在页尾、选项翻到下一页）
        drop = !((p.hasQ && p.stemLike >= 1) || p.hasOpt || p.hasAns || p.hasAna);
      } else if (p.tocLike) {
        drop = true; // 正文中的目录页
      } else if (p.pageNo > lastQPage && !p.contentMarkers) {
        // 尾部无关页（封底、版权页、长说明页等）：极薄页或命中宣传/版权关键词
        drop = p.lineCount <= 3 || p.coverLike;
      } else if (!p.contentMarkers && p.lineCount <= 3) {
        drop = true; // 中间的章节分隔页等
      }
      if (drop) {
        skippedPages.push(p.pageNo);
      } else {
        allLines.push.apply(allLines, perPageLines[p.pageNo - 1]);
      }
    });
    regions.forEach(r => { if (skippedPages.indexOf(r.page) === -1) keptRegions.push(r); });

    if (skippedPages.length) {
      warnings.push('已剔除 ' + skippedPages.length + ' 个与题目无关的页面：第 ' + formatPageRanges(skippedPages) + ' 页。');
    }

    let totalTextLength = 0;
    allLines.forEach(l => { totalTextLength += l.text.length; });

    const parsed = P.parseDocument(allLines);
    const questions = parsed.questions;
    if (!questions.length) {
      if (totalTextLength < 50) {
        throw fail('SCANNED', '没有提取到任何题目文本。该 PDF 可能是扫描件（整页位图、无文本层），当前模式不支持。请使用带文本层的 PDF，或先通过 OCR 转成可选中文字的 PDF。');
      }
      throw fail('NO_QUESTIONS', '未能识别出题目。请确认 PDF 为「题干 → 选项 → 【答案】 → 【解析】」连体版式，且题号形如「165. 题干」。');
    }

    // 渲染配图（只渲染保留页面上的图）
    const totalRegions = Math.min(keptRegions.length, MAX_IMAGES_TOTAL);
    if (keptRegions.length > MAX_IMAGES_TOTAL) warnings.push('配图过多，仅提取前 ' + MAX_IMAGES_TOTAL + ' 张');
    let rendered = 0;
    const activeRegions = [];
    for (let i = 0; i < totalRegions; i++) {
      if (shouldCancel()) throw fail('CANCELLED', '已停止解析');
      const r = keptRegions[i];
      onProgress(56 + (i / Math.max(1, totalRegions)) * 32, '提取配图（' + (i + 1) + '/' + totalRegions + '）', r.source === 'vector' ? '矢量图位图化（第 ' + r.page + ' 页）' : '第 ' + r.page + ' 页配图');
      try {
        const page = await pdf.getPage(r.page);
        const url = await renderRegion(page, r, maxWidth);
        activeRegions.push(Object.assign({}, r, { dataUrl: url }));
        rendered++;
        page.cleanup();
      } catch (e) {
        warnings.push('第 ' + r.page + ' 页有 1 张配图提取失败：' + e.message);
      }
    }

    onProgress(92, '绑定配图到题目', '按文本框相交面积归属');
    P.bindImages(questions, activeRegions);
    // 仍无法判断归属的图片：按文档顺序兜底到最近的题目，并标记待确认
    activeRegions.filter(r => r._unbound && r.dataUrl).forEach(r => {
      let best = null;
      let bestDist = Infinity;
      questions.forEach(q => {
        (q._bboxes || []).forEach(bb => {
          const dy = Math.abs((bb.bbox[1] + bb.bbox[3]) / 2 - (r.bbox[1] + r.bbox[3]) / 2);
          const d = Math.abs(bb.page - r.page) * 1000 + dy;
          if (d < bestDist) { bestDist = d; best = q; }
        });
      });
      if (best) P.attachImage(best, r, true);
    });

    onProgress(96, '执行入库前校验', '检查重复题号、缺失答案与乱码');
    P.validateQuestions(questions);
    const garbled = parsed.garbled || P.detectGarbled(allLines.map(l => l.text).join(' '));
    if (garbled.warn) {
      warnings.push('检测到 ' + garbled.count + ' 个替换字符（方框/问号），可能是 PDF 未嵌入字体。建议在原文档勾选「嵌入所有字体」后重新导出。');
    }
    const pageTextAvg = totalTextLength / Math.max(1, pageCount);
    if (pageTextAvg < 25) {
      warnings.push('平均每页可提取文字很少，可能包含扫描页；请在预览中核对题目是否完整。');
    }

    onProgress(100, '解析完成', '共 ' + questions.length + ' 题，配图 ' + rendered + ' 张');
    let answerMarkers = 0;
    let analysisMarkers = 0;
    allLines.forEach(l => {
      if (P.hasAnswerMarker(l.text)) answerMarkers++;
      if (P.hasAnalysisMarker(l.text)) analysisMarkers++;
    });
    return {
      questions,
      pageCount,
      garbled,
      warnings,
      imageCount: rendered,
      answerMarkers,
      analysisMarkers,
      stats: P.summarize(questions)
    };
  };

  QZ.pdf.renderThumbnail = renderRegion;
})();
