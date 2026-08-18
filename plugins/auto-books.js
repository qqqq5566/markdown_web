/**
 * auto-books.js —— docsify 插件（小说站核心）
 *
 * 依赖：Nginx 对 /novels/ 开启 autoindex_format json（见 nginx.conf）
 * 功能：
 *   1. 侧边栏 = novels/ 下的小说目录列表（目录名即小说名）
 *   2. 书架首页（#/）与章节列表页（#/novels/<小说>/）由目录清单动态生成
 *   3. 章节页注入面包屑 + 上一章/下一章导航
 * 日常使用：上传 md 到 novels/<小说名>/ 后刷新浏览器即可，无需任何其他操作。
 */
(function () {
  'use strict';

  var COLLATOR = new Intl.Collator('zh', { numeric: true });

  var BOOK_DIR_RE = /^\/novels\/([^/]+)\/?$/;
  var CHAPTER_RE = /^\/novels\/([^/]+)\/([^/]+\.md)$/i;

  /* ---------- 工具 ---------- */

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // href 用的路径片段编码（中文/空格/括号都安全）
  function enc(seg) {
    return encodeURIComponent(seg).replace(/[()']/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase();
    });
  }

  function sortNames(names) {
    return names.slice().sort(function (a, b) { return COLLATOR.compare(a, b); });
  }

  function stripMd(name) { return name.replace(/\.md$/i, ''); }

  // vm.route.path 可能已解码也可能未解码，统一处理
  function routePath(vm) {
    var p = vm.route.path || '/';
    if (/%[0-9A-Fa-f]{2}/.test(p)) {
      try { return decodeURIComponent(p); } catch (e) { /* 保持原样 */ }
    }
    return p;
  }

  /* ---------- 目录清单 ---------- */

  function parseListing(list, wantDir) {
    return sortNames((list || []).filter(function (e) {
      return wantDir ? e.type === 'directory' : e.type === 'file' && /\.md$/i.test(e.name);
    }).map(function (e) { return e.name; }));
  }

  // 异步获取（ready 阶段预热用）
  function fetchListingAsync(url) {
    return fetch(url, {
      headers: { Accept: 'application/json' },
      cache: 'no-store' // 保证刚上传的章节刷新后立即可见
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }

  // 同步获取（beforeEach 冷缓存兜底用，仅在启动瞬间或深链接时触发一次）
  function fetchListingSync(url) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.send(null);
    if (xhr.status !== 200) throw new Error('HTTP ' + xhr.status);
    return JSON.parse(xhr.responseText);
  }

  /* ---------- 缓存：ready 时一次性预热 ---------- */

  var booksCache = null;        // 小说目录名数组
  var chaptersCache = {};       // book -> 章节文件名数组
  var loadingPromise = null;

  function warmUp() {
    if (loadingPromise) return loadingPromise;
    loadingPromise = fetchListingAsync('novels/').then(function (list) {
      booksCache = parseListing(list, true);
      // 后台预热所有小说的章节列表（单本失败不阻塞）
      booksCache.forEach(function (book) {
        fetchListingAsync('novels/' + enc(book) + '/').then(function (l) {
          chaptersCache[book] = parseListing(l, false);
        }).catch(function () { /* 忽略单本失败，用到时再兜底取 */ });
      });
      return booksCache;
    });
    return loadingPromise;
  }

  /* ---------- 插件 ---------- */

  function install(hook, vm) {

    /* 侧边栏 */
    function renderSidebar() {
      var nav = document.querySelector('.sidebar-nav');
      if (!nav) return;
      nav.innerHTML = '<ul><li><a class="app-name" href="/">我的书架</a></li>' +
        '<li class="sidebar-hint">加载中…</li></ul>';

      warmUp().then(function (books) {
        var html = '<ul><li><a class="app-name" href="/">我的书架</a></li>';
        if (books.length) {
          html += books.map(function (b) {
            return '<li><a class="book-link" data-book="' + esc(b) + '" href="/novels/' + enc(b) + '/">' + esc(b) + '</a></li>';
          }).join('');
        } else {
          html += '<li class="sidebar-hint">novels/ 下还没有小说。<br>新建 novels/&lt;小说名&gt;/ 目录并上传 md 即可。</li>';
        }
        html += '</ul>';
        nav.innerHTML = html;
        highlightSidebar(routePath(vm));
      }).catch(function (err) {
        console.error('[auto-books] 获取小说目录失败：', err);
        nav.innerHTML = '<ul><li><a class="app-name" href="/">我的书架</a></li>' +
          '<li class="sidebar-hint">无法获取小说目录，请检查 nginx 配置：<br>' +
          '<code>location /novels/ {<br>&nbsp;&nbsp;autoindex on;<br>&nbsp;&nbsp;autoindex_format json;<br>}</code></li></ul>';
      });
    }

    function highlightSidebar(path) {
      var m = path.match(BOOK_DIR_RE) || path.match(CHAPTER_RE);
      var book = m ? m[1] : null;
      var links = document.querySelectorAll('.sidebar .book-link');
      for (var i = 0; i < links.length; i++) {
        links[i].classList.toggle('active', links[i].getAttribute('data-book') === book);
      }
    }

    /* 数据访问：优先缓存，冷缓存时同步兜底（保证 beforeEach 总能同步返回内容） */
    function getBooksSync() {
      if (!booksCache) {
        booksCache = parseListing(fetchListingSync('novels/'), true);
      }
      return booksCache;
    }

    function getChaptersSync(book) {
      if (!chaptersCache[book]) {
        chaptersCache[book] = parseListing(fetchListingSync('novels/' + enc(book) + '/'), false);
      }
      return chaptersCache[book];
    }

    function getChapters(book) {
      if (chaptersCache[book]) return Promise.resolve(chaptersCache[book]);
      return fetchListingAsync('novels/' + enc(book) + '/').then(function (list) {
        chaptersCache[book] = parseListing(list, false);
        return chaptersCache[book];
      });
    }

    /* 书架首页 */
    function bookshelfMarkdown() {
      var books;
      try {
        books = getBooksSync();
      } catch (err) {
        return '# 我的书架\n\n> 获取目录失败（' + esc(err.message) + '），请检查 nginx autoindex 配置。\n';
      }
      if (!books.length) {
        return '# 我的书架\n\n> 还没有小说。在站点目录新建 `novels/小说名/` 并上传章节 md 文件，刷新即可。\n';
      }
      return '# 我的书架\n\n> 共 ' + books.length + ' 本 · 上传 md 到 novels/&lt;小说名&gt;/ 后刷新即可\n\n' +
        books.map(function (b) { return '- [' + b + '](/novels/' + enc(b) + '/)'; }).join('\n') + '\n';
    }

    /* 章节列表页 */
    function chapterListMarkdown(book) {
      var files;
      try {
        files = getChaptersSync(book);
      } catch (err) {
        return '# ' + book + '\n\n> 获取章节列表失败（' + esc(err.message) + '）。\n';
      }
      if (!files.length) {
        return '# ' + book + '\n\n> 暂无章节。把 md 文件上传到 `novels/' + book + '/` 后刷新即可。\n';
      }
      return '# ' + book + '\n\n> 共 ' + files.length + ' 章\n\n' +
        files.map(function (f) {
          return '- [' + stripMd(f) + '](/novels/' + enc(book) + '/' + enc(f) + ')';
        }).join('\n') + '\n';
    }

    hook.beforeEach(function (content) {
      var path = routePath(vm);

      if (path === '/') return bookshelfMarkdown();

      var m = path.match(BOOK_DIR_RE);
      if (m) return chapterListMarkdown(m[1]);

      return content; // 章节正文等交给 docsify 渲染
    });

    /* 章节页：面包屑 + 上下章导航 */
    hook.doneEach(function () {
      var path = routePath(vm);

      // 兜底：若侧边栏被清空则重绘
      var nav = document.querySelector('.sidebar-nav');
      if (nav && !nav.querySelector('.book-link, .sidebar-hint')) renderSidebar();

      highlightSidebar(path);

      var m = path.match(CHAPTER_RE);
      if (m) injectReaderNav(m[1], m[2]);
    });

    function injectReaderNav(book, file) {
      var section = document.querySelector('.markdown-section');
      if (!section || section.querySelector('.reader-crumb')) return;

      var crumb = document.createElement('div');
      crumb.className = 'reader-crumb';
      crumb.innerHTML = '<a href="/">书架</a> › ' +
        '<a href="/novels/' + enc(book) + '/">' + esc(book) + '</a> › ' + esc(stripMd(file));
      section.insertBefore(crumb, section.firstChild);

      var navEl = document.createElement('div');
      navEl.className = 'reader-nav';
      navEl.innerHTML = '<span class="reader-nav-side">加载中…</span>';
      section.appendChild(navEl);

      getChapters(book).then(function (files) {
        var idx = files.indexOf(file);
        if (idx === -1) {
          navEl.innerHTML = '<span class="reader-nav-side">章节不在列表中</span>';
          return;
        }
        var link = function (f, label) {
          return '<a href="/novels/' + enc(book) + '/' + enc(f) + '">' + esc(label) + '</a>';
        };
        navEl.innerHTML =
          '<span class="reader-nav-side">' + (idx > 0 ? '← ' + link(files[idx - 1], stripMd(files[idx - 1])) : '') + '</span>' +
          '<a class="reader-nav-toc" href="/novels/' + enc(book) + '/">目录 ' + (idx + 1) + '/' + files.length + '</a>' +
          '<span class="reader-nav-side">' + (idx < files.length - 1 ? link(files[idx + 1], stripMd(files[idx + 1])) + ' →' : '') + '</span>';
      }).catch(function () {
        navEl.innerHTML = '<span class="reader-nav-side">目录加载失败</span>';
      });
    }

    hook.ready(function () {
      renderSidebar();
    });
  }

  window.$docsify = window.$docsify || {};
  window.$docsify.plugins = window.$docsify.plugins || [];
  window.$docsify.plugins.push(install);
})();
