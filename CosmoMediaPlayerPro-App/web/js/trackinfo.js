/* Track details from public music catalogs, looked up by title and artist only.
 *  - iTunes Search API: release date, genre, track number, explicit flag and a 1000x1000 cover.
 *  - Deezer API: reference tempo (when Deezer has one), ReplayGain, ISRC, credits, label, release type.
 * Neither API allows cross-origin fetch, but both answer JSONP, which works from a
 * local wallpaper page. A result is only used when title and artist both match, so a
 * wrong song is very unlikely to be shown; when unsure, nothing is shown. */
window.TrackInfo = (function () {
  'use strict';

  // QQ Music genre codes (from its public API; 0 = unknown).
  var QQ_GENRE = { 1: 'Pop', 3: 'Jazz', 12: 'Other', 20: 'Dance', 21: 'Easy Listening',
    22: 'Electronica', 23: 'Folk', 31: 'New Age', 33: 'R&B', 34: 'Rap/Hip Hop',
    36: 'Rock', 37: 'Soundtrack', 50: 'Alternative', 58: 'Singer Songwriter' };

  var enabled = true;
  var onInfo = function () {};
  var getDuration = function () { return 0; };
  var cache = {};
  var reqId = 0, timer = 0, jp = 0;

  function jsonp(url, cbParam, cb, timeout) {
    var name = '__cosmoJp' + (++jp), done = false;
    var s = document.createElement('script');
    function finish(data) {
      if (done) return;
      done = true;
      clearTimeout(t);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      if (s.parentNode) s.parentNode.removeChild(s);
      cb(data || null);
    }
    // Short timeout: these are public catalogs and slow/offline networks used to
    // leave the info icon spinning for tens of seconds. 3.5 s is plenty.
    var t = setTimeout(function () { finish(null); }, timeout || 3500);
    window[name] = finish;
    s.onerror = function () { finish(null); };
    s.src = url + (url.indexOf('?') < 0 ? '?' : '&') + cbParam + '=' + name;
    document.head.appendChild(s);
  }

  /* Drop decorations that catalogs do not have: (feat. ...), (Official Video), [MV], ... */
  function strip(s) {
    return String(s || '')
      .replace(/\s*[\(\[\{【][^\)\]\}】]*[\)\]\}】]/g, ' ')
      .replace(/\s+(feat\.?|ft\.?|featuring)\s.*$/i, '')
      .replace(/\s+-\s+(official|lyric|lyrics|audio|video|mv|m\/v|remaster).*$/i, '')
      .replace(/\s+/g, ' ').trim();
  }
  function cleanArtist(s) {
    return strip(s).replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').replace(/\s*official$/i, '').trim();
  }
  function norm(s) { return String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); }
  function close(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    var lo = Math.min(a.length, b.length), hi = Math.max(a.length, b.length);
    return lo / hi >= 0.6 && (a.indexOf(b) >= 0 || b.indexOf(a) >= 0);
  }
  function artistMatch(want, got) {
    var a = norm(want), b = norm(got);
    if (!a || !b) return false;
    // Catalog artist fields list everyone ("A & B"); the player may give only one.
    return a === b || b.indexOf(a) >= 0 || a.indexOf(b) >= 0;
  }

  /* Best candidate whose title and artist match; the length breaks ties. */
  function choose(items, title, artist, dur, getT, getA, getD) {
    var t = norm(strip(title)), best = null, bestScore = -1e9;
    (items || []).forEach(function (it) {
      var name = norm(strip(getT(it)));
      if (!close(name, t) || !artistMatch(artist, getA(it))) return;
      var score = name === t ? 20 : 0;
      var d = getD(it);
      if (dur > 0 && d > 0) {
        var diff = Math.abs(d - dur);
        // A very different length is another cut (radio edit, album version, video):
        // still the same song, so it is accepted only on an exact title, and loses
        // to any candidate of the right length.
        if (diff > 20) { if (name !== t) return; score -= 100; }
        else score -= diff;
      }
      if (score > bestScore) { bestScore = score; best = it; }
    });
    return best;
  }

  function country() {
    var m = /-([a-z]{2})$/i.exec(navigator.language || '');
    return m ? m[1].toUpperCase() : 'US';
  }

  /* Run several queries at once and hand back the first good hit. Racing them
   * instead of chaining avoids stacking timeouts when a store is slow/unreachable. */
  function race(queryList, pick, cb) {
    var left = queryList.length, done = false;
    if (!left) return cb(null);
    queryList.forEach(function (q) {
      q(function (data) {
        if (done) return;
        var hit = data && pick(data);
        if (hit) { done = true; cb(hit); }
        else if (--left === 0) cb(null);
      });
    });
  }

  function itunes(title, artist, dur, cb) {
    var term = encodeURIComponent(cleanArtist(artist) + ' ' + strip(title));
    var stores = [country()];
    if (stores[0] !== 'US') stores.push('US');
    race(stores.map(function (store) {
      return function (done) {
        jsonp('https://itunes.apple.com/search?entity=song&limit=15&country=' + store + '&term=' + term, 'callback', done);
      };
    }), function (d) {
      return choose(d.results, title, cleanArtist(artist), dur,
        function (r) { return r.trackName; }, function (r) { return r.artistName; },
        function (r) { return (r.trackTimeMillis || 0) / 1000; });
    }, cb);
  }

  function deezer(title, artist, dur, cb) {
    var a = cleanArtist(artist), t = strip(title);
    // Both spellings race: the field search is precise but finds nothing for some
    // names (an apostrophe, for one), while the plain search is a fallback.
    var queries = ['artist:"' + a + '" track:"' + t + '"', a + ' ' + t];
    race(queries.map(function (q) {
      return function (done) {
        jsonp('https://api.deezer.com/search?output=jsonp&limit=10&q=' + encodeURIComponent(q), 'callback', done);
      };
    }), function (d) {
      return choose(d.data, title, a, dur,
        function (r) { return r.title; }, function (r) { return r.artist && r.artist.name; },
        function (r) { return r.duration || 0; });
    }, function (hit) {
      if (!hit) return cb(null);
      // Tempo and gain are only in the full track record.
      jsonp('https://api.deezer.com/track/' + hit.id + '?output=jsonp', 'callback', function (tr) {
        cb(tr && !tr.error ? tr : null);
      }, 2500);
    });
  }

  function lookup(title, artist, myReq, key) {
    var dur = getDuration();
    var info = null;
    function set(k, v) { if (v !== undefined && v !== null && v !== '') (info = info || {})[k] = v; }
    // Video titles are often "Artist - Title" with the channel as the artist, so the
    // title split that way is tried as a second reading.
    var tries = [[title, artist]];
    var cut = title.indexOf(' - ');
    if (cut > 0) tries.push([title.slice(cut + 3), title.slice(0, cut)]);

    // iTunes, Deezer and the Chinese catalogs (QQ Music) run in parallel. Each
    // writes whatever it finds into the shared info object; the panel finishes
    // when all are done (or timed out).
    var branches = 3, shown = false;
    function branchDone() { if (--branches <= 0 && !shown) { shown = true; finish(); } }
    function showNow() { if (shown) return; shown = true; finish(); }

    function deezerFrom(list, i) {
      if (i >= list.length) return branchDone();
      deezer(list[i][0], list[i][1], dur, function (d) {
        if (myReq !== reqId) return branchDone();
        if (!d) return deezerFrom(list, i + 1);
        if (d.bpm > 0) set('bpm', d.bpm);
        if (typeof d.gain === 'number' && d.gain !== 0) set('gain', d.gain);
        set('isrc', d.isrc);
        if (!info || !info.date) set('date', d.release_date);
        if (d.explicit_lyrics && !(info && info.explicit)) set('explicit', true);
        // Everyone credited except the main artist(s) already on the card.
        var main = norm(d.artist && d.artist.name), seen = {};
        var feat = (d.contributors || []).map(function (c) { return c && c.name; }).filter(function (n) {
          var k = norm(n);
          if (!k || k === main || seen[k]) return false;
          seen[k] = 1;
          return true;
        });
        if (feat.length) set('feat', feat.join(', '));
        if (!d.album || !d.album.id) {
          if (shown && myReq === reqId) { cache[key] = info; onInfo(info, 'done'); }
          return branchDone();
        }
        // Label and release type live in the album record.
        jsonp('https://api.deezer.com/album/' + d.album.id + '?output=jsonp', 'callback', function (al) {
          if (myReq !== reqId) return branchDone();
          if (al && !al.error) {
            set('label', al.label);
            if (!info || !info.tracks || al.nb_tracks === info.tracks) set('type', al.record_type);
            if (!info || !info.genre) set('genre', al.genres && al.genres.data && al.genres.data[0] && al.genres.data[0].name);
            if (!info || !info.tracks) set('tracks', al.nb_tracks);
          }
          // Deezer data (tempo/gain/label) may arrive after iTunes already showed
          // the card; refresh the panel with the fuller record.
          if (shown && myReq === reqId) { cache[key] = info; onInfo(info, 'done'); }
          branchDone();
        }, 2500);
      });
    }
    function itunesFrom(i) {
      if (i >= tries.length) return branchDone();
      itunes(tries[i][0], tries[i][1], dur, function (r) {
        if (myReq !== reqId) return branchDone();
        if (r) {
          if (r.artworkUrl100) set('cover', r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1000x1000bb.'));
          if (r.releaseDate) set('date', String(r.releaseDate).slice(0, 10));
          set('genre', r.primaryGenreName);
          set('album', r.collectionName);
          if (r.trackNumber && r.trackCount) { set('track', r.trackNumber); set('tracks', r.trackCount); }
          if (r.trackExplicitness === 'explicit') set('explicit', true);
          // Show what iTunes found immediately (cover + basics); Deezer may still
          // add tempo/gain afterwards via a second onInfo call.
          if (info) showNow();
        }
        branchDone();
      });
    }
    /* QQ Music: reachable in mainland China where Deezer is not. Search for the
     * songmid, then read detail for release date, genre, label, BPM, ReplayGain. */
    function cnFrom(list, i) {
      if (i >= list.length || typeof window.cosmoFetch !== 'function') return branchDone();
      var q = encodeURIComponent(list[i][0] + ' ' + list[i][1]);
      window.cosmoFetch('https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=' + q + '&format=json&n=20&p=1', function (body) {
        if (myReq !== reqId) return branchDone();
        var d = null;
        try { d = JSON.parse(body); } catch (e) { return cnFrom(list, i + 1); }
        var songs = (d && d.data && d.data.song && d.data.song.list) || [];
        var want = norm(strip(list[i][0])), who = norm(cleanArtist(list[i][1]));
        var pick = null, best = -1e9;
        songs.forEach(function (s) {
          var n = norm(strip(s.songname || s.name || ''));
          var score = 0;
          if (n === want) score = 100;
          else if (n.indexOf(want) >= 0 || want.indexOf(n) >= 0) score = 30;
          else return;
          if (who && norm((s.singer || []).map(function (a) { return a.name || ''; }).join(' ')).indexOf(who) >= 0) score += 60;
          if (score > best) { best = score; pick = s; }
        });
        if (!pick || !pick.songmid || best < 90) return cnFrom(list, i + 1);
        window.cosmoFetch('https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?songmid=' +
          encodeURIComponent(pick.songmid) + '&format=json', function (b2) {
          if (myReq !== reqId) return branchDone();
          var dd = null;
          try { dd = JSON.parse(b2); } catch (e) { return branchDone(); }
          var s = dd && dd.data && dd.data[0];
          if (!s) return branchDone();
          if (s.time_public) set('date', String(s.time_public).slice(0, 10));
          // QQ returns genre as a numeric code, not text. Map it (0 = unknown).
          var g = QQ_GENRE[Number(s.genre)];
          if (g) set('genre', g);
          // label is a numeric ID with no public name mapping here: skip it rather
          // than showing a meaningless number.
          if (s.album && s.album.name) set('album', s.album.name);
          if (s.index_album && s.album && s.album.size) { set('track', s.index_album); set('tracks', s.album.size); }
          if (Number(s.bpm) > 0) set('bpm', Number(s.bpm));
          if (s.volume && typeof s.volume.gain === 'number') set('gain', s.volume.gain);
          if (info) { cache[key] = info; onInfo(info, 'done'); }
          branchDone();
        });
      });
    }
    function finish() { cache[key] = info; onInfo(info, 'done'); }
    // All branches start together; domestic QQ usually answers first.
    itunesFrom(0);
    deezerFrom(tries, 0);
    cnFrom(tries, 0);
  }

  /* onInfo(info, state): state is 'loading', 'done' (info null = not found), 'off' or 'idle'. */
  function setTrack(title, artist) {
    clearTimeout(timer);
    var my = ++reqId;
    if (!enabled) return onInfo(null, 'off');
    if (!title) return onInfo(null, 'idle');
    var key = norm(title) + '|' + norm(artist);
    if (cache.hasOwnProperty(key)) return onInfo(cache[key], 'done');
    onInfo(null, 'loading');
    // Wait a moment: the duration arrives just after the title, and skipping through
    // tracks quickly should not send a request for each one.
    timer = setTimeout(function () { lookup(title, artist || '', my, key); }, 900);
  }

  return {
    init: function (o) { onInfo = o.onInfo || onInfo; getDuration = o.getDuration || getDuration; },
    setTrack: setTrack,
    setEnabled: function (on) { enabled = !!on; }
  };
})();
