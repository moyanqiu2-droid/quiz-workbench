/* 富文本渲染：LaTeX 公式（KaTeX）转义安全输出 */
(function () {
  'use strict';
  const QZ = window.QZ;
  const U = QZ.util;
  const FMT = QZ.fmt = {};

  const cache = new Map();
  const MAX_CACHE = 300;

  // $$...$$ / \[...\] / \(...\) / $...$（$ 后不能是空白，闭合 $ 前不能是空白，避免把「$5 和 $10」误判为公式）
  const SPLIT = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?!\s)(?:[^$\\]|\\.)*?[^\s$]\$)/g;

  function isMathToken(p) {
    return /^\$\$[\s\S]+\$\$$/.test(p) ||
      /^\\\[[\s\S]+\\\]$/.test(p) ||
      /^\\\([\s\S]+\\\)$/.test(p) ||
      /^\$[\s\S]+\$$/.test(p);
  }

  function renderMath(token) {
    if (!window.katex) return U.escape(token);
    let expr = token;
    let display = false;
    if (token.slice(0, 2) === '$$') { expr = token.slice(2, -2); display = true; }
    else if (token.slice(0, 2) === '\\[') { expr = token.slice(2, -2); display = true; }
    else if (token.slice(0, 2) === '\\(') { expr = token.slice(2, -2); }
    else { expr = token.slice(1, -1); }
    try {
      return window.katex.renderToString(expr, {
        displayMode: display,
        throwOnError: false,
        trust: false,
        strict: 'ignore'
      });
    } catch (e) {
      return U.escape(token);
    }
  }

  /* 将纯文本渲染为安全 HTML，其中 $...$ 等片段交给 KaTeX */
  FMT.render = function (text) {
    const src = String(text == null ? '' : text);
    if (!src) return '';
    if (src.indexOf('$') === -1 && src.indexOf('\\(') === -1 && src.indexOf('\\[') === -1) {
      return U.escape(src);
    }
    if (cache.has(src)) return cache.get(src);
    const html = src.split(SPLIT).map(p => {
      if (!p) return '';
      return isMathToken(p) ? renderMath(p) : U.escape(p);
    }).join('');
    if (cache.size >= MAX_CACHE) cache.clear();
    cache.set(src, html);
    return html;
  };

  FMT.hasMath = function (text) {
    const src = String(text == null ? '' : text);
    if (!src) return false;
    SPLIT.lastIndex = 0;
    return SPLIT.test(src);
  };
})();
