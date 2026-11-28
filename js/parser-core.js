/* PDF 文本清洗 / 重排 / 切题 / 字段提取（纯函数，可独立测试） */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const P = QZ.parserCore = {};

  const RE_QNUM = /^(\d{1,5})\s*[.．、)）]\s*(?=[^\d\s])/;
  const RE_OPTION = /^([A-ZＡ-Ｚ])\s*[.．、)）:：]\s*(?=[^\s])/;
  const RE_ANSWER = /[【\[［]\s*(?:正确|参考|标准)?\s*答\s*案\s*[】\]］]/;
  const RE_ANALYSIS = /[【\[［]\s*(?:答案解析|解析|分析|详解)\s*[】\]］]/;

  const NOISE = [
    /^[—–\-~—\s]+\d{1,4}[—–\-~—\s]+$/,
    /^第\s*\d{1,4}\s*页$/,
    /^Page\s*\d{1,4}(\s*\/\s*\d{1,4})?$/i,
    /^原书\s*P(?:age)?\s*\d+/i,
    /^(?:P|p)?\s*[—–\-]\s*\d{1,4}\s*[—–\-]$/,
    /^\d{1,4}$/,
    /^▍/,                                  // 题型分隔行，如 ▍单选题（8 题）
    /^题型分布\s*[:：]/,
    /^第\s*\d{1,3}\s*[章节]/,
    /^本章共/,
    /^\d{1,3}[.．]\d{1,3}(?=[^0-9])/        // 小节标题，如 2.3  STP 生成树（43 题）
  ];

  P.cleanText = function (value) {
    return String(value == null ? '' : value)
      .replace(/\u0000/g, '')
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
      .replace(/\u00AD/g, '')
      .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\u3000/g, ' ')
      .replace(/[\t\r\n]+/g, ' ')
      .replace(/ {2,}/g, ' ')
      .trim();
  };

  P.isNoiseLine = function (text) {
    const t = P.cleanText(text);
    if (!t) return true;
    return NOISE.some(re => re.test(t));
  };

  P.isQuestionAnchor = function (text) {
    return RE_QNUM.test(P.cleanText(text));
  };

  P.isOptionAnchor = function (text) {
    return RE_OPTION.test(P.cleanText(text));
  };

  P.hasAnswerMarker = function (text) {
    return RE_ANSWER.test(text);
  };

  P.hasAnalysisMarker = function (text) {
    return RE_ANALYSIS.test(text);
  };

  P.isAnchor = function (text) {
    const t = P.cleanText(text);
    return RE_QNUM.test(t) || RE_OPTION.test(t) || RE_ANSWER.test(t) || RE_ANALYSIS.test(t);
  };

  P.smartJoin = function (a, b) {
    const left = String(a || '');
    const right = String(b == null ? '' : b);
    if (!left) return right;
    if (!right) return left;
    if (/\s$/.test(left) || /^\s/.test(right)) return left + right;
    // PDF 断词连字符：net- + work → network
    if (/[a-zA-Z]-$/.test(left) && /^[a-z]/.test(right)) return left.slice(0, -1) + right;
    if (/[A-Za-z0-9%]$/.test(left) && /^[A-Za-z0-9(（]/ .test(right)) return left + ' ' + right;
    return left + right;
  };

  P.mergeLines = function (rawLines) {
    const out = [];
    (rawLines || []).forEach((line, idx) => {
      const text = P.cleanText(line.text);
      if (!text || P.isNoiseLine(text)) return;
      out.push({
        text,
        page: line.page,
        bbox: line.bbox ? line.bbox.slice() : null,
        startPage: line.page,
        endPage: line.page,
        order: idx
      });
    });
    return out;
  };

  P.unionBBox = function (a, b) {
    if (!a) return b ? b.slice() : null;
    if (!b) return a.slice();
    return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  };

  P.groupBBoxes = function (lines) {
    const map = new Map();
    lines.forEach(l => {
      if (!l.bbox || l.page == null) return;
      const cur = map.get(l.page);
      map.set(l.page, cur ? P.unionBBox(cur, l.bbox) : l.bbox.slice());
    });
    return Array.from(map.entries()).map(([page, bbox]) => ({ page, bbox }));
  };

  // 行内出现的题号（前后有空白），用于修复题号被并入上一行的情况
  const INLINE_QNUM = /\s(\d{1,5})\s*[.．、)）]\s*(?=\S)/g;
  const BEFORE_OK = /[A-Za-z0-9。！？；：)）】》"'\u4e00-\u9fff]$/;
  const BEFORE_BAD = /[、，,（(【《/／]$/;

  /* 把「选项文字 9、下一题题干」拆成两段；要求题号递增且后半段像题干，避免误伤「分为 3、4 层」 */
  P.splitInlineQuestion = function (text, lastQid) {
    const src = P.cleanText(text);
    if (!src || P.isQuestionAnchor(src)) return null;
    INLINE_QNUM.lastIndex = 0;
    const parts = [];
    let cursor = 0;
    let base = Number(lastQid) || 0;
    let count = 0;
    let m;
    while ((m = INLINE_QNUM.exec(src)) && count < 2) {
      const idx = m.index;
      const head = src.slice(cursor, idx);
      // 保留「9、」本身，否则新拆出的段落无法被识别为题目锚点
      const nextStart = idx + 1;
      const tail = src.slice(idx + m[0].length).trim();
      const num = Number(m[1]);
      const before = head.slice(-1);
      if (!head.trim()) continue;
      if (!BEFORE_OK.test(before) || BEFORE_BAD.test(before)) continue;
      if (num <= base) continue;
      // 后半段以数字开头说明是「3、4 层」这类并列数字，不是题号
      if (tail.length < 8 || /^\d/.test(tail)) continue;
      // 后半段必须像题干：带问号，或含常见设问词
      const stemLike = /[？?]/.test(tail) || /^[^。；]{0,40}?(?:是|为|属于|哪|什么|如何|是否)/.test(tail);
      if (!stemLike) continue;
      parts.push(head.trim());
      cursor = nextStart;
      base = num;
      count++;
    }
    if (!count) return null;
    parts.push(src.slice(cursor).trim());
    return parts;
  };

  /* 判断一页是否为双栏：两栏都有足够文本、中间有明确空白沟、跨栏元素很少 */
  P.detectColumns = function (items, pageW) {
    if (!items || items.length < 24 || !pageW) return null;
    const mid = pageW / 2;
    const centerOf = it => (it.x + it.endX) / 2;
    const left = items.filter(it => centerOf(it) < mid);
    const right = items.filter(it => centerOf(it) >= mid);
    const n = items.length;
    if (left.length < n * 0.25 || right.length < n * 0.25) return null;
    const pct = (arr, p) => {
      const s = arr.slice().sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.max(0, Math.floor(s.length * p)))];
    };
    const gutterStart = pct(left.map(it => it.endX), 0.95);
    const gutterEnd = pct(right.map(it => it.x), 0.05);
    if (!(gutterEnd - gutterStart >= 12)) return null;
    const spanning = items.filter(it => it.x < gutterStart - 2 && it.endX > gutterEnd + 2).length;
    if (spanning > n * 0.12) return null;
    return { count: 2, gutterStart, gutterEnd, mid: (gutterStart + gutterEnd) / 2 };
  };

  /* 按栏位重排文本块：双栏时先读完左栏再读右栏，避免两栏同一行被合并成一行 */
  P.orderItems = function (rawItems, pageW) {
    const items = (rawItems || []).slice();
    const cols = P.detectColumns(items, pageW);
    const sortY = (a, b) => (b.y - a.y) || (a.x - b.x);
    if (!cols) {
      items.forEach(it => { it.col = 0; });
      items.sort(sortY);
      return { items, columns: 1 };
    }
    const centerOf = it => (it.x + it.endX) / 2;
    items.forEach(it => { it.col = centerOf(it) < cols.mid ? 0 : 1; });
    items.sort((a, b) => (a.col - b.col) || (b.y - a.y) || (a.x - b.x));
    return { items, columns: 2, gutter: cols };
  };

  P.splitBlocks = function (lines) {
    const blocks = [];
    let current = null;
    let lastQid = 0;
    const pushLine = (line, splitFlag) => {
      const isQuestion = P.isQuestionAnchor(line.text);
      if (isQuestion) {
        const m = line.text.match(RE_QNUM);
        if (m) lastQid = Number(m[1]);
        current = { lines: [line], startOrder: line.order, qidMatch: m, _inlineSplit: !!splitFlag };
        blocks.push(current);
      } else if (current) {
        current.lines.push(line);
      }
    };
    lines.forEach(line => {
      const parts = P.splitInlineQuestion(line.text, lastQid);
      if (parts && parts.length > 1) {
        parts.forEach((p, i) => pushLine(Object.assign({}, line, { text: p }), i > 0));
      } else {
        pushLine(line, false);
      }
    });
    return blocks;
  };

  function normalizeLabel(ch) {
    let code = ch.charCodeAt(0);
    if (code >= 0xFF21 && code <= 0xFF3A) return String.fromCharCode(code - 0xFEE0);
    return ch.toUpperCase();
  }

  /* 分离「可能的字母答案」与原始文字；是否算字母答案由调用方结合选项数量决定 */
  P.splitAnswerRaw = function (raw) {
    let text = P.cleanText(raw).replace(/^[:：\s]+/, '');
    // 去掉「原书 P25」「第 25 页」这类出处信息，避免混进答案
    text = text.replace(/\s*原书\s*[Pp]?\s*\d+[\s\S]*$/, '')
      .replace(/\s*第\s*\d+\s*页[\s\S]*$/, '')
      .trim();
    if (!text) return { letters: '', text: '' };
    // 取开头的字母串作为候选（允许 A、A、B、ABD 等写法），后面跟着的说明文字不影响判断
    const token = (text.match(/^[A-Za-zＡ-Ｚ][A-Za-zＡ-Ｚ、,，/／\s]*/) || [''])[0].trim();
    const compact = token.replace(/[\s、,，/／]/g, '').toUpperCase();
    const letters = (/^[A-Z]+$/.test(compact) && compact.length <= 8) ? compact : '';
    return { letters, text: text.length > 120 ? text.slice(0, 120) : text };
  };

  /* 从同一行里剔除紧跟答案之后的「解析：…」，避免把解析正文当成答案 */
  function trimAnswerCapture(raw) {
    return String(raw || '')
      .replace(/[\s,，;；]*(?:答案解析|解析|分析|详解)\s*[:：][\s\S]*$/, '')
      .replace(/[\s,，;；、]+$/, '')
      .trim();
  }

  P.extractRemark = function (title) {
    let text = String(title || '');
    const remarks = [];
    text = text.replace(/[（(]\s*([^（）()]{0,20}?考点[^（）()]{0,20}?)\s*[）)]/g, (m, inner) => {
      remarks.push(P.cleanText(inner));
      return ' ';
    });
    text = P.cleanText(text);
    return { title: text, remark: remarks.join('；') };
  };

  /* 从选项区文本中按 A→B→C 递增顺序解析选项，支持一行多个选项 */
  P.parseOptionsText = function (region) {
    const text = String(region || '');
    const re = /([A-ZＡ-Ｚ])\s*[.．、)）:：]\s*/g;
    let m;
    let expected = 'A';
    let lastEnd = null;
    let firstStart = -1;
    const options = [];
    const labels = [];
    while ((m = re.exec(text))) {
      const label = normalizeLabel(m[1]);
      if (label !== expected) continue;
      if (m.index > 0 && /[A-Za-z0-9]/.test(text[m.index - 1])) continue;
      if (firstStart < 0) firstStart = m.index;
      if (lastEnd !== null) {
        const content = P.cleanText(text.slice(lastEnd, m.index));
        options.push(content);
        labels.push(String.fromCharCode(expected.charCodeAt(0) - 1));
      }
      lastEnd = re.lastIndex;
      expected = String.fromCharCode(expected.charCodeAt(0) + 1);
      if (expected > 'Z') break;
    }
    if (lastEnd !== null) {
      options.push(P.cleanText(text.slice(lastEnd)));
      labels.push(expected === 'A' ? 'A' : String.fromCharCode(expected.charCodeAt(0) - 1));
    }
    return { firstStart, options, labels };
  };

  P.parseBlock = function (block, index) {
    const lines = block.lines;
    const firstText = lines[0].text;
    const qidMatch = firstText.match(RE_QNUM);
    const qid = qidMatch ? qidMatch[1] : String(index + 1);
    let body = P.smartJoin('', firstText.slice(qidMatch ? qidMatch[0].length : 0)).trim();
    const restLines = lines.slice(1).map(l => l.text).join('\n');
    if (restLines) body = body ? body + '\n' + restLines : restLines;

    const ansMatch = body.search(RE_ANSWER);
    const anaMatch = body.search(RE_ANALYSIS);
    let headEnd = body.length;
    if (ansMatch >= 0) headEnd = Math.min(headEnd, ansMatch);
    if (anaMatch >= 0) headEnd = Math.min(headEnd, anaMatch);
    const head = body.slice(0, headEnd).trim();

    let rawAnswerLetters = '';
    let rawAnswerText = '';
    let analysis = '';
    const takeAnswer = frag => {
      const s = P.splitAnswerRaw(trimAnswerCapture(frag));
      if (s.letters && !rawAnswerLetters) rawAnswerLetters = s.letters;
      if (s.text && !rawAnswerText) rawAnswerText = s.text;
    };
    if (ansMatch >= 0) {
      let tail = body.slice(ansMatch);
      const withinAnalysis = tail.search(RE_ANALYSIS);
      const answerPart = withinAnalysis >= 0 ? tail.slice(0, withinAnalysis) : tail;
      // 去掉【答案】标记及「答案是/答案为/是/为/正确」等填充词后，暂存候选答案
      const frag = answerPart.replace(RE_ANSWER, '')
        .replace(/^\s*[:：]?\s*(?:答\s*案\s*(?:是|为)|正确|是|为)\s*[:：]?\s*/, '');
      takeAnswer(frag);
      if (withinAnalysis >= 0) {
        tail = tail.slice(withinAnalysis);
        analysis = P.cleanText(tail.replace(RE_ANALYSIS, ''));
      }
    } else if (anaMatch >= 0) {
      analysis = P.cleanText(body.slice(anaMatch).replace(RE_ANALYSIS, ''));
    }

    if (!rawAnswerLetters && !rawAnswerText) {
      const alt = body.match(/(?:参考|正确)?答案\s*[:：]\s*([^\n【。；]{1,120})/);
      if (alt) takeAnswer(alt[1]);
    }
    if (!rawAnswerLetters && !rawAnswerText) {
      // 宽松兜底：答案 是/为 D（无括号无冒号）
      const lenient = body.match(/(?:参考|正确)?答\s*案\s*(?:是|为)\s*[:：]?\s*([^\n【。；]{1,120})/);
      if (lenient) takeAnswer(lenient[1]);
    }
    if (!analysis) {
      const alt = body.match(/(?:答案解析|解析|分析|详解)\s*[:：]\s*([\s\S]+)/);
      if (alt) analysis = P.cleanText(alt[1].replace(RE_ANSWER, ''));
    }

    let title = '';
    let options = [];
    let optionStart = -1;
    const opt = P.parseOptionsText(head);
    if (opt.firstStart >= 0 && opt.options.length) {
      optionStart = opt.firstStart;
      options = opt.options;
      title = head.slice(0, optionStart);
    } else {
      title = head;
    }

    // 若 A 锚点误落在题干示例中，而后面存在更完整的 A→B 序列，选择最后一个 A 起始
    if (options.length === 1 && optionStart > -1) {
      const later = head.slice(optionStart + 2);
      const second = P.parseOptionsText(later);
      if (second.firstStart >= 0 && second.options.length >= 2) {
        options = second.options;
        title = head.slice(0, optionStart + 2 + second.firstStart);
      }
    }

    // 无字母锚点（或仅识别出单个超长选项）时：自动按行 / 枚举分隔符拆分选项并依序赋 A、B、C…
    // 若已解析出文字答案，说明这是填空题，不能把折行的题干拆成选项
    if (options.length < 2 && !rawAnswerText) {
      let maxLabel = 0;
      if (rawAnswerLetters) {
        rawAnswerLetters.split('').forEach(ch => { maxLabel = Math.max(maxLabel, ch.charCodeAt(0) - 64); });
      }
      const cutIdx = lines.findIndex((l, i) =>
        i > 0 && (RE_ANSWER.test(l.text) || RE_ANALYSIS.test(l.text)));
      const region = (cutIdx === -1 ? lines.slice(1) : lines.slice(1, cutIdx))
        .filter(l => !/^(?:(?:参考|正确)?答\s*案|解\s*析)\s*[:：]/.test(P.cleanText(l.text)));
      const regionLines = region
        .map(l => P.cleanText(l.text)).filter(Boolean);
      const byLine = regionLines.map(s => s.trim()).filter(Boolean);
      const flat = P.cleanText(regionLines.join(' ')).split(/[、；;，,]\s*/)
        .map(s => s.trim()).filter(Boolean);
      let picked = null;
      if (maxLabel >= 2) {
        // 有答案线索：优先按顿号等拆分一行多项，其次一行一项
        if (flat.length >= maxLabel && flat.length >= byLine.length && flat.length <= 26) picked = flat;
        else if (byLine.length >= maxLabel && byLine.length <= 12) picked = byLine;
      } else if (byLine.length >= 2 && byLine.length <= 12 &&
                 byLine.every(s => s.length <= 24 && !/[。？！?]$/.test(s) &&
                   !/_{2,}|＿{2,}|\.{3,}|[（(]\s{0,4}[)）]/.test(s))) {
        // 无答案线索：仅当每行都是不结尾、不含填空线的短语时才按行拆分，避免误拆折行题干
        picked = byLine;
      }
      if (picked && picked.length >= 2 && picked.length > options.length) {
        const stripped = picked.map(s => s.replace(/^[A-ZＡ-Ｚ]\s*[.．、)）:：]\s*/, '').trim()).filter(Boolean);
        if (stripped.length >= 2) {
          options = stripped.slice(0, 26);
          if (optionStart < 0) {
            // 主解析没找到任何 A 锚点：题干取首行，避免把选项整段并入题干
            title = P.cleanText(firstText.replace(qidMatch ? qidMatch[0] : '', ''));
          }
        }
      }
    }

    // 题干内跨行处按中文习惯拼接（不插入多余空格），再做考点提取
    title = String(title || '').split('\n').reduce((a, b) => P.smartJoin(a, b), '').trim();
    const cleaned = P.extractRemark(title);
    title = cleaned.title;
    const remark = cleaned.remark;

    if (!analysis && RE_ANALYSIS.test(body)) {
      analysis = P.cleanText(body.replace(/[\s\S]*?[【\[［]\s*(?:答案解析|解析|分析|详解)\s*[】\]］]/, ''));
    }

    const optionsClean = options.map(o => P.cleanText(o)).filter(o => o !== '');
    // 填空题兜底：正文没给出答案时，从解析开头提取「答案：xxx」「答：xxx」
    if (!rawAnswerLetters && !rawAnswerText && optionsClean.length === 0 && analysis) {
      const m = analysis.match(/^\s*(?:正确|参考|标准)?\s*答\s*案?\s*[:：]\s*([^\n。；]{1,80})/)
        || analysis.match(/^\s*答\s*[:：]\s*([^\n。；]{1,80})/);
      if (m) takeAnswer(m[1]);
    }
    // 答案类型按实际选项数量判定：有选项就以选项数为上限，不再写死 A–D
    let answerNorm = '';
    let answerTextFinal = '';
    if (rawAnswerLetters) {
      const need = rawAnswerLetters.split('').reduce((m, c) => Math.max(m, c.charCodeAt(0)), 64) - 64;
      // 填空题没有可校验的选项，保守限制在 8 个字母以内，避免把 ROUTER 这类词拆成字母答案
      const limit = optionsClean.length > 0 ? optionsClean.length : 8;
      if (need <= limit) answerNorm = U.normalizeAnswer(rawAnswerLetters);
    }
    if (!answerNorm) answerTextFinal = P.cleanText(rawAnswerText || rawAnswerLetters);
    // 无选项的题目：只要有答案/填空线，或题干不像选择题，就按填空题处理
    const hasAnyAnswer = !!answerNorm || !!answerTextFinal;
    const blankHint = /_{2,}|＿{2,}|\.{3,}|·{3,}|…{2,}|【\s*】|[（(]\s{0,4}[)）]/.test(title);
    const choiceLike = /(以下|下列|哪(?:一|个|些|项)|属于|不属于|正确的是|错误的是|包括)/.test(title);
    const isFill = optionsClean.length === 0 && (hasAnyAnswer || blankHint || !choiceLike);
    const issueCodes = [];
    if (!title) issueCodes.push('emptyTitle');
    if (optionsClean.length === 0 && !isFill) issueCodes.push('noOptions');
    if (!answerNorm && !answerTextFinal) issueCodes.push('missingAnswer');
    // 填空题的文字答案属于正常情况，只有选择题出现文字答案才需要提示
    if (!answerNorm && answerTextFinal && optionsClean.length > 0) issueCodes.push('textAnswer');
    if (!analysis) issueCodes.push('missingAnalysis');
    if (block._inlineSplit) issueCodes.push('inlineSplit');
    if (answerNorm && optionsClean.length > 0) {
      const bad = answerNorm.split('').some(ch => ch.charCodeAt(0) - 65 >= optionsClean.length);
      if (bad) issueCodes.push('answerOutOfRange');
    }
    const needImgText = /(如图|下图|上图|示意图|拓扑|配置图|截图|照片|图片)/.test(title);

    const q = {
      qid,
      title,
      remark,
      options: optionsClean,
      answer: answerNorm,
      answerText: answerTextFinal,
      analysis,
      needImg: needImgText,
      imgList: [],
      imgIdList: [],
      type: isFill ? 'fill' : U.questionType({ title, remark, answer: answerNorm }),
      _bboxes: P.groupBBoxes(lines),
      _order: block.startOrder,
      _inlineSplit: !!block._inlineSplit,
      _issues: issueCodes
    };
    return q;
  };

  P.ISSUE_LABELS = {
    emptyTitle: '空题目',
    noOptions: '识别失败：无选项',
    missingAnswer: '缺失答案',
    textAnswer: '答案为文字形式',
    inlineSplit: '题号粘连已拆分',
    missingAnalysis: '缺失解析',
    answerOutOfRange: '答案超出选项范围',
    duplicateQid: '重复题号',
    pendingImg: '待配图',
    pendingImageBind: '配图待人工确认'
  };

  P.parseDocument = function (rawLines, opts) {
    const options = opts || {};
    const lines = P.mergeLines(rawLines);
    const blocks = P.splitBlocks(lines);
    const questions = blocks.map((b, i) => P.parseBlock(b, i));

    const qidCount = new Map();
    questions.forEach(q => {
      const n = qidCount.get(q.qid) || 0;
      qidCount.set(q.qid, n + 1);
      if (n > 0) {
        q._issues = q._issues.indexOf('duplicateQid') === -1 ? q._issues.concat('duplicateQid') : q._issues;
      }
    });

    if (options.detectGarbled !== false) {
      const allText = lines.map(l => l.text).join(' ');
      P.garbled = P.detectGarbled(allText);
    }

    return { questions, lines, blocks };
  };

  P.detectGarbled = function (text) {
    const str = String(text || '');
    if (!str) return { count: 0, ratio: 0, warn: false };
    const bad = (str.match(/\uFFFD|□/g) || []).length;
    const ratio = bad / Math.max(1, str.length);
    return { count: bad, ratio, warn: bad >= 10 || (bad > 0 && ratio > 0.004) };
  };

  P.validateQuestions = function (questions) {
    const qidMap = new Map();
    questions.forEach(q => {
      const kept = (q._issues || []).filter(i => i === 'pendingImageBind' || i === 'duplicateQid' || i === 'inlineSplit');
      q._issues = kept;
      // 题型按当前内容重算：补了选项就回到选择题，删空选项则回到填空
      const hasOptions = !!(q.options && q.options.length);
      if (hasOptions) {
        q.type = U.questionType({ title: q.title, remark: q.remark, answer: q.answer });
      } else {
        const letterAnswer = U.normalizeAnswer(q.answer);
        const ansText = U.answerText(q);
        const blankHint = /_{2,}|＿{2,}|\.{3,}|·{3,}|…{2,}|【\s*】|[（(]\s{0,4}[)）]/.test(q.title || '');
        const choiceLike = /(以下|下列|哪(?:一|个|些|项)|属于|不属于|正确的是|错误的是|包括)/.test(q.title || '');
        q.type = (letterAnswer || ansText || blankHint || !choiceLike) ? 'fill' : 'single';
      }
      if (!q.title) q._issues.push('emptyTitle');
      if (!hasOptions && q.type !== 'fill') q._issues.push('noOptions');
      const answerLetters = U.normalizeAnswer(q.answer);
      if (!answerLetters && !U.answerText(q)) q._issues.push('missingAnswer');
      if (!answerLetters && U.answerText(q) && hasOptions) q._issues.push('textAnswer');
      // 双保险：填空题的文字答案永远不算异常
      if (q.type === 'fill') q._issues = q._issues.filter(i => i !== 'textAnswer');
      if (!q.analysis) q._issues.push('missingAnalysis');
      if (answerLetters && hasOptions && answerLetters.split('').some(ch => ch.charCodeAt(0) - 65 >= q.options.length)) q._issues.push('answerOutOfRange');
      if (q.needImg && !(q.imgList && q.imgList.length) && !(q.imgIdList && q.imgIdList.length)) q._issues.push('pendingImg');
      qidMap.set(q.qid, (qidMap.get(q.qid) || 0) + 1);
    });
    qidMap.forEach((count, qid) => {
      if (count > 1) {
        questions.filter(q => q.qid === qid).forEach(q => {
          if (q._issues.indexOf('duplicateQid') === -1) q._issues.push('duplicateQid');
        });
      }
    });
    questions.forEach(q => { q._issues = Array.from(new Set(q._issues)); });
    return questions;
  };

  P.summarize = function (questions) {
    const abnormal = questions.filter(q => (q._issues || []).length > 0);
    const dup = questions.filter(q => (q._issues || []).indexOf('duplicateQid') >= 0).map(q => q.qid);
    return {
      total: questions.length,
      abnormalCount: abnormal.length,
      duplicateQids: Array.from(new Set(dup)),
      missingAnswer: questions.filter(q => (q._issues || []).indexOf('missingAnswer') >= 0).length,
      textAnswer: questions.filter(q => (q._issues || []).indexOf('textAnswer') >= 0).length,
      fill: questions.filter(q => q.type === 'fill').length,
      inlineSplit: questions.filter(q => (q._issues || []).indexOf('inlineSplit') >= 0).length,
      missingAnalysis: questions.filter(q => (q._issues || []).indexOf('missingAnalysis') >= 0).length,
      noOptions: questions.filter(q => (q._issues || []).indexOf('noOptions') >= 0).length,
      pendingImg: questions.filter(q => q.needImg && !(q.imgList && q.imgList.length)).length
    };
  };

  P.intersectArea = function (a, b) {
    if (!a || !b) return 0;
    const x = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
    const y = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    return x * y;
  };

  P.bindImages = function (questions, regions) {
    if (!regions || !regions.length) return;
    const pending = [];
    regions.forEach(region => {
      let best = null;
      let bestArea = 0;
      questions.forEach(q => {
        (q._bboxes || []).forEach(bb => {
          if (bb.page !== region.page) return;
          const area = P.intersectArea(bb.bbox, region.bbox);
          if (area > bestArea) { bestArea = area; best = q; }
        });
      });
      if (best) {
        P.attachImage(best, region, false);
      } else {
        pending.push(region);
      }
    });
    // 坐标不相交：按同页最近题目兜底，仍无法判断则待人工
    pending.forEach(region => {
      let best = null;
      let bestDist = Infinity;
      questions.forEach(q => {
        (q._bboxes || []).forEach(bb => {
          if (bb.page !== region.page) return;
          const d = P.bboxDistance(bb.bbox, region.bbox);
          if (d < bestDist) { bestDist = d; best = q; }
        });
      });
      if (best && bestDist <= 160) {
        P.attachImage(best, region, true);
      } else {
        region._unbound = true;
      }
    });
  };

  P.attachImage = function (q, region, pending) {
    if (!q.imgList) q.imgList = [];
    if (!q.imgMeta) q.imgMeta = [];
    if (!region.dataUrl) return;
    q.imgList.push(region.dataUrl);
    q.imgMeta.push({ page: region.page, bbox: region.bbox, source: region.source || 'bitmap', pending: !!pending });
    if (pending && q._issues && q._issues.indexOf('pendingImageBind') === -1) q._issues.push('pendingImageBind');
  };

  P.bboxDistance = function (a, b) {
    if (!a || !b) return Infinity;
    const cx1 = (a[0] + a[2]) / 2, cy1 = (a[1] + a[3]) / 2;
    const cx2 = (b[0] + b[2]) / 2, cy2 = (b[1] + b[3]) / 2;
    return Math.hypot(cx1 - cx2, cy1 - cy2);
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})();
