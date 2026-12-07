/* Karaoke-style synced lyrics.
 *
 * Data sources, in order:
 *   1. Local .lrc files in web/lyrics/ or the host's user folder (cosmo.user/lyrics/)
 *   2. NetEase Cloud Music (best coverage for Chinese songs) via the host's HTTP bridge
 *   3. Kugou lyrics (fallback for Chinese songs) via the same bridge
 *   4. LRCLIB (good coverage for Western songs), fetched directly
 *
 * The host bridge is injected by CosmoPlayer.exe (window.cosmoFetch). In a plain
 * browser or in Wallpaper Engine's web edition only the local and LRCLIB sources
 * work; that is expected. Only the track title and artist are ever sent out.
 */
window.Lyrics = (function () {
  'use strict';

  var API = 'https://lrclib.net/api/search';
  var box = document.getElementById('lyrics');
  var curEl = document.getElementById('lyCur');
  var transEl = document.getElementById('lyTrans');
  var nextEl = document.getElementById('lyNext');
  var moreEl = document.getElementById('lyMore');

  var enabled = true;
  var bilingual = false;     // show translated line under the original
  var more = false;          // show several lines around the current one
  var linesWanted = 4;       // how many lines in "more" mode (2..10)
  var offset = 0;            // seconds; positive = lyrics appear earlier
  var getDuration = function () { return 0; };

  var lines = null;          // [{ t, text }]
  var trans = null;          // [{ t, text }] translated track, time-aligned to lines
  var idx = -2;
  var key = '';
  var cache = {};
  var timer = 0, reqId = 0, swapTimer = 0, statusTimer = 0, statusUntil = 0;
  var lastSource = '', lastStatus = '';
  var curApp = '', curSongId = '';   // playing app + provider song id (for exact lyric lookup)
  var retriedKey = '';       // track key already re-searched once with a late duration
  var hostDead = false;      // true when the running host has no lyricfetch support

  /* ── Exact lyrics: KRC (Kugou character-timed) ────────────────────────
   * Kugou serves per-character timings in an encrypted KRC payload. The scheme
   * (same as Lyricify.Lyrics.Helper): base64 -> drop 4-byte head -> XOR with a
   * fixed 16-byte key -> zlib inflate -> drop 1 byte -> UTF-8 text like
   *   [25793,712]<0,167,0>No <167,161,0>cap <328,160,0>no <488,224,0>play
   * The browser's DecompressionStream makes this possible with no dependency.
   * ────────────────────────────────────────────────────────────────────── */

  var KRC_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
                 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69];

  function base64Bytes(s) {
    var bin = atob(String(s || ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function krcInflate(bytes, cb) {
    if (typeof DecompressionStream !== 'function') return cb(null);
    try {
      var ds = new DecompressionStream('deflate');
      var w = ds.writable.getWriter();
      w.write(bytes); w.close();
      new Response(ds.readable).arrayBuffer().then(function (buf) {
        cb(new Uint8Array(buf));
      }).catch(function () { cb(null); });
    } catch (e) { cb(null); }
  }

  function decryptKrc(content, cb) {
    var raw;
    try { raw = base64Bytes(content); } catch (e) { return cb(null); }
    if (raw.length < 5) return cb(null);
    var body = new Uint8Array(raw.length - 4);
    for (var i = 4; i < raw.length; i++) body[i - 4] = raw[i] ^ KRC_KEY[(i - 4) % 16];
    krcInflate(body, function (inflated) {
      if (!inflated || !inflated.length) return cb(null);
      // Leading 1 byte is a control marker; the rest is UTF-8 KRC text.
      try { cb(new TextDecoder('utf-8').decode(inflated.subarray(1))); }
      catch (e) { cb(null); }
    });
  }

  /* Parse decrypted KRC text into line rows carrying per-syllable timings.
   * Returns [{ t, end, text, syl:[{t,d,text}] }] or null. */
  function parseKrc(text) {
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (row) {
      var line = /^\[(\d+),(\d+)\]/.exec(row);
      if (!line) return;                              // skip [ti:] / [offset:] metadata
      var t = parseInt(line[1], 10) / 1000;
      var dur = parseInt(line[2], 10) / 1000;
      var rest = row.slice(line[0].length);
      var syl = [], re = /<(\d+),(\d+),\d+>([^<]*)/g, m;
      while ((m = re.exec(rest))) {
        var piece = m[3];
        if (!piece) continue;
        syl.push({ t: t + parseInt(m[1], 10) / 1000, d: parseInt(m[2], 10) / 1000, text: piece });
      }
      if (!syl.length) return;
      var lineText = syl.map(function (s) { return s.text; }).join('');
      if (!lineText.trim()) return;
      out.push({ t: t, end: t + dur, text: lineText, syl: syl });
    });
    out.sort(function (a, b) { return a.t - b.t; });
    return out.length >= 3 ? out : null;
  }

  /* ── Exact lyrics: QQ Music QRC (word-timed) ──────────────────────────
   * QQ serves QRC as hex -> QQ-variant 3DES(ECB) -> zlib -> XML. The 3DES is a
   * custom implementation (standard libs cannot decrypt it). Ported from
   * TaskbarLyrics docs/QQ音乐歌词接口文档.md. Pure JS, no dependency.
   * ────────────────────────────────────────────────────────────────────── */
  var QQDES = (function () {
    var box1=[14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7,0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8,4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0,15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13];
    var box2=[15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10,3,13,4,7,15,2,8,15,12,0,1,10,6,9,11,5,0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15,13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9];
    var box3=[10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8,13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1,13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7,1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12];
    var box4=[7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15,13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9,10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4,3,15,0,6,10,10,13,8,9,4,5,11,12,7,2,14];
    var box5=[2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9,14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6,4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14,11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3];
    var box6=[12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11,10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8,9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6,4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13];
    var box7=[4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1,13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6,1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2,6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12];
    var box8=[13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7,1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2,7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8,2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11];
    var KEY_RND_SHIFT=[1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
    var KEY_PERM_C=[56,48,40,32,24,16,8,0,57,49,41,33,25,17,9,1,58,50,42,34,26,18,10,2,59,51,43,35];
    var KEY_PERM_D=[62,54,46,38,30,22,14,6,61,53,45,37,29,21,13,5,60,52,44,36,28,20,12,4,27,19,11,3];
    var KEY_COMPRESSION=[13,16,10,23,0,4,2,27,14,5,20,9,22,18,11,3,25,7,15,6,26,19,12,1,40,51,30,36,46,54,29,39,50,44,32,47,43,48,38,55,33,52,45,41,49,35,28,31];
    var DECRYPT=0;
    function gba(a,b,c){return((a[(Math.floor(b/32)*4+3-Math.floor((b%32)/8))]&0xFF)>>>(7-(b%8))&1)<<c;}
    function gbR(a,b,c){return((a>>>(31-b))&1)<<c;}
    function gbL(a,b,c){return(((a<<b)&0x80000000)>>>c)|0;}
    function fsb(a){return(a&0x20)|((a&0x1f)>>>1)|((a&0x01)<<4);}
    function keySchedule(key,offset,schedule,mode){
      var c=0,d=0,i,k;
      for(i=0;i<28;i++){c|=gba(key,KEY_PERM_C[i]+offset*8,31-i);d|=gba(key,KEY_PERM_D[i]+offset*8,31-i);}
      for(i=0;i<16;i++){
        c=((c<<KEY_RND_SHIFT[i])|(c>>>(28-KEY_RND_SHIFT[i])))&-0x10;
        d=((d<<KEY_RND_SHIFT[i])|(d>>>(28-KEY_RND_SHIFT[i])))&-0x10;
        var toGen=(mode===DECRYPT)?15-i:i;
        for(k=0;k<6;k++)schedule[toGen][k]=0;
        for(k=0;k<24;k++)schedule[toGen][Math.floor(k/8)]=(schedule[toGen][Math.floor(k/8)]|gbR(c,KEY_COMPRESSION[k],7-(k%8)))&0xFF;
        for(k=24;k<48;k++)schedule[toGen][Math.floor(k/8)]=(schedule[toGen][Math.floor(k/8)]|gbR(d,KEY_COMPRESSION[k]-27,7-(k%8)))&0xFF;
      }
    }
    function tripleDESKeySetup(key,schedule,mode){
      keySchedule(key,0,schedule[2],DECRYPT);
      keySchedule(key,8,schedule[1],1);   // ENCRYPT
      keySchedule(key,16,schedule[0],DECRYPT);
    }
    function initialPermutation(state,input){
      state[0]=gba(input,57,31)|gba(input,49,30)|gba(input,41,29)|gba(input,33,28)|gba(input,25,27)|gba(input,17,26)|gba(input,9,25)|gba(input,1,24)|gba(input,59,23)|gba(input,51,22)|gba(input,43,21)|gba(input,35,20)|gba(input,27,19)|gba(input,19,18)|gba(input,11,17)|gba(input,3,16)|gba(input,61,15)|gba(input,53,14)|gba(input,45,13)|gba(input,37,12)|gba(input,29,11)|gba(input,21,10)|gba(input,13,9)|gba(input,5,8)|gba(input,63,7)|gba(input,55,6)|gba(input,47,5)|gba(input,39,4)|gba(input,31,3)|gba(input,23,2)|gba(input,15,1)|gba(input,7,0);
      state[1]=gba(input,56,31)|gba(input,48,30)|gba(input,40,29)|gba(input,32,28)|gba(input,24,27)|gba(input,16,26)|gba(input,8,25)|gba(input,0,24)|gba(input,58,23)|gba(input,50,22)|gba(input,42,21)|gba(input,34,20)|gba(input,26,19)|gba(input,18,18)|gba(input,10,17)|gba(input,2,16)|gba(input,60,15)|gba(input,52,14)|gba(input,44,13)|gba(input,36,12)|gba(input,28,11)|gba(input,20,10)|gba(input,12,9)|gba(input,4,8)|gba(input,62,7)|gba(input,54,6)|gba(input,46,5)|gba(input,38,4)|gba(input,30,3)|gba(input,22,2)|gba(input,14,1)|gba(input,6,0);
    }
    function inverseInitialPermutation(state,output){
      var oi=[3,2,1,0,7,6,5,4],bo=[7,6,5,4,3,2,1,0];
      for(var i=0;i<8;i++)output[oi[i]]=(gbR(state[1],bo[i],7)|gbR(state[0],bo[i],6)|gbR(state[1],bo[i]+8,5)|gbR(state[0],bo[i]+8,4)|gbR(state[1],bo[i]+16,3)|gbR(state[0],bo[i]+16,2)|gbR(state[1],bo[i]+24,1)|gbR(state[0],bo[i]+24,0))&0xFF;
    }
    function f(stateIn,key){
      var t1=gbL(stateIn,31,0)|((stateIn&-0x10000000)>>>1)|gbL(stateIn,4,5)|gbL(stateIn,3,6)|((stateIn&0x0f000000)>>>3)|gbL(stateIn,8,11)|gbL(stateIn,7,12)|((stateIn&0x00f00000)>>>5)|gbL(stateIn,12,17)|gbL(stateIn,11,18)|((stateIn&0x000f0000)>>>7)|gbL(stateIn,16,23);
      var t2=gbL(stateIn,15,0)|((stateIn&0x0000f000)<<15)|gbL(stateIn,20,5)|gbL(stateIn,19,6)|((stateIn&0x00000f00)<<13)|gbL(stateIn,24,11)|gbL(stateIn,23,12)|((stateIn&0x000000f0)<<11)|gbL(stateIn,28,17)|gbL(stateIn,27,18)|((stateIn&0x0000000f)<<9)|gbL(stateIn,0,23);
      var x0=((t1>>>24)&0xFF)^(key[0]&0xFF),x1=((t1>>>16)&0xFF)^(key[1]&0xFF),x2=((t1>>>8)&0xFF)^(key[2]&0xFF);
      var x3=((t2>>>24)&0xFF)^(key[3]&0xFF),x4=((t2>>>16)&0xFF)^(key[4]&0xFF),x5=((t2>>>8)&0xFF)^(key[5]&0xFF);
      var s=(box1[fsb(x0>>>2)]<<28)|(box2[fsb(((x0&3)<<4)|(x1>>>4))]<<24)|(box3[fsb(((x1&0x0f)<<2)|(x2>>>6))]<<20)|(box4[fsb(x2&0x3f)]<<16)|(box5[fsb(x3>>>2)]<<12)|(box6[fsb(((x3&3)<<4)|(x4>>>4))]<<8)|(box7[fsb(((x4&0x0f)<<2)|(x5>>>6))]<<4)|box8[fsb(x5&0x3f)];
      return gbL(s,15,0)|gbL(s,6,1)|gbL(s,19,2)|gbL(s,20,3)|gbL(s,28,4)|gbL(s,11,5)|gbL(s,27,6)|gbL(s,16,7)|gbL(s,0,8)|gbL(s,14,9)|gbL(s,22,10)|gbL(s,25,11)|gbL(s,4,12)|gbL(s,17,13)|gbL(s,30,14)|gbL(s,9,15)|gbL(s,1,16)|gbL(s,7,17)|gbL(s,23,18)|gbL(s,13,19)|gbL(s,31,20)|gbL(s,26,21)|gbL(s,2,22)|gbL(s,8,23)|gbL(s,18,24)|gbL(s,12,25)|gbL(s,29,26)|gbL(s,5,27)|gbL(s,21,28)|gbL(s,10,29)|gbL(s,3,30)|gbL(s,24,31);
    }
    function crypt(input,output,key){
      var state=[0,0];initialPermutation(state,input);
      for(var i=0;i<15;i++){var t=state[1];state[1]=(f(state[1],key[i])^state[0])|0;state[0]=t;}
      state[0]=(f(state[1],key[15])^state[0])|0;
      inverseInitialPermutation(state,output);
    }
    function tripleDESCrypt(input,output,key){crypt(input,output,key[0]);crypt(output,output,key[1]);crypt(output,output,key[2]);}

    var QQ_KEY=[];
    var keyStr='!@#)(*$%123ZXC!@!@#)(NHL';
    for (var ki=0;ki<keyStr.length;ki++) QQ_KEY.push(keyStr.charCodeAt(ki));
    var SCHEDULE=[];
    for (var si=0;si<3;si++){ var row=[]; for (var sj=0;sj<16;sj++) row.push(new Uint8Array(6)); SCHEDULE.push(row); }
    tripleDESKeySetup(QQ_KEY,SCHEDULE,DECRYPT);

    // hex -> 3DES ECB -> raw bytes (caller inflates). Non-hex text returned as-is.
    function decryptBytes(hex){
      var s=String(hex==null?'':hex).trim();
      if (!s) return null;
      if (!/^[0-9a-fA-F]+$/.test(s) || s.length%2!==0) {
        var enc=new TextEncoder(); return enc.encode(s);  // plain text (e.g. translation)
      }
      var n=s.length/2, out=new Uint8Array(n);
      var inp=new Uint8Array(8),tmp=new Uint8Array(8);
      for(var i=0;i<n;i+=8){
        var bs=Math.min(8,n-i); inp.fill(0);
        for(var j=0;j<bs;j++) inp[j]=parseInt(s.substr((i+j)*2,2),16);
        tripleDESCrypt(inp,tmp,SCHEDULE);
        for(var j2=0;j2<bs;j2++) out[i+j2]=tmp[j2];
      }
      return out;
    }
    return { decryptBytes: decryptBytes };
  })();

  function qqInflate(bytes, cb) {
    if (typeof DecompressionStream !== 'function') return cb(null);
    // QQ's 3DES pads the zlib stream to an 8-byte boundary with 0x00 bytes;
    // Chromium's DecompressionStream rejects that trailing junk, so strip it.
    var end = bytes.length;
    while (end > 0 && bytes[end - 1] === 0) end--;
    var slice = bytes.subarray(0, end);
    try {
      var ds = new DecompressionStream('deflate');
      var w = ds.writable.getWriter();
      w.write(slice); w.close();
      new Response(ds.readable).arrayBuffer().then(function (buf) {
        cb(new Uint8Array(buf));
      }).catch(function () { cb(null); });
    } catch (e) { cb(null); }
  }

  function qqCdata(xml, tag) {
    var m = new RegExp('<' + tag + '[^>]*>[\\s\\S]*?<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>').exec(xml);
    return m ? m[1].trim() : null;
  }

  function qqDecryptText(value, cb) {
    if (value == null) return cb(null);
    var s = String(value).trim();
    if (!s) return cb(null);
    if (!/^[0-9a-fA-F]+$/.test(s) || s.length % 2 !== 0) return cb(s);  // plain text
    var bytes = QQDES.decryptBytes(s);
    qqInflate(bytes, function (inflated) {
      if (!inflated || !inflated.length) return cb(null);
      try { cb(new TextDecoder('utf-8').decode(inflated)); }
      catch (e) { cb(null); }
    });
  }

  /* Parse a decrypted QRC XML into line rows with per-syllable timings.
   * QRC word syntax: text(startMs,durMs) inside a [startMs,durMs] line. */
  function parseQrc(text) {
    var content = text || '';
    // QRC is wrapped in <QrcInfos><Lyric_1 LyricContent="...">; pull the attribute.
    var am = /LyricContent="([\s\S]*?)"/.exec(content);
    if (am) content = am[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    var out = [], re = /\[(\d+),(\d+)\]/g, m, hits = [];
    while ((m = re.exec(content))) hits.push({ t: +m[1]/1000, d: +m[2]/1000, at: m.index + m[0].length });
    for (var i = 0; i < hits.length; i++) {
      var end = i + 1 < hits.length ? content.lastIndexOf('[', hits[i+1].at - 1) : content.length;
      if (end < hits[i].at) end = content.length;
      var body = content.slice(hits[i].at, end).replace(/\r?\n/g, '');
      var syl = [], wr = /([^()\n\r]*)\((\d+),(\d+)\)/g, wm;
      while ((wm = wr.exec(body))) {
        if (!wm[1]) continue;
        syl.push({ t: hits[i].t + +wm[2]/1000, d: +wm[3]/1000, text: wm[1] });
      }
      var lineText = syl.length ? syl.map(function (s) { return s.text; }).join('') : body.replace(/\(\d+,\d+\)/g,'').trim();
      if (!lineText.trim()) continue;
      out.push({ t: hits[i].t, end: hits[i].t + hits[i].d, text: lineText, syl: syl });
    }
    out.sort(function (a, b) { return a.t - b.t; });
    return out.length >= 3 ? out : null;
  }

  /* ── Jaro-Winkler string similarity (TaskbarLyrics LyricMatcher) ────── */
  function jaro(a, b) {
    a = String(a || ''); b = String(b || '');
    if (a === b) return 1;
    if (!a.length || !b.length) return 0;
    var win = Math.max(a.length, b.length) / 2 - 1; if (win < 0) win = 0;
    var ma = new Array(a.length).fill(false), mb = new Array(b.length).fill(false);
    var matches = 0;
    for (var i = 0; i < a.length; i++) {
      var lo = Math.max(0, i - win), hi = Math.min(b.length - 1, i + win);
      for (var j = lo; j <= hi; j++) {
        if (mb[j] || a.charAt(i) !== b.charAt(j)) continue;
        ma[i] = mb[j] = true; matches++; break;
      }
    }
    if (!matches) return 0;
    var k = 0, trans = 0;
    for (var i2 = 0; i2 < a.length; i2++) {
      if (!ma[i2]) continue;
      // Guard: if k run past mb, mb[k] is undefined and "!mb[k]" stays true
      // forever, freezing the whole JS thread. Bound it and bail out safely.
      while (k < mb.length && !mb[k]) k++;
      if (k >= mb.length) break;
      if (a.charAt(i2) !== b.charAt(k)) trans++;
      k++;
    }
    trans /= 2;
    return (matches / a.length + matches / b.length + (matches - trans) / matches) / 3;
  }
  function jaroWinkler(a, b) {
    var j = jaro(a, b);
    if (j <= 0.7) return j;
    var p = 0, lim = Math.min(4, Math.min(a.length, b.length));
    for (var i = 0; i < lim && a.charAt(i) === b.charAt(i); i++) p++;
    return j + p * 0.1 * (1 - j);
  }

  /* ── LRC parsing ─────────────────────────────────────────────────────── */

  function parse(lrc) {
    var out = [];
    String(lrc || '').split(/\r?\n/).forEach(function (row) {
      var re = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g, m, times = [], last = 0;
      while ((m = re.exec(row))) {
        times.push(parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.')));
        last = re.lastIndex;
      }
      if (!times.length) return;
      var text = row.slice(last).replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
      if (!text) return;
      // Many Chinese uploads stack production credits (作词/作曲/编曲/制作人/混音/
      // 推广/协力/企划/OP ...) at 0:00. They are not lyrics and flood the first
      // screen. Only drop 0:00 rows that BOTH name a credit role AND carry a
      // colon, so a real lyric line that happens to start with 词/曲 survives.
      times.forEach(function (t) { out.push({ t: t, text: text }); });
    });
    out.sort(function (a, b) { return a.t - b.t; });
    // NetEase often appends the song title at 00:00 right after the credits and
    // then jumps to the real first line many seconds later (e.g. 26 s of intro).
    // Drop only that last 0-second marker (the one immediately before the long
    // gap); credit lines at 00:00 before it stay visible.
    for (var z = 0; z < out.length - 1; z++) {
      if (out[z].t < 0.35 && out[z + 1].t - out[z].t > 8) { out.splice(z, 1); break; }
    }
    return out.length >= 3 ? out : null;
  }

  /* Align a translated LRC track to the main lines by nearest timestamp.
   * Translation time stamps often differ by a few tenths of a second. */
  function alignTranslation(raw, mainLines) {
    var tlines = parse(raw);
    if (!tlines || !mainLines) return null;
    var out = new Array(mainLines.length), j = 0;
    for (var i = 0; i < mainLines.length; i++) {
      while (j + 1 < tlines.length && Math.abs(tlines[j + 1].t - mainLines[i].t) < Math.abs(tlines[j].t - mainLines[i].t)) j++;
      out[i] = Math.abs(tlines[j].t - mainLines[i].t) < 1.6 ? tlines[j].text : '';
    }
    return out.some(Boolean) ? out : null;
  }

  /* Un-timed plain lyrics: spread lines over the song so something still shows. */
  function plainToLines(lrc, dur) {
    var rows = String(lrc || '').split(/\r?\n/).map(function (s) { return s.trim(); })
      .filter(function (s) { return s && !/^\[(ti|ar|al|by|offset|length|re|ve):/i.test(s); });
    if (rows.length < 3) return null;
    var span = dur > 10 ? dur / rows.length : 3.5;
    return rows.map(function (s, i) { return { t: 0.2 + i * span, text: s }; });
  }

  /* ── LyricMatcher: 1:1 port of TaskbarLyrics.Core/Utilities/LyricMatcher.cs
   * Score 0..100. Policy (LyricMatchingPolicy.cs): ADMIT 80, IMMEDIATE 95,
   * CrossScriptArtistMax 94. Hard-reject 0 on unknown title or version conflict.
   * ────────────────────────────────────────────────────────────────────── */
  // Exactly the list from TaskbarLyrics LyricMatcher.cs ConflictKeywords.
  var CONFLICT_KEYWORDS = ['live','remix','acoustic','demo','instrumental','karaoke','simlish','from','vma','award','现场','演唱会','颁奖','典礼'];
  var PLATFORM_NOISE = /\s*[\(\[（【](explicit|deluxe|digital|premium|album|edit|version|special|anniversary|studio|remastered)[\)\]）】]\s*/gi;
  var BRACKET_SUFFIX = /\s*[\(\[\{（【].*?[\)\]\}）】]\s*/g;
  var FEATURE_SUFFIX = /\s+(feat\.?|ft\.?|with)\s+.*$/i;

  // simplified-chinese map for the common title characters (page has no OpenCC).
  var SIMPLIFIED_MAP = {'後':'后','樂':'乐','愛':'爱','時':'时','過':'过','這':'这','來':'来','為':'为',
    '會':'会','開':'开','關':'关','見':'见','聽':'听','聲':'声','說':'说','國':'国','語':'语',
    '夢':'梦','風':'风','雲':'云','淚':'泪','傷':'伤','憶':'忆','記':'记','願':'愿','誰':'谁',
    '讓':'让','絕':'绝','對':'对','無':'无','變':'变','畫':'画','動':'动','靜':'静','葉':'叶',
    '華':'华','麗':'丽','還':'还','進':'进','離':'离','別':'别','寫':'写','詩':'诗','頭':'头',
    '髮':'发','體':'体','氣':'气','陽':'阳','陰':'阴','點':'点','線':'线','與':'与','於':'于'};
  function toSimplified(s) {
    return String(s || '').replace(/[\u4e00-\u9fff]/g, function (ch) { return SIMPLIFIED_MAP[ch] || ch; });
  }
  function removeDiacritics(s) {
    return String(s || '').normalize ? String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '') : String(s || '');
  }

  // Collapse runs of single-character tokens ("R I T U A L" -> "ritual") so
  // spaced-out artist names still compare well. Symmetric on both sides.
  function collapseSpacedRuns(value) {
    var tokens = value.split(' '), out = [], run = '';
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t.length === 1) { run += t; continue; }
      if (run) { out.push(run); run = ''; }
      out.push(t);
    }
    if (run) out.push(run);
    return out.join(' ');
  }

  // normalizeBrackets: 'drop' removes bracket content; 'keepVersion' keeps it
  // when it contains a version keyword (title comparison).
  function normalizeText(value, keepVersion) {
    var s = String(value == null ? '' : value).trim();
    if (!s) return '';
    s = removeDiacritics(toSimplified(s).toLowerCase());
    s = s.replace(PLATFORM_NOISE, ' ');
    s = s.replace(BRACKET_SUFFIX, function (m) {
      if (keepVersion && CONFLICT_KEYWORDS.some(function (k) { return m.toLowerCase().indexOf(k) >= 0; })) {
        return ' ' + m.trim().replace(/^[\(\[\{（【]+|[\)\]\}）】]+$/g, '') + ' ';
      }
      return ' ';
    });
    s = s.replace(FEATURE_SUFFIX, '');
    // keep letters/digits/space, drop other punctuation
    var buf = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i), code = s.charCodeAt(i);
      var letterDigit = /\p{L}|\p{N}/u.test(ch);
      buf += (letterDigit || /\s/.test(ch)) ? ch : ' ';
    }
    buf = buf.replace(/\s+/g, ' ').trim();
    return collapseSpacedRuns(buf);
  }
  function normalizeForSearch(v) { return normalizeText(v, false); }
  function normalizeTitle(v) { return normalizeText(v, true); }
  // Generic canon used by fallbacks: search normalization.
  function canon(s) { return normalizeForSearch(s); }

  // Version keyword present on exactly one side -> a different cut. Uses the
  // ORIGINAL titles (not normalized), matching LyricMatcher.HasVersionConflict.
  function versionConflict(a, b) {
    var x = String(a || '').toLowerCase(), y = String(b || '').toLowerCase();
    for (var i = 0; i < CONFLICT_KEYWORDS.length; i++) {
      var inA = x.indexOf(CONFLICT_KEYWORDS[i]) >= 0;
      var inB = y.indexOf(CONFLICT_KEYWORDS[i]) >= 0;
      if (inA !== inB) return true;
    }
    return false;
  }

  // Jaro-Winkler similarity. Both empty -> 1.0, one empty -> 0.0 (C# contract).
  function strSim(a, b) {
    var x = String(a == null ? '' : a), y = String(b == null ? '' : b);
    if (!x && !y) return 1.0;
    if (!x || !y) return 0.0;
    return jaroWinkler(x, y);
  }

  function tokenOverlap(s1, s2) {
    var A = {}, B = {}, ca = 0, cb = 0;
    String(s1 || '').split(/\s+/).forEach(function (t) { if (t.length >= 2) { A[t] = 1; ca++; } });
    String(s2 || '').split(/\s+/).forEach(function (t) { if (t.length >= 2) { B[t] = 1; cb++; } });
    if (!ca || !cb) return 0;
    var overlap = 0;
    for (var k in A) if (B[k]) overlap++;
    if (!overlap) return 0;
    return (overlap / ca + overlap / cb) / 2;
  }

  function isUsefulArtist(v) {
    return !!v && v !== 'unknown artist';
  }
  function isUsefulAlbum(v) {
    return !!v && v !== 'unknown album';
  }
  function isUnknownTitle(t) {
    return !t || t.trim().toLowerCase() === 'unknown title';
  }

  // Latin vs CJK script detection (mirrors GetLetterScript / TryGetPureScript).
  function letterScript(ch) {
    var c = ch.charCodeAt(0);
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0xC0 && c <= 0x24F)) return 1; // latin
    if ((c >= 0x3040 && c <= 0x30FF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x4E00 && c <= 0x9FFF) ||
        (c >= 0xAC00 && c <= 0xD7AF) || (c >= 0xF900 && c <= 0xFAFF)) return 2; // cjk
    return 0;
  }
  function pureScript(v) {
    var found = 0;
    for (var i = 0; i < v.length; i++) {
      var ch = v.charAt(i);
      if (!/\p{L}/u.test(ch)) continue;
      var s = letterScript(ch);
      if (!s) return 0;
      if (!found) found = s;
      else if (found !== s) return 0;
    }
    return found;
  }
  function isCrossScript(a, b) {
    var sa = pureScript(a), sb = pureScript(b);
    return sa !== 0 && sb !== 0 && sa !== sb;
  }

  function durationSim(localSec, remoteSec) {
    if (!(remoteSec > 0) || !(localSec > 0)) return 0.0;
    var diff = Math.abs(localSec - remoteSec);
    if (diff <= 1) return 1.0;
    if (diff >= 10) return 0.0;
    return 1.0 - (diff - 1) / 9;
  }

  var ADMIT = 80;
  var IMMEDIATE = 95;
  var CROSS_SCRIPT_MAX = 94;

  // Identity score 0..100 (LyricMatcher.Score).
  function lyricScore(title, artist, dur, candTitle, candArtist, candDur, album, candAlbum) {
    if (isUnknownTitle(title) || isUnknownTitle(candTitle)) return 0;
    var _lt = String(title || '').toLowerCase(), _ct = String(candTitle || '').toLowerCase();
    for (var _i = 0; _i < CONFLICT_KEYWORDS.length; _i++) {
      var _kw = CONFLICT_KEYWORDS[_i];
      if ((_lt.indexOf(_kw) >= 0) !== (_ct.indexOf(_kw) >= 0)) return 0;
    }

    var ntTitle = normalizeTitle(title), ncTitle = normalizeTitle(candTitle);
    var ntArtist = normalizeForSearch(artist), ncArtist = normalizeForSearch(candArtist);
    var ntAlbum = normalizeForSearch(album), ncAlbum = normalizeForSearch(candAlbum);

    var titleSim = strSim(ntTitle, ncTitle);
    var artistSim = strSim(ntArtist, ncArtist);
    var artistTok = tokenOverlap(ntArtist, ncArtist);
    if (artistTok > 0) artistSim = Math.max(artistSim, artistTok);
    var durSim = durationSim(Number(dur) || 0, Number(candDur) || 0);
    var albumSim = strSim(ntAlbum, ncAlbum);

    var hasTargetArtist = isUsefulArtist(ntArtist);
    var hasResultArtist = isUsefulArtist(ncArtist);
    var hasDuration = (Number(dur) || 0) > 0 && (Number(candDur) || 0) > 0;
    var artistsCrossScript = hasTargetArtist && hasResultArtist && isCrossScript(ntArtist, ncArtist);
    var scoreArtist = hasTargetArtist && hasResultArtist && !artistsCrossScript;

    var total;
    if (scoreArtist && hasDuration) total = titleSim * 0.50 + artistSim * 0.30 + durSim * 0.20;
    else if (scoreArtist) total = titleSim * 0.60 + artistSim * 0.40;
    else if (hasDuration) total = titleSim * 0.75 + durSim * 0.25;
    else total = titleSim;

    if (isUsefulAlbum(ntAlbum) && isUsefulAlbum(ncAlbum)) {
      total = total * 0.95 + albumSim * 0.05;
    }
    if (artistsCrossScript) total = Math.min(total, CROSS_SCRIPT_MAX / 100);

    return Math.round(total * 100);
  }

  /* ── Search variants (LyricSearchPlanner.cs / LyricSearchStageExecutor.cs)
   * Try queries in this order and stop at the first stage that yields an
   * admitted (>=80) candidate. Scoring ALWAYS uses the ORIGINAL track info,
   * never the relaxed query — that is what stops a loose query from grabbing a
   * wrong version. ──────────────────────────────────────────────────────── */
  var ARTIST_SEP = /\s*(?:,|&|\/|、|，|;|；|\bfeat\.?\b|\bft\.?\b|\bwith\b)\s*/i;
  var BRACKET_OR_FEAT = /\s*(?:[\(\[\{（【].*?[\)\]\}）】]|\b(?:feat\.?|ft\.?|with)\b.*)$/i;
  var DELIM_SUFFIX = /\s+[-–—]\s+/;

  function expandArtists(artist) {
    var out = [], seen = {};
    String(artist || '').split(ARTIST_SEP).forEach(function (a) {
      a = a.trim();
      if (a && !seen[a.toLowerCase()]) { seen[a.toLowerCase()] = 1; out.push(a); }
    });
    return out;
  }
  function relaxTitle(title) {
    var t = String(title || '').trim(), next, guardN = 0;
    for (;;) {
      next = t.replace(BRACKET_OR_FEAT, '').trim();
      if (next === t) return t;
      if (++guardN > 40) return t;          // never let a pathological title loop
      t = next;
    }
  }
  function relaxDelimitedVersionSuffix(title) {
    var t = String(title || '');
    var m = null, re = new RegExp(DELIM_SUFFIX.source, 'g'), mm;
    while ((mm = re.exec(t))) m = mm;
    if (!m) return t;
    var suffix = t.slice(m.index + m[0].length);
    var hasVer = CONFLICT_KEYWORDS.some(function (k) { return suffix.toLowerCase().indexOf(k) >= 0; });
    return hasVer ? t.slice(0, m.index).trim() : t;
  }

  function buildVariants(title, artist) {
    var variants = [];
    function add(id, t, a) {
      if (!t) return;
      for (var i = 0; i < variants.length; i++) {
        if (variants[i].title === t && variants[i].artists === a) return;
      }
      variants.push({ id: id, title: t, artists: a });
    }
    var artists = expandArtists(artist);
    var artistJoin = artists.join(' ');
    add('exact', title, artistJoin);

    var nt = normalizeForSearch(title);
    var narr = artists.map(normalizeForSearch).filter(Boolean);
    if (nt !== title || artistJoin !== narr.join(' ')) add('normalized', nt, narr.join(' '));

    if (artists.length > 1) add('primary-artist', title, artists[0]);

    var rt = relaxTitle(title);
    if (rt && rt !== title) add('relaxed-title', rt, artistJoin);

    var vrt = relaxDelimitedVersionSuffix(title);
    if (vrt && vrt !== title) add('version-relaxed-title', vrt, artistJoin);

    return variants;
  }

  /* Compatibility shims for code that still compares titles. */
  function norm(s) { return canon(s).replace(/\s+/g, ''); }
  function fileSafe(s) {
    return String(s || '').replace(/[\\/:*?"<>|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function simplify(s) {
    return String(s || '').trim()
      .replace(/\s*[\(\[][^\)\]]*(feat|ft\.|with )[^\)\]]*[\)\]]/ig, '')
      .trim();
  }
  function similar(a, b) {
    var x = canon(a), y = canon(b);
    if (!x || !y) return false;
    if (versionConflict(a, b)) return false;
    return x === y || x.indexOf(y) >= 0 || y.indexOf(x) >= 0;
  }
  // Title-only quick check (used by hidden fallbacks). 100 = exact, 0 = no.
  function titleScore(want, got) {
    var w = normalizeTitle(want), g = normalizeTitle(got);
    if (!w || !g) return 0;
    if (versionConflict(want, got)) return -80;
    if (w === g) return 100;
    var jw = jaroWinkler(w, g);
    return jw >= 0.92 ? 90 : jw >= 0.8 ? 60 : jw >= 0.6 ? 20 : -40;
  }

  /* ── network helpers ─────────────────────────────────────────────────── */

  /* Host bridge: no CORS, so Chinese lyric APIs become reachable. */
  function hostGet(url, cb) {
    if (hostDead || typeof window.cosmoFetch !== 'function') return cb(null);
    window.cosmoFetch(url, function (body) {
      // An older CosmoPlayer.exe ignores lyricfetch and never answers: stop trying
      // on this track so the LRCLIB fallback does not sit behind two long timeouts.
      if (body === null) hostDead = true;
      cb(body);
    });
  }

  function getJSON(url, cb) {
    hostGet(url, function (body) {
      if (body) {
        try { return cb(JSON.parse(body)); } catch (e) { /* fall through */ }
      }
      // Only LRCLIB sends CORS headers. The Chinese APIs are unreachable from the
      // page itself; retrying them directly would just waste another timeout.
      if (url.indexOf('lrclib.net') < 0) return cb(null);
      var done = false;
      var finish = function (data) { if (!done) { done = true; cb(data); } };
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var t = setTimeout(function () { if (ctrl) ctrl.abort(); finish(null); }, 9000);
      fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (r) {
        return r.ok ? r.json() : null;
      }).then(function (d) { clearTimeout(t); finish(d); }).catch(function () {
        clearTimeout(t); finish(null);
      });
    });
  }

  function decodeBase64Utf8(s) {
    try {
      var bin = atob(String(s || ''));
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder('utf-8').decode(bytes);
    } catch (e) { return ''; }
  }

  /* ── source 1: local .lrc files ──────────────────────────────────────── */

  function localCandidates(title, artist) {
    var t = fileSafe(title), a = fileSafe(artist);
    var names = [];
    function add(n) {
      if (n && names.indexOf(n) < 0) names.push(n);
    }
    add(t + ' - ' + a + '.lrc');
    add(a + ' - ' + t + '.lrc');
    add(t + '.lrc');
    add(simplify(t) + ' - ' + simplify(a) + '.lrc');
    return names;
  }

  function loadLocalOne(base, name, cb) {
    var url = base + encodeURIComponent(name);
    var done = false;
    var finish = function (text) { if (!done) { done = true; cb(text); } };
    var t = setTimeout(function () { finish(''); }, 2200);
    fetch(url).then(function (r) {
      if (!r.ok) { clearTimeout(t); return finish(''); }
      return r.text().then(function (s) { clearTimeout(t); finish(s); });
    }).catch(function () { clearTimeout(t); finish(''); });
  }

  function loadLocal(title, artist, cb) {
    var bases = ['https://cosmo.app/lyrics/', 'https://cosmo.user/lyrics/'];
    var names = localCandidates(title, artist);
    var n = 0, foundBase = '', foundName = '';
    function tryNext() {
      if (n >= bases.length * names.length) return cb(null);
      var base = bases[Math.floor(n / names.length)];
      var name = names[n % names.length];
      n++;
      loadLocalOne(base, name, function (text) {
        var found = text && parse(text);
        if (!found) return tryNext();
        foundBase = base; foundName = name;
        // Optional sibling translation file: "<name>.trans.lrc".
        loadLocalOne(base, name.replace(/\.lrc$/i, '') + '.trans.lrc', function (tText) {
          var tr = tText && alignTranslation(tText, found);
          cb({ lines: found, trans: tr });
        });
      });
    }
    tryNext();
  }

  /* ── source 2: NetEase Cloud Music ───────────────────────────────────── */

  // NetEase rate-limits the /web search endpoint (code 405) after bursts, but
  // the older /api/search/get endpoint stays available. Try it first; fall
  // back to /web only when it yields nothing.
  /* Exact lyric lookup by provider song id — no title search, so it can never
   * grab a same-named cover/remix. inflink-rs publishes the NetEase id into
   * SMTC Genres and the host forwards it as e.songId. */
  function queryNeteaseById(id, dur, cb) {
    if (!id || !window.cosmoFetch) return cb(null);
    getJSON('https://music.163.com/api/song/lyric?id=' + encodeURIComponent(id) + '&lv=-1&kv=-1&tv=-1&rv=-1', function (ld) {
      var raw = ld && ld.lrc && ld.lrc.lyric;
      var found = parse(raw) || plainToLines(raw, dur);
      if (!found) return cb(null);
      var tRaw = ld && ld.tlyric && ld.tlyric.lyric;
      cb({ lines: found, trans: tRaw ? alignTranslation(tRaw, found) : null });
    });
  }

  /* Run a provider's per-variant search in order; stop at the first variant that
   * yields an admitted (>=80) candidate. searchOnce(variant, cb) must score with
   * the ORIGINAL title/artist and call cb(candidate|null). */
  function stagedSearch(title, artist, searchOnce, cb) {
    var variants = buildVariants(title, artist), vi = 0;
    function next() {
      if (vi >= variants.length) return cb(null);
      var v = variants[vi++];
      searchOnce(v, function (best) { if (best) return cb(best); next(); });
    }
    next();
  }

  function queryNetease(title, artist, dur, cb) {
    if (!window.cosmoFetch) return cb(null);   // needs the host bridge (CORS)
    stagedSearch(title, artist, function (v, done) {
      var q = encodeURIComponent(v.title + ' ' + v.artists);
      var urls = [
        'https://music.163.com/api/search/get?type=1&s=' + q + '&offset=0&limit=30',
        'https://music.163.com/api/search/get/web?s=' + q + '&type=1&offset=0&limit=30'
      ];
      var ui = 0;
      function attemptUrl() {
        if (ui >= urls.length) return done(null);
        getJSON(urls[ui++], function (d) {
          if (d && (d.code === 405 || d.code === 429)) return attemptUrl();
          var ranked = rankNetease((d && d.result && d.result.songs) || [], title, artist, dur);
          if (!ranked.length) return attemptUrl();
          // A high-score candidate may carry no lyric (NetEase often has several
          // entries for one song; only some have lyrics). Try them in score order
          // until one actually yields lyrics.
          var ci = 0;
          function tryCandidate() {
            if (ci >= ranked.length) return attemptUrl();
            fetchNeteaseLyric(ranked[ci++].id, dur, function (pack) {
              if (pack) return done(pack);
              tryCandidate();
            });
          }
          tryCandidate();
        });
      }
      attemptUrl();
    }, cb);
  }
  // All admitted candidates, highest identity score first (LyricIdentityEvaluator
  // keeps every >=80 candidate so a lyric-less one can fall through to the next).
  function rankNetease(songs, title, artist, dur) {
    var out = [];
    (songs || []).forEach(function (s) {
      var name = String(s.name || '');
      var artists = (s.artists || []).map(function (a) { return a.name || ''; }).join(' ');
      var albumName = (s.album && s.album.name) || '';
      var sd = (s.duration || 0) / 1000;
      var sc = lyricScore(title, artist, dur, name, artists, sd, '', albumName);
      if (sc >= ADMIT) out.push({ id: s.id, score: sc });
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }
  function fetchNeteaseLyric(id, dur, cb) {
    getJSON('https://music.163.com/api/song/lyric?id=' + id + '&lv=-1&kv=-1&tv=-1&rv=-1', function (ld) {
      var raw = ld && ld.lrc && ld.lrc.lyric;
      var found = parse(raw) || plainToLines(raw, dur);
      if (!found) return cb(null);
      var tRaw = ld && ld.tlyric && ld.tlyric.lyric;
      cb({ lines: found, trans: tRaw ? alignTranslation(tRaw, found) : null });
    });
  }

  /* NetEase serves a translated track (tlyric) for many songs. QQ Music's
   * public API rarely includes one, so borrow it for the same title/artist. */
  function fetchNeteaseTranslation(title, artist, lines, cb) {
    if (typeof window.cosmoFetch !== 'function') return cb(null);
    var q = encodeURIComponent(title + ' ' + artist);
    getJSON('https://music.163.com/api/search/get?type=1&s=' + q + '&offset=0&limit=20', function (d) {
      var songs = ((d && d.result && d.result.songs) || []).filter(function (s) {
        var artists = (s.artists || []).map(function (a) { return a.name || ''; }).join(' ');
        return lyricScore(title, artist, 0, String(s.name || ''), artists, (s.duration || 0) / 1000) >= ADMIT;
      });
      if (!songs.length) return cb(null);
      getJSON('https://music.163.com/api/song/lyric?id=' + songs[0].id + '&lv=-1&kv=-1&tv=-1&rv=-1', function (ld) {
        var tRaw = ld && ld.tlyric && ld.tlyric.lyric;
        cb(tRaw ? alignTranslation(tRaw, lines) : null);
      });
    });
  }

  /* ── source 3: QQ Music ──────────────────────────────────────────────── */

  /* Exact QQ lyric lookup by numeric songid. The URL is GET-shaped but the host
   * sends a form POST (QQ requires it); the decrypted QRC carries word timings. */
  function queryQQById(id, dur, cb) {
    if (!id || !window.cosmoFetch) return cb(null);
    var url = 'https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg';
    var post = 'version=15&miniversion=100&lrctype=4&musicid=' + encodeURIComponent(id);
    window.cosmoFetch(url, function (xml) {
      if (!xml) return cb(null);
      var hex = qqCdata(xml, 'content');
      if (!hex) return cb(null);
      qqDecryptText(hex, function (qrc) {
        if (!qrc) return cb(null);
        var rows = parseQrc(qrc);
        if (!rows) return cb(null);
        // Translation is a plain LRC in contentts; QRC has its own kana track.
        var tHex = qqCdata(xml, 'contentts');
        var done = false;
        function finish(trans) {
          if (done) return; done = true;
          cb({ lines: rows, trans: trans ? alignTranslation(trans, rows) : null });
        }
        if (tHex && /^[0-9a-fA-F]+$/.test(tHex)) qqDecryptText(tHex, finish);
        else finish(tHex || null);
      });
    }, post);
  }

  function queryQQ(title, artist, dur, cb) {
    if (!window.cosmoFetch) return cb(null);
    stagedSearch(title, artist, function (v, done) {
      var q = encodeURIComponent(v.title + ' ' + v.artists);
      getJSON('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' + q + '&format=json&n=20&p=1', function (d) {
        var songs = ((d && d.data && d.data.song && d.data.song.list) || []);
        var best = null, bestScore = -1;
        songs.forEach(function (s) {
          var name = String(s.songname || s.name || '');
          var singers = (s.singer || []).map(function (a) { return a.name || ''; }).join(' ');
          var albumName = (s.albumname || (s.album && s.album.name)) || '';
          var sd = Number(s.interval) || 0;
          var sc = lyricScore(title, artist, dur, name, singers, sd, '', albumName);
          if (sc >= ADMIT && sc > bestScore) { bestScore = sc; best = s; }
        });
        if (!best || !best.songmid) return done(null);
        var mid = encodeURIComponent(best.songmid);
        getJSON('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' + mid +
          '&format=json&nobase64=1', function (ld) {
          var raw = ld && ld.lyric;
          var found = parse(raw) || plainToLines(raw, dur);
          if (!found) return done(null);
          var tRaw = ld && ld.trans;
          if (tRaw) return done({ lines: found, trans: alignTranslation(tRaw, found) });
          fetchNeteaseTranslation(title, artist, found, function (tr) {
            done({ lines: found, trans: tr });
          });
        });
      });
    }, cb);
  }

  /* ── source 0: Kugou KRC (character-timed, exact) ───────────────────── */

  // Score a candidate like TaskbarLyrics: title 50%, artist 30%, duration 20%.
  // Version conflicts (DJ/live/instrumental ...) are rejected outright.
  function matchScore(title, artist, dur, candTitle, candArtist, candDur, album, candAlbum) {
    return lyricScore(title, artist, dur, candTitle, candArtist, candDur, album, candAlbum);
  }

  function queryKugouKrc(title, artist, dur, cb, songId) {
    if (typeof window.cosmoFetch !== 'function') return cb(null);
    stagedSearch(title, artist, function (v, done) {
      var q = encodeURIComponent(v.title + ' ' + v.artists);
      var url = 'https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=' + q +
                '&duration=' + Math.round(dur * 1000) + '&hash=';
      getJSON(url, function (d) {
        var cands = ((d && d.candidates) || []).concat((d && d.ugccandidates) || []);
        var best = null, bestScore = -1;
        cands.forEach(function (c) {
          var cd = (c.duration || 0) / 1000;
          var sc = matchScore(title, artist, dur, c.song || '', c.singer || '', cd);
          if (sc >= ADMIT && sc > bestScore) { bestScore = sc; best = c; }
        });
        if (!best || !best.id || !best.accesskey) return done(null);
        var dl = 'https://lyrics.kugou.com/download?ver=1&client=pc&id=' + encodeURIComponent(best.id) +
                 '&accesskey=' + encodeURIComponent(best.accesskey) + '&fmt=krc&charset=utf8';
        getJSON(dl, function (dd) {
          if (!dd || !dd.content) return done(null);
          decryptKrc(dd.content, function (text) {
            if (!text) return done(null);
            var rows = parseKrc(text);
            if (!rows) return done(null);
            done({ lines: rows, trans: null, source: 'kugou-krc' });
          });
        });
      });
    }, cb);
  }

  /* ── source 4: Kugou ─────────────────────────────────────────────────── */

  function queryKugou(title, artist, dur, cb) {
    if (!window.cosmoFetch) return cb(null);
    stagedSearch(title, artist, function (v, done) {
      var q = encodeURIComponent(v.title + ' ' + v.artists);
      var ms = Math.round(dur * 1000);
      var url = 'https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=' + q +
        '&duration=' + ms + '&hash=';
      getJSON(url, function (d) {
        var cands = ((d && d.candidates) || []).concat((d && d.ugccandidates) || []);
        var best = null, bestScore = -1;
        cands.forEach(function (c) {
          var cd = (c.duration || 0) / 1000;
          var sc = lyricScore(title, artist, dur, c.song || '', c.singer || '', cd);
          if (sc >= ADMIT && sc > bestScore) { bestScore = sc; best = c; }
        });
        if (!best || !best.id || !best.accesskey) return done(null);
        var dl = 'https://lyrics.kugou.com/download?ver=1&client=pc&id=' + encodeURIComponent(best.id) +
          '&accesskey=' + encodeURIComponent(best.accesskey) + '&fmt=lrc&charset=utf8';
        getJSON(dl, function (dd) {
          var raw = dd && dd.content ? decodeBase64Utf8(dd.content) : '';
          var found = parse(raw) || plainToLines(raw, dur);
          done(found ? { lines: found, trans: null } : null);
        });
      });
    }, cb);
  }

  /* ── source 4: LRCLIB ────────────────────────────────────────────────── */

  function pickLrclib(items, title, artist, dur) {
    var best = null, bestScore = -1e9;
    (items || []).forEach(function (it) {
      if (!it || (!it.syncedLyrics && !it.plainLyrics)) return;
      var score = lyricScore(title, artist, dur, it.trackName || it.name, it.artistName || '',
                             Number(it.duration) || 0, '', it.albumName || '');
      if (score >= ADMIT && score > bestScore) { bestScore = score; best = it; }
    });
    return best;
  }

  function queryLrclib(title, artist, dur, cb) {
    stagedSearch(title, artist, function (v, done) {
      var url = API + '?track_name=' + encodeURIComponent(v.title) +
        (v.artists ? '&artist_name=' + encodeURIComponent(v.artists) : '');
      getJSON(url, function (items) {
        // Score against the ORIGINAL identity, never the relaxed variant.
        var hit = pickLrclib(items, title, artist, dur);
        if (!hit) return done(null);
        var found = parse(hit.syncedLyrics) || plainToLines(hit.plainLyrics, dur);
        done(found ? { lines: found, trans: null } : null);
      });
    }, cb);
  }

  /* ── lookup pipeline ─────────────────────────────────────────────────── */

  // Map the playing app (SMTC SourceAppId) to its native lyric provider.
  // NetEase -> NetEase, QQ Music -> QQ, Kugou/Kuwo -> Kugou KRC.
  function appProvider(app) {
    var a = (app || '').toLowerCase();
    if (a.indexOf('netease') >= 0 || a.indexOf('cloudmusic') >= 0 || a.indexOf('网易云') >= 0) return 'netease';
    if (a.indexOf('qqmusic') >= 0 || a.indexOf('qq音乐') >= 0 || a.indexOf('tencent') >= 0) return 'qq';
    if (a.indexOf('kugou') >= 0 || a.indexOf('kuwo') >= 0) return 'kugou-krc';
    return '';
  }

  function lookup(title, artist, myReq, myKey, songId, app) {
    var dur = getDuration();
    var done = false;
    // Safety net: a provider callback may never fire (network stall, decrypt
    // promise lost). Without this the UI sits on "searching" forever.
    var guard = setTimeout(function () { finish(null, 'timeout'); }, 8000);
    function finish(pack, source) {
      if (done || myReq !== reqId) return;
      done = true;
      clearTimeout(guard);
      lastSource = source;
      cache[myKey] = pack || null;
      if (pack) {
        apply(pack);
      } else {
        apply(null);
        showStatus('♪ 未找到歌词');
        lastStatus = 'not found';
      }
    }

    // Parse the provider-tagged song id ("ncm:123" / "qq:123"). A bare number
    // (from an older host) is treated as a NetEase id for backward compatibility.
    var idSrc = '', idVal = '';
    if (songId) {
      var ci = songId.indexOf(':');
      if (ci > 0) { idSrc = songId.slice(0, ci); idVal = songId.slice(ci + 1); }
      else { idSrc = 'ncm'; idVal = songId; }
    }

    // Build an ordered source chain. Exact id lookup first, then the player's
    // own provider, then the rest as fallback. Character-timed KRC is preferred
    // for players whose native source has no word-level timing.
    var chain = [];
    if (idVal && idSrc === 'ncm') chain.push('netease-id');
    else if (idVal && idSrc === 'qq') chain.push('qq-id');
    // With an official song id, use ONLY that exact id. Falling back to a title
    // search would pull a same-named upload of a DIFFERENT cut (wrong version) —
    // TransactionLyrics' ProviderSongIdPolicy forbids exactly this. If that id
    // has no lyric, the honest result is "no lyric", not someone else's.
    if (!idVal) {
      var preferred = appProvider(app);
      if (preferred && chain.indexOf(preferred) < 0) chain.push(preferred);
      ['kugou-krc', 'netease', 'qq', 'kugou', 'lrclib'].forEach(function (p) {
        if (chain.indexOf(p) < 0) chain.push(p);
      });
    }

    function run(i) {
      if (done || myReq !== reqId) return;
      if (i >= chain.length) return finish(null, 'none');
      var src = chain[i];
      var next = function () { run(i + 1); };
      if (src === 'netease-id')
        return queryNeteaseById(idVal, dur, function (pack) { if (pack) finish(pack, 'netease-id'); else next(); });
      if (src === 'qq-id')
        return queryQQById(idVal, dur, function (pack) { if (pack) finish(pack, 'qq-id'); else next(); });
      if (src === 'kugou-krc')
        return queryKugouKrc(title, artist, dur, function (pack) { if (pack) finish(pack, 'kugou-krc'); else next(); }, songId);
      if (src === 'netease')
        return queryNetease(title, artist, dur, function (pack) { if (pack) finish(pack, 'netease'); else next(); });
      if (src === 'qq')
        return queryQQ(title, artist, dur, function (pack) { if (pack) finish(pack, 'qq'); else next(); });
      if (src === 'kugou')
        return queryKugou(title, artist, dur, function (pack) { if (pack) finish(pack, 'kugou'); else next(); });
      return queryLrclib(title, artist, dur, function (pack) { finish(pack, pack ? 'lrclib' : 'none'); });
    }

    loadLocal(title, artist, function (localPack) {
      if (localPack) return finish(localPack, 'local');
      run(0);
    });
  }

  /* ── display ─────────────────────────────────────────────────────────── */

  function apply(pack) {
    lines = pack && pack.lines ? pack.lines : (Array.isArray(pack) ? pack : null);
    trans = pack && pack.trans ? pack.trans : null;
    idx = -2;
    if (lines) {
      // A locally cached lyric is ready at once: cancel the "searching" message.
      clearTimeout(statusTimer);
      statusUntil = 0;
    }
    if (!lines) hide();
  }

  function hide() {
    if (performance.now() < statusUntil) return;   // do not cut off a status message
    box.classList.remove('on');
  }

  function showStatus(text) {
    lastStatus = text;
    clearTimeout(swapTimer);
    clearTimeout(statusTimer);
    statusUntil = performance.now() + 3600;
    box.classList.remove('more');   // status uses the single-line elements
    curEl.classList.remove('swap');
    curEl.textContent = text;
    curEl.style.setProperty('--p', '0%');
    transEl.textContent = '';
    nextEl.textContent = '';
    box.classList.add('on');
    statusTimer = setTimeout(function () {
      statusUntil = 0;
      if (!lines) box.classList.remove('on');
    }, 3600);
  }

  function clear() {
    clearTimeout(timer);
    clearTimeout(statusTimer);
    statusUntil = 0;
    reqId++;
    lines = null;
    idx = -2;
    box.classList.remove('on');
  }

  /* Per-track timing offset, persisted in localStorage. Keyed by title+artist
   * (plus duration bucket) so two cuts of the same name do not collide. */
  var OFFSET_KEY = 'cosmo.lyric.offsets';
  var trackOffset = 0;
  function offsetKey(title, artist, dur) {
    return (title || '').trim() + '\n' + (artist || '').trim() + '\n' + Math.round((dur || 0));
  }
  function readTrackOffset(title, artist, dur) {
    trackOffset = 0;
    try {
      var store = JSON.parse(localStorage.getItem(OFFSET_KEY) || '{}');
      var v = store[offsetKey(title, artist, dur)];
      if (typeof v === 'number' && isFinite(v)) trackOffset = Math.max(-30, Math.min(30, v));
    } catch (e) { /* no localStorage in some hosts */ }
  }
  function saveTrackOffset(seconds) {
    if (!key) return;
    var parts = key.split('\n');
    try {
      var store = JSON.parse(localStorage.getItem(OFFSET_KEY) || '{}');
      store[offsetKey(parts[0], parts[1], getDuration())] = Math.max(-30, Math.min(30, Number(seconds) || 0));
      localStorage.setItem(OFFSET_KEY, JSON.stringify(store));
    } catch (e) { /* ignore */ }
    trackOffset = Math.max(-30, Math.min(30, Number(seconds) || 0));
  }

  function setTrack(title, artist, songId, app) {
    songId = songId || '';
    app = app || '';
    // Same title/artist but a different song id = a different cut. Keep them apart
    // so a cached wrong-version lyric never leaks into this track.
    var k = (title || '') + '\n' + (artist || '') + '\n' + songId;
    if (k === key && app === curApp) return;
    var songIdChanged = songId !== curSongId;
    key = k; curApp = app; curSongId = songId;
    hostDead = false;
    clear();
    readTrackOffset(title, artist, getDuration());
    if (!enabled || !title) return;
    if (cache.hasOwnProperty(k)) {
      var hit = cache[k];
      if (hit) apply(hit); else showStatus('♪ 未找到歌词');
      return;
    }
    showStatus('♪ 正在查找歌词…');
    var myReq = reqId;
    // Song id arriving a moment after the title: re-look-up immediately.
    var delay = songIdChanged && songId ? 60 : 700;
    timer = setTimeout(function () { lookup(title, artist, myReq, k, songId, app); }, delay);
  }

  /* Re-run the lookup with a now-known duration when we still have no lyrics.
   * Called by app.js the moment the real duration arrives (SMTC EndTime or a
   * catalog fallback), since the first lookup often ran with duration 0. */
  function retryIfEmpty() {
    if (!key) return;
    if (key === retriedKey) return;         // one re-search per track: no starvation loop
    retriedKey = key;
    // Exact sources (song-id direct, local file) are already correct: never
    // re-search them. Text-search results may have been matched with duration 0,
    // so re-run once a real duration arrives to correct a wrong version.
    var exact = lastSource === 'netease-id' || lastSource === 'qq-id' || lastSource === 'local';
    if (lines && lines.length && exact) return;
    var parts = key.split('\n');
    if (cache.hasOwnProperty(key)) delete cache[key];   // allow the re-search, not a cached null
    key = '';                               // force setTrack to re-fire
    setTrack(parts[0] || '', parts[1] || '', parts[2] || '', curApp);
  }

  /* Direct injection (demo mode / tests). lineList: [{ t, text }] */
  function setLines(lineList) {
    clearTimeout(timer);
    clearTimeout(statusTimer);
    statusUntil = 0;
    reqId++;
    apply(lineList);
  }

  function nextText(i) {
    if (!lines) return '';
    for (var j = i + 1; j < lines.length; j++) if (lines[j].text) return lines[j].text;
    return '';
  }

  /* Render N lines centred on the current index. The active line keeps the
   * karaoke gradient; neighbours use the unsung colour and fade with distance. */
  function renderMore(i) {
    // Current line sits a bit above the middle so upcoming lines get more room.
    var before = Math.floor((linesWanted - 1) / 2);
    var start = Math.max(0, Math.min(i - before, lines.length - linesWanted));
    if (start < 0) start = 0;
    moreEl.textContent = '';
    for (var k = 0; k < linesWanted; k++) {
      var n = start + k;
      if (n >= lines.length) break;
      var row = document.createElement('div');
      row.className = 'ly-line';
      var dist = n - i;
      if (n === i) row.classList.add('cur');
      else if (Math.abs(dist) === 1) row.classList.add('near');
      else if (Math.abs(dist) >= 3) row.classList.add('dim');
      // Original and translation are separate block elements: the translation
      // gets its own centred line instead of being folded into the same row.
      var main = document.createElement('div');
      main.className = 'ly-line-main';
      if (n === i) {
        // Two stacked copies of the text: a dim base and a bright "sung" copy
        // clipped by --p. No background-clip:text at all — that plus filter
        // (outline) makes WebView2 paint a black bar across the line.
        var base = document.createElement('span');
        base.className = 'ly-base';
        base.textContent = lines[n].text;
        var sung = document.createElement('span');
        sung.className = 'ly-sung';
        sung.textContent = lines[n].text;
        main.appendChild(base);
        main.appendChild(sung);
      } else {
        main.textContent = lines[n].text;
      }
      row.appendChild(main);
      if (bilingual && trans && trans[n]) {
        var tr = document.createElement('div');
        tr.className = 'ly-line-tr';
        tr.textContent = trans[n];
        row.appendChild(tr);
      }
      moreEl.appendChild(row);
    }
  }

  function show(i) {
    if (performance.now() < statusUntil) return;
    box.classList.toggle('more', more);
    if (more) { renderMore(i); box.classList.add('on'); return; }
    var text = i >= 0 ? lines[i].text : '';
    clearTimeout(swapTimer);
    curEl.classList.add('swap');
    swapTimer = setTimeout(function () {
      curEl.textContent = text || '♪';
      curEl.style.setProperty('--p', '0%');
      var tr = bilingual && trans && i >= 0 ? trans[i] : '';
      transEl.textContent = tr || '';
      transEl.classList.toggle('on', !!tr);
      nextEl.textContent = nextText(i);
      curEl.classList.remove('swap');
    }, 200);
    box.classList.add('on');
  }

  /* Compute the sung fraction of the current line. Two paths:
   *  - KRC syllables: each character has its own start/duration, so the sweep
   *    follows the actual singing (the reason TaskbarLyrics looks accurate).
   *  - Plain LRC fallback: estimate by character count as before.
   * Returns 0..1. */
  function syllableProgress(line, t, i) {
    var syl = line.syl;
    if (syl && syl.length) {
      var scanned = 0, total = line.text.length || 1;
      for (var k = 0; k < syl.length; k++) {
        var s = syl[k];
        var len = s.text ? s.text.length : 1;
        if (t <= s.t) break;
        if (s.d <= 0) { scanned += len; continue; }
        var frac = (t - s.t) / s.d;
        if (frac >= 1) { scanned += len; continue; }
        scanned += len * frac;
        return Math.max(0, Math.min(1, scanned / total));
      }
      return Math.max(0, Math.min(1, scanned / total));
    }
    var end = i + 1 < lines.length ? lines[i + 1].t : line.t + 5;
    var span = Math.min(end - line.t, Math.max(2.5, line.text.length * 0.22));
    return Math.max(0, Math.min(1, (t - line.t) / (span * 0.92)));
  }

  function frame(pos) {
    if (!enabled || !lines || performance.now() < statusUntil) return;
    var t = pos + offset + trackOffset;
    var i = idx < -1 ? -1 : idx;
    if (i >= 0 && lines[i].t > t) i = -1;                 // seek backwards
    while (i + 1 < lines.length && lines[i + 1].t <= t) i++;
    if (i !== idx) { idx = i; show(i); }

    if (i >= 0 && lines[i].text && !curEl.classList.contains('swap')) {
      var p = syllableProgress(lines[i], t, i);
      var pct = (p * 103 - 3).toFixed(1) + '%';
      curEl.style.setProperty('--p', pct);
      if (more) {
        var active = moreEl.querySelector('.ly-line.cur .ly-line-main');
        if (active) active.style.setProperty('--p', pct);
      }
    }
    // Past the last line for a while: fade out.
    if (i === lines.length - 1 && t - lines[i].t > 12) hide();
  }

  function setEnabled(on) {
    on = !!on;
    if (on === enabled) return;
    enabled = on;
    var k = key;
    key = '';
    clear();
    if (on && k) { var parts = k.split('\n'); setTrack(parts[0], parts[1], parts[2] || '', curApp); }
  }

  function setBilingual(on) {
    on = !!on;
    if (on === bilingual) return;
    bilingual = on;
    // Refresh the current line without waiting for the next line change.
    idx = -3;
  }
  function setMore(on, count) {
    on = !!on;
    var n = Math.max(2, Math.min(10, Math.round(Number(count) || 4)));
    if (on === more && n === linesWanted) return;
    more = on;
    linesWanted = n;
    box.classList.toggle('more', more);
    if (!more) { moreEl.textContent = ''; box.classList.remove('more'); }
    // Re-render immediately with the new mode / line count.
    idx = -3;
  }

  /* Diagnostic helper: open DevTools (--debug) and call window.__lyricsDebug(). */
  window.__lyricsDebug = function () {
    return {
      enabled: enabled,
      key: key,
      source: lastSource,
      status: lastStatus,
      count: lines ? lines.length : 0,
      first: lines && lines.length ? lines.slice(0, 3) : [],
      hasHostBridge: typeof window.cosmoFetch === 'function'
    };
  };

  return {
    setTrack: setTrack, setLines: setLines, frame: frame, setEnabled: setEnabled, retryIfEmpty: retryIfEmpty,
    setBilingual: setBilingual,
    setMore: setMore,
    setOffset: function (s) { offset = Number(s) || 0; },
    setTrackOffset: saveTrackOffset,
    getTrackOffset: function () { return trackOffset; },
    getSource: function () { return lastSource; },
    getEndTime: function () { return lines && lines.length ? lines[lines.length - 1].t : 0; },
    init: function (o) { if (o && o.getDuration) getDuration = o.getDuration; },
    __score: { lyricScore: lyricScore, ADMIT: ADMIT, IMMEDIATE: IMMEDIATE, CROSS_SCRIPT_MAX: CROSS_SCRIPT_MAX,
               normalizeTitle: normalizeTitle, normalizeForSearch: normalizeForSearch, versionConflict: versionConflict,
               buildVariants: buildVariants }
  };
})();
