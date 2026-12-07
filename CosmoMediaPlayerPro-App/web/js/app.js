/* Chroma Flow — app logic: Wallpaper Engine integration, player UI, spectrum, dust, clock. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var root = document.documentElement;
  var body = document.body;
  var player = $('player');
  var IN_WE = typeof window.wallpaperRegisterAudioListener === 'function';
  // ?preview : demo laid out and paced for recording the Workshop preview GIF.
  var PREVIEW = !IN_WE && /[?&]preview/.test(location.search);
  // In preview recordings the background ignores the audio: a frame that pulses as a
  // whole with every beat cannot be stored efficiently in a GIF.
  var CALM = { bass: 0, mid: 0, high: 0, energy: 0 };

  var CLOSEUP = PREVIEW && /[?&]preview=2/.test(location.search); // card + lyrics only
  var TOGGLE = PREVIEW && /[?&]preview=3/.test(location.search);
  var DIRECTOR = !IN_WE && /[?&]director/.test(location.search);   // a recording script drives the page
  var KEEP = PREVIEW && /[?&]preview=4/.test(location.search);    // close-up, analyzer panel stays (the published thumbnail)  // close-up; analyzer opens and closes
  var STRINGS = {
    en: { playing: 'Now playing', paused: 'Paused', idle: 'Idle', nothing: 'Nothing playing',
          info: 'Track info', date: 'Released', genre: 'Genre', track: 'Track', type: 'Type', label: 'Label',
          feat: 'Featuring', isrc: 'ISRC', bpm: 'Ref. tempo', gain: 'ReplayGain',
          loading: 'Looking up…', notfound: 'Not found in the music catalogs', off: 'Online track info is off',
          types: { album: 'Album', single: 'Single', ep: 'EP', compile: 'Compilation' } },
    ko: { playing: '재생 중', paused: '일시정지', idle: '대기 중', nothing: '재생 중인 음악이 없습니다',
          info: '곡 정보', date: '발매일', genre: '장르', track: '트랙', type: '형태', label: '레이블',
          feat: '참여', isrc: 'ISRC', bpm: '기준 템포', gain: '리플레이게인',
          loading: '찾는 중…', notfound: '음악 카탈로그에서 찾지 못했습니다', off: '온라인 곡 정보가 꺼져 있습니다',
          types: { album: '앨범', single: '싱글', ep: 'EP', compile: '컴필레이션' } },
    zh: { playing: '正在播放', paused: '已暂停', idle: '空闲', nothing: '当前没有播放音乐',
          info: '曲目信息', date: '发行日期', genre: '流派', track: '曲目', type: '类型', label: '厂牌',
          feat: '参与', isrc: 'ISRC', bpm: '参考节拍', gain: '回放增益',
          loading: '查找中…', notfound: '未在音乐曲库中找到', off: '在线曲目信息已关闭',
          types: { album: '专辑', single: '单曲', ep: 'EP', compile: '合辑' } }
  };
  /* 'auto' follows the system language; anything not listed falls back to English. */
  function resolveLang(l) {
    if (l === 'en' || l === 'ko' || l === 'zh') return l;
    var n = PREVIEW ? 'en' : (navigator.language || '').toLowerCase();
    return n.indexOf('ko') === 0 ? 'ko' : n.indexOf('zh') === 0 ? 'zh' : 'en';
  }
  var T = STRINGS[resolveLang('auto')], curLang = resolveLang('auto');

  var settings = {
    mood: 'auto', intensity: 1, speed: 1, react: 1, mouse: false,
    particles: true, clock24: true, fps: 0, autogain: true, idleDark: true,
    trackInfo: true, hdCover: true,
    lyricsCustom: false, lyricsSung: null, lyricsUnsung: null,
    // Background look (in-page settings panel)
    bgStyle: 'silk', bgScale: 1, bgAngle: 0, bright: 1, sat: 1, contrast: 1, vig: 0.22,
    bgPalette: 'album', bgHue: 220, dustAmount: 1, dustSpeed: 1, glassA: 1, fpsCap: 0
  };

  /* ───────── Palette / theme ───────── */
  var P = window.Palette;
  var rawPalette = P.DEFAULT;

  /* Fixed palettes for the background (the album's colors are the default). */
  var PRESETS = {
    midnight: { bg: [12, 14, 28], accents: [[60, 80, 200], [130, 60, 190], [30, 150, 210], [230, 230, 255]] },
    sunset: { bg: [38, 14, 30], accents: [[255, 120, 70], [240, 60, 110], [255, 190, 90], [120, 50, 160]] },
    ocean: { bg: [6, 24, 38], accents: [[20, 140, 190], [40, 200, 190], [10, 80, 150], [200, 240, 250]] },
    forest: { bg: [10, 24, 18], accents: [[40, 140, 90], [150, 190, 80], [20, 90, 80], [230, 220, 170]] },
    neon: { bg: [8, 6, 20], accents: [[255, 40, 160], [0, 220, 255], [140, 60, 255], [255, 230, 80]] },
    mono: { bg: [18, 18, 20], accents: [[90, 90, 96], [150, 150, 158], [50, 50, 56], [235, 235, 240]] },
    rose: { bg: [240, 226, 226], accents: [[220, 110, 130], [240, 170, 160], [150, 80, 110], [255, 240, 235]] },
    sand: { bg: [236, 228, 214], accents: [[196, 150, 100], [120, 96, 80], [226, 190, 150], [250, 246, 238]] },
    ice: { bg: [228, 236, 244], accents: [[120, 170, 220], [70, 110, 170], [190, 215, 240], [255, 255, 255]] }
  };
  function hsl(h, sat, l) {
    h = ((h % 360) + 360) % 360;
    var c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    var r = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r[0] + m) * 255, (r[1] + m) * 255, (r[2] + m) * 255];
  }
  /* A palette around one hue: a deep ground, the hue, its two neighbors and a pale highlight. */
  function huePalette(h) {
    return { bg: hsl(h, 0.5, 0.07), accents: [hsl(h, 0.72, 0.55), hsl(h + 38, 0.7, 0.5), hsl(h - 42, 0.65, 0.45), hsl(h + 12, 0.45, 0.88)] };
  }
  function sourcePalette() {
    if (settings.bgPalette === 'custom') return huePalette(settings.bgHue);
    return PRESETS[settings.bgPalette] || rawPalette;
  }

  function applyMood(p) {
    var bg = p.bg, acc = p.accents;
    var mood = settings.mood;
    // Nothing playing: there is no album to take colors from, so the user picks light or dark.
    if (mood === 'auto' && p === P.DEFAULT && settings.idleDark) mood = 'dark';
    if (mood === 'light') {
      bg = P.mix(bg, [255, 255, 255], 0.8);
      if (P.lum(bg) < 0.86) bg = P.mix(bg, [255, 255, 255], 0.5);
      acc = acc.map(function (a) { return P.lum(a) > 0.8 ? P.shade(a, -0.3) : a; });
    } else if (mood === 'dark') {
      var l = Math.max(P.lum(bg), 0.02);
      var k = Math.min(1, 0.075 / l);
      bg = P.mix([bg[0] * k, bg[1] * k, bg[2] * k], [10, 11, 14], 0.35);
      acc = acc.map(function (a) { return P.lum(a) < 0.16 ? P.shade(a, 0.4) : a; });
    }
    return { bg: bg, accents: acc };
  }

  function rgbStr(c) { return Math.round(c[0]) + ', ' + Math.round(c[1]) + ', ' + Math.round(c[2]); }

  var dustTint = [255, 255, 255];

  function applyPalette(instant) {
    var p = applyMood(sourcePalette());
    window.Flow.setPalette(p.bg, p.accents, instant);

    var light = P.lum(p.bg) > 0.52;
    var fg = light ? [18, 20, 24] : [246, 247, 250];
    // UI accent: the most colorful accent that still reads on the glass.
    var best = null, bestC = 0.12;
    p.accents.forEach(function (a) {
      var l = P.lum(a), c = P.chroma(a);
      if ((light ? l < 0.55 : l > 0.42) && c > bestC) { best = a; bestC = c; }
    });
    root.style.setProperty('--fg', rgbStr(fg));
    // A fixed accent chosen by the user replaces the one taken from the album.
    if (settings.accent) best = settings.accent;
    root.style.setProperty('--accent', rgbStr(best || fg));
    // Lyrics: two independent colors for the sung and unsung parts.
    // Custom swatches win when the switch is on; otherwise both follow the
    // album palette (sung = readable accent, unsung = dimmed foreground).
    var lyricBoost = light ? 0.16 : (settings.bgImage ? 0.5 : 0.26);
    var autoSung = best ? P.mix(best, light ? [0, 0, 0] : [255, 255, 255], lyricBoost) : fg;
    var autoUnsung = P.mix(autoSung, p.bg, 0.52);
    // The in-page swatch already holds the final "r g b" value: preset clicks
    // store the swatch directly, and hue-slider drags rewrite it via hslString.
    // This also preserves pure black / white / grey, which have no hue.
    function lyricColor(raw, fallback) {
      if (!settings.lyricsCustom) return fallback;
      var c = String(raw || '').split(/\s+/).map(Number);
      return c.length >= 3 && c.every(isFinite)
        ? [c[0] * 255, c[1] * 255, c[2] * 255] : fallback;
    }
    var sung = lyricColor(settings.lyricsSung, autoSung);
    var unsung = lyricColor(settings.lyricsUnsung, autoUnsung);
    // Set on the element itself: #lyrics defines its own defaults, which would
    // otherwise shadow values inherited from :root.
    $('lyrics').style.setProperty('--lyric-sung', rgbStr(sung));
    $('lyrics').style.setProperty('--lyric-unsung', rgbStr(unsung));
    root.style.setProperty('--glass', light ? '255, 255, 255' : '16, 17, 21');
    root.style.setProperty('--glass-a', String(Math.min(0.96, (light ? 0.46 : 0.42) * settings.glassA)));
    root.style.setProperty('--edge-a', light ? '.6' : '.14');
    body.style.backgroundColor = 'rgb(' + rgbStr(p.bg) + ')';
    $('lyrics').style.setProperty('--halo', light ? '255, 255, 255' : '0, 0, 0');
    window.Analyzer.setColors(fg, best || fg);
    window.Character.setAccent(best || fg);
    window.Character.setBackdrop(p.bg);
    dustTint = light ? P.mix(p.bg, [255, 255, 255], 0.85) : [255, 255, 255];
  }

  /* ───────── Media state ───────── */
  var media = { title: '', artist: '', album: '', playing: false, pos: 0, dur: 0, stamp: 0, thumb: '', fallbackDur: 0 };
  var titleEl = $('title'), artistEl = $('artist'), albumEl = $('album'), metaEl = $('meta');
  var statusEl = $('statusText');
  var coverA = $('coverA'), coverB = $('coverB'), coverFront = null;
  var swapTimer = 0;

  function renderStatus() {
    var has = !!media.title;
    player.classList.toggle('has-track', has);
    player.classList.toggle('is-idle', !has);
    player.classList.toggle('is-playing', has && media.playing);
    player.classList.toggle('is-paused', has && !media.playing);
    // Mirrored on <body> for things outside the player (lyrics) that follow the hide options.
    body.classList.toggle('media-idle', !has);
    body.classList.toggle('media-paused', has && !media.playing);
    // 卡片重新出现时，右下角齿轮必须立刻熄灭（它只在卡片隐藏时可用）。
    if (cornerGear && !cornerGearEnabled()) cornerGear.classList.remove('hover');
    statusEl.textContent = !has ? T.idle : (media.playing ? T.playing : T.paused);
  }

  function renderMeta() {
    clearTimeout(swapTimer);
    metaEl.classList.add('swap');
    swapTimer = setTimeout(function () {
      titleEl.textContent = media.title || T.nothing;
      artistEl.textContent = media.title ? media.artist : '';
      renderAlbum();
      fitTitle();
      metaEl.classList.remove('swap');
    }, 340);
  }

  /* The card widens with the title (in player units, so it is scale-independent).
   * Titles wider than the widest card fall back to two smaller lines. */
  var INFO_MIN = 16.2, INFO_MAX = 27;
  var measureEl = $('titleMeasure');
  function fitTitle() {
    var uPx = player.offsetHeight / (body.classList.contains('compact') ? 10 : 14);
    if (!uPx) return;
    var w = 0;
    if (media.title) {
      measureEl.textContent = media.title;
      w = measureEl.offsetWidth / uPx + 0.4;
    }
    player.classList.toggle('title-long', w > INFO_MAX);
    root.style.setProperty('--info-w', Math.min(INFO_MAX, Math.max(INFO_MIN, w)).toFixed(2));
  }

  function getPosition(now) {
    var pos = media.pos + (media.playing ? (now - media.stamp) / 1000 : 0);
    if (media.dur > 0 && pos > media.dur) pos = media.dur;
    return pos < 0 ? 0 : pos;
  }

  function onProperties(e) {
    e = e || {};
    var title = (e.title || '').trim();
    var artist = (e.artist || '').trim();
    var album = (e.albumTitle || '').trim();
    // Apple Music for Windows reports "Artist — Album" in the artist field.
    if (!album) {
      var cut = artist.indexOf(' — ');
      if (cut > 0) { album = artist.slice(cut + 3).trim(); artist = artist.slice(0, cut).trim(); }
    } else if (artist.length > album.length && artist.slice(-album.length) === album) {
      artist = artist.slice(0, -album.length).replace(/[\s—-]+$/, '') || artist;
    }
    var changed = title !== media.title || artist !== media.artist || album !== media.album;
    var titleChanged = title !== media.title;
    // Publish the new title BEFORE starting async lookups: their callbacks check
    // `myTitle !== media.title` to discard stale results. Setting it afterwards
    // made every callback look stale and silently drop the cover / duration.
    media.title = title; media.artist = artist; media.album = album;
    if (titleChanged) {
      media.pos = 0; media.dur = 0; media.fallbackDur = 0; media.stamp = performance.now();
      if (title && !PREVIEW) lookupCatalogDuration(title, artist, title);
      // Some players do not send the new cover with the new title. If none has come
      // 3 s later, the catalog cover (when found) stands in for it.
      media.titleAt = performance.now();
      media.hdShown = false;
      setTimeout(maybeHd, 3100);
      // Player thumbnails are often tiny (108x108). Ask the catalogs for a 1000px
      // cover as a fallback when the music catalogs have no match.
      // Cover comes from SMTC only (TaskbarLyrics behavior). Online cover search
      // used to overwrite the correct SMTC art with another track's, so it is off.
      // Deezer is unreachable in CN; QQ Music supplies ReplayGain gain / BPM.
      if (title && !PREVIEW) lookupQQAudioInfo(title, artist, title);
      if (!PREVIEW) window.Analyzer.resetTempo();
    }
    // inflink-rs publishes the NetEase song id in SMTC Genres (NCM-{id});
    // the host reads it into e.songId so we can look up the exact lyric.
    window.Lyrics.setTrack(title, artist, (e.songId || '').trim(), (e.app || '').trim());
    if (changed && !PREVIEW) window.TrackInfo.setTrack(title, artist);
    if (changed) renderMeta();
    renderStatus();
    if (!title) setThumbnail('');
  }

  function setThumbnail(src) {
    if (src && src.indexOf('data:') !== 0 && src.indexOf('file:') !== 0 && src.indexOf('http') !== 0) {
      src = 'data:image/png;base64,' + src;
    }
    if (src === media.thumb) return;
    media.thumb = src;

    if (!src) {
      if (coverFront) coverFront.classList.remove('show');
      coverFront = null;
      $('coverFillA').classList.remove('show');
      $('coverFillB').classList.remove('show');
      player.classList.remove('has-art');
      $('vinylLabel').style.backgroundImage = '';
      rawPalette = P.DEFAULT;
      applyPalette(false);
      return;
    }

    media.lowres = false;
    media.hdShown = false;
    media.thumbAt = performance.now();
    showCover(src, src, false);
  }

  /* A small or non-square cover (video thumbnails) is replaced by the catalog's 1000x1000
     cover when the catalog lookup found the same track. */
  function maybeHd() {
    var info = media.info;
    var stale = media.titleAt && (media.thumbAt || 0) < media.titleAt && performance.now() - media.titleAt > 3000;
    if (!settings.hdCover || !info || !info.cover || !(media.lowres || stale) || media.hdShown || !media.thumb) return;
    media.hdShown = true;
    showCover(info.cover, media.thumb, true, info, media.title);
  }

  function showCover(src, token, isHd, info, forTitle) {
    var img = new Image();
    // CORS keeps the canvas readable for the palette, but some CDNs (QQ Music)
    // serve images without CORS headers — loading them anonymously would fail.
    // Set crossOrigin only for hosts known to allow it.
    if (/^https?:/i.test(src) && /mzstatic\.com|music\.126\.net/.test(src)) img.crossOrigin = 'anonymous';
    img.onload = function () {
      if (media.thumb !== token) return; // superseded by a newer cover
      // Check the track title, not the info object: onInfo() replaces media.info
      // while the HD image is loading, which used to silently discard the cover.
      if (isHd && forTitle && media.title !== forTitle) return;
      if (!isHd) {
        var short = Math.min(img.naturalWidth, img.naturalHeight);
        var r0 = img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
        media.lowres = short < 500 || r0 > 1.15 || r0 < 0.87;
      }
      var next = coverFront === coverA ? coverB : coverA;
      var fill = $(next === coverA ? 'coverFillA' : 'coverFillB');
      var otherFill = $(next === coverA ? 'coverFillB' : 'coverFillA');
      var ratio = img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
      var whole = ratio > 1.15 || ratio < 0.87;      // not (nearly) square: show all of it
      next.classList.toggle('fit', whole);
      fill.style.backgroundImage = whole ? 'url("' + src + '")' : '';
      fill.classList.toggle('show', whole);
      otherFill.classList.remove('show');
      next.src = src;
      next.classList.add('show');
      if (coverFront) coverFront.classList.remove('show');
      coverFront = next;
      var css = 'url("' + src + '")';
      $('ambient').style.backgroundImage = css;
      $('ipAmbient').style.backgroundImage = css;   // the info panel wears the same cover glow
      $('vinylLabel').style.backgroundImage = css;
      player.classList.add('has-art');
      rawPalette = P.extract(img);
      applyPalette(false);
      if (!isHd) {
        maybeHd();
        // A small thumbnail with no HD source yet: retry the catalog lookup.
        // The first attempt may have run before the player published a cover.
        if (media.lowres && !(media.info && media.info.cover) && media.title && !PREVIEW) {
          // (online cover search disabled: SMTC art is authoritative)
        }
      }
    };
    img.onerror = function () {
      if (!isHd && media.thumb === token) { media.thumb = ''; return; }
      // A HD CDN URL can fail transiently. Allow the lookup to try again on the
      // next track event instead of leaving the tiny thumbnail stuck forever.
      if (isHd) media.hdShown = false;
    };
    img.src = src;
  }

  function renderAlbum() { albumEl.textContent = media.title ? media.album : ''; }

  /* Track info panel: one row per value the catalogs returned. */
  var ipList = $('ipList'), ipNote = $('ipNote');
  function renderInfoPanel() {
    var i = media.info || {}, rows = [];
    function row(label, value) { if (value !== undefined && value !== null && value !== '') rows.push([label, value]); }
    row(T.date, i.date);
    row(T.genre, i.genre);
    row(T.track, i.track ? i.track + ' / ' + i.tracks : '');
    row(T.type, i.type ? (T.types[i.type] || i.type) : '');
    row(T.label, i.label);
    row(T.feat, i.feat);
    row(T.isrc, i.isrc);
    row(T.bpm, i.bpm ? Math.round(i.bpm) + ' BPM' : '');
    row(T.gain, typeof i.gain === 'number' ? (i.gain > 0 ? '+' : '') + i.gain.toFixed(1) + ' dB' : '');
    ipList.textContent = '';
    rows.forEach(function (rw) {
      var dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = rw[0];
      dd.textContent = dd.title = rw[1];
      ipList.appendChild(dt);
      ipList.appendChild(dd);
    });
    var st = media.infoState;
    ipNote.textContent = rows.length ? '' : st === 'loading' ? T.loading : st === 'off' ? T.off : st === 'done' ? T.notfound : '';
    $('ipTitle').textContent = T.info;
    $('ipExplicit').classList.toggle('on', !!i.explicit);
    // Card corner: a spinner while the catalogs are asked, then an "i" once there is
    // something to show (nothing when the track was not found).
    var btn = $('infoBtn');
    btn.classList.toggle('loading', st === 'loading');
    btn.classList.toggle('ready', rows.length > 0);
  }

  function onTrackInfo(info, state) {
    // Keep values supplied by the fallback lookups: the catalogs often return
    // track details without artwork / ReplayGain and would otherwise wipe them.
    var prev = media.info;
    if (info) {
      if (!info.cover && prev && prev.cover) info.cover = prev.cover;
      if (info.gain === undefined && prev && prev.gain !== undefined) info.gain = prev.gain;
      if (!info.bpm && prev && prev.bpm) info.bpm = prev.bpm;
    }
    media.info = info;
    media.infoState = state;
    renderInfoPanel();
    window.Analyzer.setReference(info && info.bpm, info && info.gain);
    if (info) maybeHd();
  }

  /* Clicking the card opens or closes the info panel. The stage ignores the pointer
     (clicks have to reach the desktop), so the hit test is done by position. */
  function inPlayer(e) {
    var b = player.getBoundingClientRect();
    return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
  }
  /* The panel opens on whichever side of the card has room for it (right first). */
  /* The "i" button, with a little extra room around it so it is easy to hit. It counts only
     while it is showing (there is something to open). */
  var infoBtn = $('infoBtn'), gearBtn = $('gearBtn'), cornerGear = $('cornerGear');
  function overBtn(el, e, padK) {
    var b = el.getBoundingClientRect(), pad = b.width * padK;
    return e.clientX >= b.left - pad && e.clientX <= b.right + pad && e.clientY >= b.top - pad && e.clientY <= b.bottom + pad;
  }
  // The two buttons sit side by side: each gets extra room on its outer sides only.
  function overInfoBtn(e) { return infoBtn.classList.contains('ready') && !overGearBtn(e) && overBtn(infoBtn, e, 0.4); }
  /* The settings button counts while the card is on screen (not hidden by the hide options). */
  function gearUsable() {
    if (PREVIEW || DIRECTOR || body.classList.contains('no-gear')) return false;
    if (body.classList.contains('hide-idle') && !media.title) return false;
    if (body.classList.contains('hide-paused') && media.title && !media.playing) return false;
    return true;
  }
  function overGearBtn(e) { return gearUsable() && overBtn(gearBtn, e, 0.22); }
  /* The corner gear is a fallback for a hidden card only. While the player is visible its
     own gear already opens settings, so the corner one stays inert (no hover, no click). */
  function cornerGearEnabled() {
    if (PREVIEW || DIRECTOR || body.classList.contains('no-gear')) return false;
    var hidden = body.classList.contains('hide-idle') && !media.title;
    if (body.classList.contains('hide-paused') && media.title && !media.playing) hidden = true;
    return hidden;
  }
  function overCornerGear(e) { return cornerGearEnabled() && overBtn(cornerGear, e, 0.22); }
  function panel() { return window.CosmoSettings; }
  // The stage ignores the pointer, so :hover never fires: the hover look is set from here.
  window.addEventListener('mousemove', function (e) {
    var over = !PREVIEW && !!media.title && overInfoBtn(e);
    if (over !== infoBtn.classList.contains('hover')) infoBtn.classList.toggle('hover', over);
    var overG = overGearBtn(e);
    if (overG !== gearBtn.classList.contains('hover')) gearBtn.classList.toggle('hover', overG);
    var overC = overCornerGear(e);
    if (overC !== cornerGear.classList.contains('hover')) cornerGear.classList.toggle('hover', overC);
    // The buttons stay faint until the pointer is on the card.
    var near = inPlayer(e);
    if (near !== player.classList.contains('pointed')) player.classList.toggle('pointed', near);
  });
  document.addEventListener('mouseleave', function () {
    infoBtn.classList.remove('hover'); gearBtn.classList.remove('hover');
    if (cornerGear) cornerGear.classList.remove('hover');
    player.classList.remove('pointed');
  });

  var rigEl = $('rig'), infoEl = $('infoPanel');
  function placeInfo() {
    var b = player.getBoundingClientRect(), w = infoEl.offsetWidth, gap = b.height * 1.7 / 14;
    var area = $('stage').getBoundingClientRect();
    var left = b.right + gap + w > area.right && b.left - gap - w >= area.left;
    if ($('stage').classList.contains('display'))
      infoEl.style.left = !left && b.right + gap + w > area.right ? (area.right - b.left - w) + 'px' : '';
    if (left !== rigEl.classList.contains('info-left')) rigEl.classList.toggle('info-left', left);
  }

  window.addEventListener('click', function (e) {
    if (PREVIEW) return;
    var sp = panel();
    if (sp && sp.owns(e)) return;                          // a click inside the settings panel is the panel's
    // The gear opens and closes the settings; they and the track info never show together.
    if (sp && (overGearBtn(e) || overCornerGear(e))) {
      body.classList.remove('info-open');
      sp.toggle();
      return;
    }
    if (sp && sp.isOpen()) sp.close();                     // a click anywhere else puts the settings away
    if (!media.title) return;
    // The info panel opens from the "i" button only; once open, a click anywhere on the card closes it.
    if (body.classList.contains('info-open')) { if (inPlayer(e)) body.classList.remove('info-open'); }
    else if (overInfoBtn(e)) body.classList.add('info-open');
  });

  function onThumbnail(e) { setThumbnail((e && e.thumbnail) || ''); }

  function onPlayback(e) {
    var mi = window.wallpaperMediaIntegration || {};
    var PLAYING = mi.PLAYBACK_PLAYING !== undefined ? mi.PLAYBACK_PLAYING
      : (mi.playback && mi.playback.PLAYING !== undefined ? mi.playback.PLAYING : 1);
    var was = media.playing;
    var now = performance.now();
    if (was) media.pos += (now - media.stamp) / 1000;
    media.stamp = now;
    media.playing = !!e && e.state === PLAYING;
    renderStatus();
  }

  function onTimeline(e) {
    if (!e) return;
    var p = Number(e.position) || 0, d = Number(e.duration) || 0;
    // NetEase can report (position 0, duration 0) every second even while
    // playing. Applying it would reset the local clock each time, so the bar
    // flickers between 0 and 1. Ignore that useless pair and keep counting up.
    if (d > 0 || p > 0.5) {
      media.pos = p;
      media.stamp = performance.now();
    }
    if (d > 0) media.dur = d;
  }

  /* A few players publish the position but no EndTime. Fall back to the catalog or
   * to the last synced lyric line so the progress bar can still be drawn. */
  function normSimple(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }
  var durSeq = 0;
  function lookupCatalogDuration(title, artist, myTitle) {
    var name = '__cosmoDur' + (++durSeq), done = false;
    var s = document.createElement('script');
    function finish(d) {
      if (done) return;
      done = true;
      clearTimeout(t);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      if (s.parentNode) s.parentNode.removeChild(s);
      if (myTitle !== media.title) return;        // the user already skipped away
      var want = normSimple(title), who = normSimple(artist);
      ((d && d.results) || []).forEach(function (r) {
        if (media.fallbackDur > 0) return;
        var n = normSimple(r.trackName || '');
        if (n && (n === want || n.indexOf(want) >= 0 || want.indexOf(n) >= 0) &&
            (!who || normSimple(r.artistName || '').indexOf(who) >= 0)) {
          media.fallbackDur = (r.trackTimeMillis || 0) / 1000;
        }
      });
    }
    var t = setTimeout(function () { finish(null); }, 7000);
    window[name] = finish;
    s.onerror = function () { finish(null); };
    s.src = 'https://itunes.apple.com/search?entity=song&limit=12&country=us&term=' +
      encodeURIComponent(title + ' ' + artist) + '&callback=' + name;
    document.head.appendChild(s);
  }

  /* Windows media sessions often expose only a 108px thumbnail. When the
   * catalogs (iTunes/Deezer) have no match, try the Chinese catalogs: NetEase
   * first, then QQ Music. A source that rate-limits us is backed off so we do
   * not make the throttling worse on every track change. */
  /* Deezer (the old source of ReplayGain / BPM reference) is unreachable from
   * mainland China. QQ Music exposes the same numbers in its song detail:
   * volume.gain (ReplayGain dB), volume.lra, and bpm. Look them up by songmid. */
  function lookupQQAudioInfo(title, artist, myTitle) {
    if (typeof window.cosmoFetch !== 'function') return;
    var q = encodeURIComponent(title + ' ' + artist);
    window.cosmoFetch('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' + q + '&format=json&n=10&p=1', function (body) {
      if (myTitle !== media.title) return;
      var d = null;
      try { d = JSON.parse(body); } catch (e) { return; }
      var songs = (d && d.data && d.data.song && d.data.song.list) || [];
      var want = normSimple(title), who = normSimple(artist), pick = null, best = -1e9;
      songs.forEach(function (s) {
        var n = normSimple(s.songname || s.name || ''), score = 0;
        if (n === want) score = 100;
        else if (n.indexOf(want) >= 0 || want.indexOf(n) >= 0) score = 30;
        else return;
        if (who && normSimple((s.singer || []).map(function (a) { return a.name || ''; }).join(' ')).indexOf(who) >= 0) score += 60;
        if (score > best) { best = score; pick = s; }
      });
      if (!pick || !pick.songmid || best < 90) return;
      window.cosmoFetch('https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=' +
        encodeURIComponent(pick.songmid) + '&format=json', function (b2) {
        if (myTitle !== media.title) return;
        var dd = null;
        try { dd = JSON.parse(b2); } catch (e) { return; }
        var s = dd && dd.data && dd.data[0];
        if (!s) return;
        var v = s.volume || {}, gain = v.gain, bpm = Number(s.bpm) || 0;
        // Fill into the info object so the info panel shows BPM too.
        var info = media.info || {};
        if (typeof gain === 'number' && info.gain === undefined) info.gain = gain;
        if (bpm > 0 && !info.bpm) info.bpm = bpm;
        if (s.album && s.album.name && !info.album) info.album = s.album.name;
        if (typeof gain === 'number' || bpm > 0) {
          media.info = info;
          renderInfoPanel();
          window.Analyzer.setReference(info.bpm || 0, info.gain);
        }
      });
    });
  }

  var coverBackoff = { netease: 0, qq: 0 };
  var coverLookupKey = '', coverLookupTries = 0, coverFound = false;
  function coverFrom(pic) {
    if (!pic) return;
    coverFound = true;
    var info = media.info || {};
    info.cover = pic;
    media.info = info;
    media.hdShown = false;
    maybeHd();
  }
  function lookupCoverFallback(title, artist, myTitle, stage) {
    if (typeof window.cosmoFetch !== 'function') return;
    // At most two attempts per track (initial + one retry after the thumbnail
    // arrives). Prevents hammering the API when both catalogs miss.
    var key = title + '\n' + artist;
    if (key !== coverLookupKey) { coverLookupKey = key; coverLookupTries = 0; coverFound = false; }
    if (coverFound || coverLookupTries >= 2) return;
    if (stage === 0) coverLookupTries++;   // count only top-level passes, not source fallbacks
    stage = stage || 0;
    var q = encodeURIComponent(title + ' ' + artist), now = performance.now();
    // NetEase: search -> song detail -> album.picUrl (1000px).
    if (stage === 0 && now >= coverBackoff.netease) {
      window.cosmoFetch('https://music.163.com/api/search/get?type=1&s=' + q + '&offset=0&limit=20', function (body) {
        if (myTitle !== media.title) return;
        var d = null;
        try { d = JSON.parse(body); } catch (e) { coverBackoff.netease = now + 120000; return lookupCoverFallback(title, artist, myTitle, 1); }
        if (d && d.code === 405) { coverBackoff.netease = now + 180000; return lookupCoverFallback(title, artist, myTitle, 1); }  // rate limited
        var songs = (d && d.result && d.result.songs) || [];
        var want = normSimple(title), who = normSimple(artist), pick = null, best = -1e9;
        songs.forEach(function (s) {
          var n = normSimple(s.name || ''), score = 0;
          if (n === want) score = 100;
          else if (n.indexOf(want) >= 0 || want.indexOf(n) >= 0) score = 30;
          else return;
          if (who && normSimple((s.artists || []).map(function (a) { return a.name || ''; }).join(' ')).indexOf(who) >= 0) score += 60;
          if (score > best) { best = score; pick = s; }
        });
        if (pick && pick.id && best >= 90) {
          window.cosmoFetch('https://music.163.com/api/song/detail?ids=[' + pick.id + ']', function (b2) {
            if (myTitle !== media.title) return;
            var dd = null;
            try { dd = JSON.parse(b2); } catch (e) { return lookupCoverFallback(title, artist, myTitle, 1); }
            var song = (dd && dd.songs || [])[0];
            // The detail call also carries the official duration (ms). Feed it to
            // the lyric matcher as a catalog fallback so same-title versions can
            // still be told apart when SMTC has no EndTime.
            if (song && song.duration && !media.dur && !media.fallbackDur)
              media.fallbackDur = song.duration / 1000;
            var pic = song && song.album && song.album.picUrl;
            if (pic) return coverFrom(pic);
            lookupCoverFallback(title, artist, myTitle, 1);
          });
        } else lookupCoverFallback(title, artist, myTitle, 1);
      });
      return;
    }
    // QQ Music: search -> albummid -> 800px artwork (no CORS, but displayed).
    if (stage === 1 && now >= coverBackoff.qq) {
      window.cosmoFetch('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' + q + '&format=json&n=10&p=1', function (body) {
        if (myTitle !== media.title) return;
        var d = null;
        try { d = JSON.parse(body); } catch (e) { coverBackoff.qq = now + 120000; return; }
        var songs = (d && d.data && d.data.song && d.data.song.list) || [];
        var want = normSimple(title), who = normSimple(artist), pick = null, best = -1e9;
        songs.forEach(function (s) {
          var n = normSimple(s.songname || s.name || ''), score = 0;
          if (n === want) score = 100;
          else if (n.indexOf(want) >= 0 || want.indexOf(n) >= 0) score = 30;
          else return;
          if (who && normSimple((s.singer || []).map(function (a) { return a.name || ''; }).join(' ')).indexOf(who) >= 0) score += 60;
          if (score > best) { best = score; pick = s; }
        });
        if (pick && pick.albummid && best >= 90) {
          coverFrom('https://y.qq.com/music/photo_new/T002R800x800M000' + pick.albummid + '.jpg');
        }
      });
    }
  }

  function effectiveDuration() {
    if (media.dur > 0) return media.dur;
    if (window.Lyrics && window.Lyrics.getEndTime) {
      var le = window.Lyrics.getEndTime();
      if (le > 20) return le + 8;                 // last line + typical outro
    }
    return media.fallbackDur || 0;
  }

  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  var tCur = $('tCur'), tDur = $('tDur'), tFill = $('tFill'), lastCur = '', lastDur = '';
  function renderTimeline(now) {
    var ok = !!media.title;
    player.classList.toggle('no-timeline', !ok);
    if (!ok) return;
    var dur = effectiveDuration();
    var pos = getPosition(now);
    if (dur > 0 && pos > dur) pos = dur;
    var c = fmt(pos), d = dur > 0 ? fmt(dur) : '--:--';
    if (c !== lastCur) { tCur.textContent = lastCur = c; }
    if (d !== lastDur) { tDur.textContent = lastDur = d; }
    tFill.style.transform = 'scaleX(' + (dur > 0 ? pos / dur : 0).toFixed(4) + ')';
  }

  /* ───────── Audio ───────── */
  var BANDS = 64;
  var target = new Float32Array(BANDS);
  var level = new Float32Array(BANDS);
  var audio = { bass: 0, mid: 0, high: 0, energy: 0 };
  var lastAudioAt = 0;

  /* Auto gain. Wallpaper Engine captures the audio after any software volume control
   * (Equalizer APO / Peace preamp, per-app volume, ...), so a system that sets its
   * listening level in software delivers a very small signal here. The gain follows the
   * recent peak level: quick to back off when the signal gets louder, slow (tens of
   * seconds) to rise, so it stays steady within a track. */
  var AGC_MAX = 150, AGC_TARGET = 0.85, AGC_GATE = 0.0006;
  // Start from a tiny reference: the first real signal raises it within a few frames
  // (attack is fast), so the gain is right almost immediately at any input level.
  var agcPeak = AGC_TARGET / AGC_MAX, agcAt = 0, agcLowSince = 0;
  var gained = new Float32Array(128);

  function onAudio(arr) {
    if (!arr || arr.length < 128) return;
    var now = performance.now(), i, gain = 1;
    if (settings.autogain) {
      var peak = 0;
      for (i = 0; i < 128; i++) if (arr[i] > peak) peak = arr[i];
      var dt = agcAt ? Math.min(0.2, (now - agcAt) / 1000) : 0;
      agcAt = now;
      if (peak > agcPeak) {
        agcPeak += (peak - agcPeak) * 0.35;
        agcLowSince = 0;
      } else if (peak > AGC_GATE) { // below the gate (silence) the gain is held
        // Normally the gain rises slowly. If the signal has stayed far below the
        // reference for a few seconds (start-up, or the volume was turned down),
        // catch up quickly instead of taking a minute.
        if (peak > agcPeak / 6) agcLowSince = 0;
        else if (!agcLowSince) agcLowSince = now;
        var tau = agcLowSince && now - agcLowSince > 3000 ? 1.2 : 25;
        agcPeak = Math.max(peak, agcPeak * Math.exp(-dt / tau));
      }
      gain = Math.min(AGC_MAX, AGC_TARGET / Math.max(agcPeak, 1e-5));
      if (gain < 1) gain = 1;
    }
    for (i = 0; i < 128; i++) {
      var g = arr[i] * gain;
      gained[i] = g > 1 ? 1 : (g > 0 ? g : 0);
    }
    for (i = 0; i < BANDS; i++) target[i] = (gained[i] + gained[i + 64]) * 0.5;
    lastAudioAt = now;
    window.Analyzer.onAudio(gained, now);
  }

  function avg(a, from, to) { var s = 0; for (var i = from; i < to; i++) s += a[i]; return s / (to - from); }

  function updateAudio(dt, now) {
    if (now - lastAudioAt > 400) target.fill(0);
    var up = 1 - Math.exp(-dt * 28), down = 1 - Math.exp(-dt * 7);
    for (var i = 0; i < BANDS; i++) {
      var d = target[i] - level[i];
      level[i] += d * (d > 0 ? up : down);
    }
    var r = settings.react;
    var bass = Math.min(1, avg(level, 0, 6) * 1.4 * r);
    var mid = Math.min(1, avg(level, 6, 26) * 2.0 * r);
    var high = Math.min(1, avg(level, 26, 64) * 3.2 * r);
    var s = 1 - Math.exp(-dt * 6); // extra smoothing for the shader inputs
    audio.bass += (bass - audio.bass) * s;
    audio.mid += (mid - audio.mid) * s;
    audio.high += (high - audio.high) * s;
    audio.energy += ((bass * 0.6 + mid * 0.4) - audio.energy) * (1 - Math.exp(-dt * 2));
  }

  /* ───────── Spectrum ───────── */
  var spec = $('spectrum'), sctx = spec.getContext('2d');
  var NBARS = 40, specW = 0, specH = 0;

  function sizeSpectrum() {
    var dpr = window.devicePixelRatio || 1;
    var w = Math.round(spec.clientWidth * dpr), h = Math.round(spec.clientHeight * dpr);
    if (w && h && (w !== specW || h !== specH)) { spec.width = specW = w; spec.height = specH = h; }
  }

  /* Styles: 'bars' (bottom-aligned), 'mirror' (centered bars), 'wave' (filled curve),
     'dots' (a dot riding on each band). */
  var specVals = new Float32Array(NBARS);
  function drawSpectrum() {
    if (!specW || !specH) return;
    sctx.clearRect(0, 0, specW, specH);
    var slot = specW / NBARS;
    var bw = Math.max(1, Math.round(slot * 0.5));
    var rad = bw / 2;
    var fg = getFg();
    var style = settings.specStyle;
    var j, v, h, x, y;
    for (j = 0; j < NBARS; j++) {
      var pos = j / (NBARS - 1) * 54;
      var i0 = Math.floor(pos), fr = pos - i0;
      v = level[i0] * (1 - fr) + level[Math.min(BANDS - 1, i0 + 1)] * fr;
      specVals[j] = Math.pow(Math.min(1, v * (1 + j / NBARS * 1.6) * settings.react), 0.82);
    }
    if (style === 'wave') {
      var lw = Math.max(1, specH * 0.07), top = lw, usable = specH - lw * 1.5;
      var px = function (k) { return k / (NBARS - 1) * specW; };
      var py = function (k) { return top + (1 - specVals[k]) * usable; };
      sctx.beginPath();
      sctx.moveTo(0, py(0));
      for (j = 1; j < NBARS; j++) {
        var mx = (px(j - 1) + px(j)) / 2;
        sctx.bezierCurveTo(mx, py(j - 1), mx, py(j), px(j), py(j));
      }
      sctx.lineWidth = lw;
      sctx.lineJoin = 'round';
      sctx.strokeStyle = 'rgba(' + fg + ',.85)';
      sctx.stroke();
      sctx.lineTo(specW, specH); sctx.lineTo(0, specH); sctx.closePath();
      var g = sctx.createLinearGradient(0, 0, 0, specH);
      g.addColorStop(0, 'rgba(' + fg + ',.32)');
      g.addColorStop(1, 'rgba(' + fg + ',.04)');
      sctx.fillStyle = g;
      sctx.fill();
      return;
    }
    for (j = 0; j < NBARS; j++) {
      v = specVals[j];
      x = Math.round(j * slot + (slot - bw) / 2);
      sctx.fillStyle = 'rgba(' + fg + ',' + (0.3 + 0.6 * v).toFixed(3) + ')';
      sctx.beginPath();
      if (style === 'dots') {
        var r = Math.max(1, bw * 0.62);
        y = specH - r - v * (specH - r * 2);
        sctx.arc(x + bw / 2, y, r, 0, 6.2832);
        sctx.fill();
        continue;
      }
      h = Math.max(bw, v * specH);
      y = style === 'mirror' ? (specH - h) / 2 : specH - h;
      if (sctx.roundRect) sctx.roundRect(x, y, bw, h, rad); else sctx.rect(x, y, bw, h);
      sctx.fill();
    }
  }

  var fgCache = '', fgAt = -1e9;
  function getFg() {
    var now = performance.now();
    if (now - fgAt > 500) { fgCache = getComputedStyle(root).getPropertyValue('--fg').trim() || '20,20,20'; fgAt = now; }
    return fgCache;
  }

  /* ───────── Dust ───────── */
  var dust = $('dust'), dctx = dust.getContext('2d');
  var motes = [], sprite = null, spriteTint = '';

  function sizeDust() {
    dust.width = Math.round(window.innerWidth / 2);
    dust.height = Math.round(window.innerHeight / 2);
    fillDust();
  }
  /* As many motes as the amount option asks for (46 at 100 %). */
  function fillDust() {
    var want = Math.max(0, Math.min(400, Math.round(46 * settings.dustAmount)));
    while (motes.length > want) motes.pop();
    while (motes.length < want && motes.length < 400) {
      motes.push({
        x: Math.random(), y: Math.random(),
        r: 0.0025 + Math.random() * 0.007,
        vx: (Math.random() - 0.5) * 0.004, vy: -(0.003 + Math.random() * 0.01),
        ph: Math.random() * 6.28, a: 0.12 + Math.random() * 0.3
      });
    }
  }

  function makeSprite() {
    var key = rgbStr(dustTint);
    if (sprite && key === spriteTint) return;
    spriteTint = key;
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = 64;
    var c = sprite.getContext('2d');
    var g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(' + key + ',1)');
    g.addColorStop(0.35, 'rgba(' + key + ',.55)');
    g.addColorStop(1, 'rgba(' + key + ',0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  }

  function drawDust(dt, t) {
    if (!settings.particles) return;
    makeSprite();
    var w = dust.width, h = dust.height;
    dctx.clearRect(0, 0, w, h);
    var boost = (1 + audio.energy * 2.5) * settings.dustSpeed;
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      m.x += (m.vx + Math.sin(t * 0.3 + m.ph) * 0.003) * dt * boost;
      m.y += m.vy * dt * boost;
      if (m.y < -0.05) { m.y = 1.05; m.x = Math.random(); }
      if (m.x < -0.05) m.x = 1.05; else if (m.x > 1.05) m.x = -0.05;
      var size = m.r * h * 2 * (1 + audio.high * 0.5);
      dctx.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(t * 0.9 + m.ph * 3)) * (0.75 + audio.high * 0.6);
      dctx.drawImage(sprite, m.x * w - size, m.y * h - size, size * 2, size * 2);
    }
    dctx.globalAlpha = 1;
  }

  /* ───────── Clock ───────── */
  var clockTime = $('clockTime'), clockDate = $('clockDate'), lastClock = '';
  var dateFmt;
  function setDateLocale(loc) {
    try { dateFmt = new Intl.DateTimeFormat(loc || 'en', { weekday: 'long', month: 'long', day: 'numeric' }); }
    catch (e) { dateFmt = null; }
  }
  setDateLocale(navigator.language);

  /* Language of the few words on screen and of the date: 'auto' | 'en' | 'ko' | 'zh'. */
  function setLanguage(l) {
    var lang = resolveLang(l);
    T = STRINGS[lang];
    setDateLocale(l === 'auto' || !l ? navigator.language : { en: 'en-US', ko: 'ko-KR', zh: 'zh-CN' }[lang]);
    lastClock = '';
    renderStatus();
    if (!media.title) titleEl.textContent = T.nothing;
    renderInfoPanel();
    curLang = lang;
    if (panel()) panel().setLang(lang);
  }

  function renderClock() {
    var d = new Date();
    var h = d.getHours(), m = d.getMinutes();
    if (!settings.clock24) h = h % 12 || 12;
    var s = (settings.clock24 && h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    var key = s + d.getDate();
    if (key === lastClock) return;
    lastClock = key;
    clockTime.textContent = s;
    clockDate.textContent = dateFmt ? dateFmt.format(d) : d.toDateString();
  }

  /* ───────── Wallpaper Engine properties ───────── */
  function num(p, fallback) { var n = Number(p.value); return isFinite(n) ? n : fallback; }
  function bool(p) { return p.value === true || p.value === 'true' || p.value === 1; }

  /* The user's own picture as the background. Wallpaper Engine gives a file path
     (empty when the option is cleared). The silk shader stops while a picture is shown. */
  function setBackgroundImage(value) {
    var el = $('bgImage');
    var path = value ? String(value) : '';
    if (!path) { settings.bgImage = false; body.classList.remove('has-bgimage'); return; }
    var url = /^(file|https?|data):/i.test(path) ? path : 'file:///' + path.split('\\').join('/');
    var img = new Image();
    img.onload = function () {
      el.style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '")';
      settings.bgImage = true;
      body.classList.add('has-bgimage');
    };
    img.onerror = function () { settings.bgImage = false; body.classList.remove('has-bgimage'); };
    img.src = url;
  }

  function applyProps(p) {
      if (p.language) setLanguage(String(p.language.value));
      if (p.colormood) { settings.mood = String(p.colormood.value); applyPalette(false); }
      if (p.flowintensity) settings.intensity = num(p.flowintensity, 100) / 100;
      if (p.flowspeed) settings.speed = num(p.flowspeed, 100) / 100;
      if (p.audioreact) settings.react = num(p.audioreact, 100) / 100;
      if (p.autogain) settings.autogain = bool(p.autogain);
      if (p.mouseinteract) settings.mouse = bool(p.mouseinteract);
      if (p.quality) window.Flow.setQuality(num(p.quality, 0.5));
      if (p.particles) {
        settings.particles = bool(p.particles);
        body.classList.toggle('no-dust', !settings.particles);
      }
      if (p.playerscale) root.style.setProperty('--scale', String(num(p.playerscale, 100) / 100));
      if (p.playerx) root.style.setProperty('--px', String(num(p.playerx, 50)));
      if (p.playery) root.style.setProperty('--py', String(num(p.playery, 50)));
      if (p.idletheme) { settings.idleDark = String(p.idletheme.value) === 'dark'; applyPalette(false); }
      if (p.bgimage) setBackgroundImage(p.bgimage.value);
      if (p.bgdim) $('bgImage').style.setProperty('--dim', String(num(p.bgdim, 25) / 100));
      if (p.bgblur) $('bgImage').style.setProperty('--blur', num(p.bgblur, 0) + 'px');
      if (p.glassblur) body.classList.toggle('no-blur', !bool(p.glassblur));
      if (p.showspectrum) body.classList.toggle('hide-spectrum', !bool(p.showspectrum));
      if (p.spectrumstyle) settings.specStyle = String(p.spectrumstyle.value || 'bars');
      if (p.fixedaccent) settings.fixedAccent = bool(p.fixedaccent);
      if (p.accentcolor) settings.accentRaw = String(p.accentcolor.value || '');
      if (p.fixedaccent || p.accentcolor) {
        // Wallpaper Engine colors are "r g b" with each part 0..1.
        var ac = (settings.accentRaw || '').split(/\s+/).map(Number);
        settings.accent = settings.fixedAccent && ac.length >= 3 && ac.every(isFinite)
          ? ac.slice(0, 3).map(function (c) { return Math.max(0, Math.min(255, c * 255)); }) : null;
        applyPalette(false);
      }
      if (p.playerstyle || p.showvinyl) {
        if (p.playerstyle) settings.compact = String(p.playerstyle.value) === 'compact';
        if (p.showvinyl) settings.vinyl = bool(p.showvinyl);
        body.classList.toggle('compact', !!settings.compact);
        body.classList.toggle('no-vinyl', !settings.compact && settings.vinyl === false);
        specW = specH = 0;
        fitTitle();
      }
      if (p.trackinfo) {
        settings.trackInfo = bool(p.trackinfo);
        window.TrackInfo.setEnabled(settings.trackInfo);
        // Turning it on looks up the current track; off clears what is shown.
        window.TrackInfo.setTrack(settings.trackInfo ? media.title : '', media.artist);
      }
      if (p.hdcover) { settings.hdCover = bool(p.hdcover); maybeHd(); }
      // 'character' (on/off) is the option; 'bgmode' is its older form (a choice of backgrounds).
      if (p.character || p.bgmode) {
        settings.bgMode = (p.character ? bool(p.character) : String(p.bgmode.value) === 'character') ? 'character' : 'silk';
        body.classList.toggle('bg-character', settings.bgMode === 'character');
        applyPalette(false);
      }
      if (p.charwind) window.Character.setOptions({ wind: (parseFloat(p.charwind.value) || 0) / 100 });
      // Saved values from before this was a slider are true/false.
      if (p.charlight) window.Character.setOptions({ light: typeof p.charlight.value === 'boolean' ? (p.charlight.value ? 1 : 0) : (parseFloat(p.charlight.value) || 0) / 100 });
      if (p.charnod) window.Character.setOptions({ nod: (parseFloat(p.charnod.value) || 0) / 100 });
      if (p.charblink) window.Character.setOptions({ blink: bool(p.charblink) });
      if (p.chareq) window.Character.setOptions({ eq: bool(p.chareq) });
      if (p.analyzerlayout) $('analyzer').setAttribute('data-layout', String(p.analyzerlayout.value || 'full'));
      if (p.showtimeline) body.classList.toggle('hide-timeline', !bool(p.showtimeline));
      if (p.hideidle) settings.hideIdle = bool(p.hideidle);
      if (p.hidepaused) settings.hidePaused = bool(p.hidepaused);
      if (p.hideidle || p.hidepaused) {
        body.classList.toggle('hide-idle', !!settings.hideIdle);
        body.classList.toggle('hide-paused', !!settings.hideIdle && !!settings.hidePaused);
        if (cornerGear && !cornerGearEnabled()) cornerGear.classList.remove('hover');
      }
      if (p.showclock) body.classList.toggle('hide-clock', !bool(p.showclock));
      if (p.clock24h) { settings.clock24 = bool(p.clock24h); lastClock = ''; }
      var clockEl = $('clock');
      if (p.clockx) {
        var cx = num(p.clockx, 100);
        clockEl.style.setProperty('--cx', String(cx / 100));
        clockEl.classList.toggle('align-left', cx < 34);
        clockEl.classList.toggle('align-center', cx >= 34 && cx <= 66);
      }
      if (p.clocky) clockEl.style.setProperty('--cy', String(num(p.clocky, 100) / 100));
      if (p.clocksize) clockEl.style.setProperty('--cs', String(num(p.clocksize, 100) / 100));
      if (p.clockfont) clockEl.setAttribute('data-font', String(p.clockfont.value || 'default'));
      if (p.clockglass) body.classList.toggle('clock-glass', bool(p.clockglass));

      // 水冷读数和时钟同一套定位/缩放：整框移动，5 行各自开关
      var coolerEl = $('cooler');
      if (coolerEl) {
        if (p.cooler) body.classList.toggle('hide-cooler', !bool(p.cooler));
        if (p.coolerx) coolerEl.style.setProperty('--kx', String(num(p.coolerx, 0) / 100));
        if (p.coolery) coolerEl.style.setProperty('--ky', String(num(p.coolery, 100) / 100));
        if (p.coolersize) coolerEl.style.setProperty('--ks', String(num(p.coolersize, 100) / 100));
        if (p.coolerglass) body.classList.toggle('cooler-glass', bool(p.coolerglass));
        if (p.coolertemp) body.classList.toggle('hide-cooler-temp', !bool(p.coolertemp));
        if (p.coolerfan) body.classList.toggle('hide-cooler-fan', !bool(p.coolerfan));
        if (p.coolerload) body.classList.toggle('hide-cooler-load', !bool(p.coolerload));
        if (p.coolerpower) body.classList.toggle('hide-cooler-power', !bool(p.coolerpower));
        if (p.coolerclock) body.classList.toggle('hide-cooler-clock', !bool(p.coolerclock));
      }
      }
      if (p.analyzer) {
        var on = bool(p.analyzer);
        body.classList.toggle('hide-analyzer', !on);
        window.Analyzer.setEnabled(on);
      }
      if (p.lyrics) {
        var ly = bool(p.lyrics);
        body.classList.toggle('hide-lyrics', !ly);
        window.Lyrics.setEnabled(ly);
      }
      if (p.lyricsoffset) window.Lyrics.setOffset(num(p.lyricsoffset, 0));
      // More-lyrics mode needs both values together; fall back to the current
      // value when only one of the two changed.
      if (p.lyricsmore || p.lyricslines) {
        var mo = p.lyricsmore ? bool(p.lyricsmore) : $('lyrics').classList.contains('more');
        var ln = p.lyricslines ? num(p.lyricslines, 4) : (settings.lyricsLines || 4);
        settings.lyricsLines = ln;
        window.Lyrics.setMore(mo, ln);
      }
      if (p.lyricscustom) settings.lyricsCustom = bool(p.lyricscustom);
      if (p.lyricssung) settings.lyricsSung = String(p.lyricssung.value || '');
      if (p.lyricunsung) settings.lyricsUnsung = String(p.lyricunsung.value || '');
      // Hue sliders rewrite the swatch value in settings.js; just refresh here.
      if (p.lyricscustom || p.lyricssung || p.lyricunsung || p.lyrichuesung || p.lyrichueunsung) applyPalette(false);
      if (p.lyricsfont) $('lyrics').setAttribute('data-font', String(p.lyricsfont.value || 'default'));
      if (p.lyricsweight) $('lyrics').setAttribute('data-weight', String(p.lyricsweight.value || 'normal'));
      if (p.lyricsstroke) $('lyrics').setAttribute('data-stroke', String(p.lyricsstroke.value || 'none'));
      if (p.lyricsbilingual) window.Lyrics.setBilingual(bool(p.lyricsbilingual));
      if (p.lyricsx) $('lyrics').style.setProperty('--lx', String(num(p.lyricsx, 50)));
      if (p.lyricsy) $('lyrics').style.setProperty('--ly', String(num(p.lyricsy, 84)));
      // Multi-line vertical spacing (0..100 maps to 0..1.0 × --b).
      if (p.lyricsgap) $('lyrics').style.setProperty('--lg', String(num(p.lyricsgap, 28)));
      // Font size is a point-like number (14..64); 27 is the original 100%.
      if (p.lyricssize) $('lyrics').style.setProperty('--ls', String(num(p.lyricssize, 27) / 27));

      // Options that exist only in the in-page settings panel.
      if (p.bgstyle) { settings.bgStyle = String(p.bgstyle.value); window.Flow.setStyle(settings.bgStyle); }
      if (p.bgscale) settings.bgScale = num(p.bgscale, 100) / 100;
      if (p.bgangle) settings.bgAngle = num(p.bgangle, 0);
      if (p.bgbright) settings.bright = num(p.bgbright, 100) / 100;
      if (p.bgsat) settings.sat = num(p.bgsat, 100) / 100;
      if (p.bgcontrast) settings.contrast = num(p.bgcontrast, 100) / 100;
      if (p.bgvignette) settings.vig = num(p.bgvignette, 22) / 100;
      if (p.bggrain) settings.grain = num(p.bggrain, 100) / 100;
      if (p.bgpalette) settings.bgPalette = String(p.bgpalette.value);
      if (p.bghue) settings.bgHue = num(p.bghue, 220);
      if (p.bgpalette || p.bghue) applyPalette(false);
      if (p.particleamount) { settings.dustAmount = num(p.particleamount, 100) / 100; fillDust(); }
      if (p.particlespeed) settings.dustSpeed = num(p.particlespeed, 100) / 100;
      if (p.glassopacity) { settings.glassA = num(p.glassopacity, 100) / 100; applyPalette(true); }
      if (p.clockdate) body.classList.toggle('hide-date', !bool(p.clockdate));
      if (p.fpslimit) settings.fpsCap = num(p.fpslimit, 0);
      if (p.uiscale) root.style.setProperty('--ss', String(num(p.uiscale, 90) / 100));
      if (cornerGear) {
        if (p.cornergearsize) cornerGear.style.setProperty('--gs', String(num(p.cornergearsize, 100) / 100));
        if (p.cornergearx) cornerGear.style.setProperty('--gx', String(num(p.cornergearx, 100) / 100));
        if (p.cornergeary) cornerGear.style.setProperty('--gy', String(num(p.cornergeary, 100) / 100));
      }
      if (p.settingsbtn) {
        body.classList.toggle('no-gear', !bool(p.settingsbtn));
        if (!bool(p.settingsbtn) && panel() && panel().isOpen()) panel().close();
      }
  }

  window.wallpaperPropertyListener = {
    applyUserProperties: function (p) {
      var sp = panel();
      applyProps(sp ? sp.fromWE(p) : p);
    },
    applyGeneralProperties: function (p) {
      if (p.fps) settings.fps = Number(p.fps) || 0;
    }
  };

  // 宿主每秒推一次水冷读数（来源是 HWiNFO 传感器，见 CosmoWaterBlock.dll）
  window.cosmoCooler = function (d) {
    if (!d) return;
    var t = $('coolerTemp'), f = $('coolerFan'), l = $('coolerLoad'),
        pw = $('coolerPower'), c = $('coolerClock');
    if (t) t.textContent = d.temp >= 0 ? String(d.temp) : '--';
    if (f) f.textContent = d.fan >= 0 ? String(d.fan) : '--';
    if (l) l.textContent = d.load >= 0 ? String(d.load) : '--';
    if (pw) pw.textContent = d.power >= 0 ? String(d.power) : '--';
    if (c) c.textContent = d.clock >= 0 ? String(d.clock) : '--';
  };
  if (window.__coolerLast) window.cosmoCooler(window.__coolerLast);

  window.__cosmo = {
    apply: applyProps, player: player, off: PREVIEW || DIRECTOR, dev: !IN_WE, app: !!window.__cosmoBridge,
    lang: function () { return curLang; },
    presets: PRESETS, huePalette: huePalette,
    hasImage: function () { return !!settings.bgImage; }
  };

  /* ───────── Main loop ───────── */
  var hasGL = window.Flow.init($('bg'));
  if (!hasGL) $('bg').style.display = 'none';
  var hasChar = window.Character.init($('charBg'));

  function onResize() { sizeDust(); specW = specH = 0; }
  window.addEventListener('resize', onResize);
  sizeDust();

  var lastFrame = performance.now(), sizeCheck = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    var elapsed = now - lastFrame;
    var cap = settings.fpsCap > 0 && (!(settings.fps > 0) || settings.fpsCap < settings.fps) ? settings.fpsCap : settings.fps;
    if (cap > 0 && elapsed < 1000 / cap - 1) return;
    lastFrame = now;
    var dt = Math.min(0.1, elapsed / 1000);

    if (demo) demo.tick(now);
    updateAudio(dt, now);
    var charMode = settings.bgMode === 'character' && hasChar;     // over the silk or over the user's picture
    // In character mode the silk still runs: it is the backdrop the picture fades into.
    if (hasGL && !settings.bgImage) window.Flow.frame(dt, PREVIEW ? CALM : audio, settings);
    if (charMode) window.Character.frame(dt, audio, window.Analyzer.getBeat(now), { flow: settings.intensity, speed: settings.speed, bands: level });
    drawDust(dt, now / 1000);
    if (now - sizeCheck > 500) { sizeSpectrum(); placeInfo(); sizeCheck = now; }
    drawSpectrum();
    var pos = getPosition(now);
    window.Analyzer.frame(dt, now, pos, media.title ? media.dur : 0);
    window.Lyrics.frame(pos);
    renderTimeline(now);
    renderClock();
  }

  /* ───────── Demo mode (plain browser, outside Wallpaper Engine) ───────── */
  var demo = null;
  // ?director : no built-in demo; a recording script drives everything through window.__cosmoDemo
  // (used by tools/record-thumb.js to make the Workshop thumbnail).
  if (!IN_WE) {
    if (/[?&]director/.test(location.search)) {
      window.__cosmoDemo = { properties: onProperties, thumbnail: onThumbnail, timeline: onTimeline, playback: onPlayback,
        audio: onAudio, settings: settings };
    } else demo = makeDemo();
  }

  function makeDemo() {
    // Outside Wallpaper Engine only: lets a test drive the media inputs directly.
    window.__cosmoDemo = { properties: onProperties, thumbnail: onThumbnail, timeline: onTimeline, playback: onPlayback };
    var tracks = [
      { title: 'Paper Moon', artist: 'Demo Artist', album: 'White Room', dur: 214,
        cols: ['#f2f1ee', '#4f7fb5', '#15171c', '#eeb08a'],
        lines: ['Paper moon above the bay', 'Hold the light a little longer'] },
      { title: '한밤의 드라이브 (Midnight Drive)', pt: 'Midnight Drive', artist: '데모 아티스트', album: 'Neon Avenue', dur: 187,
        cols: ['#151030', '#e0458f', '#f59a3c', '#5b4bd6'],
        lines: ['City lights are running low', 'Drive until the morning shows'] },
      { title: 'Low Tide', artist: 'Demo Artist — Salt & Cedar', album: '', dur: 251,
        cols: ['#0f5c5a', '#f1e6cf', '#f0785a', '#0a2f33'],
        lines: ['Salt and cedar on the wind', 'Let the tide come rolling in'] },
      { title: 'Signal Red', artist: 'Demo Artist', album: 'Primary', dur: 163,
        cols: ['#d4372c', '#f4c531', '#1b2550', '#f6efe2'],
        lines: ['Paint it loud in signal red', 'Every word we never said'] }
    ];
    // The preview recorder may supply real titles and covers (title, artist, album, dur, img).
    // They live outside the wallpaper folder and are never part of the published files.
    if (PREVIEW && window.__previewTracks) {
      window.__previewTracks.slice(0, tracks.length).forEach(function (p, i) {
        tracks[i].title = p.title; tracks[i].pt = ''; tracks[i].artist = p.artist;
        tracks[i].album = p.album; tracks[i].dur = p.dur || tracks[i].dur; tracks[i].img = p.img;
      });
    }
    var idx = -1, startedAt = 0, playing = true;
    var HOLD = PREVIEW ? 2500 : 30000;
    // ?level=0.02 simulates a system whose volume is turned down in software.
    var lvMatch = /[?&]level=([\d.]+)/.exec(location.search);
    var DEMO_LEVEL = lvMatch ? parseFloat(lvMatch[1]) : 1;

    if (PREVIEW) {
      settings.grain = 0; // film grain compresses badly in a GIF
      // Thumbnail-only resolution badge (never shown in the real wallpaper).
      var badge = document.createElement('div');
      badge.textContent = '4K';
      badge.style.cssText = 'position:fixed;top:calc(3.2*var(--b));right:calc(3.2*var(--b));z-index:9;' +
        'padding:calc(.2*var(--b)) calc(1.7*var(--b)) calc(.5*var(--b));border-radius:calc(1.8*var(--b));' +
        'background:rgba(12,12,15,.9);border:calc(.45*var(--b)) solid #fff;color:#fff;' +
        'font-size:calc(7.4*var(--b));font-weight:800;line-height:1.1;letter-spacing:-.02em;' +
        'box-shadow:0 calc(.6*var(--b)) calc(2*var(--b)) rgba(0,0,0,.35)';
      body.appendChild(badge);
      if (KEEP) body.classList.add('app');   // show the app edition's media buttons
      window.Flow.setFade(0.6);
      window.wallpaperPropertyListener.applyUserProperties((TOGGLE || KEEP) ? {
        playerscale: { value: 205 }, playery: { value: 42 }, quality: { value: '1' },
        flowspeed: { value: 25 },
        particles: { value: false }, showclock: { value: false },
        lyricssize: { value: 57 }, lyricsy: { value: 88 }
      } : CLOSEUP ? {
        playerscale: { value: 225 }, playery: { value: 40 }, quality: { value: '1' },
        flowspeed: { value: 25 }, analyzer: { value: false },
        particles: { value: false }, showclock: { value: false },
        lyricssize: { value: 62 }, lyricsy: { value: 80 }
      } : {
        playerscale: { value: 220 }, playery: { value: 41 }, quality: { value: '1' },
        flowspeed: { value: 25 }, // a slow background keeps frame-to-frame changes (and the GIF) small
        particles: { value: false }, showclock: { value: false },
        lyricssize: { value: 51 }, lyricsy: { value: 87 }
      });
    }

    function cover(cols) {
      var c = document.createElement('canvas');
      c.width = c.height = 320;
      var x = c.getContext('2d');
      x.fillStyle = cols[0]; x.fillRect(0, 0, 320, 320);
      x.fillStyle = cols[1]; x.beginPath(); x.arc(205, 130, 92, 0, 6.3); x.fill();
      x.fillStyle = cols[2]; x.beginPath(); x.moveTo(30, 300); x.lineTo(150, 120); x.lineTo(215, 300); x.fill();
      x.fillStyle = cols[3]; x.beginPath(); x.arc(95, 95, 38, 0, 6.3); x.fill();
      return c.toDataURL('image/png');
    }

    function next() {
      idx = (idx + 1) % tracks.length;
      var t = tracks[idx];
      startedAt = performance.now();
      window.__trackIndex = idx;
      // Only the CSS class is toggled here, so the analyzer keeps measuring while hidden
      // and has its tempo and history ready the moment it opens.
      // Open during tracks 0-1; the recorder starts on track 1, so the loop begins fully open.
      if (TOGGLE) body.classList.toggle('hide-analyzer', !(idx === 0 || idx === 1));
      var at = PREVIEW ? 62 : 0;
      onProperties({
        title: (PREVIEW && t.pt) || t.title,
        artist: PREVIEW ? t.artist.replace('데모 아티스트', 'Demo Artist') : t.artist,
        albumTitle: t.album
      });
      onThumbnail({ thumbnail: t.img || cover(t.cols) });
      onTimeline({ position: at, duration: t.dur });
      onPlayback({ state: playing ? 1 : 2 });
      // Placeholder lines so the karaoke display can be checked without a real song.
      var demoLines = [];
      for (var n = 0; n < 40; n++) {
        demoLines.push(PREVIEW
          ? { t: at + 0.1 + n * 1.25, text: t.lines[n % 2] }
          : { t: 1.5 + n * 3.5, text: n % 6 === 5 ? '' : 'Demo lyric line ' + (n + 1) + ' — sung in time with the track' });
      }
      window.Lyrics.setLines(demoLines);
    }

    window.addEventListener('keydown', function (e) {
      if (e.code === 'Space') { playing = !playing; onPlayback({ state: playing ? 1 : 2 }); }
      else if (e.code === 'ArrowRight') next();
      else if (e.code === 'KeyI') { onProperties({}); onPlayback({ state: 0 }); }
      else if (e.code === 'KeyM') {
        settings.mood = settings.mood === 'auto' ? 'light' : settings.mood === 'light' ? 'dark' : 'auto';
        applyPalette(false);
      }
    });
    if (!PREVIEW) window.addEventListener('click', function (e) {
      var sp = panel();
      if (!inPlayer(e) && !(sp && sp.busy(e))) next();
    });

    var fake = new Float32Array(128);
    setTimeout(next, 50);
    return {
      tick: function (now) {
        var t = now / 1000;
        if (!playing || !media.title) return;
        var beat = Math.pow(0.5 + 0.5 * Math.sin(t * 6.283 * 1.9), 6);
        for (var i = 0; i < 64; i++) {
          var v = Math.exp(-i / 20) * (0.25 + 0.75 * beat) * 0.85
            + 0.2 * Math.exp(-i / 45) * (0.5 + 0.5 * Math.sin(t * 5.1 + i * 0.6))
            + 0.1 * Math.random() * Math.exp(-i / 50);
          var pan = 0.25 * Math.sin(t * 0.7 + i * 0.15);
          fake[i] = v * (1 - pan) * DEMO_LEVEL;
          fake[i + 64] = v * (1 + pan) * DEMO_LEVEL;
        }
        onAudio(fake);
        if (now - startedAt > HOLD) next();
      }
    };
  }

  if (!IN_WE && /[?&]char/.test(location.search)) window.wallpaperPropertyListener.applyUserProperties({ bgmode: { value: 'character' } });

  /* ───────── Boot ───────── */
  // Use effectiveDuration (timeline -> lyric end -> catalog fallback) so the
  // lyric matcher always has a duration to tell same-title versions apart.
  window.Lyrics.init({ getDuration: effectiveDuration });
  window.TrackInfo.init({ onInfo: onTrackInfo, getDuration: function () { return media.dur; } });
  titleEl.textContent = T.nothing;
  renderStatus();
  applyPalette(true);
  renderClock();

  if (IN_WE) {
    window.wallpaperRegisterAudioListener(onAudio);
    if (window.wallpaperRegisterMediaPropertiesListener) window.wallpaperRegisterMediaPropertiesListener(onProperties);
    if (window.wallpaperRegisterMediaThumbnailListener) window.wallpaperRegisterMediaThumbnailListener(onThumbnail);
    if (window.wallpaperRegisterMediaPlaybackListener) window.wallpaperRegisterMediaPlaybackListener(onPlayback);
    if (window.wallpaperRegisterMediaTimelineListener) window.wallpaperRegisterMediaTimelineListener(onTimeline);
  }

  requestAnimationFrame(loop);
})();
