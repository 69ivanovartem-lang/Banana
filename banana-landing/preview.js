/* ============================================================
   BANANA — предпросмотр файлов без скачивания (preview.js)
   Подключается в index.html ПЕРЕД основным inline-скриптом.
   Использует существующую модалку #pvOverlay / #pvTitle / #pvBody.

   Принимает файл как { name, size, blob } (IndexedDB) или
   { name, size, data } (data-URL, старый формат).

   Что умеет:
   - картинки, видео, аудио (через blob-URL)
   - PDF (встроенный просмотрщик браузера)
   - текст/код: авто-кодировка UTF-8 / UTF-16 / Windows-1251,
     JSON красиво форматируется
   - Word .docx/.docm  → docx-preview (+JSZip)
   - Excel .xlsx/.xls/.xlsm/.xlsb/.ods/.csv/.tsv → SheetJS,
     вкладки листов, таблица как в Excel
   - PowerPoint .pptx/.pptm/.ppsx → pptx-preview (слайды)
   - Markdown .md → marked + DOMPurify (с переключателем «Код»)
   - HTML .html/.htm → песочница iframe (скрипты запрещены)
   - RTF → текстовое превью (без форматирования)
   - ZIP/JAR → список содержимого архива
   Старые бинарные .doc/.ppt браузер открыть не может —
   показываем понятное сообщение и кнопку скачивания.
   ============================================================ */
(function () {
  'use strict';

  var overlay = document.getElementById('pvOverlay');
  var titleEl = document.getElementById('pvTitle');
  var bodyEl = document.getElementById('pvBody');

  var session = 0;          // защита от «догоняющих» асинхронных рендеров
  var objectUrls = [];      // blob-URL, которые надо освободить при закрытии

  /* ---------------- Определение типа ---------------- */
  var IMG_EXT = ['jpg', 'jpeg', 'jfif', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico'];
  var VID_EXT = ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'ogv', '3gp'];
  var AUD_EXT = ['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'weba'];
  var TXT_EXT = ['txt', 'text', 'log', 'json', 'yml', 'yaml', 'xml', 'ini', 'cfg', 'conf', 'env',
    'srt', 'vtt', 'sql', 'go', 'py', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'c', 'h', 'cpp', 'hpp',
    'cc', 'cs', 'java', 'kt', 'kts', 'swift', 'rs', 'php', 'rb', 'sh', 'bash', 'bat', 'ps1', 'css',
    'scss', 'less', 'toml', 'properties', 'gradle', 'vue', 'svelte', 'lua', 'pl', 'r', 'dart', 'hs'];
  var SHEET_EXT = ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv'];
  var DOCX_EXT = ['docx', 'docm', 'dotx'];
  var PPTX_EXT = ['pptx', 'pptm', 'ppsx', 'potx'];
  var HTML_EXT = ['html', 'htm'];
  var MD_EXT = ['md', 'markdown', 'mdown'];
  var ZIP_EXT = ['zip', 'jar'];

  var MIME_BY_EXT = {
    pdf: 'application/pdf', svg: 'image/svg+xml', html: 'text/html', htm: 'text/html',
    md: 'text/markdown', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac',
    m4a: 'audio/mp4', aac: 'audio/aac', opus: 'audio/ogg',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
    txt: 'text/plain', zip: 'application/zip'
  };

  function extOf(name) {
    var i = String(name).lastIndexOf('.');
    return i >= 0 ? String(name).slice(i + 1).toLowerCase() : '';
  }
  function mimeOf(dataUrl) {
    var c = (dataUrl || '').indexOf(',');
    return c > 5 ? dataUrl.slice(5, c).split(';')[0].toLowerCase() : '';
  }

  // src — data-URL или обычный MIME (из Blob / метаданных)
  function kind(name, src) {
    var ext = extOf(name), mime = '';
    if (typeof src === 'string' && src) {
      mime = src.slice(0, 5) === 'data:' ? mimeOf(src) : src.toLowerCase();
    }
    if (DOCX_EXT.indexOf(ext) >= 0) return 'docx';
    if (PPTX_EXT.indexOf(ext) >= 0) return 'pptx';
    if (SHEET_EXT.indexOf(ext) >= 0) return 'sheet';
    if (ext === 'rtf' || mime === 'application/rtf' || mime === 'text/rtf') return 'rtf';
    if (ext === 'doc' || ext === 'dot') return 'doc';
    if (ext === 'ppt' || ext === 'pps' || ext === 'pot') return 'ppt';
    if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
    if (HTML_EXT.indexOf(ext) >= 0) return 'html';
    if (MD_EXT.indexOf(ext) >= 0) return 'md';
    if (ZIP_EXT.indexOf(ext) >= 0) return 'zip';
    if (TXT_EXT.indexOf(ext) >= 0) return 'text'; // раньше MIME: .ts браузер зовёт video/mp2t
    if (IMG_EXT.indexOf(ext) >= 0 || /^image\//.test(mime)) return 'image';
    if (VID_EXT.indexOf(ext) >= 0 || /^video\//.test(mime)) return 'video';
    if (AUD_EXT.indexOf(ext) >= 0 || /^audio\//.test(mime)) return 'audio';
    if (/^text\//.test(mime) || mime === 'application/json' || mime === 'application/xml') return 'text';
    return 'other';
  }

  /* ---------------- Чтение файла ---------------- */
  function parseDataUrl(url) {
    var comma = url.indexOf(',');
    var meta = url.slice(5, comma);
    var isB64 = /;base64/i.test(meta);
    var mime = (meta.split(';')[0] || 'application/octet-stream').toLowerCase();
    var payload = url.slice(comma + 1);
    var bin = isB64 ? atob(payload) : decodeURIComponent(payload);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: mime, bytes: bytes };
  }

  function readItem(item) {
    if (item.blob) {
      return item.blob.arrayBuffer().then(function (buf) {
        return { mime: (item.blob.type || '').toLowerCase(), bytes: new Uint8Array(buf) };
      });
    }
    if (item.data) return Promise.resolve(parseDataUrl(item.data));
    return Promise.reject(new Error('no data'));
  }

  function makeUrl(bytes, mime) {
    var u = URL.createObjectURL(new Blob([bytes], { type: mime }));
    objectUrls.push(u);
    return u;
  }
  // ссылка для «Скачать»: data-URL как есть, Blob → временный object-URL
  function itemHref(item) {
    if (item.data) return item.data;
    if (item.blob) {
      var u = URL.createObjectURL(item.blob);
      objectUrls.push(u);
      return u;
    }
    return '';
  }

  // UTF-8 (строго) → при ошибке Windows-1251 (русские txt из Блокнота)
  function decodeText(bytes) {
    if (bytes.length >= 2) {
      if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
      if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
    }
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (e) {
      try { return new TextDecoder('windows-1251').decode(bytes); }
      catch (e2) { return new TextDecoder('utf-8').decode(bytes); }
    }
  }

  function cap(t) {
    return t.length > 500000 ? t.slice(0, 500000) + '\n\n… файл обрезан в превью' : t;
  }
  function formatSize(b) {
    if (!b && b !== 0) return '—';
    var u = ['Байт', 'КБ', 'МБ', 'ГБ', 'ТБ'], i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return (i === 0 ? b : b.toFixed(1).replace('.0', '')) + ' ' + u[i];
  }
  function colName(n) { // 0 → A, 25 → Z, 26 → AA
    var s = ''; n++;
    while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  /* ---------------- DOM-хелперы ---------------- */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function note(msg, item, extra) {
    var n = el('div', 'pv-note');
    n.appendChild(el('div', null, msg));
    if (extra) n.appendChild(el('small', null, extra));
    var href = item && itemHref(item);
    if (href) {
      var a = el('a', 'pv-open', 'Скачать файл ⬇️');
      a.href = href; a.download = item.name;
      n.appendChild(a);
    }
    return n;
  }

  /* ---------------- Ленивая загрузка библиотек (CDN) ----------------
     Чтобы работать офлайн: скачай эти файлы в папку vendor/ рядом с
     index.html и замени url на './vendor/имя-файла'. */
  var LIBS = {
    jszip:  { url: 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
              ok: function () { return window.JSZip; } },
    docx:   { url: 'https://cdn.jsdelivr.net/npm/docx-preview@0.4.1/dist/docx-preview.min.js',
              ok: function () { return window.docx && window.docx.renderAsync; }, deps: ['jszip'] },
    xlsx:   { url: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
              ok: function () { return window.XLSX; } },
    pptx:   { url: 'https://cdn.jsdelivr.net/npm/pptx-preview@1.0.7/dist/pptx-preview.umd.min.js',
              ok: function () { return window.pptxPreview && window.pptxPreview.init; } },
    marked: { url: 'https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js',
              ok: function () { return window.marked; } },
    purify: { url: 'https://cdn.jsdelivr.net/npm/dompurify@3.1.6/dist/purify.min.js',
              ok: function () { return window.DOMPurify; } }
  };
  var libPromises = {};

  function loadLib(key) {
    var L = LIBS[key];
    if (L.ok()) return Promise.resolve();
    if (libPromises[key]) return libPromises[key];
    var p = Promise.all((L.deps || []).map(loadLib)).then(function () {
      return new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        var done = false;
        var timer = setTimeout(function () {
          if (!done) { done = true; reject(new Error('timeout')); }
        }, 20000);
        s.onload = function () {
          if (done) return; done = true; clearTimeout(timer);
          L.ok() ? resolve() : reject(new Error('bad library'));
        };
        s.onerror = function () {
          if (done) return; done = true; clearTimeout(timer); reject(new Error('network'));
        };
        s.src = L.url;
        document.head.appendChild(s);
      });
    });
    libPromises[key] = p;
    p.catch(function () { delete libPromises[key]; }); // неудачу можно повторить
    return p;
  }

  /* ---------------- RTF → простой текст ---------------- */
  function rtfToText(rtf) {
    var SKIP = { fonttbl: 1, colortbl: 1, stylesheet: 1, listtable: 1, listoverridetable: 1,
      info: 1, pict: 1, object: 1, themedata: 1, colorschememapping: 1, datastore: 1,
      generator: 1, xmlnstbl: 1, filetbl: 1, template: 1, header: 1, footer: 1,
      headerl: 1, headerr: 1, footerl: 1, footerr: 1, footnote: 1, fldinst: 1,
      nonshppict: 1, shppict: 1, latentstyles: 1 };
    var out = [], bytes = [];
    var depth = 0, skip = -1, uc = 1, i = 0, n = rtf.length;
    function flush() {
      if (bytes.length) {
        try { out.push(new TextDecoder('windows-1251').decode(new Uint8Array(bytes))); }
        catch (e) { out.push(String.fromCharCode.apply(null, bytes)); }
        bytes = [];
      }
    }
    while (i < n) {
      var c = rtf.charAt(i);
      if (c === '{') { depth++; i++; continue; }
      if (c === '}') { depth--; if (skip >= 0 && depth < skip) skip = -1; i++; continue; }
      if (c === '\\') {
        i++;
        if (i >= n) break;
        var c2 = rtf.charAt(i);
        if (c2 === "'") { // \'hh — байт в cp1251
          var h = parseInt(rtf.substr(i + 1, 2), 16);
          i += 3;
          if (skip < 0 && !isNaN(h)) bytes.push(h);
          continue;
        }
        if (/[a-zA-Z]/.test(c2)) {
          var j = i;
          while (j < n && /[a-zA-Z]/.test(rtf.charAt(j))) j++;
          var word = rtf.slice(i, j);
          var param = null, sign = 1;
          if (rtf.charAt(j) === '-') { sign = -1; j++; }
          var k = j;
          while (k < n && /[0-9]/.test(rtf.charAt(k))) k++;
          if (k > j) param = sign * parseInt(rtf.slice(j, k), 10);
          j = k;
          if (rtf.charAt(j) === ' ') j++;
          i = j;
          if (skip >= 0) continue;
          if (SKIP[word]) { skip = depth; continue; }
          if (word === 'par' || word === 'line' || word === 'sect' || word === 'page') { flush(); out.push('\n'); }
          else if (word === 'tab') { flush(); out.push('\t'); }
          else if (word === 'emdash') { flush(); out.push('—'); }
          else if (word === 'endash') { flush(); out.push('–'); }
          else if (word === 'bullet') { flush(); out.push('• '); }
          else if (word === 'lquote' || word === 'rquote') { flush(); out.push("'"); }
          else if (word === 'ldblquote' || word === 'rdblquote') { flush(); out.push('"'); }
          else if (word === 'uc') { if (param != null) uc = Math.max(0, param); }
          else if (word === 'u' && param != null) {
            flush();
            out.push(String.fromCharCode(param < 0 ? param + 65536 : param));
            var left = uc; // пропускаем fallback-символы после \uN
            while (left > 0 && i < n) {
              var d = rtf.charAt(i);
              if (d === '\\') {
                if (rtf.charAt(i + 1) === "'") { i += 3; left--; }
                else break;
              } else if (d === '{' || d === '}') break;
              else { i++; left--; }
            }
          }
          continue;
        }
        i++; // управляющий символ
        if (skip >= 0) continue;
        if (c2 === '\\' || c2 === '{' || c2 === '}') { flush(); out.push(c2); }
        else if (c2 === '~') { flush(); out.push('\u00A0'); }
        else if (c2 === '_') { flush(); out.push('-'); }
        else if (c2 === '*') { skip = depth; } // \*\destination — пропускаем группу
        continue;
      }
      if (skip < 0 && c !== '\n' && c !== '\r') { flush(); out.push(c); }
      i++;
    }
    flush();
    return out.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ---------------- Открытие файла ---------------- */
  function open(item) {
    session++;
    var my = session;
    objectUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    objectUrls = [];
    bodyEl.innerHTML = '';
    titleEl.textContent = item.name;
    overlay.hidden = false;

    var k = kind(item.name, item.blob ? (item.blob.type || '') : item.data);
    var media = (k === 'image' || k === 'video' || k === 'audio');

    var root = el('div', 'pv-root' + (media ? ' center' : ''));
    bodyEl.appendChild(root);
    bodyEl.classList.toggle('pv-wide', !media);

    function alive() { return my === session; }
    function fail(msg, extra) {
      if (!alive()) return;
      root.innerHTML = '';
      root.appendChild(note(msg, item, extra));
    }
    function loading(text) {
      var l = el('div', 'pv-loading');
      l.appendChild(el('div', 'pv-spin'));
      l.appendChild(el('div', null, text || 'Открываем файл…'));
      root.appendChild(l);
      return l;
    }
    function metaRow() {
      var m = el('div', 'pv-meta');
      m.appendChild(el('span', null, formatSize(item.size)));
      var href = itemHref(item);
      if (href) {
        var a = el('a', null, 'Скачать ⬇️');
        a.href = href; a.download = item.name;
        m.appendChild(a);
      }
      return m;
    }
    function renderText(text, asExt, hint) {
      if (asExt === 'json') { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* не JSON */ } }
      root.appendChild(metaRow());
      if (hint) root.appendChild(el('div', 'pv-hint', hint));
      root.appendChild(el('pre', 'pv-code', cap(text)));
    }

    var l0 = loading('Читаем файл…');
    readItem(item).then(function (parsed) {
      if (!alive()) return;
      l0.remove();
      var ext = extOf(item.name);
      var mime = MIME_BY_EXT[ext] || parsed.mime || 'application/octet-stream';

      try {
        /* ---- Картинки ---- */
        if (k === 'image') {
          var img = el('img', 'pv-media');
          img.alt = item.name;
          img.onerror = function () {
            if (alive()) { root.innerHTML = ''; root.appendChild(note('Браузер не смог показать эту картинку — формат не поддерживается.', item)); }
          };
          img.src = makeUrl(parsed.bytes, mime);
          root.appendChild(img);
        }

        /* ---- Видео / аудио ---- */
        else if (k === 'video' || k === 'audio') {
          var m = el(k === 'video' ? 'video' : 'audio', k === 'video' ? 'pv-media' : 'pv-audio');
          m.controls = true; m.autoplay = true;
          if (k === 'video') m.playsInline = true;
          m.onerror = function () {
            if (alive()) { root.innerHTML = ''; root.appendChild(note('Браузер не может воспроизвести этот файл (кодек не поддерживается).', item, 'Например, .mkv/.avi чаще всего не играют в браузере — скачай и открой в плеере.')); }
          };
          m.src = makeUrl(parsed.bytes, mime);
          root.appendChild(m);
        }

        /* ---- PDF ---- */
        else if (k === 'pdf') {
          var fr = el('iframe', 'pv-frame');
          fr.title = item.name;
          fr.src = makeUrl(parsed.bytes, 'application/pdf');
          var pm = metaRow();
          var po = el('a', null, 'Открыть в новой вкладке ↗');
          po.href = fr.src; po.target = '_blank'; po.rel = 'noreferrer';
          pm.appendChild(po);
          root.appendChild(pm);
          root.appendChild(fr);
        }

        /* ---- Текст / код ---- */
        else if (k === 'text') {
          renderText(decodeText(parsed.bytes), ext);
        }

        /* ---- RTF ---- */
        else if (k === 'rtf') {
          var rt = rtfToText(decodeText(parsed.bytes));
          if (rt) renderText(rt, 'txt', 'RTF показан как текст, без форматирования.');
          else fail('RTF пустой или повреждён.');
        }

        /* ---- HTML (песочница, скрипты запрещены) ---- */
        else if (k === 'html') {
          var ht = decodeText(parsed.bytes);
          root.appendChild(metaRow());
          var hTools = el('div', 'pv-tools');
          var hView = el('button', 'pv-tab active', 'Просмотр');
          var hCode = el('button', 'pv-tab', 'Код');
          hTools.appendChild(hView); hTools.appendChild(hCode);
          var hHolder = el('div', 'pv-html-holder');
          root.appendChild(hTools); root.appendChild(hHolder);
          var showHtml = function (view) {
            if (!alive()) return;
            hHolder.innerHTML = '';
            hView.classList.toggle('active', view === 'view');
            hCode.classList.toggle('active', view === 'code');
            if (view === 'view') {
              var f = el('iframe', 'pv-html-frame');
              f.setAttribute('sandbox', '');
              f.srcdoc = ht;
              hHolder.appendChild(f);
            } else {
              hHolder.appendChild(el('pre', 'pv-code', cap(ht)));
            }
          };
          hView.onclick = function () { showHtml('view'); };
          hCode.onclick = function () { showHtml('code'); };
          showHtml('view');
        }

        /* ---- Markdown ---- */
        else if (k === 'md') {
          var mt = decodeText(parsed.bytes);
          root.appendChild(metaRow());
          var ml = loading('Рендерим Markdown…');
          Promise.all([loadLib('marked'), loadLib('purify')]).then(function () {
            if (!alive()) return;
            ml.remove();
            var html = window.DOMPurify.sanitize(window.marked.parse(mt));
            var tools = el('div', 'pv-tools');
            var bView = el('button', 'pv-tab active', 'Просмотр');
            var bCode = el('button', 'pv-tab', 'Код');
            tools.appendChild(bView); tools.appendChild(bCode);
            var holder = el('div', 'pv-md-holder');
            root.appendChild(tools); root.appendChild(holder);
            var show = function (view) {
              if (!alive()) return;
              holder.innerHTML = '';
              bView.classList.toggle('active', view === 'view');
              bCode.classList.toggle('active', view === 'code');
              if (view === 'view') { var d = el('div', 'pv-md'); d.innerHTML = html; holder.appendChild(d); }
              else holder.appendChild(el('pre', 'pv-code', cap(mt)));
            };
            bView.onclick = function () { show('view'); };
            bCode.onclick = function () { show('code'); };
            show('view');
          }).catch(function () {
            if (!alive()) return;
            ml.remove();
            root.appendChild(el('div', 'pv-hint', 'Markdown показан как текст — библиотеки не загрузились (нужен интернет).'));
            root.appendChild(el('pre', 'pv-code', cap(mt)));
          });
        }

        /* ---- Word .docx ---- */
        else if (k === 'docx') {
          root.appendChild(metaRow());
          var dl = loading('Открываем документ Word…');
          loadLib('docx').then(function () {
            if (!alive()) return;
            dl.remove();
            var wrap = el('div', 'pv-docx');
            root.appendChild(wrap);
            return window.docx.renderAsync(new Blob([parsed.bytes], { type: mime }), wrap, null, {
              className: 'docx',
              inWrapper: true,
              ignoreWidth: false,
              ignoreHeight: true,
              breakPages: true,
              renderHeaders: true,
              renderFooters: true,
              renderFootnotes: true,
              renderEndnotes: true,
              useBase64URL: true
            });
          }).catch(function (e) {
            fail('Не удалось открыть Word-документ.',
              'Для первого открытия нужен интернет (загрузка библиотеки), либо файл повреждён. ' + (e && e.message || ''));
          });
        }

        /* ---- Excel / CSV / ODS ---- */
        else if (k === 'sheet') {
          root.appendChild(metaRow());
          var sl = loading('Открываем таблицу…');
          loadLib('xlsx').then(function () {
            if (!alive()) return;
            sl.remove();
            var wb;
            if (ext === 'csv' || ext === 'tsv') {
              wb = window.XLSX.read(decodeText(parsed.bytes), { type: 'string', FS: ext === 'tsv' ? '\t' : undefined });
            } else {
              wb = window.XLSX.read(parsed.bytes, { type: 'array' });
            }
            if (!wb.SheetNames.length) { fail('В таблице нет листов.'); return; }

            var tabs = el('div', 'pv-tools');
            var holder = el('div', 'pv-sheet-holder');
            var info = el('div', 'pv-hint');
            root.appendChild(tabs); root.appendChild(holder); root.appendChild(info);

            var showSheet = function (idx) {
              if (!alive()) return;
              Array.prototype.forEach.call(tabs.children, function (b, i) { b.classList.toggle('active', i === idx); });
              holder.innerHTML = '';
              var ws = wb.Sheets[wb.SheetNames[idx]];
              var rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
              var total = rows.length;
              var maxR = Math.min(total, 500);
              var maxC = 0;
              for (var r = 0; r < maxR; r++) maxC = Math.max(maxC, (rows[r] || []).length);
              var cols = Math.min(maxC, 60);
              if (!total || !maxC) { holder.appendChild(el('div', 'pv-hint', 'Лист пуст.')); info.textContent = ''; return; }

              var wrap = el('div', 'pv-sheet-wrap');
              var table = el('table', 'pv-sheet');
              var thead = el('thead');
              var hr = el('tr');
              hr.appendChild(el('th', 'pv-rownum', ''));
              for (var c = 0; c < cols; c++) hr.appendChild(el('th', null, colName(c)));
              thead.appendChild(hr); table.appendChild(thead);
              var tb = el('tbody');
              for (var r2 = 0; r2 < maxR; r2++) {
                var tr = el('tr');
                tr.appendChild(el('td', 'pv-rownum', String(r2 + 1)));
                var row = rows[r2] || [];
                for (var c2 = 0; c2 < cols; c2++) {
                  var v = row[c2];
                  tr.appendChild(el('td', null, v == null ? '' : String(v)));
                }
                tb.appendChild(tr);
              }
              table.appendChild(tb); wrap.appendChild(table); holder.appendChild(wrap);
              info.textContent = 'Лист «' + wb.SheetNames[idx] + '» · строк: ' + total +
                (total > maxR ? ' (показаны первые ' + maxR + ')' : '') +
                ' · столбцов: ' + maxC + (maxC > cols ? ' (показаны первые ' + cols + ')' : '');
            };

            wb.SheetNames.forEach(function (nm, i) {
              var b = el('button', 'pv-tab', nm);
              b.onclick = function () { showSheet(i); };
              tabs.appendChild(b);
            });
            showSheet(0);
          }).catch(function () {
            if (!alive()) return;
            sl.remove();
            if (ext === 'csv' || ext === 'tsv') {
              root.appendChild(el('div', 'pv-hint', 'CSV показан как текст — библиотека таблиц не загрузилась.'));
              root.appendChild(el('pre', 'pv-code', cap(decodeText(parsed.bytes))));
            } else {
              fail('Не удалось открыть таблицу.', 'Для первого открытия нужен интернет (загрузка библиотеки), либо файл повреждён.');
            }
          });
        }

        /* ---- PowerPoint .pptx ---- */
        else if (k === 'pptx') {
          root.appendChild(metaRow());
          var pl = loading('Открываем презентацию…');
          loadLib('pptx').then(function () {
            if (!alive()) return;
            pl.remove();
            var wrap = el('div', 'pv-pptx');
            root.appendChild(wrap);
            var w = Math.max(320, Math.min(928, wrap.clientWidth || 928));
            var viewer = window.pptxPreview.init(wrap, { width: w, height: Math.round(w * 9 / 16) });
            return viewer.preview(parsed.bytes.buffer);
          }).catch(function (e) {
            fail('Не удалось открыть презентацию.',
              'Для первого открытия нужен интернет (загрузка библиотеки), либо файл повреждён. ' + (e && e.message || ''));
          });
        }

        /* ---- ZIP / JAR — список содержимого ---- */
        else if (k === 'zip') {
          root.appendChild(metaRow());
          var zl = loading('Читаем архив…');
          loadLib('jszip').then(function () {
            return window.JSZip.loadAsync(parsed.bytes);
          }).then(function (zip) {
            if (!alive()) return;
            zl.remove();
            var names = Object.keys(zip.files);
            root.appendChild(el('div', 'pv-hint', 'Файлов в архиве: ' + names.length +
              (names.length > 2000 ? ' (показаны первые 2000)' : '')));
            var list = el('div', 'pv-zip');
            names.slice(0, 2000).forEach(function (nm) {
              var f = zip.files[nm];
              var row = el('div', 'pv-zip-row' + (f.dir ? ' dir' : ''));
              row.appendChild(el('span', 'pv-zip-name', (f.dir ? '📁 ' : '📄 ') + nm));
              if (!f.dir && f._data && f._data.uncompressedSize != null) {
                row.appendChild(el('span', 'pv-zip-size', formatSize(f._data.uncompressedSize)));
              }
              list.appendChild(row);
            });
            root.appendChild(list);
          }).catch(function () { fail('Не удалось прочитать архив.'); });
        }

        /* ---- Старые бинарные форматы ---- */
        else if (k === 'doc' || k === 'ppt') {
          fail('Старый бинарный формат .' + ext + ' браузер открыть не может.',
            'Пересохрани файл как .' + (k === 'doc' ? 'docx' : 'pptx') + ' — и предпросмотр заработает.');
        }

        /* ---- Всё остальное ---- */
        else {
          fail('Для этого типа предпросмотр недоступен.');
        }
      } catch (e) {
        fail('Не удалось открыть файл 😕', String(e && e.message || e));
      }
    }).catch(function () {
      fail('Не удалось прочитать файл 😕');
    });
  }

  /* ---------------- Закрытие ---------------- */
  function close() {
    session++;
    overlay.hidden = true;
    bodyEl.innerHTML = ''; // заодно останавливает видео/аудио
    bodyEl.classList.remove('pv-wide');
    objectUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    objectUrls = [];
  }

  window.BananaPreview = { open: open, close: close, kind: kind };
})();
