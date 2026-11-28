/* 通用工具与 UI 基础组件 */
(function () {
  'use strict';
  const QZ = window.QZ = window.QZ || {};
  const U = QZ.util = {};

  U.uid = function (prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    const stamp = Date.now().toString(36);
    return (prefix || 'id') + '-' + stamp + '-' + rand;
  };

  U.now = function (date) {
    const d = date ? new Date(date) : new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };

  U.dateStamp = function () {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
  };

  U.shortTime = function (str) {
    if (!str) return '';
    return String(str).replace(/^\d{4}-/, '');
  };

  U.escape = function (str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  };

  U.fmtSize = function (bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  };

  U.sanitizeFileName = function (name) {
    return String(name || 'quiz').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
  };

  U.letters = function (n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(String.fromCharCode(65 + i));
    return out;
  };

  U.normalizeAnswer = function (value) {
    if (Array.isArray(value)) value = value.join('');
    if (value == null) return '';
    const matches = String(value).toUpperCase().match(/[A-Z]/g);
    if (!matches) return '';
    const out = [];
    matches.forEach(ch => { if (out.indexOf(ch) === -1) out.push(ch); });
    out.sort();
    return out.join('');
  };

  U.answerArray = function (value) {
    const norm = U.normalizeAnswer(value);
    return norm ? norm.split('') : [];
  };

  U.isCorrect = function (question, answerValue) {
    const correct = U.normalizeAnswer(question.answer);
    const given = U.normalizeAnswer(answerValue);
    return correct !== '' && given === correct;
  };

  /* 文字形式的参考答案（填空、简答等非选项答案） */
  U.answerText = function (q) {
    if (!q) return '';
    return String(q.answerText || '').trim();
  };

  U.hasAnswer = function (q) {
    return !!U.normalizeAnswer(q && q.answer);
  };

  /* 是否具备自动判分条件：有字母答案且不是填空/主观题 */
  U.isJudgeable = function (q) {
    if (!q) return false;
    if (U.questionType(q) === 'fill') return false;
    return U.hasAnswer(q);
  };

  U.questionType = function (q) {
    if (q.type === 'multi' || q.type === 'single' || q.type === 'fill') return q.type;
    const ans = U.normalizeAnswer(q.answer);
    if (ans.length > 1) return 'multi';
    const text = (q.title || '') + (q.remark || '');
    if (/多选|多项|不定项/.test(text)) return 'multi';
    return 'single';
  };

  U.typeLabel = function (q) {
    const t = U.questionType(q);
    if (t === 'multi') return '多选';
    if (t === 'fill') return '填空';
    return '单选';
  };

  U.shuffle = function (arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  };

  U.buildOptionOrder = function (count, doShuffle) {
    const base = Array.from({ length: count }, (_, i) => i);
    return doShuffle ? U.shuffle(base) : base;
  };

  U.debounce = function (fn, wait) {
    let timer = null;
    return function (...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  };

  U.emptyQuestion = function () {
    return { qid: '', title: '', remark: '', options: [], answer: '', analysis: '', needImg: false, imgList: [], imgIdList: [], type: 'single' };
  };

  U.pickFile = function (accept) {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept || '';
      input.onchange = () => {
        resolve(input.files && input.files[0] ? input.files[0] : null);
      };
      input.click();
    });
  };

  U.readText = function (file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file, 'utf-8');
    });
  };

  U.readArrayBuffer = function (file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  };

  U.readDataURL = function (file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  };

  /* 复制文本到剪贴板；file:// 下 clipboard API 不可用时回退到 execCommand */
  U.copyText = function (text) {
    const value = String(text == null ? '' : text);
    function fallback() {
      try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return !!ok;
      } catch (e) {
        return false;
      }
    }
    return new Promise(resolve => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(() => resolve(true)).catch(() => resolve(fallback()));
        return;
      }
      resolve(fallback());
    });
  };

  U.downloadJSON = function (obj, filename) {
    const text = JSON.stringify(obj, null, 2);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.json') ? filename : filename + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1200);
  };

  // ---------- toast ----------
  U.toast = function (message, type, duration) {
    const root = document.getElementById('toastRoot');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .2s, transform .2s';
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 250);
    }, duration || 2600);
  };

  // ---------- modal ----------
  U.modal = function (opts) {
    const root = document.getElementById('modalRoot');
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    const card = document.createElement('div');
    card.className = 'modal-card' + (opts.wide ? ' wide' : '') + (opts.className ? ' ' + opts.className : '');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('h3');
    title.textContent = opts.title || '';
    head.appendChild(title);
    if (opts.closable !== false) {
      const closeBtn = document.createElement('button');
      closeBtn.className = 'modal-close';
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', '关闭');
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', () => close(null));
      head.appendChild(closeBtn);
    }
    card.appendChild(head);

    const body = document.createElement('div');
    body.className = 'modal-body';
    if (typeof opts.body === 'string') body.innerHTML = opts.body;
    else if (opts.body) body.appendChild(opts.body);
    card.appendChild(body);

    const foot = document.createElement('div');
    foot.className = 'modal-foot' + (opts.danger ? ' danger' : '');
    const buttons = opts.buttons || [];
    card.appendChild(foot);

    let closed = false;
    function close(value) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      if (opts.onClose) opts.onClose(value);
      resolve(value);
    }
    function onKey(e) {
      if (e.key === 'Escape' && opts.closable !== false) close(null);
    }

    buttons.forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn ' + (b.variant || 'btn-ghost');
      btn.textContent = b.label;
      btn.addEventListener('click', async () => {
        if (b.onClick) {
          const result = b.onClick();
          if (result === false) return;
          if (result && typeof result.then === 'function') {
            btn.disabled = true;
            const r = await result;
            btn.disabled = false;
            if (r === false) return;
          }
        }
        close(b.value === undefined ? true : b.value);
      });
      foot.appendChild(btn);
    });

    overlay.appendChild(card);
    overlay.addEventListener('mousedown', e => {
      if (e.target === overlay && opts.closable !== false) close(null);
    });
    root.appendChild(overlay);
    document.addEventListener('keydown', onKey);

    let resolve;
    const promise = new Promise(r => { resolve = r; });
    promise.close = close;
    return promise;
  };

  U.confirm = function (opts) {
    return U.modal({
      title: opts.title || '请确认',
      body: `<p>${U.escape(opts.message || '')}</p>${opts.note ? `<p class="modal-note">${opts.note}</p>` : ''}`,
      danger: opts.danger,
      buttons: [
        { label: opts.cancelText || '取消', variant: 'btn-ghost', value: false },
        { label: opts.confirmText || '确认', variant: opts.danger ? 'btn-danger' : 'btn-primary', value: true }
      ]
    }).then(v => v === true);
  };

  U.alert = function (title, message) {
    return U.modal({
      title: title,
      body: `<p>${U.escape(message || '')}</p>`,
      buttons: [{ label: '知道了', variant: 'btn-primary', value: true }]
    });
  };

  U.imageViewer = function (src) {
    return U.modal({
      title: '配图预览',
      className: 'image-viewer',
      wide: true,
      body: `<img src="${src}" alt="配图">`,
      buttons: [{ label: '关闭', variant: 'btn-ghost', value: true }]
    });
  };

  U.qidKey = function (paperId, qid) {
    return String(paperId) + '::' + String(qid);
  };

  // 加密 PDF 密码输入框；返回 Promise<string|null>，取消或关闭返回 null
  U.passwordPrompt = function (opts) {
    const title = opts.title || '输入 PDF 打开密码';
    const hint = opts.retry ? '上次输入的密码不正确，请重新输入。' : (opts.message || '该文件已加密，请输入打开密码以继续解析。');
    return new Promise(finalResolve => {
      let entered = null;
      const body = document.createElement('div');
      body.className = 'password-prompt-body';
      body.innerHTML = `<p>${U.escape(hint)}</p><input type="password" autocomplete="off" placeholder="请输入打开密码" aria-label="PDF 打开密码">`;
      const input = body.querySelector('input');
      const p = U.modal({
        title,
        body,
        closable: false,
        className: 'password-prompt',
        buttons: [
          { label: '取消', variant: 'btn-ghost', value: null },
          {
            label: '解锁并解析', variant: 'btn-primary', value: 'ok',
            onClick: () => {
              entered = input.value;
              if (!entered) { input.focus(); return false; }
              return true;
            }
          }
        ]
      });
      p.then(btnValue => finalResolve(btnValue === 'ok' ? entered : null));
      setTimeout(() => input.focus(), 80);
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          entered = input.value;
          if (!entered) return;
          p.close('ok');
        }
      });
    });
  };

  U.estimateImageBytes = function (dataUrl) {
    const i = String(dataUrl || '').indexOf(',');
    return i === -1 ? 0 : Math.floor((dataUrl.length - i - 1) * 0.75);
  };
})();
