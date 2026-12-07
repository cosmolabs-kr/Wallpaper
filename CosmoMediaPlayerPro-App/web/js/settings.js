/* In-page settings panel. The gear on the card opens it beside the card; every option of the
 * wallpaper is here, grouped in tabs, and changes apply as they are made.
 *
 * Wallpaper Engine gives a web wallpaper mouse clicks and movement only: no keyboard and no
 * wheel. So nothing here scrolls or needs typing: every tab fits on one page, sliders have
 * step buttons for fine values, colors are picked from swatches.
 *
 * The options also exist in Wallpaper Engine's own option list. Both stay usable: the panel's
 * values are kept in localStorage, and a value changed in Wallpaper Engine afterwards replaces
 * the panel's (the newer choice wins). */
window.CosmoSettings = (function () {
  'use strict';
  var C = window.__cosmo, body = document.body, root = document.documentElement;
  if (!C || C.off) { body.classList.add('no-gear'); return null; }
  var APP = !!C.app;                                     // App Edition (CosmoPlayer.exe hosts the page)

  /* ───────── Options ─────────
     t: b = switch, s = slider, c = choice, style = background cards, pal = palette chips,
        sw = accent swatches.  need: 'key' (must be on) or 'key=value'. */
  var DEF = {
    bgstyle: { t: 'style', d: 'silk', o: ['silk', 'aurora', 'bloom', 'waves', 'nebula', 'gradient'] },
    flowintensity: { t: 's', d: 100, min: 0, max: 200, step: 5, u: '%' },
    flowspeed: { t: 's', d: 100, min: 0, max: 300, step: 5, u: '%' },
    bgscale: { t: 's', d: 100, min: 50, max: 250, step: 5, u: '%' },
    bgangle: { t: 's', d: 0, min: -180, max: 180, step: 5, u: '°' },
    mouseinteract: { t: 'b', d: false },

    bgpalette: { t: 'pal', d: 'album', o: ['album', 'midnight', 'sunset', 'ocean', 'forest', 'neon', 'mono', 'rose', 'sand', 'ice', 'custom'] },
    bghue: { t: 's', d: 220, min: 0, max: 360, step: 5, u: '°', hue: true, need: 'bgpalette=custom' },
    colormood: { t: 'c', d: 'auto', o: ['auto', 'light', 'dark'] },
    idletheme: { t: 'c', d: 'dark', o: ['light', 'dark'], need: 'colormood=auto' },
    fixedaccent: { t: 'b', d: false },
    accentcolor: { t: 'sw', d: '0.3 0.55 1', need: 'fixedaccent',
      o: ['1 0.36 0.36', '1 0.58 0.26', '1 0.8 0.3', '0.55 0.85 0.4', '0.25 0.8 0.7', '0.3 0.55 1', '0.5 0.45 1', '0.75 0.45 1', '1 0.45 0.75', '0.92 0.92 0.95'] },

    bgbright: { t: 's', d: 100, min: 40, max: 160, step: 5, u: '%' },
    bgsat: { t: 's', d: 100, min: 0, max: 200, step: 5, u: '%' },
    bgcontrast: { t: 's', d: 100, min: 50, max: 150, step: 5, u: '%' },
    bgvignette: { t: 's', d: 22, min: 0, max: 150, step: 2, u: '%' },
    bggrain: { t: 's', d: 100, min: 0, max: 400, step: 10, u: '%' },
    particles: { t: 'b', d: true },
    particleamount: { t: 's', d: 100, min: 10, max: 400, step: 10, u: '%', need: 'particles' },
    particlespeed: { t: 's', d: 100, min: 0, max: 300, step: 10, u: '%', need: 'particles' },
    quality: { t: 'c', d: '0.5', o: ['0.35', '0.5', '0.75', '1'] },

    bgdim: { t: 's', d: 25, min: 0, max: 90, step: 1, u: '%' },
    bgblur: { t: 's', d: 0, min: 0, max: 40, step: 1, u: '' },

    character: { t: 'b', d: false },
    charwind: { t: 's', d: 40, min: 0, max: 200, step: 5, u: '%', need: 'character' },
    charnod: { t: 's', d: 100, min: 0, max: 200, step: 5, u: '%', need: 'character' },
    charlight: { t: 's', d: 125, min: 0, max: 200, step: 5, u: '%', need: 'character' },
    charblink: { t: 'b', d: true, need: 'character' },
    chareq: { t: 'b', d: true, need: 'character' },

    playerscale: { t: 's', d: 100, min: 50, max: 160, step: 1, u: '%' },
    playerx: { t: 's', d: 50, min: 0, max: 100, step: 1, u: '%' },
    playery: { t: 's', d: 47, min: 0, max: 100, step: 1, u: '%' },
    playerstyle: { t: 'c', d: 'card', o: ['card', 'compact'] },
    showvinyl: { t: 'b', d: true, need: 'playerstyle=card' },
    showtimeline: { t: 'b', d: true },
    glassblur: { t: 'b', d: false },
    glassopacity: { t: 's', d: 100, min: 40, max: 220, step: 5, u: '%' },
    hideidle: { t: 'b', d: false },
    hidepaused: { t: 'b', d: false, need: 'hideidle' },

    showspectrum: { t: 'b', d: true },
    spectrumstyle: { t: 'c', d: 'bars', o: ['bars', 'mirror', 'wave', 'dots'], need: 'showspectrum' },
    analyzer: { t: 'b', d: true },
    analyzerlayout: { t: 'c', d: 'full', o: ['full', 'simple', 'spectrum'], need: 'analyzer' },
    audioreact: { t: 's', d: 100, min: 0, max: 200, step: 5, u: '%' },
    autogain: { t: 'b', d: true },

    lyrics: { t: 'b', d: true },
    lyricsmore: { t: 'b', d: false, need: 'lyrics' },
    lyricslines: { t: 's', d: 4, min: 2, max: 10, step: 1, u: '', need: 'lyricsmore' },
    lyricsgap: { t: 's', d: 28, min: 0, max: 100, step: 1, u: '', need: 'lyricsmore' },
    lyricsfont: { t: 'c', d: 'default', o: ['default', 'yahei', 'hei', 'song', 'kai', 'mono'], need: 'lyrics' },
    lyricssize: { t: 's', d: 27, min: 14, max: 64, step: 1, u: '', need: 'lyrics' },
    lyricsweight: { t: 'c', d: 'normal', o: ['light', 'normal', 'bold', 'heavy'], need: 'lyrics' },
    lyricsstroke: { t: 'c', d: 'none', o: ['none', 'thin', 'thick'], need: 'lyrics' },
    lyricsx: { t: 's', d: 50, min: 0, max: 100, step: 1, u: '%', need: 'lyrics' },
    lyricsy: { t: 's', d: 84, min: 0, max: 100, step: 1, u: '%', need: 'lyrics' },
    lyricsoffset: { t: 's', d: 0, min: -5, max: 5, step: 0.1, u: 's', signed: true, need: 'lyrics' },
    lyricscustom: { t: 'b', d: false, need: 'lyrics' },
    lyricssung: { t: 'sw', d: '0.92 0.92 0.95', need: 'lyricscustom', syncTo: 'lyrichuesung',
      o: ['1 0.36 0.36', '1 0.58 0.26', '1 0.8 0.3', '0.55 0.85 0.4', '0.25 0.8 0.7', '0.3 0.55 1', '0.5 0.45 1', '0.75 0.45 1', '1 0.45 0.75', '0.05 0.05 0.05', '1 1 1'] },
    lyricunsung: { t: 'sw', d: '0.45 0.47 0.52', need: 'lyricscustom', syncTo: 'lyrichueunsung',
      o: ['0.55 0.2 0.2', '0.55 0.32 0.16', '0.55 0.45 0.18', '0.28 0.48 0.24', '0.16 0.46 0.42', '0.18 0.32 0.55', '0.3 0.25 0.55', '0.42 0.26 0.55', '0.15 0.15 0.18', '0.85 0.85 0.88'] },
    lyrichuesung: { t: 's', d: 210, min: 0, max: 360, step: 5, u: '°', hue: true, need: 'lyricscustom', syncSwatch: 'lyricssung' },
    lyrichueunsung: { t: 's', d: 220, min: 0, max: 360, step: 5, u: '°', hue: true, need: 'lyricscustom', syncSwatch: 'lyricunsung' },
    lyricsbilingual: { t: 'b', d: false, need: 'lyrics' },

    showclock: { t: 'b', d: true },
    clock24h: { t: 'b', d: true, need: 'showclock' },
    clockdate: { t: 'b', d: true, need: 'showclock' },
    clocksize: { t: 's', d: 100, min: 50, max: 200, step: 5, u: '%', need: 'showclock' },
    clockx: { t: 's', d: 100, min: 0, max: 100, step: 1, u: '%', need: 'showclock' },
    clocky: { t: 's', d: 100, min: 0, max: 100, step: 1, u: '%', need: 'showclock' },
    clockfont: { t: 'c', d: 'default', o: ['default', 'rounded', 'condensed', 'mono', 'serif'], need: 'showclock' },
    clockglass: { t: 'b', d: false, need: 'showclock' },

    language: { t: 'c', d: 'auto', o: ['auto', 'en', 'ko', 'zh'] },
    trackinfo: { t: 'b', d: true },
    hdcover: { t: 'b', d: true, need: 'trackinfo' },
    fpslimit: { t: 'c', d: '0', o: ['0', '60', '30'] },
    uiscale: { t: 's', d: 90, min: 80, max: 140, step: 5, u: '%' },
    /* 独立设置齿轮：播放器隐藏时才启用，位置/大小可调。 */
    cornergearsize: { t: 's', d: 200, min: 50, max: 200, step: 5, u: '%' },
    cornergearx: { t: 's', d: 100, min: 0, max: 100, step: 1, u: '%' },
    cornergeary: { t: 's', d: 100, min: 0, max: 100, step: 1, u: '%' },

       5 行读数各自开关，但位置/大小是整框的（和时钟一致）。 */
    cooler: { t: 'b', d: true },
    coolertemp: { t: 'b', d: true, need: 'cooler' },
    coolerfan: { t: 'b', d: true, need: 'cooler' },
    coolerload: { t: 'b', d: true, need: 'cooler' },
    coolerpower: { t: 'b', d: false, need: 'cooler' },
    coolerclock: { t: 'b', d: false, need: 'cooler' },
    coolersize: { t: 's', d: 100, min: 50, max: 200, step: 5, u: '%', need: 'cooler' },
    coolerx: { t: 's', d: 6, min: 0, max: 100, step: 1, u: '%', need: 'cooler' },
    coolery: { t: 's', d: 100, min: 0, max: 100, step: 1, u: '%', need: 'cooler' },
    coolerglass: { t: 'b', d: false, need: 'cooler' }
  };

  /* Tabs follow what is on the screen. A '#name' row is a line of small print. */
  var TABS = [
    { id: 'bg', subs: [
      { id: 'style', rows: ['bgstyle', 'flowintensity', 'flowspeed', 'bgscale', 'bgangle', 'mouseinteract'] },
      { id: 'color', rows: ['bgpalette', 'bghue', 'colormood', 'idletheme', 'fixedaccent', 'accentcolor'] },
      { id: 'fx', rows: ['bgbright', 'bgsat', 'bgcontrast', 'bgvignette', 'bggrain', 'particles', 'particleamount', 'particlespeed', 'quality'] },
      { id: 'image', rows: ['#image', 'bgdim', 'bgblur'] }
    ] },
    { id: 'char', rows: ['character', 'charwind', 'charnod', 'charlight', 'charblink', 'chareq', '#char'] },
    { id: 'player', rows: ['playerscale', 'playerx', 'playery', 'playerstyle', 'showvinyl', 'showtimeline', 'glassblur', 'glassopacity', 'hideidle', 'hidepaused'] },
    { id: 'audio', rows: ['showspectrum', 'spectrumstyle', 'analyzer', 'analyzerlayout', 'audioreact', 'autogain'] },
    { id: 'lyrics', subs: [
      { id: 'style', rows: ['lyrics', 'lyricsmore', 'lyricslines', 'lyricsgap', 'lyricsx', 'lyricsy', 'lyricsoffset', 'lyricsbilingual', '#lyrics'] },
      { id: 'color', rows: ['lyricscustom', 'lyricssung', 'lyricunsung', 'lyrichuesung', 'lyrichueunsung'] },
      { id: 'font', rows: ['lyricsfont', 'lyricssize', 'lyricsweight', 'lyricsstroke'] }
    ] },
    { id: 'clock', rows: ['showclock', 'clock24h', 'clockdate', 'clocksize', 'clockx', 'clocky', 'clockfont', 'clockglass'] },
    { id: 'general', subs: [
      { id: 'common', rows: ['language', 'trackinfo', 'hdcover', 'fpslimit', 'uiscale', 'cornergearsize', 'cornergearx', 'cornergeary', '#general', '#github'] }
    ] }
  ];

  /* App Edition: there is no Wallpaper Engine option list, so the picture is chosen here (the host
     program shows the file dialog) and the program can look for a newer release. */
  if (APP) {
    DEF.bgimage = { t: 'f', d: '' };
    DEF.bgdim.need = DEF.bgblur.need = 'bgimage';
    TABS[0].subs[3].rows = ['bgimage', 'bgdim', 'bgblur', '#imageApp'];
    // subs[0] 是水冷，通用在 subs[1]
    TABS[6].subs[1].rows = ['language', 'trackinfo', 'hdcover', 'fpslimit', 'uiscale', 'cornergearsize', 'cornergearx', 'cornergeary'];
  }

  /* ───────── Words ───────── */
  var L = {
    en: {
      title: 'Settings', close: 'Close', resetTab: 'Reset this tab', resetAll: 'Reset everything', again: 'Click again to reset', reset: 'Back to default',
      tab: { bg: 'Background', char: 'Character', player: 'Player', audio: 'Analyzer', lyrics: 'Lyrics', clock: 'Clock', general: 'Features' },
      sub: { style: 'Style', color: 'Colors', font: 'Font', fx: 'Effects', image: 'Image', common: 'General', cooler: 'Cooler' },
      k: {
        bgstyle: 'Background style', flowintensity: 'Motion', flowspeed: 'Speed', bgscale: 'Pattern size', bgangle: 'Direction', mouseinteract: 'Reacts to the mouse',
        bgpalette: 'Palette', bghue: 'Hue', colormood: 'Mood', idletheme: 'When nothing plays', fixedaccent: 'Fixed accent color', accentcolor: 'Accent color',
        bgbright: 'Brightness', bgsat: 'Saturation', bgcontrast: 'Contrast', bgvignette: 'Vignette', bggrain: 'Film grain', particles: 'Floating particles',
        particleamount: 'Particle amount', particlespeed: 'Particle speed', quality: 'Render quality', bgdim: 'Image dimming', bgblur: 'Image blur',
        character: 'Show character', charwind: 'Wind', charnod: 'Nod to the beat', charlight: 'Beat light', charblink: 'Blinking', chareq: 'Headphone equalizer',
        playerscale: 'Size', playerx: 'Position X', playery: 'Position Y', playerstyle: 'Shape', showvinyl: 'Vinyl disc', showtimeline: 'Progress bar',
        glassblur: 'Glass blur', glassopacity: 'Glass opacity', hideidle: 'Hide when nothing plays', hidepaused: 'Hide while paused',
        showspectrum: 'Spectrum on the card', spectrumstyle: 'Spectrum style', analyzer: 'Analyzer panel', analyzerlayout: 'Panel layout', audioreact: 'Audio reactivity', autogain: 'Auto gain',
        lyrics: 'Karaoke lyrics', lyricsfont: 'Font', lyricssize: 'Size', lyricsweight: 'Weight', lyricsstroke: 'Outline',
        lyricsmore: 'Show more lyrics', lyricslines: 'Lines shown', lyricsgap: 'Line spacing', lyricsx: 'Position X',
        lyricsy: 'Position Y', lyricsoffset: 'Timing',
        lyricscustom: 'Custom lyric colors', lyricssung: 'Sung color', lyricunsung: 'Unsung color',
        lyrichuesung: 'Sung hue', lyrichueunsung: 'Unsung hue',
        lyricsbilingual: 'Show translation',
        showclock: 'Show clock', clock24h: '24-hour clock', clockdate: 'Date', clocksize: 'Size', clockx: 'Position X', clocky: 'Position Y', clockfont: 'Font', clockglass: 'Glass box',
        language: 'Language', trackinfo: 'Online track info', hdcover: 'HD cover', fpslimit: 'Frame rate', uiscale: 'Settings size',
        cornergearsize: 'Corner gear size', cornergearx: 'Corner gear X', cornergeary: 'Corner gear Y',
        coolerload: 'CPU usage', coolerpower: 'CPU power', coolerclock: 'CPU clock', coolersize: 'Size', coolerx: 'Position X',
        coolery: 'Position Y', coolerglass: 'Glass box'
      },
      o: {
        'bgstyle:silk': 'Silk', 'bgstyle:aurora': 'Aurora', 'bgstyle:bloom': 'Bloom', 'bgstyle:waves': 'Waves', 'bgstyle:nebula': 'Nebula', 'bgstyle:gradient': 'Gradient',
        'bgpalette:album': 'Album colors', 'bgpalette:midnight': 'Midnight', 'bgpalette:sunset': 'Sunset', 'bgpalette:ocean': 'Ocean', 'bgpalette:forest': 'Forest',
        'bgpalette:neon': 'Neon', 'bgpalette:mono': 'Mono', 'bgpalette:rose': 'Rose', 'bgpalette:sand': 'Sand', 'bgpalette:ice': 'Ice', 'bgpalette:custom': 'Custom hue',
        'colormood:auto': 'Auto', 'colormood:light': 'Light', 'colormood:dark': 'Dark', 'idletheme:light': 'Light', 'idletheme:dark': 'Dark',
        'quality:0.35': 'Low', 'quality:0.5': 'Medium', 'quality:0.75': 'High', 'quality:1': 'Ultra',
        'playerstyle:card': 'Card', 'playerstyle:compact': 'Compact',
        'spectrumstyle:bars': 'Bars', 'spectrumstyle:mirror': 'Mirror', 'spectrumstyle:wave': 'Wave', 'spectrumstyle:dots': 'Dots',
        'analyzerlayout:full': 'Full', 'analyzerlayout:simple': 'Simple', 'analyzerlayout:spectrum': 'Spectrum',
        'clockfont:default': 'Thin', 'clockfont:rounded': 'Bold', 'clockfont:condensed': 'Narrow', 'clockfont:mono': 'Mono', 'clockfont:serif': 'Serif',
        'lyricsfont:default': 'Default', 'lyricsfont:yahei': 'YaHei', 'lyricsfont:hei': 'Hei', 'lyricsfont:song': 'Song', 'lyricsfont:kai': 'Kai', 'lyricsfont:mono': 'Mono',
        'lyricsweight:light': 'Light', 'lyricsweight:normal': 'Regular', 'lyricsweight:bold': 'Bold', 'lyricsweight:heavy': 'Heavy',
        'lyricsstroke:none': 'None', 'lyricsstroke:thin': 'Thin', 'lyricsstroke:thick': 'Thick',
        'language:auto': 'Auto', 'language:en': 'English', 'language:ko': '한국어', 'language:zh': '中文',
        'fpslimit:0': 'No limit', 'fpslimit:60': '60', 'fpslimit:30': '30'
      },
      note: {
        imageOn: 'Your own picture is the background now. The styles and effects of the other pages come back when it is cleared.',
        imageOff: 'Choose your own picture with "Custom background image" in Wallpaper Engine\'s options. It replaces the animated background; the character can stand in front of it.',
        char: 'While music plays she closes her eyes and nods to the beat. She stands in front of any background, also your own picture.',
        lyrics: 'Lyrics use a local "Title - Artist.lrc" file first, then NetEase / Kugou through the host app, then lrclib.net. Put your own .lrc files in the lyrics folder. Turn on "Custom lyric colors" to pick the sung and unsung colors separately.',
        general: 'Online track info asks iTunes and Deezer by title and artist. These settings are kept on this PC; an option changed in Wallpaper Engine afterwards takes over.'
      }
    },
    ko: {
      title: '설정', close: '닫기', resetTab: '이 탭 초기화', resetAll: '모두 초기화', again: '한 번 더 누르면 초기화', reset: '기본값으로',
      tab: { bg: '배경', char: '캐릭터', player: '플레이어', audio: '분석', lyrics: '가사', clock: '시계', general: '기능' },
      sub: { style: '스타일', color: '색상', font: '글꼴', fx: '효과', image: '이미지', common: '일반', cooler: '수랭' },
      k: {
        bgstyle: '배경 스타일', flowintensity: '움직임 세기', flowspeed: '속도', bgscale: '무늬 크기', bgangle: '방향', mouseinteract: '마우스 반응',
        bgpalette: '색 팔레트', bghue: '색상(Hue)', colormood: '색 분위기', idletheme: '재생 중이 아닐 때', fixedaccent: '강조색 고정', accentcolor: '강조색',
        bgbright: '밝기', bgsat: '채도', bgcontrast: '대비', bgvignette: '비네트', bggrain: '필름 그레인', particles: '떠다니는 입자',
        particleamount: '입자 개수', particlespeed: '입자 속도', quality: '렌더 품질', bgdim: '이미지 어둡게', bgblur: '이미지 흐림',
        character: '캐릭터 표시', charwind: '바람 세기', charnod: '비트 끄덕임', charlight: '비트 조명', charblink: '눈 깜빡임', chareq: '헤드폰 이퀄라이저',
        playerscale: '크기', playerx: '가로 위치', playery: '세로 위치', playerstyle: '모양', showvinyl: '바이닐 디스크', showtimeline: '진행 막대',
        glassblur: '유리 흐림', glassopacity: '유리 불투명도', hideidle: '음악 없으면 숨김', hidepaused: '일시정지 때도 숨김',
        showspectrum: '카드 스펙트럼', spectrumstyle: '스펙트럼 모양', analyzer: '분석 패널', analyzerlayout: '패널 구성', audioreact: '소리 반응', autogain: '자동 음량 보정',
        lyrics: '노래방 가사', lyricsfont: '글꼴', lyricssize: '크기', lyricsweight: '굵기', lyricsstroke: '외곽선',
        lyricsmore: '가사 더 보기', lyricslines: '표시 줄 수', lyricsgap: '줄 간격', lyricsx: '가로 위치',
        lyricsy: '세로 위치', lyricsoffset: '싱크 조정',
        lyricscustom: '사용자 지정 가사 색상', lyricssung: '불린 가사 색상', lyricunsung: '안 불린 가사 색상',
        lyrichuesung: '불린 색상', lyrichueunsung: '안 불린 색상',
        lyricsbilingual: '번역 표시',
        showclock: '시계 표시', clock24h: '24시간제', clockdate: '날짜', clocksize: '크기', clockx: '가로 위치', clocky: '세로 위치', clockfont: '글꼴', clockglass: '유리 상자',
        language: '언어', trackinfo: '온라인 곡 정보', hdcover: '고화질 커버', fpslimit: '프레임 제한', uiscale: '설정창 크기',
        cornergearsize: '모서리 톱니 크기', cornergearx: '모서리 톱니 X', cornergeary: '모서리 톱니 Y',
        coolerload: 'CPU 사용률', coolerpower: 'CPU 전력', coolerclock: 'CPU 클럭', coolersize: '크기', coolerx: '가로 위치',
        coolery: '세로 위치', coolerglass: '유리 상자'
      },
      o: {
        'bgstyle:silk': '실크', 'bgstyle:aurora': '오로라', 'bgstyle:bloom': '블룸', 'bgstyle:waves': '웨이브', 'bgstyle:nebula': '네뷸라', 'bgstyle:gradient': '그라디언트',
        'bgpalette:album': '앨범 색', 'bgpalette:midnight': '미드나이트', 'bgpalette:sunset': '선셋', 'bgpalette:ocean': '오션', 'bgpalette:forest': '포레스트',
        'bgpalette:neon': '네온', 'bgpalette:mono': '모노', 'bgpalette:rose': '로즈', 'bgpalette:sand': '샌드', 'bgpalette:ice': '아이스', 'bgpalette:custom': '직접 고르기',
        'colormood:auto': '자동', 'colormood:light': '밝게', 'colormood:dark': '어둡게', 'idletheme:light': '밝게', 'idletheme:dark': '어둡게',
        'quality:0.35': '낮음', 'quality:0.5': '중간', 'quality:0.75': '높음', 'quality:1': '최고',
        'playerstyle:card': '카드', 'playerstyle:compact': '컴팩트',
        'spectrumstyle:bars': '막대', 'spectrumstyle:mirror': '대칭', 'spectrumstyle:wave': '물결', 'spectrumstyle:dots': '점',
        'analyzerlayout:full': '전체', 'analyzerlayout:simple': '간단', 'analyzerlayout:spectrum': '스펙트럼',
        'clockfont:default': '얇게', 'clockfont:rounded': '굵게', 'clockfont:condensed': '좁게', 'clockfont:mono': '고정폭', 'clockfont:serif': '세리프',
        'lyricsfont:default': '기본', 'lyricsfont:yahei': '야헤이', 'lyricsfont:hei': '헤이', 'lyricsfont:song': '송', 'lyricsfont:kai': '카이', 'lyricsfont:mono': '고정폭',
        'lyricsweight:light': '얇게', 'lyricsweight:normal': '보통', 'lyricsweight:bold': '굵게', 'lyricsweight:heavy': '매우 굵게',
        'lyricsstroke:none': '없음', 'lyricsstroke:thin': '가늘게', 'lyricsstroke:thick': '굵게',
        'language:auto': '자동', 'language:en': 'English', 'language:ko': '한국어', 'language:zh': '中文',
        'fpslimit:0': '제한 없음', 'fpslimit:60': '60', 'fpslimit:30': '30'
      },
      note: {
        imageOn: '지금은 사용자 이미지가 배경입니다. 이미지를 비우면 다른 페이지의 스타일과 효과가 다시 보입니다.',
        imageOff: '사용자 이미지는 Wallpaper Engine 옵션의 "사용자 배경 이미지"에서 고릅니다. 움직이는 배경 대신 쓰이며, 캐릭터는 그 앞에 설 수 있습니다.',
        char: '음악이 나오면 눈을 감고 비트에 맞춰 끄덕입니다. 어떤 배경 위에도, 사용자 이미지 위에도 설 수 있습니다.',
        lyrics: '가사는 로컬 "제목 - 가수.lrc" 파일, 호스트 앱을 통한 NetEase / Kugou, lrclib.net 순으로 찾습니다. 직접 만든 .lrc 파일은 lyrics 폴더에 넣으세요. "사용자 지정 가사 색상"을 켜면 불린/안 불린 색상을 각각 고를 수 있습니다.',
        general: '온라인 곡 정보는 제목과 가수로 iTunes와 Deezer에 물어봅니다. 여기서 바꾼 설정은 이 PC에 저장되며, 그 뒤에 Wallpaper Engine 옵션에서 바꾼 항목은 그 값이 적용됩니다.'
      }
    },
    zh: {
      title: '设置', close: '关闭', resetTab: '重置此页', resetAll: '全部重置', again: '再点一次即重置', reset: '恢复默认',
      tab: { bg: '背景', char: '角色', player: '播放器', audio: '分析', lyrics: '歌词', clock: '时钟', general: '功能' },
      sub: { style: '样式', color: '颜色', font: '字体', fx: '效果', image: '图片', common: '通用', cooler: '水冷' },
      k: {
        bgstyle: '背景样式', flowintensity: '动态强度', flowspeed: '速度', bgscale: '图案大小', bgangle: '方向', mouseinteract: '鼠标互动',
        bgpalette: '调色板', bghue: '色相', colormood: '色彩氛围', idletheme: '无播放时', fixedaccent: '固定强调色', accentcolor: '强调色',
        bgbright: '亮度', bgsat: '饱和度', bgcontrast: '对比度', bgvignette: '暗角', bggrain: '胶片颗粒', particles: '漂浮粒子',
        particleamount: '粒子数量', particlespeed: '粒子速度', quality: '渲染画质', bgdim: '图片变暗', bgblur: '图片模糊',
        character: '显示角色', charwind: '风力', charnod: '随节拍点头', charlight: '节拍光效', charblink: '眨眼', chareq: '耳机均衡器',
        playerscale: '大小', playerx: '水平位置', playery: '垂直位置', playerstyle: '形状', showvinyl: '黑胶唱片', showtimeline: '进度条',
        glassblur: '玻璃模糊', glassopacity: '玻璃不透明度', hideidle: '无播放时隐藏', hidepaused: '暂停时也隐藏',
        showspectrum: '卡片频谱', spectrumstyle: '频谱样式', analyzer: '分析面板', analyzerlayout: '面板布局', audioreact: '音频响应', autogain: '自动增益',
        lyrics: '卡拉OK歌词', lyricsfont: '字体', lyricssize: '字号', lyricsweight: '字粗', lyricsstroke: '描边',
        lyricsmore: '显示更多歌词', lyricslines: '显示句数', lyricsgap: '歌词间距', lyricsx: '横向位置',
        lyricsy: '垂直位置', lyricsoffset: '时间偏移',
        lyricscustom: '自定义歌词颜色', lyricssung: '已播放颜色', lyricunsung: '未播放颜色',
        lyrichuesung: '已播放色相', lyrichueunsung: '未播放色相',
        lyricsbilingual: '显示翻译',
        showclock: '显示时钟', clock24h: '24小时制', clockdate: '日期', clocksize: '大小', clockx: '水平位置', clocky: '垂直位置', clockfont: '字体', clockglass: '玻璃底框',
        language: '语言', trackinfo: '在线曲目信息', hdcover: '高清封面', fpslimit: '帧率限制', uiscale: '设置面板大小',
        cornergearsize: '角落齿轮大小', cornergearx: '角落齿轮水平位置', cornergeary: '角落齿轮垂直位置',
        coolerload: 'CPU 占用', coolerpower: 'CPU 功耗', coolerclock: 'CPU 频率', coolersize: '大小', coolerx: '水平位置',
        coolery: '垂直位置', coolerglass: '玻璃底框'
      },
      o: {
        'bgstyle:silk': '丝绸', 'bgstyle:aurora': '极光', 'bgstyle:bloom': '光晕', 'bgstyle:waves': '波浪', 'bgstyle:nebula': '星云', 'bgstyle:gradient': '渐变',
        'bgpalette:album': '专辑颜色', 'bgpalette:midnight': '午夜', 'bgpalette:sunset': '日落', 'bgpalette:ocean': '海洋', 'bgpalette:forest': '森林',
        'bgpalette:neon': '霓虹', 'bgpalette:mono': '黑白', 'bgpalette:rose': '玫瑰', 'bgpalette:sand': '沙色', 'bgpalette:ice': '冰蓝', 'bgpalette:custom': '自选色相',
        'colormood:auto': '自动', 'colormood:light': '明亮', 'colormood:dark': '深色', 'idletheme:light': '明亮', 'idletheme:dark': '深色',
        'quality:0.35': '低', 'quality:0.5': '中', 'quality:0.75': '高', 'quality:1': '极高',
        'playerstyle:card': '卡片', 'playerstyle:compact': '紧凑',
        'spectrumstyle:bars': '柱状', 'spectrumstyle:mirror': '对称', 'spectrumstyle:wave': '波形', 'spectrumstyle:dots': '圆点',
        'analyzerlayout:full': '完整', 'analyzerlayout:simple': '简洁', 'analyzerlayout:spectrum': '频谱',
        'clockfont:default': '细体', 'clockfont:rounded': '粗体', 'clockfont:condensed': '窄体', 'clockfont:mono': '等宽', 'clockfont:serif': '衬线',
        'lyricsfont:default': '默认', 'lyricsfont:yahei': '微软雅黑', 'lyricsfont:hei': '黑体', 'lyricsfont:song': '宋体', 'lyricsfont:kai': '楷体', 'lyricsfont:mono': '等宽',
        'lyricsweight:light': '细体', 'lyricsweight:normal': '标准', 'lyricsweight:bold': '粗体', 'lyricsweight:heavy': '特粗',
        'lyricsstroke:none': '无描边', 'lyricsstroke:thin': '细描边', 'lyricsstroke:thick': '粗描边',
        'language:auto': '自动', 'language:en': 'English', 'language:ko': '한국어', 'language:zh': '中文',
        'fpslimit:0': '不限制', 'fpslimit:60': '60', 'fpslimit:30': '30'
      },
      note: {
        imageOn: '现在的背景是您自己的图片。清除图片后，其他页面的样式和效果会重新显示。',
        imageOff: '自定义图片在 Wallpaper Engine 选项的“自定义背景图片”中选择。它会代替动态背景，角色可以站在图片前面。',
        char: '播放音乐时她会闭上眼睛随节拍点头。她可以站在任何背景前，包括您自己的图片。',
        lyrics: '歌词优先读取本地“歌名 - 歌手.lrc”，其次由宿主程序联网查询网易云/酷狗，最后查 lrclib.net。打开“自定义歌词颜色”可分别挑选已播放和未播放的颜色。',
        general: '在线曲目信息会按标题和歌手查询 iTunes 和 Deezer。这里的设置保存在本机；之后在 Wallpaper Engine 选项中更改的项目以该值为准。'
      }
    }
  };
  // Words only the App Edition shows.
  L.en.k.bgimage = 'Background image'; L.en.k.updatecheck = 'Check for updates';
  L.en.pick = 'Choose…'; L.en.clear = 'Clear'; L.en.update = 'Update available: ';
  L.en.note.imageApp = 'Your own picture replaces the animated background. The character can stand in front of it.';
  L.ko.k.bgimage = '배경 이미지'; L.ko.k.updatecheck = '업데이트 확인';
  L.ko.pick = '선택…'; L.ko.clear = '지우기'; L.ko.update = '새 버전 있음: ';
  L.ko.note.imageApp = '사용자 이미지는 움직이는 배경 대신 쓰입니다. 캐릭터는 그 앞에 설 수 있습니다.';
  L.zh.k.bgimage = '背景图片'; L.zh.k.updatecheck = '检查更新';
  L.zh.pick = '选择…'; L.zh.clear = '清除'; L.zh.update = '有新版本：';
  L.zh.note.imageApp = '您自己的图片会代替动态背景。角色可以站在图片前面。';

  // Web edition: where the App Edition is. (A web wallpaper cannot open a browser, so it is an address to read.)
  L.en.gh = ['App Edition on GitHub (free)', 'Working play / pause / previous / next buttons and real audio capture. Application wallpapers are not allowed on the Workshop, so it lives on GitHub.'];
  L.ko.gh = ['앱 에디션 · GitHub (무료)', '재생·일시정지·이전·다음 버튼이 실제로 동작하고, PC 소리를 직접 캡처합니다. 창작마당에는 응용 프로그램 배경화면을 올릴 수 없어 GitHub에서 배포합니다.'];
  L.en.copy = ['Copy address', 'Copied ✓', 'Could not copy']; L.ko.copy = ['주소 복사', '복사됨 ✓', '복사 실패']; L.zh.copy = ['复制地址', '已复制 ✓', '复制失败'];
  L.zh.gh = ['应用版 · GitHub（免费）', '播放/暂停/上一首/下一首按钮可以实际使用，并直接采集电脑的声音。创意工坊不允许应用程序壁纸，因此发布在 GitHub。'];

  var lang = L[C.lang()] ? C.lang() : 'en', T = L[lang];

  /* ───────── Stored values ───────── */
  var KEY = 'cosmo.settings.v1';
  var store = { ov: {}, we: {}, tab: 'bg', sub: 'style' };
  try {
    var raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && typeof raw === 'object') {
      if (raw.ov && typeof raw.ov === 'object') store.ov = raw.ov;
      if (raw.we && typeof raw.we === 'object') store.we = raw.we;
      if (typeof raw.tab === 'string') store.tab = raw.tab;
      if (typeof raw.sub === 'string') store.sub = raw.sub;
      // App Edition 1.2.0 and earlier saved one flat { option: value } object: those are the user's values.
      if (!raw.ov && !raw.we) Object.keys(raw).forEach(function (k) { if (DEF[k] && raw[k] !== null && typeof raw[k] !== 'object') store.ov[k] = raw[k]; });
    }
  } catch (e) { /* no storage: the panel still works for this run */ }
  Object.keys(store.ov).forEach(function (k) { if (!DEF[k]) delete store.ov[k]; });
  // 一次性校正：纯百分比改动前的旧默认（100/100、96/94、95/95、单独 96）清掉，
  // 回到新的 96/95。带版本标记保证只跑一次，用户之后主动调的值不会被再动。
  var CG_KEY = 'cosmo.cornergear.migrated';
  var migrated = false;
  try { migrated = localStorage.getItem(CG_KEY) === '1'; } catch (e) {}
  if (!migrated) {
    delete store.ov.cornergearx;
    delete store.ov.cornergeary;
    try { localStorage.setItem(CG_KEY, '1'); } catch (e) {}
  }
  // Write synchronously: Wallpaper Engine kills the worker process abruptly when
  // switching wallpapers, so a debounced write could be lost before it lands.
  function saveSoon() {
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
      if (displays) localStorage.setItem('cosmo.span.layouts', JSON.stringify(layouts));
    } catch (e) { /* ignore */ }
  }

  function typed(k, v) {
    var t = DEF[k].t;
    if (t === 'b') return v === true || v === 'true' || v === 1;
    if (t === 's') { var n = Number(v); return isFinite(n) ? n : DEF[k].d; }
    return String(v);
  }
  function same(k, a, b) { return String(typed(k, a)) === String(typed(k, b)); }
  /* The value in force: the panel's own, else Wallpaper Engine's, else the default. */
  function eff(k) {
    if (selected && displayKeys.indexOf(k) >= 0) {
      var saved = layouts[selected.id] || {};
      if (k in saved) return typed(k, saved[k]);
      if (!selected.primary || k !== 'playerscale') return DEF[k].d;
    }
    return typed(k, k in store.ov ? store.ov[k] : (k in store.we ? store.we[k] : DEF[k].d));
  }
  function met(k) {
    var need = DEF[k].need;
    if (!need) return true;
    var at = need.indexOf('='), nk = at < 0 ? need : need.slice(0, at);
    if (!met(nk)) return false;
    return at < 0 ? !!eff(nk) : String(eff(nk)) === need.slice(at + 1);
  }
  function props(keys) { var p = {}; keys.forEach(function (k) { p[k] = { value: eff(k) }; }); return p; }

  function setMany(pairs) {
    var keys = [];
    pairs.forEach(function (pr) {
      var k = pr[0], v = typed(k, pr[1]);
      if (selected && displayKeys.indexOf(k) >= 0) {
        var layout = layouts[selected.id] || (layouts[selected.id] = {});
        layout[k] = v;
        keys.push(k);
        return;
      }
      var base = k in store.we ? store.we[k] : DEF[k].d;
      if (same(k, v, base)) delete store.ov[k]; else store.ov[k] = v;
      keys.push(k);
    });
    C.apply(props(keys));
    saveSoon();
    refresh();
  }
  // Hue of an "r g b" (0..1) color, in degrees. Used to keep a preset swatch
  // and its native hue slider in sync.
  function rgbHue(v) {
    var c = String(v).split(/\s+/).map(Number);
    if (c.length < 3 || !c.every(isFinite)) return null;
    var r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 0.02) return null;                 // grey / white has no hue
    var h;
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    return Math.round(h);
  }

  // Convert a hue angle into an "r g b" (0..1) string at the swatch's current
  // saturation/lightness. Keeps the hue slider and its swatch showing one color.
  function hslString(h, raw) {
    var c = String(raw || '').split(/\s+/).map(Number);
    var mx = c.length >= 3 && c.every(isFinite) ? Math.max(c[0], c[1], c[2]) : 0.85;
    var mn = c.length >= 3 && c.every(isFinite) ? Math.min(c[0], c[1], c[2]) : 0.35;
    var l = (mx + mn) / 2, d = mx - mn;
    var s = d < 0.02 ? 0.8 : d / (1 - Math.abs(2 * l - 1));
    s = Math.max(0.55, Math.min(0.95, s));
    l = Math.max(0.5, Math.min(0.8, l));
    h = (((h % 360) + 360) % 360) / 360;
    function ch(t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s, pp = 2 * l - q;
      if (t < 1 / 6) return pp + (q - pp) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return pp + (q - pp) * (2 / 3 - t) * 6;
      return pp;
    }
    return [ch(h + 1 / 3), ch(h), ch(h - 1 / 3)].map(function (v) {
      return Math.round(v * 100) / 100;
    }).join(' ');
  }

  var gearPreviewTimer = 0;
  function previewCornerGear() {
    if (/^cornergear/.test(arguments[0] || '')) {
      document.body.classList.add('gear-preview');
      clearTimeout(gearPreviewTimer);
      gearPreviewTimer = setTimeout(function () { document.body.classList.remove('gear-preview'); }, 1600);
    }
  }
  function set(k, v) {
    previewCornerGear(k);
    var pairs = [[k, v]];
    if (DEF[k].syncTo) {
      // Picking a swatch moves its hue slider (grey/white keeps the current hue).
      var h = rgbHue(v);
      if (h !== null) pairs.push([DEF[k].syncTo, h]);
    }
    if (DEF[k].syncSwatch) {
      // Dragging the hue slider rewrites the swatch with the resulting color.
      pairs.push([DEF[k].syncSwatch, hslString(v, eff(DEF[k].syncSwatch))]);
    }
    setMany(pairs);
  }

  /* Values from Wallpaper Engine. A key the panel has its own value for is passed on only when
     Wallpaper Engine's value has changed since it was last seen (the user changed it there). */
  function fromWE(p) {
    var out = {};
    Object.keys(p || {}).forEach(function (k) {
      if (!DEF[k] || !p[k] || p[k].value === undefined) { out[k] = p[k]; return; }
      var v = p[k].value, known = k in store.we, seen = store.we[k];
      store.we[k] = v;
      if (k in store.ov) {
        if (!known || same(k, seen, v)) return;
        delete store.ov[k];
      }
      out[k] = p[k];
    });
    saveSoon();
    refresh();
    return out;
  }

  /* ───────── Elements ───────── */
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  var SVG = 'http://www.w3.org/2000/svg';
  function icon(inner, box) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', box || '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = inner;
    return s;
  }
  var LINE = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
  var TAB_ICON = {
    bg: '<path ' + LINE + ' d="M3 9c3-3.4 5.5-3.4 8.5 0s6 3.4 9.5-.6M3 15.5c3-3.4 5.5-3.4 8.5 0s6 3.4 9.5-.6"/>',
    char: '<circle ' + LINE + ' cx="12" cy="10.5" r="3.6"/><path ' + LINE + ' d="M5.6 12.5V10a6.4 6.4 0 0 1 12.8 0v2.5M6.5 20.5c.9-2.8 3-4.1 5.5-4.1s4.6 1.3 5.5 4.1"/>',
    player: '<rect ' + LINE + ' x="3" y="6" width="18" height="12" rx="3"/><path fill="currentColor" d="M10.3 9.4v5.2l4.4-2.6z"/>',
    audio: '<path ' + LINE + ' d="M5 18v-5M9.7 18V7M14.3 18v-8M19 18v-3"/>',
    lyrics: '<path ' + LINE + ' d="M5 7h14M5 12h9M5 17h11.5"/>',
    clock: '<circle ' + LINE + ' cx="12" cy="12" r="8"/><path ' + LINE + ' d="M12 7.6V12l3 1.9"/>',
    general: '<path ' + LINE + ' d="M4 7.5h8M16 7.5h4M4 16.5h3M11 16.5h9"/><circle ' + LINE + ' cx="14" cy="7.5" r="2"/><circle ' + LINE + ' cx="9" cy="16.5" r="2"/>'
  };
  var SOFT = 'fill="currentColor" opacity=".55"';
  var STYLE_ART = {
    silk: '<path ' + LINE + ' d="M2 30C16 6 26 34 40 14s16 8 22-6"/><path ' + LINE + ' opacity=".5" d="M2 37C18 16 28 40 42 22s14 6 20-2"/>',
    aurora: '<rect ' + SOFT + ' x="8" y="6" width="7" height="30" rx="3.5"/><rect fill="currentColor" opacity=".8" x="21" y="12" width="7" height="24" rx="3.5"/><rect ' + SOFT + ' x="34" y="4" width="7" height="32" rx="3.5"/><rect fill="currentColor" opacity=".35" x="47" y="14" width="7" height="22" rx="3.5"/>',
    bloom: '<circle fill="currentColor" opacity=".45" cx="23" cy="17" r="12"/><circle fill="currentColor" opacity=".45" cx="40" cy="22" r="13"/><circle fill="currentColor" opacity=".3" cx="30" cy="28" r="9"/>',
    waves: '<path fill="currentColor" opacity=".3" d="M0 16c11-8 21 6 32 0s21-6 32 2v22H0z"/><path fill="currentColor" opacity=".45" d="M0 24c11-7 21 6 32 0s21-5 32 1v15H0z"/><path fill="currentColor" opacity=".75" d="M0 32c11-5 21 4 32 0s21-4 32 1v7H0z"/>',
    nebula: '<path fill="currentColor" opacity=".35" d="M10 26c0-9 9-14 18-12 5-7 20-5 22 5 8 2 7 13-2 13H18c-5 0-8-2-8-6z"/><circle fill="currentColor" cx="9" cy="9" r="1.4"/><circle fill="currentColor" cx="50" cy="7" r="1"/><circle fill="currentColor" cx="57" cy="24" r="1.3"/><circle fill="currentColor" cx="22" cy="6" r=".9"/><circle fill="currentColor" cx="38" cy="36" r="1"/>',
    gradient: '<defs><linearGradient id="stGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="currentColor" stop-opacity=".85"/><stop offset="1" stop-color="currentColor" stop-opacity=".08"/></linearGradient></defs><rect fill="url(#stGrad)" x="6" y="5" width="52" height="30" rx="6"/>'
  };

  var panel = el('div'), page, tabsEl, subsEl, titleEl, closeEl, resetTabEl, resetAllEl;
  var newVersion = '';                                     // App Edition: set when GitHub has a newer release
  panel.id = 'settings';
  var updaters = [];                                       // one per control on the page: sets it from the stored value

  function rgbOf(c) { return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'; }
  function weColor(v) {
    var a = String(v).split(/\s+/).map(Number);
    return 'rgb(' + Math.round(a[0] * 255) + ',' + Math.round(a[1] * 255) + ',' + Math.round(a[2] * 255) + ')';
  }
  function fmt(k, v) {
    var d = DEF[k], s = d.step < 1 ? v.toFixed(1) : String(Math.round(v));
    if (d.signed && v > 0) s = '+' + s;
    return s + (d.u === 's' ? ' s' : d.u);
  }

  /* Drag on a slider track. */
  var drag = null, dragEndAt = -1e9;
  function dragTo(e) {
    var d = DEF[drag.k], b = drag.track.getBoundingClientRect();
    var r = Math.max(0, Math.min(1, (e.clientX - b.left) / (b.width || 1)));
    var v = d.min + Math.round(r * (d.max - d.min) / d.step) * d.step;
    v = Math.max(d.min, Math.min(d.max, Number(v.toFixed(4))));
    if (v !== eff(drag.k)) set(drag.k, v);
  }
  window.addEventListener('mousemove', function (e) { if (drag) { dragTo(e); e.preventDefault(); } });
  window.addEventListener('mouseup', function () {
    if (drag) { drag.track.classList.remove('dragging'); drag = null; dragEndAt = performance.now(); }
    stopRepeat();
  });

  /* The step buttons repeat while held. */
  var repTimer = 0;
  function stopRepeat() { clearTimeout(repTimer); repTimer = 0; }
  function stepBy(k, dir) {
    var d = DEF[k], v = Math.max(d.min, Math.min(d.max, Number((eff(k) + dir * d.step).toFixed(4))));
    if (v !== eff(k)) set(k, v);
  }
  function holdStep(k, dir) {
    stepBy(k, dir);
    stopRepeat();
    var go = function () { stepBy(k, dir); repTimer = setTimeout(go, 70); };
    repTimer = setTimeout(go, 380);
  }

  function resetButton(k) {
    var b = el('button', 'st-reset');
    b.type = 'button';
    b.title = T.reset;
    b.appendChild(icon('<path ' + LINE + ' d="M5.5 9.5A7 7 0 1 1 5 12"/><path ' + LINE + ' d="M5 5v4.6h4.6"/>'));
    b.addEventListener('click', function () { set(k, DEF[k].d); });
    return b;
  }

  function row(k) {
    var d = DEF[k], r = el('div', 'st-row st-' + d.t), lab = el('span', 'st-lab', T.k[k]), ctl, reset = resetButton(k);
    var extra = null;

    if (d.t === 'b') {
      ctl = el('button', 'st-switch');
      ctl.type = 'button';
      ctl.appendChild(el('i'));
      ctl.addEventListener('click', function () { set(k, !eff(k)); });
      r.addEventListener('click', function (e) { if (e.target === r || e.target === lab) set(k, !eff(k)); });   // the label switches it too
      updaters.push(function () { ctl.classList.toggle('on', eff(k)); });
    } else if (d.t === 's') {
      ctl = el('div', 'st-slider');
      var minus = el('button', 'st-step', '−'), plus = el('button', 'st-step', '+');
      minus.type = plus.type = 'button';
      var track = el('div', 'st-track' + (d.hue ? ' hue' : '')), fill = el('div', 'st-fill'), tick = el('div', 'st-tick'), knob = el('div', 'st-knob');
      var val = el('span', 'st-val');
      tick.style.left = ((d.d - d.min) / (d.max - d.min) * 100) + '%';
      track.appendChild(fill); track.appendChild(tick); track.appendChild(knob);
      ctl.appendChild(minus); ctl.appendChild(track); ctl.appendChild(plus); ctl.appendChild(val);
      track.addEventListener('mousedown', function (e) {
        if (e.button) return;
        drag = { k: k, track: track };
        track.classList.add('dragging');
        dragTo(e);
        e.preventDefault();
      });
      minus.addEventListener('mousedown', function (e) { if (!e.button) holdStep(k, -1); });
      plus.addEventListener('mousedown', function (e) { if (!e.button) holdStep(k, 1); });
      minus.addEventListener('mouseleave', stopRepeat);
      plus.addEventListener('mouseleave', stopRepeat);
      updaters.push(function () {
        var v = eff(k), p = ((v - d.min) / (d.max - d.min) * 100) + '%';
        fill.style.width = p; knob.style.left = p;
        val.textContent = fmt(k, v);
        if (d.hue) knob.style.background = 'hsl(' + v + ',80%,58%)';
      });
    } else if (d.t === 'c') {
      ctl = el('div', 'st-seg');
      var btns = d.o.map(function (o) {
        var b = el('button', '', T.o[k + ':' + o] || o);
        b.type = 'button';
        b.addEventListener('click', function () { set(k, o); });
        ctl.appendChild(b);
        return b;
      });
      updaters.push(function () { var v = eff(k); btns.forEach(function (b, i) { b.classList.toggle('on', d.o[i] === v); }); });
    } else if (d.t === 'sw') {
      ctl = el('div', 'st-swatches');
      var sws = d.o.map(function (o) {
        var b = el('button');
        b.type = 'button';
        b.style.background = weColor(o);
        b.addEventListener('click', function () { set(k, o); });
        ctl.appendChild(b);
        return b;
      });
      updaters.push(function () {
        // Exact value match: one swatch at most, even when two colors share a hue.
        var v = eff(k);
        sws.forEach(function (b, i) { b.classList.toggle('on', d.o[i] === v); });
      });
    } else if (d.t === 'f') {
      // A picture file (App Edition): the host program shows the Windows file dialog and hands back a URL.
      ctl = el('div', 'st-file');
      var pick = el('button', '', T.pick), clear = el('button', '', T.clear);
      pick.type = clear.type = 'button';
      pick.addEventListener('click', function () { window.chrome.webview.postMessage('pickimage'); });
      clear.addEventListener('click', function () { set(k, ''); });
      ctl.appendChild(pick); ctl.appendChild(clear);
      updaters.push(function () { clear.style.display = eff(k) ? '' : 'none'; pick.classList.toggle('on', !!eff(k)); });
    } else {
      // Cards (background style) and chips (palette): the row is a heading, the choices fill the next block.
      r.classList.add('st-headrow');
      ctl = el('span', 'st-current');
      extra = el('div', d.t === 'style' ? 'st-cards' : 'st-chips');
      var items = d.o.map(function (o) {
        var b = el('button');
        b.type = 'button';
        if (d.t === 'style') {
          b.appendChild(icon(STYLE_ART[o], '0 0 64 40'));
          b.appendChild(el('span', '', T.o[k + ':' + o]));
        } else if (o === 'album') {
          b.classList.add('album');
          b.appendChild(icon('<path ' + LINE + ' d="M9.5 17V7.3l8-1.6V15"/><circle ' + LINE + ' cx="7.5" cy="17" r="2"/><circle ' + LINE + ' cx="15.5" cy="15" r="2"/>'));
        } else if (o === 'custom') {
          b.classList.add('custom');
        } else {
          var pr = C.presets[o], a = pr.accents;
          b.style.background = 'linear-gradient(135deg,' + rgbOf(pr.bg) + ' 0 34%,' + rgbOf(a[0]) + ' 34% 56%,' + rgbOf(a[1]) + ' 56% 78%,' + rgbOf(a[2]) + ' 78%)';
        }
        b.addEventListener('click', function () { set(k, o); });
        extra.appendChild(b);
        return b;
      });
      updaters.push(function () {
        var v = eff(k);
        items.forEach(function (b, i) { b.classList.toggle('on', d.o[i] === v); });
        ctl.textContent = T.o[k + ':' + v] || v;
      });
    }

    r.appendChild(lab); r.appendChild(ctl); r.appendChild(reset);
    updaters.push(function () {
      var on = met(k);
      r.classList.toggle('off', !on);
      if (extra) extra.classList.toggle('off', !on);
      reset.classList.toggle('show', !same(k, eff(k), DEF[k].d));
    });
    var frag = document.createDocumentFragment();
    frag.appendChild(r);
    if (extra) frag.appendChild(extra);
    return frag;
  }

  /* Puts text on the clipboard and reports whether it worked. First the old way (a hidden text
     box and the copy command), which needs no permission; then the clipboard API. */
  function copyText(text, done) {
    var ok = false;
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-99px;top:0;width:10px;height:10px;opacity:0;user-select:text;-webkit-user-select:text';
      body.appendChild(ta);
      ta.focus();
      ta.select();
      ok = document.execCommand('copy');
      body.removeChild(ta);
    } catch (e) { ok = false; }
    if (ok) { done(true); return; }
    try {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
    } catch (e) { done(false); }
  }

  function note(id) {
    if (id === 'github') {
      var g = el('div', 'st-note st-gh');
      g.appendChild(el('b', '', T.gh[0]));
      g.appendChild(el('span', '', T.gh[1]));
      var line = el('div', 'st-ghline'), cp = el('button', '', T.copy[0]), cpTimer = 0;
      cp.type = 'button';
      cp.addEventListener('click', function () {
        copyText('https://github.com/cosmolabs-kr/Wallpaper', function (ok) {
          cp.textContent = T.copy[ok ? 1 : 2];
          cp.classList.toggle('on', ok);
          clearTimeout(cpTimer);
          cpTimer = setTimeout(function () { cp.textContent = T.copy[0]; cp.classList.remove('on'); }, 2200);
        });
      });
      line.appendChild(el('code', '', 'github.com/cosmolabs-kr/Wallpaper'));
      line.appendChild(cp);
      g.appendChild(line);
      return g;
    }
    var n = el('p', 'st-note');
    updaters.push(function () {
      n.textContent = id === 'image' ? (C.hasImage() ? T.note.imageOn : T.note.imageOff) : T.note[id];
      if (id === 'image') n.classList.toggle('active', C.hasImage());
    });
    return n;
  }

  function curTab() { return TABS.filter(function (t) { return t.id === store.tab; })[0] || TABS[0]; }
  function curRows() {
    var t = curTab();
    if (!t.subs) return t.rows;
    return (t.subs.filter(function (s) { return s.id === store.sub; })[0] || t.subs[0]).rows;
  }
  function tabKeys(t) {
    var rows = t.subs ? [].concat.apply([], t.subs.map(function (s) { return s.rows; })) : t.rows;
    return rows.filter(function (k) { return k.charAt(0) !== '#'; });
  }

  function renderPage() {
    var t = curTab();
    updaters = [];
    Array.prototype.forEach.call(tabsEl.children, function (b) { b.classList.toggle('on', b.getAttribute('data-id') === t.id); });
    subsEl.textContent = '';
    subsEl.classList.toggle('show', !!t.subs);
    if (t.subs) {
      var cur = t.subs.filter(function (s) { return s.id === store.sub; })[0] || t.subs[0];
      t.subs.forEach(function (s) {
        var b = el('button', s === cur ? 'on' : '', T.sub[s.id]);
        b.type = 'button';
        b.addEventListener('click', function () { store.sub = s.id; saveSoon(); renderPage(); });
        subsEl.appendChild(b);
      });
    }
    page.textContent = '';
    page.scrollTop = 0;                                    // 切页/切子分类都从顶部开始
    if (t.id === 'player' && displays && displays.screens.length > 1) page.appendChild(displayRow());
    curRows().forEach(function (k) { page.appendChild(k.charAt(0) === '#' ? note(k.slice(1)) : row(k)); });
    page.classList.remove('swap');
    void page.offsetWidth;                                 // restart the short fade
    page.classList.add('swap');
    refresh();
  }
  function refresh() {
    for (var i = 0; i < updaters.length; i++) updaters[i]();
    if (tabsEl) {
      // A dot on each tab that holds something changed from its default.
      Array.prototype.forEach.call(tabsEl.children, function (b, n) {
        b.classList.toggle('changed', tabKeys(TABS[n]).some(function (k) { return !same(k, eff(k), DEF[k].d); }));
      });
    }
  }

  /* "Reset everything" asks for a second click. */
  var armed = 0;
  function disarm() { clearTimeout(armed); armed = 0; resetAllEl.textContent = T.resetAll; resetAllEl.classList.remove('armed'); }
  function resetKeys(keys) {
    if (displays && keys.indexOf('playerx') >= 0 && keys.indexOf('bgstyle') >= 0) {
      layouts = {};
      chooseDisplay('');
    }
    setMany(keys.map(function (k) { return [k, DEF[k].d]; }));
  }

  function build() {
    panel.textContent = '';
    panel.appendChild(el('div', 'st-glass'));
    var inner = el('div', 'st-inner');
    var head = el('div', 'st-head');
    titleEl = el('span', 'st-title', T.title);
    closeEl = el('button', 'st-x');
    closeEl.type = 'button';
    closeEl.title = T.close;
    closeEl.appendChild(icon('<path ' + LINE + ' d="M7 7l10 10M17 7L7 17"/>'));
    closeEl.addEventListener('click', close);
    /* 拖动把手：标题栏空白处按下即可把面板挪走；按钮上的按下不算。 */
    head.addEventListener('mousedown', function (e) {
      if (e.button || e.target.closest && e.target.closest('button')) return;
      var r = panel.getBoundingClientRect();
      // 边界/尺寸只量一次：每帧 getBoundingClientRect 会强制同步布局，拖起来一卡一卡。
      var area = document.getElementById('stage').getBoundingClientRect();
      var m = r.width * 0.045;
      panelDrag = {
        sx: e.clientX, sy: e.clientY, x: r.left, y: r.top,
        left: area.left + m, top: area.top + m,
        right: area.right - r.width - m, bottom: area.bottom - r.height - m,
        dx: 0, dy: 0
      };
      panel.classList.add('no-move', 'dragging');
    });
    // 双击标题栏恢复自动跟随播放器的默认位置。
    head.addEventListener('dblclick', function (e) {
      if (e.target.closest && e.target.closest('button')) return;
      panelDrag = null;
      panel.style.transform = '';
      panel.classList.remove('no-move', 'dragging');
      userPlaced = false;
      place(true);
    });
    head.appendChild(titleEl);
    head.appendChild(closeEl);

    tabsEl = el('div', 'st-tabs');
    TABS.forEach(function (t) {
      var b = el('button', 'st-tab');
      b.type = 'button';
      b.setAttribute('data-id', t.id);
      b.appendChild(icon(TAB_ICON[t.id]));
      b.appendChild(el('span', '', T.tab[t.id]));
      b.addEventListener('click', function () { store.tab = t.id; saveSoon(); renderPage(); });
      tabsEl.appendChild(b);
    });
    subsEl = el('div', 'st-subs');
    page = el('div', 'st-page');

    var foot = el('div', 'st-foot');
    resetTabEl = el('button', '', T.resetTab);
    resetAllEl = el('button', '', T.resetAll);
    resetTabEl.type = resetAllEl.type = 'button';
    resetTabEl.addEventListener('click', function () { resetKeys(tabKeys(curTab())); });
    resetAllEl.addEventListener('click', function () {
      if (!armed) {
        resetAllEl.textContent = T.again;
        resetAllEl.classList.add('armed');
        armed = setTimeout(disarm, 3500);
        return;
      }
      disarm();
      resetKeys(Object.keys(DEF).filter(function (k) { return k !== 'language'; }));
    });
    foot.appendChild(resetTabEl); foot.appendChild(resetAllEl);

    inner.appendChild(head); inner.appendChild(tabsEl); inner.appendChild(subsEl); inner.appendChild(page); inner.appendChild(foot);
    panel.appendChild(inner);
    renderPage();
  }

  /* ───────── Placement ─────────
     Beside the card: right of it when there is room, else left, else against the screen edge.
     While the pointer is on the panel it never moves, so a slider that moves or resizes the
     card (position, size) stays under the hand; the panel follows once the pointer has left. */
  var isOpen = false, pointerIn = false, closedAt = -1e9;
  var panelDrag = null, userPlaced = false;
  function clampPanel(x, y) {
    var area = document.getElementById('stage').getBoundingClientRect();
    var W = panel.offsetWidth, H = panel.offsetHeight, m = W * 0.045;
    return {
      x: Math.max(area.left + m, Math.min(area.right - W - m, x)),
      y: Math.max(area.top + m, Math.min(area.bottom - H - m, y))
    };
  }
  function place(instant) {
    // 用户拖动过之后，面板留在放下的位置；被别的设置改动带着走会很烦人。
    if (userPlaced) {
      var p0 = clampPanel(parseFloat(panel.style.left) || 0, parseFloat(panel.style.top) || 0);
      panel.style.left = Math.round(p0.x) + 'px';
      panel.style.top = Math.round(p0.y) + 'px';
      return;
    }
    var b = C.player.getBoundingClientRect(), W = panel.offsetWidth, H = panel.offsetHeight;
    var area = document.getElementById('stage').getBoundingClientRect();
    var m = W * 0.045, gap = W * 0.06, vw = area.right, vh = area.bottom;
    var x = b.right + gap, left = false;
    if (x + W > vw - m) {
      if (b.left - gap - W >= area.left + m) { x = b.left - gap - W; left = true; }
      else x = vw - W - m;
    }
    var y = Math.max(area.top + m, Math.min(vh - H - m, b.top));
    panel.classList.toggle('side-left', left);
    if (instant) panel.classList.add('no-move');
    panel.style.left = Math.round(x) + 'px';
    panel.style.top = Math.round(y) + 'px';
    if (instant) { void panel.offsetWidth; panel.classList.remove('no-move'); }
  }
  window.addEventListener('mousemove', function (e) {
    if (panelDrag) {
      var x = panelDrag.x + (e.clientX - panelDrag.sx);
      var y = panelDrag.y + (e.clientY - panelDrag.sy);
      x = Math.max(panelDrag.left, Math.min(panelDrag.right, x));
      y = Math.max(panelDrag.top, Math.min(panelDrag.bottom, y));
      panelDrag.dx = x - panelDrag.x;
      panelDrag.dy = y - panelDrag.y;
      panel.style.transform = 'translate(' + Math.round(panelDrag.dx) + 'px,' + Math.round(panelDrag.dy) + 'px)';
      pointerIn = true;   // don't let the 400ms tick pull it back while dragging
      e.preventDefault();
      return;
    }
    if (!isOpen) return;
    var b = panel.getBoundingClientRect(), pad = b.width * 0.06;
    pointerIn = e.clientX >= b.left - pad && e.clientX <= b.right + pad && e.clientY >= b.top - pad && e.clientY <= b.bottom + pad;
  });
  window.addEventListener('mouseup', function () {
    if (!panelDrag) return;
    // 位移落回 left/top，再清掉 transform；否则下次 place/side-left 会和它叠加。
    panel.style.left = Math.round(panelDrag.x + panelDrag.dx) + 'px';
    panel.style.top = Math.round(panelDrag.y + panelDrag.dy) + 'px';
    panel.style.transform = '';
    panelDrag = null;
    userPlaced = true;
    pointerIn = false;
    panel.classList.remove('no-move', 'dragging');
  });
  setInterval(function () { if (isOpen && !pointerIn && !drag && !panelDrag) place(false); }, 400);
  window.addEventListener('resize', function () { if (isOpen) place(true); });

  function open() {
    if (isOpen) return;
    isOpen = true;
    pointerIn = false;
    place(true);
    refresh();
    panel.classList.add('open');
    body.classList.add('settings-open');
  }
  function close() {
    if (!isOpen) return;
    isOpen = false;
    closedAt = performance.now();
    if (armed) disarm();
    stopRepeat();
    panel.classList.remove('open');
    body.classList.remove('settings-open');
  }
  // Noted on the way down to the button: a button that redraws its own row (the second-level
  // tabs, the language choice) is gone from the page by the time the click reaches the window,
  // and would otherwise look like a click outside the panel.
  var panelClick = null;
  panel.addEventListener('click', function (e) { panelClick = e; }, true);

  build();
  body.appendChild(panel);
  // Only standalone --span sends display geometry. Keep the background outside
  // the stage and convert native pixels to fractions of the WebView viewport.
  var displays, selected, preferred = '';
  var layouts = {}, displayKeys = ['playerscale', 'playerx', 'playery'];
  function chooseDisplay(id) {
    preferred = id;
    try { localStorage.setItem('cosmo.span.display', id); } catch (e) {}
    fitDisplay();
  }
  function fitDisplay() {
    var stage = document.getElementById('stage');
    var screens = displays.screens;
    selected = screens.find(function (s) { return s.id === preferred; }) ||
      screens.find(function (s) { return s.primary; }) || screens[0];
    var s = selected, w = s.w / displays.w, h = s.h / displays.h;
    stage.style.left = 100 * s.x / displays.w + '%';
    stage.style.top = 100 * s.y / displays.h + '%';
    stage.style.width = 100 * w + '%';
    stage.style.height = 100 * h + '%';
    root.style.setProperty('--b', 'min(' + w + 'vw, ' + 1.7778 * h + 'vh)');
    C.apply(props(displayKeys));
    renderPage();
    if (isOpen) place(true);
  }
  function displayRow() {
    var r = el('div', 'st-row'), seg = el('div', 'st-seg');
    r.appendChild(el('span', 'st-lab', { en: 'Display', ko: '화면', zh: '显示器' }[lang]));
    seg.style.flexWrap = 'wrap';
    displays.screens.forEach(function (s, i) {
      var b = el('button', s === selected ? 'on' : '', (i + 1) + ' · ' + s.w + '×' + s.h);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(s === selected));
      b.onclick = function () { chooseDisplay(s.id); };
      seg.appendChild(b);
    });
    r.appendChild(seg);
    return r;
  }
  if (APP) window.chrome.webview.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || data.t !== 'displays' || !data.screens.length || !data.w || !data.h) return;
    if (!displays) {
      try { preferred = localStorage.getItem('cosmo.span.display') || ''; } catch (e) {}
      try { layouts = JSON.parse(localStorage.getItem('cosmo.span.layouts')) || {}; } catch (e) {}
      var stage = document.getElementById('stage'), rig = document.getElementById('rig');
      stage.classList.add('display');
      ['clock', 'lyrics'].forEach(function (id) { stage.appendChild(document.getElementById(id)); });
      new ResizeObserver(function () {
        rig.style.setProperty('--half-w', rig.offsetWidth / 2 + 'px');
        rig.style.setProperty('--half-h', rig.offsetHeight / 2 + 'px');
      }).observe(rig);
    }
    displays = data;
    fitDisplay();
  });
  // The values chosen here earlier come back before Wallpaper Engine sends its own.
  // (The App Edition has nobody else to send values: every option is applied here.)
  if (APP) C.apply(props(Object.keys(DEF)));
  else if (Object.keys(store.ov).length) C.apply(props(Object.keys(store.ov)));
  // A saved language choice has just been applied: the panel's own words follow it.
  if (L[C.lang()] && C.lang() !== lang) { lang = C.lang(); T = L[lang]; build(); }

  if (APP) {
    /* The host program calls this after the user picked a picture (empty = cancelled). */
    window.cosmoBackgroundPicked = function (url) { if (url) set('bgimage', url); };

    /* Is a newer version out? Compares "1.2.0"-style numbers; anything unexpected means no. */
    var newer = function (a, b) {
      var x = String(a).replace(/^v/i, '').split('.'), y = String(b).replace(/^v/i, '').split('.');
      for (var i = 0; i < 3; i++) {
        var m = parseInt(x[i], 10) || 0, n = parseInt(y[i], 10) || 0;
        if (m !== n) return m > n;
      }
      return false;
    };
    // Update checking removed: the program never contacts GitHub for newer releases.
    window.cosmoCheckUpdate = function () {};
  }

  // Outside Wallpaper Engine: ?settings=bg.color opens the panel on that page (for checking the layout).
  var devOpen = C.dev && /[?&]settings(?:=([a-z]+)(?:\.([a-z]+))?)?/.exec(location.search);
  // ?apply=bgstyle:aurora,bgpalette:neon applies values for this run only (nothing is stored).
  var devApply = C.dev && /[?&]apply=([^&]+)/.exec(location.search);
  if (devApply) {
    var dp = {};
    decodeURIComponent(devApply[1]).split(',').forEach(function (kv) { var i = kv.indexOf(':'); dp[kv.slice(0, i)] = { value: kv.slice(i + 1) }; });
    setTimeout(function () { C.apply(dp); }, 300);
  }
  if (devOpen) {
    if (devOpen[1]) store.tab = devOpen[1];
    if (devOpen[2]) store.sub = devOpen[2];
    renderPage();
    setTimeout(open, 600);
  }

  return {
    fromWE: fromWE,
    isOpen: function () { return isOpen; },
    open: open, close: close,
    toggle: function () { if (isOpen) close(); else open(); },
    /* A click that belongs to the panel: on it, or the end of a slider drag that left it. */
    owns: function (e) {
      return e === panelClick || panel.contains(e.target) || performance.now() - dragEndAt < 250;
    },
    /* For the browser demo (a click on the empty page skips to the next track there). */
    busy: function (e) { return isOpen || e === panelClick || panel.contains(e.target) || performance.now() - closedAt < 300 || performance.now() - dragEndAt < 300; },
    setLang: function (l) {
      if (!L[l] || l === lang) return;
      lang = l; T = L[l];
      build();
    },
    _store: store, _eff: eff
  };
})();
