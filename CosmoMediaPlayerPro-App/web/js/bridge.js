/* Bridge between the host program (CosmoPlayer.exe) and the wallpaper UI.
 * Injected before the page's own scripts. It provides the same functions Wallpaper
 * Engine gives web wallpapers, so app.js runs unchanged - the data just comes from the
 * host program instead - and adds what a web wallpaper cannot do: media commands. */
(function () {
  'use strict';
  if (window.__cosmoBridge || !window.chrome || !window.chrome.webview) return;
  window.__cosmoBridge = true;

  var listeners = {};
  var last = {};           // latest message of each kind, replayed to late listeners

  function register(kind) {
    return function (fn) {
      listeners[kind] = fn;
      if (last[kind]) { try { fn(last[kind]); } catch (e) { console.error(e); } }
    };
  }

  window.wallpaperRegisterAudioListener = function (fn) { listeners.audio = fn; };
  window.wallpaperRegisterMediaStatusListener = register('status');
  window.wallpaperRegisterMediaPropertiesListener = register('properties');
  window.wallpaperRegisterMediaThumbnailListener = register('thumbnail');
  window.wallpaperRegisterMediaPlaybackListener = register('playback');
  window.wallpaperRegisterMediaTimelineListener = register('timeline');
  window.wallpaperMediaIntegration = { PLAYBACK_STOPPED: 0, PLAYBACK_PLAYING: 1, PLAYBACK_PAUSED: 2 };

  var controls = null, device = null, domReady = false;

  function applyControls() {
    if (!domReady || !controls) return;
    ['playpause', 'next', 'prev'].forEach(function (c) {
      var b = document.querySelector('[data-cmd="' + c + '"]');
      if (b) b.disabled = !controls[c];
    });
  }

  function applyDevice() {
    var el = domReady && document.getElementById('anDevice');
    if (!el || !device) return;
    el.textContent = device.rate
      ? [device.name, (device.rate / 1000) + ' kHz', device.bits + '-bit', device.channels + ' ch'].filter(Boolean).join('  ·  ')
      : device.name;
  }

  window.chrome.webview.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || !m.t) return;
    if (m.t === 'audio') { if (listeners.audio) listeners.audio(m.d); return; }
    if (m.t === 'log') { window.__cosmoLog = (window.__cosmoLog || []).concat(m.m); console.warn(m.m); return; }
    if (m.t === 'controls') { controls = m; applyControls(); return; }
    if (m.t === 'device') { device = m; applyDevice(); return; }
    if (m.t === 'version') { window.__cosmoVersion = m.v; return; }
    if (m.t === 'bgimage') { if (window.cosmoBackgroundPicked) window.cosmoBackgroundPicked(m.url); return; }
    // 水冷读数：每秒一条，页面还没加载完时留一份给 cosmoCooler 初始化时用
    if (m.t === 'cooler') { window.__coolerLast = m.d; if (window.cosmoCooler) window.cosmoCooler(m.d); return; }
    if (m.t === 'lyricfetch') {
      var f = fetchPending[m.id];
      if (f) { delete fetchPending[m.id]; f(m.ok ? m.body : null); }
      return;
    }
    last[m.t] = m;
    if (listeners[m.t]) { try { listeners[m.t](m); } catch (e) { console.error(e); } }
  });

  /* Media commands: 'playpause' | 'next' | 'prev' */
  window.cosmoMedia = function (cmd) { window.chrome.webview.postMessage(String(cmd)); };

  /* HTTP fetch through the host. The page is served from https://cosmo.app, so the
   * browser's CORS rules block the Chinese lyric APIs; the .NET host has no such rule.
   * The host only allows the lyric domains and returns the body as a string. */
  var fetchSeq = 0, fetchPending = {};
  window.cosmoFetch = function (url, cb, postBody) {
    if (!window.chrome || !window.chrome.webview || typeof cb !== 'function') { cb(null); return; }
    var id = 'f' + (++fetchSeq), done = false;
    var finish = function (body) { if (done) return; done = true; delete fetchPending[id]; cb(body); };
    fetchPending[id] = finish;
    setTimeout(function () { finish(null); }, 3500);
    // Third segment is an optional urlencoded POST body (QQ lyric download).
    var msg = 'lyricfetch:' + id + '|' + encodeURIComponent(url) +
              (postBody != null ? '|' + encodeURIComponent(postBody) : '');
    window.chrome.webview.postMessage(msg);
  };

  /* Pointer reports from the host program. A wallpaper lies under the desktop icons and
   * gets no mouse input from Windows, so the host watches the mouse and tells us where it
   * is (fractions of the page) and when it is pressed or clicked. They are turned into
   * ordinary mouse events on the element under the pointer, so everything on the page - the
   * media buttons, the settings panel, the buttons on the card - works as with a real mouse.
   * :hover and :active never happen this way: the element gets the classes hover / press. */
  var hot = null;
  function setHot(b, pressed) {
    if (hot && hot !== b) hot.classList.remove('hover', 'press');
    hot = b;
    if (hot) { hot.classList.add('hover'); hot.classList.toggle('press', !!pressed); }
  }
  function fire(el, name, x, y) {
    el.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y, button: 0 }));
  }
  /* type: 'move' | 'down' | 'up' (release after a drag) | 'click' (press and release in place) | 'leave' */
  window.__cosmoPointer = function (fx, fy, type) {
    if (type === 'leave') {
      setHot(null);
      fire(document.body, 'mouseup', -1, -1);               // ends a slider drag or a held step button
      document.dispatchEvent(new MouseEvent('mouseleave'));
      return;
    }
    var x = fx * window.innerWidth, y = fy * window.innerHeight;
    // 滚轮由宿主转发（'wheel:120' / 'wheel:-120'）。
    // 注意：dispatchEvent 造的是 untrusted 事件，不会触发浏览器默认滚动，
    // 所以这里直接改滚动容器，别指望 WheelEvent 冒泡。
    if (type.indexOf('wheel:') === 0) {
      var d = Number(type.slice(6)) || 0;
      var pane = document.querySelector('#settings.open .st-page');
      if (pane) { pane.scrollTop -= d; return; }
      return;
    }
    var el = document.elementFromPoint(x, y) || document.body;
    var b = el.closest ? el.closest('button,[data-cmd],.st-track') : null;
    if (b && b.disabled) { b = null; el = document.body; }  // a disabled button takes no input
    fire(el, 'mousemove', x, y);
    if (type === 'move') { setHot(b, hot === b && b && b.classList.contains('press')); return; }
    if (type === 'down') { setHot(b, true); fire(el, 'mousedown', x, y); return; }
    setHot(b, false);
    fire(el, 'mouseup', x, y);
    if (type === 'click') fire(el, 'click', x, y);
  };

  /* Tell the host where the clickable things are (as fractions of the page), so that it
   * can keep presses on them from also reaching the desktop underneath (which would select
   * icons or start a selection rectangle). */
  var lastHits = '';
  function reportHits() {
    var w = window.innerWidth, h = window.innerHeight, out = [];
    if (!w || !h) return;
    var panel = document.querySelector('#settings.open');
    var list = Array.prototype.slice.call(document.querySelectorAll('[data-cmd]:not([disabled]),#infoBtn.ready,#gearBtn'));
    // 角落齿轮只在卡片被隐藏时接管桌面点击；卡片可见时把这块区域还给桌面。
    var cg = document.getElementById('cornerGear'), b = document.body;
    if (cg && !b.classList.contains('no-gear') && b.classList.contains('hide-idle') &&
        (b.classList.contains('media-idle') || (b.classList.contains('media-paused') && b.classList.contains('hide-paused')))) list.push(cg);
    if (panel) list.push(panel);
    list.forEach(function (e) {
      var r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return;
      out.push((r.left / w).toFixed(4), (r.top / h).toFixed(4), (r.right / w).toFixed(4), (r.bottom / h).toFixed(4));
    });
    var s = 'hit:' + out.join(',');
    if (s !== lastHits) { lastHits = s; window.chrome.webview.postMessage(s); }
  }
  setInterval(reportHits, 400);

  document.addEventListener('DOMContentLoaded', function () {
    domReady = true;
    document.body.classList.add('app');
    // Messages sent before the page existed are lost: ask the host to send its state again.
    window.chrome.webview.postMessage('ready');
    applyControls();
    applyDevice();
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-cmd]');
      if (b && !b.disabled) window.cosmoMedia(b.getAttribute('data-cmd'));
    });
  });
})();
