"use strict";

/*
 * QPlayer QQ 音乐音源插件
 *
 * 实现了 QPlayer JavaScript 插件 ABI 1.0：搜索、详情、首页推荐、每日推荐、
 * 最近播放、登录、收藏、歌单写入、播放地址与歌词。
 *
 * 本项目以 TIMER-err/qplayer-qqmusic-plugin（MIT License）为基础修改，
 * 并参考了若干公开接口实现。完整的来源、修改与参考清单见仓库根目录 LICENSE。
 */

var UA_PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
var UA_MOBILE = "Mozilla/5.0 (iPhone; CPU iPhone OS 9_1 like Mac OS X) AppleWebKit/601.1.46 (KHTML, like Gecko) Version/9.0 Mobile/13B143 Safari/601.1";
var MUSICU = "https://u.y.qq.com/cgi-bin/musicu.fcg";
var SEARCH_HOST = "https://c.y.qq.com";
var STREAM_HOST = "https://ws.stream.qqmusic.qq.com/";
var REF_SEARCH = "https://y.qq.com/portal/search.html";
var REF_BASE = "https://y.qq.com/";
var REF_LYRIC = "https://y.qq.com/portal/player.html";
var STAT_WEBREPORT = "https://stat6.y.qq.com/pc/fcgi-bin/cgi_music_webreport.fcg";
var STAT_SDK = "https://stat6.y.qq.com/sdk/fcgi-bin/sdk.fcg";

// QQ 网页登录固定参数（QQ 互联接入方标识）
var QQ_APPID = "716027609";
var QQ_DAID = "383";
var QQ_PT_3RD_AID = "100497308";
var PTQRSHOW = "https://ssl.ptlogin2.qq.com/ptqrshow";
var PTQRLOGIN = "https://ssl.ptlogin2.qq.com/ptqrlogin";
var CHECK_SIG = "https://ssl.ptlogin2.graph.qq.com/check_sig";
var OAUTH_AUTHORIZE = "https://graph.qq.com/oauth2.0/authorize";
var REF_XUI = "https://xui.ptlogin2.qq.com/";
var QQ_REDIRECT_URI = "https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/";

var FAV_DIR_ID = 201;
var DISS_PAGE = 500;
var MAX_PLAYLIST_SONGS = 3000;
var SEARCH_PAGE_SIZE = 30;

function call(method, args) {
  return qplayer.call(method, args || {});
}

function clampNumber(value, min, max) {
  value = Number(value);
  if (!value || value < min) return min;
  return value > max ? max : value;
}

function secureUrl(value) {
  value = String(value || "");
  if (value.indexOf("http://") === 0) return "https://" + value.slice(7);
  if (value.indexOf("//") === 0) return "https:" + value;
  return value;
}

// ---- 登录态 ----------------------------------------------------------------

function loadCookies() {
  return call("credentials.get", { key: "cookies" }).then(function (stored) {
    if (!stored) return {};
    try { return JSON.parse(stored); } catch (_) { return {}; }
  });
}

function loadSession() {
  return call("credentials.get", { key: "session" }).then(function (stored) {
    if (!stored) return {};
    try { return JSON.parse(stored); } catch (_) { return {}; }
  }, function () { return {}; });
}

function saveSession(value) {
  return call("credentials.put", { key: "session", value: JSON.stringify(value) });
}

function httpGetText(url, referer, ua, timeoutMs) {
  return call("http.request", {
    url: url, method: "GET",
    headers: { "User-Agent": ua || UA_PC, "Referer": referer || REF_BASE },
    timeoutMs: timeoutMs || 15000
  }).then(function (response) {
    if (response.status < 200 || response.status >= 300) throw new Error("HTTP " + response.status);
    return String(response.body || "");
  });
}

function cookieValue(cookies, keys) {
  for (var i = 0; i < keys.length; i++) {
    var v = cookies[keys[i]];
    if (v) return String(v);
  }
  return "";
}

function musicKey(cookies) {
  return cookieValue(cookies, ["musickey", "qm_keyst", "qqmusic_key"]);
}

function musicUin(cookies) {
  var uin = cookieValue(cookies, ["musicid", "uin", "wxuin", "qqmusic_uin"]);
  if (!uin) return "0";
  var digits = String(uin).replace(/^[oO]0*/, "");
  return digits ? digits : String(uin);
}

function gtk(key) {
  var h = 5381;
  for (var i = 0; i < key.length; i++) h = (h + ((h << 5) + key.charCodeAt(i))) | 0;
  return h & 0x7fffffff;
}

function hash33(str) {
  var h = 0;
  for (var i = 0; i < str.length; i++) h = (h + ((h << 5) + str.charCodeAt(i))) | 0;
  return h & 0x7fffffff;
}

function uuid4() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
    var r = (Math.random() * 16) | 0;
    var v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function setCookieValue(setCookies, name) {
  for (var i = 0; i < (setCookies || []).length; i++) {
    var first = String(setCookies[i]).split(";")[0];
    var eq = first.indexOf("=");
    if (eq > 0 && first.slice(0, eq).trim() === name) return first.slice(eq + 1).trim();
  }
  return "";
}

function cookieHeaderFromSetCookies(setCookies) {
  return (setCookies || []).map(function (line) {
    return String(line).split(";")[0];
  }).join("; ");
}

function cookieHeaderFromMap(cookies) {
  if (!cookies || typeof cookies !== "object") return "";
  var parts = [];
  Object.keys(cookies).forEach(function (name) {
    if (cookies[name]) parts.push(encodeURIComponent(name) + "=" + encodeURIComponent(String(cookies[name])));
  });
  return parts.join("; ");
}

function statGuid(cookies, uin) {
  var pvid = cookies && cookies.pgv_pvid ? String(cookies.pgv_pvid) : "";
  if (/^\d+$/.test(pvid)) return pvid;
  return String((hash33(String(uin || "0")) % 900000000) + 1000000000);
}

function formEncode(params) {
  return Object.keys(params).map(function (key) {
    return encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key]));
  }).join("&");
}

function httpRaw(method, url, opts) {
  opts = opts || {};
  var headers = { "User-Agent": opts.ua || UA_PC, "Referer": opts.referer || REF_BASE };
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  if (opts.contentType) headers["Content-Type"] = opts.contentType;
  return call("http.request", {
    url: url, method: method, headers: headers,
    body: opts.body,
    includeBase64: !!opts.base64,
    followRedirects: opts.followRedirects !== false,
    timeoutMs: opts.timeoutMs || 15000
  });
}

function httpGetJson(url, referer, ua) {
  return call("http.request", {
    url: url, method: "GET",
    headers: { "User-Agent": ua || UA_MOBILE, "Referer": referer || REF_BASE },
    timeoutMs: 15000
  }).then(function (response) {
    if (response.status < 200 || response.status >= 300) throw new Error("HTTP " + response.status);
    return JSON.parse(response.body || "{}");
  });
}

function httpPostJson(url, body, referer, headers) {
  var all = { "User-Agent": UA_PC, "Content-Type": "application/json", "Referer": referer || REF_BASE };
  if (headers) {
    Object.keys(headers).forEach(function (key) { all[key] = headers[key]; });
  }
  return call("http.request", {
    url: url, method: "POST", headers: all,
    body: typeof body === "string" ? body : JSON.stringify(body),
    timeoutMs: 15000
  }).then(function (response) {
    if (response.status < 200 || response.status >= 300) throw new Error("HTTP " + response.status);
    return JSON.parse(response.body || "{}");
  });
}

var DESKTOP_COMM = "desktop";
var WRITE_COMM = "write";
var ANDROID_COMM = { ct: 11, cv: 14090008, v: 14090008, chid: "10003505", tmeAppID: "qqmusic" };

function inferLoginType(cookies, session) {
  var key = musicKey(cookies);
  if (key && key.indexOf("W_X") === 0) return 1;
  return Number((session && session.loginType) || (cookies && cookies.tmeLoginType) || (cookies && cookies.wxopenid ? 1 : 2));
}

function musicuOnce(entries, override) {
  return Promise.all([loadCookies(), loadSession()]).then(function (both) {
    var cookies = both[0];
    var session = both[1] || {};
    var key = musicKey(cookies);
    var uin = key ? musicUin(cookies) : "0";
    var gtkValue = gtk(key);
    var loginType = inferLoginType(cookies, session);
    var comm = {
      cv: 4747474, ct: 24, format: "json", inCharset: "utf-8", outCharset: "utf-8",
      notice: 0, platform: "yqq.json", needNewCode: 1, uin: uin,
      g_tk: gtkValue, g_tk_new_20200303: gtkValue
    };
    if (override === DESKTOP_COMM) {
      comm = {
        ct: "19",
        cv: "2276",
        _channelid: "20",
        _os_version: "6.2.9200-2",
        patch: "118",
        tmeAppID: "qqmusic",
        guid: statGuid(cookies, uin),
        uin: uin,
        format: "json",
        inCharset: "utf-8",
        outCharset: "utf-8",
        notice: 0
      };
      if (key) {
        comm.authst = key;
        if (loginType) comm.tmeLoginType = loginType;
        if (cookies.psrf_access_token_expiresAt) comm.psrf_access_token_expiresAt = String(cookies.psrf_access_token_expiresAt);
        if (cookies.psrf_qqaccess_token) comm.psrf_qqaccess_token = String(cookies.psrf_qqaccess_token);
        if (cookies.psrf_qqopenid) comm.psrf_qqopenid = String(cookies.psrf_qqopenid);
      }
    } else if (override === WRITE_COMM) {
      Object.keys(ANDROID_COMM).forEach(function (k) { comm[k] = ANDROID_COMM[k]; });
      comm.qq = uin;
      comm.needNewCode = 0;
      delete comm.platform;
      if (key) {
        comm.authst = key;
        if (loginType) comm.tmeLoginType = loginType;
      }
    } else {
      if (override) {
        Object.keys(override).forEach(function (k) { comm[k] = override[k]; });
      }
      if (key) {
        comm.authst = key;
        if (loginType) comm.tmeLoginType = loginType;
      }
    }
    var body = { comm: comm };
    Object.keys(entries).forEach(function (k) { body[k] = entries[k]; });
    var headers = null;
    if (key) {
      var cookieStr = cookieHeaderFromMap(cookies);
      if (cookieStr) headers = { "Cookie": cookieStr };
    }
    return httpPostJson(MUSICU, body, REF_BASE, headers);
  });
}

function needsRefresh(body) {
  if (!body || typeof body !== "object") return false;
  var keys = Object.keys(body);
  for (var i = 0; i < keys.length; i++) {
    var node = body[keys[i]];
    if (!node || typeof node !== "object") continue;
    if (Number(node.code) === 1000) return true;
    if (node.data && Number(node.data.retcode) === 104009) return true;
  }
  return false;
}

var refreshing = null;
var refreshedAt = 0;
var refreshFailedAt = 0;

function normalizeEpochSeconds(value) {
  var n = Number(value || 0);
  if (!isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n);
}

function sendLoginRefresh(loginType, param) {
  var comm = {
    format: "json", inCharset: "utf-8", outCharset: "utf-8", notice: 0,
    tmeLoginType: loginType
  };
  Object.keys(ANDROID_COMM).forEach(function (k) { comm[k] = ANDROID_COMM[k]; });
  return httpPostJson(MUSICU, {
    comm: comm,
    req: { module: "music.login.LoginServer", method: "Login", param: param }
  }, REF_BASE);
}

function applyRenewedLogin(body, cookies, session, uin, loginType) {
  var reqNode = body && body.req || {};
  var data = reqNode.data || {};
  var fresh = String(data.musickey || "");
  if (!fresh) return Promise.resolve(false);
  var rawId = String(data.str_musicid || data.musicid || uin).replace(/^[oO]0*/, "");
  // Refuse a renewal that belongs to a different or anonymous account.
  if (!rawId || rawId === "0" || rawId !== String(uin)) return Promise.resolve(false);
  var updated = {};
  Object.keys(cookies).forEach(function (k) { updated[k] = cookies[k]; });
  updated.musickey = fresh;
  updated.qm_keyst = fresh;
  updated.qqmusic_key = fresh;
  updated.uin = rawId;
  updated.musicid = rawId;
  updated.tmeLoginType = String(loginType);
  if (loginType === 1) {
    updated.wxuin = rawId;
    if (data.openid) updated.wxopenid = String(data.openid);
    if (data.refresh_token) updated.wxrefresh_token = String(data.refresh_token);
    if (data.unionid) updated.wxunionid = String(data.unionid);
  } else {
    if (data.openid) updated.psrf_qqopenid = String(data.openid);
    if (data.refresh_token) updated.psrf_qqrefresh_token = String(data.refresh_token);
    if (data.access_token) updated.psrf_qqaccess_token = String(data.access_token);
    if (data.expired_at) updated.psrf_access_token_expiresAt = String(data.expired_at);
  }
  if (data.refresh_key) updated.refresh_key = String(data.refresh_key);
  var createdSec = normalizeEpochSeconds(data.musickeyCreateTime) || Math.floor(Date.now() / 1000);
  updated.psrf_musickey_createtime = String(createdSec);
  var nextSession = {};
  Object.keys(session).forEach(function (k) { nextSession[k] = session[k]; });
  nextSession.loginType = loginType;
  if (data.openid) nextSession.openid = String(data.openid);
  if (data.access_token) nextSession.accessToken = String(data.access_token);
  if (data.refresh_token) nextSession.refreshToken = String(data.refresh_token);
  if (data.refresh_key) nextSession.refreshKey = String(data.refresh_key);
  if (data.unionid) nextSession.unionid = String(data.unionid);
  if (data.expired_at) nextSession.expiredAt = Number(data.expired_at);
  if (data.keyExpiresIn) nextSession.keyExpiresIn = Number(data.keyExpiresIn);
  if (data.needRefreshKeyIn) nextSession.needRefreshKeyIn = Number(data.needRefreshKeyIn);
  return call("credentials.put", { key: "cookies", value: JSON.stringify(updated) })
    .then(function () { return saveSession(nextSession); })
    .then(function () { return true; });
}

function refreshCredential(force) {
  var now = Date.now();
  if (refreshing) return refreshing;
  if (!force && now - refreshedAt < 60000) return Promise.resolve(false);
  if (!force && now - refreshFailedAt < 15000) return Promise.resolve(false);
  refreshing = Promise.all([loadCookies(), loadSession()]).then(function (both) {
    var cookies = both[0], session = both[1] || {};
    var key = musicKey(cookies);
    var uin = musicUin(cookies);
    if (!key || uin === "0") return false;
    var loginType = inferLoginType(cookies, session);
    var refreshKey = String(session.refreshKey || cookies.refresh_key || "");
    var baseParam;
    var hasPrimaryMaterial;
    if (loginType === 1) {
      var wxOpenid = String(cookies.wxopenid || session.openid || "");
      var wxRefresh = String(session.refreshToken || cookies.wxrefresh_token || "");
      var wxUnionid = String(session.unionid || cookies.wxunionid || "");
      hasPrimaryMaterial = !!(wxOpenid && wxRefresh);
      baseParam = {
        openid: wxOpenid,
        refresh_token: wxRefresh,
        str_musicid: String(uin),
        musickey: key,
        unionid: wxUnionid,
        loginMode: 2
      };
    } else {
      var qqOpenid = String(cookies.psrf_qqopenid || session.openid || "");
      var qqAccess = String(cookies.psrf_qqaccess_token || session.accessToken || "");
      var qqRefresh = String(cookies.psrf_qqrefresh_token || session.refreshToken || "");
      var qqExpiredIn = Number(cookies.psrf_access_token_expiresAt || session.expiredAt || 0);
      hasPrimaryMaterial = !!(qqOpenid && (qqAccess || qqRefresh));
      baseParam = {
        openid: qqOpenid,
        access_token: qqAccess,
        refresh_token: qqRefresh,
        expired_in: qqExpiredIn,
        musicid: Number(uin),
        musickey: key,
        loginMode: 2
      };
    }
    if (!hasPrimaryMaterial && !refreshKey) return false;

    function tryWithRefreshKeyFallback() {
      if (!refreshKey) return Promise.resolve(false);
      var withKey = {};
      Object.keys(baseParam).forEach(function (k) { withKey[k] = baseParam[k]; });
      withKey.refresh_key = refreshKey;
      return sendLoginRefresh(loginType, withKey).then(function (body) {
        return applyRenewedLogin(body, cookies, session, uin, loginType);
      }, function () { return false; });
    }

    if (!hasPrimaryMaterial) return tryWithRefreshKeyFallback();
    return sendLoginRefresh(loginType, baseParam).then(function (body) {
      return applyRenewedLogin(body, cookies, session, uin, loginType).then(function (ok) {
        return ok ? true : tryWithRefreshKeyFallback();
      });
    }, function () {
      return tryWithRefreshKeyFallback();
    });
  }).catch(function () {
    return false;
  }).then(function (ok) {
    refreshing = null;
    if (ok) refreshedAt = Date.now();
    else refreshFailedAt = Date.now();
    return ok;
  });
  return refreshing;
}

function musicu(entries, override) {
  return musicuOnce(entries, override).then(function (body) {
    if (!needsRefresh(body)) return body;
    return refreshCredential().then(function (ok) {
      return ok ? musicuOnce(entries, override) : body;
    });
  });
}

// ---- DTO -------------------------------------------------------------------

function artistsOf(list) {
  var out = [];
  (list || []).forEach(function (item) {
    var id = String((item && (item.mid || item.id)) || "");
    if (id) out.push({ id: id, name: String((item && (item.name || item.title)) || "") });
  });
  return out;
}

var numericIds = {};
var albumNumericIds = {};
var mediaMidCache = {};
var songCache = {};

function rememberNumericId(mid, id) {
  if (mid && id) numericIds[String(mid)] = Number(id);
}

function rememberAlbumNumericId(mid, albumId) {
  var num = Number(albumId || 0);
  if (mid && num > 0) albumNumericIds[String(mid)] = num;
}

function photoUrl(prefix, id, size) {
  if (!id) return "";
  size = size || 300;
  return "https://y.gtimg.cn/music/photo_new/" + prefix + "R" + size + "x" + size + "M000" + id + ".jpg";
}

function songDto(raw) {
  raw = raw || {};
  var album = raw.album || {};
  var mid = raw.songmid || raw.mid || "";
  rememberNumericId(mid, raw.songid || raw.id);
  rememberAlbumNumericId(mid, album.id || raw.albumid);
  var rawMediaMid = (raw.file && raw.file.media_mid) || raw.strMediaMid || "";
  if (mid && rawMediaMid) mediaMidCache[String(mid)] = String(rawMediaMid);
  var albumMid = String(album.mid || raw.albummid || "");
  var albumName = String(album.name || raw.albumname || "");
  var artworkId = album.pmid || albumMid;
  var dto = {
    id: String(mid),
    title: String(raw.songname || raw.name || raw.title || ""),
    artists: artistsOf(raw.singer || raw.singers),
    album: albumMid ? { id: albumMid, name: albumName } : null,
    durationMs: Number(raw.interval || 0) * 1000,
    artworkUrl: secureUrl(photoUrl("T002", artworkId, 300)),
    artworkThumbUrl: secureUrl(photoUrl("T002", artworkId, 150)),
    playable: true,
    trial: false
  };
  if (dto.id) songCache[dto.id] = dto;
  return dto;
}

function songsOf(list, pick) {
  var out = [];
  (list || []).forEach(function (row) {
    var dto = songDto(pick ? pick(row) : row);
    if (dto.id) out.push(dto);
  });
  return out;
}

function publishMs(text) {
  var parts = String(text || "").split("-");
  if (parts.length < 3) return 0;
  var year = Number(parts[0]), month = Number(parts[1]), day = Number(parts[2]);
  if (!year || !month || !day) return 0;
  return Date.UTC(year, month - 1, day);
}

function albumDto(raw, songs) {
  raw = raw || {};
  var mid = raw.albumMid || raw.mid || "";
  var artists = raw.singerMid && raw.singerName
    ? [{ id: String(raw.singerMid), name: raw.singerName }]
    : ((songs && songs[0] && songs[0].artists) || []);
  return {
    id: String(mid),
    name: raw.albumName || raw.name || "",
    artworkUrl: secureUrl(photoUrl("T002", raw.pmid || mid, 300)),
    artworkThumbUrl: secureUrl(photoUrl("T002", raw.pmid || mid, 150)),
    publishTimeMs: publishMs(raw.publishDate),
    description: raw.desc || "",
    trackCount: Number(raw.totalNum || (songs || []).length || 0),
    artists: artists,
    songs: songs || []
  };
}

function searchAlbumDto(raw) {
  raw = raw || {};
  var mid = String(raw.albumMID || raw.albumMid || "");
  var artists = [];
  (raw.singer_list || []).forEach(function (s) {
    var id = String((s && (s.mid || s.id)) || "");
    if (id) artists.push({ id: id, name: String((s && s.name) || "") });
  });
  if (!artists.length && raw.singerMID && raw.singerName) {
    artists.push({ id: String(raw.singerMID), name: String(raw.singerName) });
  }
  return {
    id: mid,
    name: String(raw.albumName || ""),
    artworkUrl: secureUrl(photoUrl("T002", mid, 300)),
    artworkThumbUrl: secureUrl(photoUrl("T002", mid, 150)),
    publishTimeMs: publishMs(raw.publicTime),
    trackCount: Number(raw.song_count || 0),
    artists: artists
  };
}

function searchArtistDto(raw) {
  raw = raw || {};
  var mid = String(raw.singerMID || raw.mid || "");
  return {
    id: mid,
    name: String(raw.singerName || raw.name || ""),
    artworkUrl: secureUrl(raw.singerPic || photoUrl("T001", mid, 300)),
    artworkThumbUrl: secureUrl(raw.singerPic || photoUrl("T001", mid, 150)),
    albumCount: Number(raw.albumNum || 0),
    songCount: Number(raw.songNum || 0)
  };
}

function ownerRef(uin, name) {
  var id = String(uin || "");
  if (!/^[0-9]+$/.test(id) || id === "0") id = "";
  var label = String(name || "");
  return id || label ? { id: id, name: label } : null;
}

function fromCodePointSafe(cp) {
  if (!isFinite(cp) || cp < 0 || cp > 0x10FFFF) return "";
  if (cp >= 0xD800 && cp <= 0xDFFF) return "\uFFFD";
  if (cp <= 0xFFFF) return String.fromCharCode(cp);
  var offset = cp - 0x10000;
  return String.fromCharCode(0xD800 + (offset >> 10), 0xDC00 + (offset & 0x3FF));
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/&#x([0-9a-fA-F]+);/g, function (match, hex) {
      var decoded = fromCodePointSafe(parseInt(hex, 16));
      return decoded || match;
    })
    .replace(/&#(\d+);/g, function (match, dec) {
      var decoded = fromCodePointSafe(parseInt(dec, 10));
      return decoded || match;
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function playlistDto(raw) {
  raw = raw || {};
  var creator = raw.creator && typeof raw.creator === "object" ? raw.creator : {};
  var creatorUin = creator.creator_uin || creator.qq || (typeof raw.creator !== "object" ? raw.creator : "");
  return {
    id: String(raw.content_id || raw.tid || raw.id || raw.dissid || ""),
    name: decodeEntities(raw.title || raw.name || raw.dissname || ""),
    description: decodeEntities(raw.desc || raw.introduction || ""),
    artworkUrl: secureUrl(raw.cover || raw.picUrl || raw.logo || raw.imgurl || ""),
    owner: ownerRef(creatorUin || raw.uin,
      raw.username || raw.nickname || raw.nick || creator.name),
    trackCount: Number(raw.song_cnt || raw.total_song_num || raw.songnum || raw.songNum || raw.song_count || 0),
    playCount: Number(raw.access_num || raw.play_count || raw.listen_num || raw.listennum || 0),
    subscribed: false,
    owned: false
  };
}

function squareDto(entry) {
  var basic = ((entry || {}).Playlist || {}).basic || {};
  var cover = basic.cover || {};
  return {
    id: String(basic.tid || ""),
    name: String(basic.title || ""),
    description: String(basic.desc || ""),
    artworkUrl: secureUrl(cover.medium_url || cover.small_url || cover.big_url || ""),
    owner: ownerRef((basic.creator || {}).uin, (basic.creator || {}).nick),
    trackCount: Number(basic.song_cnt || 0),
    playCount: Number(basic.play_cnt || 0),
    subscribed: Number(basic.fav || 0) === 1,
    owned: false
  };
}

function dirinfoDto(dir, tid, songs, subscribed) {
  dir = dir || {};
  var dirid = Number(dir.dirid || 0);
  var owned = Number(dir.owndir || 0) === 1;
  return {
    id: String(tid),
    name: String(dir.title || ""),
    description: String(dir.desc || ""),
    artworkUrl: secureUrl(dir.picurl || dir.picurl2 || ""),
    owner: ownerRef(dir.host_uin, dir.host_nick),
    trackCount: Number(dir.songnum || (songs || []).length || 0),
    playCount: Number(dir.listennum || 0),
    subscribed: !owned && !!subscribed,
    owned: owned,
    mutable: owned,
    deletable: owned && dirid !== FAV_DIR_ID,
    songs: songs || []
  };
}

function ownPlaylistDto(raw) {
  raw = raw || {};
  var dirid = Number(raw.dirId || 0);
  return {
    id: String(raw.tid || ""),
    name: String(raw.dirName || ""),
    description: String(raw.desc || ""),
    artworkUrl: secureUrl(raw.picUrl || raw.bigpicUrl || raw.albumPicUrl || ""),
    owner: ownerRef(raw.uin, raw.nick),
    trackCount: Number(raw.songNum || 0),
    playCount: Number(raw.play_cnt || 0),
    subscribed: false, owned: true,
    mutable: true, deletable: dirid !== FAV_DIR_ID
  };
}

function favPlaylistDto(raw) {
  raw = raw || {};
  return {
    id: String(raw.tid || ""),
    name: String(raw.name || raw.dirName || ""),
    description: String(raw.desc || ""),
    artworkUrl: secureUrl(raw.logo || raw.picUrl || raw.albumPicUrl || ""),
    owner: ownerRef(raw.uin, raw.nickname || raw.nick),
    trackCount: Number(raw.songnum || raw.songNum || 0),
    playCount: 0,
    subscribed: true, owned: false,
    mutable: false, deletable: false
  };
}

// ---- 搜索 ------------------------------------------------------------------

function pageFromCursor(cursor, pageSize) {
  var offset = parseInt(cursor, 10);
  if (isNaN(offset) || offset < 0) offset = 0;
  return Math.floor(offset / pageSize) + 1;
}

function nextCursor(page, pageSize, total, got) {
  var totalNum = Number(total || 0);
  if (totalNum > 0) return page * pageSize < totalNum ? String(page * pageSize) : "";
  return got >= pageSize ? String(page * pageSize) : "";
}

function searchSongs(args) {
  var page = pageFromCursor(args.cursor, SEARCH_PAGE_SIZE);
  var url = SEARCH_HOST + "/soso/fcgi-bin/search_for_qq_cp?w="
    + encodeURIComponent(args.query || "")
    + "&format=json&p=" + page + "&n=" + SEARCH_PAGE_SIZE;
  return httpGetJson(url, REF_SEARCH, UA_MOBILE).then(function (body) {
    var data = (body.data || {}).song || {};
    var items = songsOf(data.list);
    return {
      items: items,
      nextCursor: nextCursor(page, SEARCH_PAGE_SIZE, data.totalnum, items.length)
    };
  });
}

function searchAlbums(args) {
  var page = pageFromCursor(args.cursor, SEARCH_PAGE_SIZE);
  var url = SEARCH_HOST + "/soso/fcgi-bin/client_search_cp?w="
    + encodeURIComponent(args.query || "")
    + "&format=json&p=" + page + "&n=" + SEARCH_PAGE_SIZE + "&cr=1&g_tk=5381&t=8";
  return httpGetJson(url, REF_SEARCH, UA_MOBILE).then(function (body) {
    var data = (body.data || {}).album || {};
    var items = (data.list || []).map(searchAlbumDto).filter(function (item) {
      return item.id && item.name;
    });
    return {
      items: items,
      nextCursor: nextCursor(page, SEARCH_PAGE_SIZE, data.totalnum, items.length)
    };
  });
}

function searchArtists(args) {
  var page = pageFromCursor(args.cursor, SEARCH_PAGE_SIZE);
  var url = SEARCH_HOST + "/soso/fcgi-bin/client_search_cp?w="
    + encodeURIComponent(args.query || "")
    + "&format=json&p=" + page + "&n=" + SEARCH_PAGE_SIZE + "&cr=1&g_tk=5381&t=9";
  return httpGetJson(url, REF_SEARCH, UA_MOBILE).then(function (body) {
    var data = (body.data || {}).singer || {};
    var items = (data.list || []).map(searchArtistDto).filter(function (item) {
      return item.id && item.name;
    });
    return {
      items: items,
      nextCursor: nextCursor(page, SEARCH_PAGE_SIZE, data.totalnum, items.length)
    };
  });
}

function searchPlaylists(args) {
  var page = pageFromCursor(args.cursor, SEARCH_PAGE_SIZE);
  var url = SEARCH_HOST + "/soso/fcgi-bin/client_music_search_songlist?remoteplace=txt.yqq.playlist"
    + "&page_no=" + (page - 1)
    + "&num_per_page=" + SEARCH_PAGE_SIZE
    + "&query=" + encodeURIComponent(args.query || "");
  return httpGetText(url, REF_SEARCH, UA_MOBILE).then(function (text) {
    var body = parseLooseJson(text);
    var data = body.data || {};
    var items = (data.list || []).map(playlistDto).filter(function (item) {
      return item.id && item.name;
    });
    return {
      items: items,
      nextCursor: nextCursor(page, SEARCH_PAGE_SIZE, data.display_num, items.length)
    };
  });
}

// ---- 详情 ------------------------------------------------------------------

function songDetails(args) {
  var mids = (args.ids || []).filter(Boolean).slice(0, 500);
  if (!mids.length) return Promise.resolve([]);
  var out = [];
  var chunks = [];
  for (var i = 0; i < mids.length; i += 100) chunks.push(mids.slice(i, i + 100));
  return chunks.reduce(function (chain, chunk) {
    return chain.then(function () {
      var entries = {};
      chunk.forEach(function (mid, index) {
        entries["req_" + index] = {
          module: "music.pf_song_detail_svr",
          method: "get_song_detail_yqq",
          param: { song_mid: mid }
        };
      });
      return musicu(entries).then(function (body) {
        chunk.forEach(function (mid, index) {
          var data = body["req_" + index] && body["req_" + index].data;
          if (data && data.track_info) out.push(songDto(data.track_info));
        });
      });
    });
  }, Promise.resolve()).then(function () { return out; });
}

function dissPage(tid, begin, num) {
  return loadCookies().then(function (cookies) {
    return musicu({
      req: {
        module: "music.srfDissInfo.aiDissInfo",
        method: "uniform_get_Dissinfo",
        param: {
          disstid: Number(tid), userinfo: 1, tag: 1, orderlist: 1,
          song_begin: begin, song_num: num, onlysonglist: begin > 0 ? 1 : 0,
          enc_host_uin: String(cookies.euin || "")
        }
      }
    });
  }).then(function (body) {
    var node = body.req || {};
    if (Number(node.code || 0) !== 0) throw new Error("歌单加载失败(" + node.code + ")");
    return node.data || {};
  });
}

function favTids() {
  return requireUin().then(function (uin) {
    if (!uin) return [];
    return musicu({
      fav: {
        module: "music.musicasset.PlaylistFavRead",
        method: "GetPlaylistFavInfo",
        param: { uin: uin, offset: 0, size: 200 }
      }
    }).then(function (body) {
      return ((body.fav && body.fav.data || {}).v_list || []).map(function (item) {
        return String((item || {}).tid || "");
      });
    }, function () { return []; });
  });
}

function playlistDetails(args) {
  var tid = String(args.id || "");
  if (!tid) throw new Error("缺少歌单 ID");
  return Promise.all([dissPage(tid, 0, DISS_PAGE), favTids()]).then(function (both) {
    var first = both[0];
    var subscribed = both[1].indexOf(tid) >= 0;
    var dir = first.dirinfo || {};
    var songs = (first.songlist || []).slice();
    var total = Math.min(MAX_PLAYLIST_SONGS,
      Number(dir.songnum || first.total_song_num || songs.length || 0));
    var offsets = [];
    for (var begin = songs.length; begin > 0 && begin < total; begin += DISS_PAGE) {
      offsets.push(begin);
    }
    return offsets.reduce(function (chain, offset) {
      return chain.then(function () {
        return dissPage(tid, offset, DISS_PAGE).then(function (page) {
          songs = songs.concat(page.songlist || []);
        });
      });
    }, Promise.resolve()).then(function () {
      return dirinfoDto(dir, tid, songsOf(songs), subscribed);
    });
  });
}

function requireUin() {
  return loadCookies().then(function (cookies) {
    var uin = musicUin(cookies);
    return musicKey(cookies) && uin !== "0" ? uin : "";
  });
}

function artistDetails(args) {
  var mid = String(args.id || "");
  if (!mid) throw new Error("缺少歌手 ID");
  var limit = Math.min(100, Math.max(1, Number(args.limit || 50)));
  return musicu({
    info: {
      module: "music.musichallSinger.SingerInfoInter",
      method: "GetSingerDetail",
      param: { singer_mids: [mid], pic: 1, group_singer: 1, wiki_singer: 1, ex_singer: 1 }
    },
    songs: {
      module: "musichall.song_list_server",
      method: "GetSingerSongList",
      param: { singerMid: mid, begin: 0, num: limit, order: 1 }
    },
    albums: {
      module: "music.musichallAlbum.AlbumListServer",
      method: "GetAlbumList",
      param: { singerMid: mid, begin: 0, num: limit, order: 1 }
    }
  }).then(function (body) {
    var singer = ((body.info && body.info.data || {}).singer_list || [])[0] || {};
    var basic = singer.basic_info || {};
    var extra = singer.ex_info || {};
    var songData = body.songs && body.songs.data || {};
    var albumData = body.albums && body.albums.data || {};
    var songs = songsOf(songData.songList, function (row) { return (row || {}).songInfo; });
    var albums = (albumData.albumList || []).map(function (row) { return albumDto(row, null); });
    return {
      id: mid,
      name: String(basic.name || ""),
      artworkUrl: secureUrl(photoUrl("T001", basic.singer_pmid || mid, 300)),
      artworkThumbUrl: secureUrl(photoUrl("T001", basic.singer_pmid || mid, 150)),
      description: String(extra.desc || ""),
      albumCount: Number(albumData.total || albums.length || 0),
      songCount: Number(songData.totalNum || songs.length || 0),
      songs: songs,
      albums: albums
    };
  });
}

function artistSongs(args) {
  args = args || {};
  var mid = String(args.id || "");
  if (!mid) throw new Error("缺少歌手 ID");
  var begin = parseInt(args.cursor, 10);
  if (isNaN(begin) || begin < 0) begin = 0;
  var limit = clampNumber(Number(args.limit || 100), 1, 100);
  return musicu({
    songs: {
      module: "musichall.song_list_server",
      method: "GetSingerSongList",
      param: { singerMid: mid, begin: begin, num: limit, order: 1 }
    }
  }).then(function (body) {
    var songData = body.songs && body.songs.data || {};
    var rawList = songData.songList || [];
    var items = songsOf(rawList, function (row) { return (row || {}).songInfo; });
    var totalNum = Number(songData.totalNum || 0);
    var nextOffset = begin + rawList.length;
    var hasMore = rawList.length > 0 && (totalNum > 0 ? nextOffset < totalNum : rawList.length >= limit);
    return {
      items: items,
      nextCursor: hasMore ? String(nextOffset) : ""
    };
  });
}

function albumDetails(args) {
  var mid = String(args.id || "");
  if (!mid) throw new Error("缺少专辑 ID");
  return musicu({
    info: {
      module: "music.musichallAlbum.AlbumInfoServer",
      method: "GetAlbumDetail",
      param: { albumMid: mid }
    },
    songs: {
      module: "music.musichallAlbum.AlbumSongList",
      method: "GetAlbumSongList",
      param: { albumMid: mid, begin: 0, num: 100, order: 1 }
    }
  }).then(function (body) {
    var basic = (body.info && body.info.data || {}).basicInfo || {};
    var songData = body.songs && body.songs.data || {};
    var songs = songsOf(songData.songList, function (row) { return (row || {}).songInfo; });
    if (!basic.albumMid) basic.albumMid = mid;
    if (!basic.totalNum) basic.totalNum = songData.totalNum;
    return albumDto(basic, songs);
  });
}

// ---- 首页、每日推荐与推荐歌曲 ----------------------------------------------

function findDailyCard(cards) {
  for (var i = 0; i < (cards || []).length; i++) {
    var card = cards[i] || {};
    var title = String(card.title || "");
    var id = String(card.id || "");
    if (id && (title.indexOf("每日") >= 0 || title.indexOf("30首") >= 0)) return card;
  }
  return null;
}

function findDailyCardData(body) {
  var data = body.feed && body.feed.data || {};
  var shelves = data.v_shelf || [];
  for (var i = 0; i < shelves.length; i++) {
    var shelf = shelves[i] || {};
    var direct = findDailyCard(shelf.v_card || []);
    if (direct) return direct;
    var niches = shelf.v_niche || [];
    for (var j = 0; j < niches.length; j++) {
      var found = findDailyCard((niches[j] || {}).v_card || []);
      if (found) return found;
    }
  }
  return null;
}

var radarCache = { songs: [], at: 0 };
var radarPending = null;
var dailyCardCache = { card: null, at: 0 };
var dailyCardPending = null;

/** 「每日30首」作为首页歌单卡片保留；首页歌曲列表本身走雷达推荐。 */
function dailyPlaylistCard() {
  var now = Date.now();
  if (dailyCardCache.card && now - dailyCardCache.at < 5 * 60 * 1000) {
    return Promise.resolve(dailyCardCache.card);
  }
  if (dailyCardPending) return dailyCardPending;
  dailyCardPending = requireUin().then(function (uin) {
    if (!uin) return null;
    return musicu({
      feed: {
        module: "music.recommend.RecommendFeed",
        method: "get_recommend_feed",
        param: { direction: 0, page: 1, v_cache: [], v_uniq: [], s_num: 0 }
      }
    }).then(function (body) {
      var card = findDailyCardData(body);
      if (!card) return null;
      var id = String(card.id || "");
      if (!id) return null;
      return {
        id: id,
        name: String(card.title || "每日30首"),
        description: "根据你的音乐口味每日更新",
        artworkUrl: secureUrl(card.cover || card.pic || card.logo || ""),
        trackCount: Number(card.cnt || 0) || 30,
        playCount: 0,
        subscribed: false,
        owned: false
      };
    }, function () { return null; });
  }, function () { return null; }).then(function (card) {
    if (card) dailyCardCache = { card: card, at: Date.now() };
    dailyCardPending = null;
    return card;
  }, function () {
    dailyCardPending = null;
    return null;
  });
  return dailyCardPending;
}

function hotSongs(limit) {
  var count = clampNumber(limit, 1, 100);
  var url = SEARCH_HOST + "/v8/fcg-bin/fcg_v8_toplist_cp.fcg?topid=26&page=detail&type=top"
    + "&song_begin=0&song_num=" + count
    + "&format=json&inCharset=utf-8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=1";
  return httpGetJson(url, REF_BASE, UA_PC).then(function (body) {
    var rows = body.songlist || [];
    var list = rows.map(function (row) { return row.data || row; });
    return songsOf(list).slice(0, count);
  }, function () { return []; });
}

function radarSongs(limit) {
  limit = clampNumber(limit, 1, 100);
  var now = Date.now();
  if (radarCache.songs.length >= limit && now - radarCache.at < 60 * 1000) {
    return Promise.resolve(radarCache.songs.slice(0, limit));
  }
  if (radarPending) {
    return radarPending.then(function (songs) { return songs.slice(0, limit); });
  }
  var wanted = Math.max(limit, 30);
  radarPending = requireUin().then(function (uin) {
    if (!uin) return [];
    var out = [];
    var seen = {};
    function loadPage(page) {
      return musicu({
        radar: {
          module: "music.recommend.TrackRelationServer",
          method: "GetRadarSong",
          param: {
            LastToastTime: Date.now(),
            NeedNum: 149,
            Page: page,
            ReqType: 0
          }
        }
      }).then(function (body) {
        var node = body.radar || {};
        if (Number(node.code || 0) !== 0) return false;
        var rows = (node.data || {}).VecSongs || [];
        if (!rows.length) return false;
        var added = 0;
        for (var i = 0; i < rows.length; i++) {
          var track = (rows[i] || {}).Track || (rows[i] || {}).track || rows[i];
          var dto = songDto(track);
          if (dto.id && !seen[dto.id]) {
            seen[dto.id] = true;
            out.push(dto);
            added++;
          }
        }
        if (out.length >= wanted || !added || page >= 10) return false;
        return loadPage(page + 1);
      }, function () { return false; });
    }
    return loadPage(1).then(function () { return out.slice(0, wanted); });
  }).then(function (songs) {
    if (songs.length) radarCache = { songs: songs, at: Date.now() };
    radarPending = null;
    return songs;
  }, function (error) {
    radarPending = null;
    throw error;
  });
  return radarPending.then(function (songs) { return songs.slice(0, limit); });
}

function recommendedSongs(limit) {
  limit = clampNumber(limit, 1, 100);
  return requireUin().then(function (uin) {
    if (!uin) return hotSongs(limit);
    return radarSongs(limit).then(function (songs) {
      return songs.length ? songs : hotSongs(limit);
    });
  }, function () { return hotSongs(limit); });
}

function hotRecommendPlaylists(limit) {
  return musicu({
    recomPlaylist: {
      module: "playlist.HotRecommendServer",
      method: "get_hot_recommend",
      param: { async: 1, cmd: 2 }
    }
  }).then(function (body) {
    var data = body.recomPlaylist && body.recomPlaylist.data || {};
    return (data.v_hot || []).map(playlistDto).filter(function (item) {
      return item.id && item.name;
    }).slice(0, limit);
  }, function () { return []; });
}

function homePlaylists(limit) {
  return musicu({
    square: {
      module: "music.playlist.PlaylistSquare",
      method: "GetRecommendFeed",
      param: { cmd: 2, category_id: 10000000, size: Math.min(50, limit) }
    }
  }).then(function (body) {
    var node = body.square || {};
    if (Number(node.code || 0) !== 0) return hotRecommendPlaylists(limit);
    var list = ((node.data || {}).List || []).map(squareDto).filter(function (item) {
      return item.id && item.name;
    });
    return list.length ? list.slice(0, limit) : hotRecommendPlaylists(limit);
  }, function () {
    return hotRecommendPlaylists(limit);
  });
}

function home(args) {
  // 首页歌曲列表使用雷达/猜你喜欢；每日30首改为首页歌单卡片。
  if (args && args.operation === "recommendSongs") {
    return recommendedSongs(30);
  }
  var limit = clampNumber(Number(args && args.limit || 12), 1, 100);
  return Promise.all([
    homePlaylists(limit).catch(function () { return []; }),
    recommendedSongs(30).catch(function () { return []; }),
    dailyPlaylistCard()
  ]).then(function (all) {
    var playlists = all[0];
    var daily = all[2];
    if (daily && daily.id) {
      var filtered = [];
      for (var i = 0; i < playlists.length; i++) {
        if (playlists[i].id !== daily.id) filtered.push(playlists[i]);
      }
      playlists = [daily].concat(filtered).slice(0, limit);
    }
    return { songs: all[1], playlists: playlists };
  });
}

// ---- 最近播放与心动推荐 ----------------------------------------------------

function resolveSong(mid) {
  if (songCache[mid]) return Promise.resolve(songCache[mid]);
  return songDetails({ ids: [mid] }).then(function (list) {
    return list[0] || songCache[mid] || null;
  }, function () { return null; });
}

function reportPlayRecently(songId, albumId, nowSec) {
  var entry = {
    id: String(songId),
    type: 2,
    lastTime: nowSec,
    listenCnt: 1
  };
  if (Number(albumId || 0) > 0) {
    entry.auxillaryID = String(albumId);
  }
  var payload = {
    req: {
      module: "music.musicasset.PlayRecentlyWrite",
      method: "ReportPlayRecentlyInfo",
      param: { data: [entry] }
    }
  };
  return musicu(payload, DESKTOP_COMM).then(function (body) {
    var req = (body && body.req) || {};
    var data = req.data || {};
    var code = Number(req.code !== undefined ? req.code : -1);
    var ret = Number(data.ret || 0);
    var dataCode = Number(data.code || 0);
    if (code === 0 && ret === 0 && dataCode === 0) {
      return { mode: "desktop", code: 0, ret: ret };
    }
    return musicu(payload, WRITE_COMM).then(function (body2) {
      var req2 = (body2 && body2.req) || {};
      var data2 = req2.data || {};
      return {
        mode: "android",
        firstCode: code,
        firstRet: ret,
        firstDataCode: dataCode,
        code: Number(req2.code !== undefined ? req2.code : -1),
        ret: Number(data2.ret || 0),
        dataCode: Number(data2.code || 0)
      };
    });
  });
}

function reportListenDuration(cookies, uin, songId, playSeconds, nowSec) {
  var query = formEncode({
    Count: "1",
    Fqq: uin,
    Fguid: statGuid(cookies, uin),
    Ffromtag1: "10050",
    Ffromtag2: String(songId),
    Fsong_id: String(songId),
    Fplay_time: String(playSeconds),
    Fstart_time: String(Math.max(0, nowSec - playSeconds)),
    Ftype: "3",
    Fversion: "1",
    Fid1: "0"
  });
  return httpRaw("GET", STAT_WEBREPORT + "?" + query, {
    ua: UA_PC,
    referer: REF_BASE,
    cookie: cookieHeaderFromMap(cookies),
    timeoutMs: 10000
  }).then(function (r) {
    return { status: Number((r && r.status) || 0) };
  });
}

function reportPlaySdk(cookies, uin, songId, nowSec) {
  var suffix = String(Math.floor(100000000 + Math.random() * 900000000));
  var payload = {
    common: {
      _appid: "qqmusic",
      _uid: String(uin),
      _platform: 11,
      _account_source: "0",
      _channelid: "",
      _os: "pc",
      _app: "pc",
      _opertime: nowSec,
      _network_type: ""
    },
    items: [{
      cmd: "25",
      int1: 3,
      str1: "",
      int2: Number(songId),
      str2: "PC",
      int3: 0,
      str3: "other",
      int4: 0,
      str5: "",
      str6: String(Date.now()) + suffix,
      str7: "",
      str8: "",
      str9: "",
      str10: ""
    }]
  };
  return httpRaw("POST", STAT_SDK, {
    ua: UA_PC,
    referer: REF_BASE,
    cookie: cookieHeaderFromMap(cookies),
    contentType: "application/json",
    body: JSON.stringify(payload),
    timeoutMs: 10000
  }).then(function (r) {
    return { status: Number((r && r.status) || 0) };
  });
}

var lastRecentReportAt = {};

function scrobble(args) {
  args = args || {};
  var mid = String(args.id || "");
  if (!mid) return Promise.resolve({ ok: true, skipped: "empty_id" });
  var playedMs = Number(args.playedMs || 0);
  var durationMs = Number(args.durationMs || 0);
  var completed = !!args.completed;
  var isStartPhase = playedMs <= 0 && !completed;
  var playSeconds = Math.floor(playedMs / 1000);
  if (completed && playSeconds <= 0 && durationMs >= 1000) {
    playSeconds = Math.floor(durationMs / 1000);
  }
  if (durationMs > 0) {
    var maxSec = Math.ceil(durationMs / 1000);
    if (playSeconds > maxSec) playSeconds = maxSec;
  }
  return resolveSong(mid).then(function (song) {
    var localTask = (isStartPhase || !lastRecentReportAt[mid]) && song
      ? call("storage.get", { key: "recent" }).then(function (raw) {
          var list = [];
          try { list = JSON.parse(raw || "[]"); } catch (_) { list = []; }
          var out = [song];
          for (var i = 0; i < list.length; i++) {
            var item = list[i] || {};
            if (String(item.id || "") && String(item.id) !== mid) out.push(item);
            if (out.length >= 100) break;
          }
          return call("storage.put", { key: "recent", value: JSON.stringify(out) });
        }).catch(function () { return null; })
      : Promise.resolve(null);

    var cloudTask = loadCookies().then(function (cookies) {
      var key = musicKey(cookies);
      var uin = musicUin(cookies);
      if (!key || uin === "0") return { ok: true, skipped: "not_logged_in" };
      return ensureSongMeta(mid).then(function (meta) {
        var nowMs = Date.now();
        var nowSec = Math.floor(nowMs / 1000);
        if (isStartPhase) {
          lastRecentReportAt[mid] = nowMs;
          return reportPlayRecently(meta.songId, meta.albumId, nowSec).catch(function (e) {
            return { err: String(e && e.message || e) };
          }).then(function (recentRes) {
            return {
              ok: true,
              phase: "start",
              uin: uin,
              songId: meta.songId,
              recent: recentRes
            };
          });
        }
        var shouldReportRecent = !lastRecentReportAt[mid] || (nowMs - lastRecentReportAt[mid]) > 60000;
        var recentJob = shouldReportRecent
          ? (lastRecentReportAt[mid] = nowMs, reportPlayRecently(meta.songId, meta.albumId, nowSec).catch(function (e) {
              return { err: String(e && e.message || e) };
            }))
          : Promise.resolve({ skipped: "reported_at_start" });
        var sdkJob = reportPlaySdk(cookies, uin, meta.songId, nowSec).catch(function (e) {
          return { err: String(e && e.message || e) };
        });
        var durationJob = playSeconds > 0
          ? reportListenDuration(cookies, uin, meta.songId, playSeconds, nowSec).catch(function (e) {
              return { err: String(e && e.message || e) };
            })
          : Promise.resolve({ skipped: "zero_seconds" });
        return Promise.all([recentJob, sdkJob, durationJob]).then(function (res) {
          return {
            ok: true,
            phase: "end",
            uin: uin,
            songId: meta.songId,
            albumId: meta.albumId,
            playSeconds: playSeconds,
            recent: res[0],
            sdk: res[1],
            duration: res[2]
          };
        });
      });
    }).catch(function (e) {
      return { ok: false, err: String(e && e.message || e) };
    });

    return Promise.all([localTask, cloudTask]).then(function (both) {
      return both[1] || { ok: true };
    });
  }).then(function (summary) { return summary || { ok: true }; }, function (e) {
    return { ok: false, err: String(e && e.message || e) };
  });
}

function recent(args) {
  var limit = clampNumber(Number(args && args.limit || 100), 1, 500);
  var localTask = call("storage.get", { key: "recent" }).then(function (raw) {
    var list = [];
    try { list = JSON.parse(raw || "[]"); } catch (_) { list = []; }
    return list;
  }, function () { return []; });

  var queryRecent = function (commMode) {
    return musicu({
      req: {
        module: "music.musicasset.PlayRecentlyRead",
        method: "GetPlayRecentlyInfo",
        param: { type: 2, updateTime: 0, requestCnt: Math.min(500, limit) }
      }
    }, commMode).then(function (body) {
      var node = (body && body.req) || {};
      var data = node.data || {};
      var inner = data.data || {};
      var rawList = inner.songList || data.songList || [];
      return songsOf(rawList, function (entry) { return (entry || {}).track || entry; });
    });
  };

  var cloudTask = requireUin().then(function (uin) {
    if (!uin) return [];
    return queryRecent(DESKTOP_COMM).then(function (list) {
      return list.length ? list : queryRecent(null);
    }, function () {
      return queryRecent(null);
    });
  }, function () { return []; }).catch(function () { return []; });

  return Promise.all([cloudTask, localTask]).then(function (both) {
    var cloud = both[0] || [];
    var local = both[1] || [];
    var seen = {};
    var merged = [];
    var i, item, id;
    for (i = 0; i < cloud.length && merged.length < limit; i++) {
      item = cloud[i];
      id = String((item && item.id) || "");
      if (id && !seen[id]) {
        seen[id] = true;
        merged.push(item);
      }
    }
    for (i = 0; i < local.length && merged.length < limit; i++) {
      item = local[i];
      id = String((item && item.id) || "");
      if (id && !seen[id]) {
        seen[id] = true;
        merged.push(item);
      }
    }
    return merged;
  });
}

function heartRecommendation(args) {
  var limit = clampNumber(Number(args && args.limit || 50), 1, 100);
  var current = String(args && args.songId || "");
  return recommendedSongs(limit + 1).then(function (songs) {
    var out = [];
    for (var i = 0; i < songs.length && out.length < limit; i++) {
      if (songs[i].id !== current) out.push(songs[i]);
    }
    return out;
  });
}

// ---- 用户歌单、收藏与写入 --------------------------------------------------

function userPlaylists(args) {
  var limit = clampNumber(Number(args.limit || 100), 1, 500);
  return requireUin().then(function (uin) {
    if (!uin) return [];
    return musicu({
      mine: {
        module: "music.musicasset.PlaylistBaseRead",
        method: "GetPlaylistByUin",
        param: { uin: uin }
      },
      fav: {
        module: "music.musicasset.PlaylistFavRead",
        method: "GetPlaylistFavInfo",
        param: { uin: uin, offset: 0, size: Math.min(200, limit) }
      }
    }).then(function (body) {
      var out = [];
      var mine = (body.mine && body.mine.data || {}).v_playlist || [];
      mine.forEach(function (item) {
        var dto = ownPlaylistDto(item);
        if (dto.id && dto.name) {
          if (Number((item || {}).dirId || 0) === FAV_DIR_ID) out.unshift(dto);
          else out.push(dto);
        }
      });
      var fav = (body.fav && body.fav.data || {}).v_list || [];
      fav.forEach(function (item) {
        var dto = favPlaylistDto(item);
        if (dto.id && dto.name) out.push(dto);
      });
      return out.slice(0, limit);
    });
  }, function () { return []; });
}

function playlistDirInfo(tid) {
  var wanted = String(tid || "");
  return requireUin().then(function (uin) {
    if (!uin) throw new Error("请先登录 QQ 音乐");
    return musicu({
      mine: {
        module: "music.musicasset.PlaylistBaseRead",
        method: "GetPlaylistByUin",
        param: { uin: uin }
      }
    }).then(function (body) {
      var list = (body.mine && body.mine.data || {}).v_playlist || [];
      for (var i = 0; i < list.length; i++) {
        var item = list[i] || {};
        if (String(item.tid || "") === wanted) {
          return {
            dirId: Number(item.dirId || 0),
            name: String(item.dirName || ""),
            desc: String(item.desc || "")
          };
        }
      }
      throw new Error("这个歌单不是你创建的，无法修改");
    });
  });
}

function dirIdForTid(tid) {
  var wanted = String(tid || "");
  return requireUin().then(function (uin) {
    if (!uin) throw new Error("请先登录 QQ 音乐");
    return musicu({
      mine: {
        module: "music.musicasset.PlaylistBaseRead",
        method: "GetPlaylistByUin",
        param: { uin: uin }
      }
    }).then(function (body) {
      var list = (body.mine && body.mine.data || {}).v_playlist || [];
      for (var i = 0; i < list.length; i++) {
        if (String((list[i] || {}).tid || "") === wanted) return Number(list[i].dirId || 0);
      }
      throw new Error("这个歌单不是你创建的，无法修改");
    });
  });
}

function favPlaylistTid() {
  return requireUin().then(function (uin) {
    if (!uin) return 0;
    return musicu({
      mine: {
        module: "music.musicasset.PlaylistBaseRead",
        method: "GetPlaylistByUin",
        param: { uin: uin }
      }
    }).then(function (body) {
      var list = (body.mine && body.mine.data || {}).v_playlist || [];
      for (var i = 0; i < list.length; i++) {
        if (Number((list[i] || {}).dirId || 0) === FAV_DIR_ID) return Number(list[i].tid || 0);
      }
      return 0;
    });
  });
}

function songNumericId(mid) {
  var key = String(mid || "");
  if (!key) return Promise.reject(new Error("缺少歌曲 ID"));
  if (numericIds[key]) return Promise.resolve(numericIds[key]);
  return songDetails({ ids: [key] }).then(function () {
    if (numericIds[key]) return numericIds[key];
    throw new Error("无法解析歌曲编号");
  });
}

function ensureSongMeta(mid) {
  var key = String(mid || "");
  if (!key) return Promise.reject(new Error("缺少歌曲 ID"));
  if (numericIds[key]) {
    return Promise.resolve({ songId: numericIds[key], albumId: albumNumericIds[key] || 0 });
  }
  return songDetails({ ids: [key] }).then(function () {
    if (numericIds[key]) {
      return { songId: numericIds[key], albumId: albumNumericIds[key] || 0 };
    }
    throw new Error("无法解析歌曲编号");
  });
}

function songNumericIds(mids) {
  var missing = [];
  for (var i = 0; i < mids.length; i++) {
    if (!numericIds[String(mids[i])]) missing.push(String(mids[i]));
  }
  var prepare = missing.length
    ? songDetails({ ids: missing })
    : Promise.resolve([]);
  return prepare.then(function () {
    return mids.map(function (mid) {
      var id = numericIds[String(mid)];
      if (!id) throw new Error("无法解析歌曲编号: " + mid);
      return id;
    });
  });
}

function writeFailure(code, action) {
  if (Number(code) === 1000) return new Error("QQ 音乐登录已失效，请重新登录");
  if (Number(code) === 80105) return new Error(action + "失败，请稍后重试");
  return new Error(action + "失败(" + code + ")");
}

function like(args) {
  switch (args.operation) {
    case "list":
      return favPlaylistTid().then(function (tid) {
        if (!tid) return [];
        return dissPage(tid, 0, DISS_PAGE).then(function (data) {
          var total = Math.min(MAX_PLAYLIST_SONGS,
            Number((data.dirinfo || {}).songnum || 0));
          var songs = (data.songlist || []).slice();
          var offsets = [];
          for (var begin = songs.length; begin > 0 && begin < total; begin += DISS_PAGE) {
            offsets.push(begin);
          }
          return offsets.reduce(function (chain, offset) {
            return chain.then(function () {
              return dissPage(tid, offset, DISS_PAGE).then(function (page) {
                songs = songs.concat(page.songlist || []);
              });
            });
          }, Promise.resolve()).then(function () {
            return songs.map(function (song) {
              rememberNumericId((song || {}).mid, (song || {}).id);
              return String((song || {}).mid || "");
            }).filter(Boolean);
          });
        });
      });
    case "set":
      return songNumericId(args.id).then(function (songId) {
        return writeSonglist(FAV_DIR_ID, [songId], args.liked !== false);
      });
    default:
      throw new Error("未知收藏操作");
  }
}

function writeSonglist(dirId, songIds, add) {
  var songs = songIds.map(function (id) { return { songId: Number(id), songType: 0 }; });
  return musicu({
    req: {
      module: "music.musicasset.PlaylistDetailWrite",
      method: add ? "AddSonglist" : "DelSonglist",
      param: { dirId: Number(dirId), v_songInfo: songs }
    }
  }, WRITE_COMM).then(function (body) {
    var node = body.req || {};
    if (Number(node.code || 0) !== 0) throw writeFailure(node.code, add ? "添加歌曲" : "移除歌曲");
    return true;
  });
}

function playlistMutation(args) {
  switch (args.operation) {
    case "create": {
      var name = String(args.name || "").trim();
      if (!name) throw new Error("歌单名称为空");
      return musicu({
        req: {
          module: "music.musicasset.PlaylistBaseWrite",
          method: "AddPlaylist",
          param: { dirName: name }
        }
      }, WRITE_COMM).then(function (body) {
        var node = body.req || {};
        if (Number(node.code || 0) !== 0) throw writeFailure(node.code, "创建歌单");
        var result = (node.data || {}).result || {};
        return { id: String(result.tid || "") };
      });
    }
    case "delete":
      return dirIdForTid(args.playlistId).then(function (dirId) {
        if (dirId === FAV_DIR_ID) throw new Error("「我喜欢」不能删除");
        return musicu({
          req: {
            module: "music.musicasset.PlaylistBaseWrite",
            method: "DelPlaylist",
            param: { dirId: dirId }
          }
        }, WRITE_COMM).then(function (body) {
          var node = body.req || {};
          if (Number(node.code || 0) !== 0) throw writeFailure(node.code, "删除歌单");
          return true;
        });
      });
    case "add":
    case "remove": {
      var adding = args.operation === "add";
      var mids = (args.songIds || []).filter(Boolean);
      if (!mids.length) return true;
      return dirIdForTid(args.playlistId).then(function (dirId) {
        return songNumericIds(mids).then(function (ids) {
          return writeSonglist(dirId, ids, adding);
        });
      });
    }
    case "subscribe":
    case "unsubscribe": {
      var tid = Number(args.playlistId || 0);
      if (!tid) throw new Error("缺少歌单 ID");
      var canceling = args.operation === "unsubscribe";
      return loadCookies().then(function (cookies) {
        var param = { uin: String(cookies.euin || ""), v_playlistId: [tid] };
        if (!canceling) param.opType = 1;
        return musicu({
          req: {
            module: "music.musicasset.PlaylistFavWrite",
            method: canceling ? "CancelFavPlaylist" : "FavPlaylist",
            param: param
          }
        }, WRITE_COMM);
      }).then(function (body) {
        var node = body.req || {};
        if (Number(node.code || 0) !== 0) {
          throw writeFailure(node.code, canceling ? "取消收藏" : "收藏歌单");
        }
        return true;
      });
    }
    default:
      throw new Error("未知歌单操作");
  }
}

// ---- 歌单封面与排序 --------------------------------------------------------

var UPLOAD_IMAGE = "https://c.y.qq.com/splcloud/fcgi-bin/fcg_upload_image.fcg";

function coverUploadKind(args) {
  var mime = String(args.mimeType || "").toLowerCase();
  var name = String(args.filename || "").toLowerCase();
  if (mime.indexOf("png") >= 0 || /\.png$/.test(name)) return { ext: "png", mime: "image/png", png: 1 };
  if (mime.indexOf("webp") >= 0 || /\.webp$/.test(name)) return { ext: "webp", mime: "image/webp", png: 0 };
  if (mime.indexOf("gif") >= 0 || /\.gif$/.test(name)) return { ext: "gif", mime: "image/gif", png: 0 };
  return { ext: "jpg", mime: "image/jpeg", png: 0 };
}

function cookieHeader(cookies) {
  var parts = [];
  Object.keys(cookies || {}).forEach(function (name) {
    if (cookies[name]) parts.push(encodeURIComponent(name) + "=" + encodeURIComponent(String(cookies[name])));
  });
  return parts.length ? parts.join("; ") : "";
}

function playlistCover(args) {
  var imageBase64 = String(args.imageBase64 || "");
  if (!imageBase64) throw new Error("图片为空");
  var kind = coverUploadKind(args);
  return Promise.all([playlistDirInfo(args.playlistId), requireUin(), loadCookies()])
    .then(function (all) {
      var dir = all[0];
      var uin = all[1];
      var cookies = all[2];
      if (!uin) throw new Error("请先登录 QQ 音乐");
      if (dir.dirId === FAV_DIR_ID) throw new Error("「我喜欢」是系统歌单，不支持更换封面");
      var headers = {
        "User-Agent": UA_PC,
        "Referer": "https://y.qq.com/portal/mymusic_edit.html?dirid=" + dir.dirId
      };
      var cookie = cookieHeader(cookies);
      if (cookie) headers["Cookie"] = cookie;
      return call("http.request", {
        url: UPLOAD_IMAGE,
        method: "POST",
        headers: headers,
        multipart: {
          fields: {
            auth_appid: "music_cover",
            parentid: "/",
            fileid: String(Date.now()),
            uin: String(uin),
            crop: "0",
            x: "0",
            y: "0",
            width: "0",
            height: "0",
            origin_size: "1",
            png: String(kind.png),
            picformat: kind.ext
          },
          file: {
            field: "data",
            filename: "cover." + kind.ext,
            mimeType: kind.mime,
            bodyBase64: imageBase64
          }
        },
        timeoutMs: 30000
      }).then(function (response) {
        if (response.status < 200 || response.status >= 300) {
          throw new Error("上传封面失败 HTTP " + response.status);
        }
        var data;
        try { data = parseLooseJson(response.body); }
        catch (_) { throw new Error("上传封面失败：响应无法解析"); }
        var nested = data.data || {};
        var imageUrl = String(data.imageurl || data.picurl || nested.imageurl || nested.picurl || "");
        if (Number(data.retcode || data.code || 0) !== 0 || !imageUrl) {
          throw new Error(data.msg || data.message || "上传封面失败");
        }
        return musicu({
          req: {
            module: "music.musicasset.PlaylistBaseWrite",
            method: "EditPlaylist",
            param: {
              dirId: dir.dirId, mask: 7,
              dirNewName: dir.name, dirNewDesc: dir.desc,
              dirNewPicUrl: secureUrl(imageUrl)
            }
          }
        }, WRITE_COMM).then(function (result) {
          var node = result.req || {};
          if (Number(node.code || 0) !== 0) throw writeFailure(node.code, "更换封面");
          return { success: true };
        });
      });
    });
}

var LIST_INFO = "https://c.y.qq.com/splcloud/fcgi-bin/fcg_musiclist_getinfo_cp.fcg";
var MODIFY_SONGLIST = "https://c.y.qq.com/splcloud/fcgi-bin/fcg_unified_modify_songlist.fcg";

function formBody(fields) {
  var parts = [];
  Object.keys(fields).forEach(function (name) {
    parts.push(encodeURIComponent(name) + "=" + encodeURIComponent(String(fields[name])));
  });
  return parts.join("&");
}

function parseLooseJson(text) {
  var body = String(text || "");
  var start = body.indexOf("{");
  var end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("响应无法解析");
  return JSON.parse(body.slice(start, end + 1));
}

function songlistInfo(uin, dirId) {
  return loadCookies().then(function (cookies) {
    var url = LIST_INFO + "?uin=" + encodeURIComponent(uin)
      + "&dirid=" + Number(dirId)
      + "&new=0&dirinfo=1&user=qqmusic&miniportal=1&fromDir2Diss=1&comPic=0&format=json";
    var headers = { "User-Agent": UA_PC, "Referer": REF_BASE };
    var cookie = cookieHeader(cookies);
    if (cookie) headers["Cookie"] = cookie;
    return call("http.request", {
      url: url, method: "GET", headers: headers, timeoutMs: 20000
    }).then(function (response) {
      if (response.status < 200 || response.status >= 300) {
        throw new Error("读取歌单信息失败 HTTP " + response.status);
      }
      var data = parseLooseJson(response.body);
      if (Number(data.code || 0) !== 0) throw new Error("读取歌单信息失败(" + data.code + ")");
      return data;
    });
  });
}

function songlistEntryType(entry) {
  var raw = Number((entry || {}).type || 0) % 10 === 1 ? entry : (entry || {}).data;
  raw = raw || {};
  var type = Number(raw.type || 0);
  var mtype = type !== 0 ? "net" : "qqmusic";
  if (type === 0 && Number((raw.action || {}).soso || 0) === 1) {
    type = 3;
    mtype = "net";
  }
  if (type === 111 || type === 112 || type === 113) mtype = "qqmusic";
  return (mtype === "qqmusic" || (mtype === "net" && type === 3)) ? 3 : 1;
}

function songlistEntryMid(entry) {
  var raw = Number((entry || {}).type || 0) % 10 === 1 ? entry : (entry || {}).data;
  return String((raw || {}).songmid || "");
}

function playlistReorder(args) {
  var wanted = (args.songIds || []).map(String);
  if (!wanted.length) throw new Error("歌曲列表为空");
  return Promise.all([dirIdForTid(args.playlistId), requireUin()]).then(function (both) {
    var dirId = both[0];
    var uin = both[1];
    if (!uin) throw new Error("请先登录 QQ 音乐");
    return songlistInfo(uin, dirId).then(function (info) {
      var title = String(info.Title || "");
      if (!title) throw new Error("读不到歌单名称，已放弃排序以免清空歌单信息");
      if (info.show === undefined || info.show === null) {
        throw new Error("读不到歌单可见性，已放弃排序以免清空歌单信息");
      }
      var tagIds;
      if (typeof info.tagList === "string") {
        tagIds = info.tagList;
      } else if (Object.prototype.toString.call(info.tags) === "[object Array]") {
        tagIds = info.tags.map(function (tag) { return String((tag || {}).id || ""); })
          .filter(Boolean).join(",");
      } else {
        throw new Error("读不到歌单标签，已放弃排序以免清空歌单信息");
      }

      var byMid = {};
      (info.SongList || []).forEach(function (entry) {
        var mid = songlistEntryMid(entry);
        if (mid) byMid[mid] = songlistEntryType(entry);
      });
      var mids = [];
      var types = [];
      for (var i = 0; i < wanted.length; i++) {
        var type = byMid[wanted[i]];
        if (type === undefined) throw new Error("歌单内容已变化，请刷新后重试");
        mids.push(wanted[i]);
        types.push(type);
      }
      if (mids.length !== (info.SongList || []).length) {
        throw new Error("歌单内容已变化，请刷新后重试");
      }

      var fields = {
        uin: String(uin),
        moddirnames: title.replace(/,/g, "，"),
        moddesc: String(info.Desc || ""),
        moddirids: Number(dirId),
        dirid: Number(dirId),
        modFPicUrl: String(info.PicUrl || ""),
        dir_pic_url2: String(info.DirPicUrl2 || ""),
        moddirshows: String(info.show),
        modtagidList: tagIds,
        ismodifylist: 1,
        mids: mids.join(","),
        types: types.join(","),
        source: 103,
        modnum: 1,
        formsender: 1
      };
      return loadCookies().then(function (cookies) {
        var headers = {
          "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
          "User-Agent": UA_PC,
          "Referer": REF_BASE
        };
        var cookie = cookieHeader(cookies);
        if (cookie) headers["Cookie"] = cookie;
        return call("http.request", {
          url: MODIFY_SONGLIST, method: "POST", headers: headers,
          body: formBody(fields), timeoutMs: 30000
        });
      }).then(function (response) {
        if (response.status < 200 || response.status >= 300) {
          throw new Error("保存排序失败 HTTP " + response.status);
        }
        var result = parseLooseJson(response.body);
        if (Number(result.code || 0) !== 0) throw new Error(result.msg || "保存排序失败(" + result.code + ")");
        return { success: true };
      });
    });
  });
}

// ---- 播放地址与歌词 --------------------------------------------------------

function streamFilenames(mid, quality) {
  var mediaMid = mediaMidCache[mid] || "";
  var targets = [];
  if (mediaMid && mediaMid !== mid) targets.push(mediaMid);
  targets.push(mid);
  var q = String(quality || "exhigh");
  var out = [];
  function pushUnique(name) {
    if (out.indexOf(name) < 0) out.push(name);
  }
  for (var i = 0; i < targets.length; i++) {
    var t = targets[i];
    var m500 = "M500" + t + t + ".mp3";
    var m800 = "M800" + t + t + ".mp3";
    var f000 = "F000" + t + t + ".flac";
    var c400 = "C400" + t + ".m4a";
    if (q === "standard") {
      pushUnique(m500);
      pushUnique(c400);
      pushUnique(m800);
    } else if (q === "lossless" || q === "hires") {
      pushUnique(f000);
      pushUnique(m800);
      pushUnique(m500);
      pushUnique(c400);
    } else {
      pushUnique(m800);
      pushUnique(m500);
      pushUnique(c400);
    }
  }
  return out;
}

function streamMime(filename) {
  var name = String(filename || "");
  if (name.indexOf("F000") === 0) return "audio/flac";
  if (name.indexOf("C400") === 0 || name.indexOf(".m4a") > 0) return "audio/mp4";
  return "audio/mpeg";
}

function pickStreamHost(sipList) {
  if (Array.isArray(sipList)) {
    for (var i = 0; i < sipList.length; i++) {
      var raw = String(sipList[i] || "").trim();
      if (!raw) continue;
      var normalized = raw.replace(/^http:\/\//i, "https://");
      if (/^https:\/\/[a-z0-9.-]+\.stream\.qqmusic\.qq\.com\/?$/i.test(normalized)) {
        return normalized.charAt(normalized.length - 1) === "/" ? normalized : (normalized + "/");
      }
    }
  }
  return STREAM_HOST;
}

function resolveStream(args) {
  // A stale musickey makes vkey answer with empty purls instead of an auth
  // error, so renew the key up front when it is old and once more on a miss.
  return ensureFreshKey().then(function () {
    return resolveStreamOnce(args);
  }).then(null, function (error) {
    if (!error || !error.staleKey) throw error;
    return refreshCredential(true).then(function (ok) {
      if (ok) return resolveStreamOnce(args);
      if (error.authExpired) {
        throw new Error("QQ 音乐登录态已过期，请到 设置 → 音源插件 → QQ音乐 用扫码重新登录");
      }
      throw error;
    });
  });
}

function ensureFreshKey() {
  return Promise.all([loadCookies(), loadSession()]).then(function (both) {
    var cookies = both[0], session = both[1] || {};
    if (!musicKey(cookies)) return false;
    var created = normalizeEpochSeconds(cookies.psrf_musickey_createtime);
    var nowSec = Math.floor(Date.now() / 1000);
    var refreshWindow = Number(session.needRefreshKeyIn || session.keyExpiresIn || 0);
    var threshold = refreshWindow > 0 ? Math.min(refreshWindow, 4 * 3600) : 4 * 3600;
    var stale = created > 0 ? (nowSec - created > threshold) : false;
    return stale ? refreshCredential(false) : false;
  }).then(null, function () { return false; });
}

function fetchVkeyBody(mid, filenames, override) {
  var guid = String(Math.floor(1000000000 + Math.random() * 9000000000));
  var songmid = [];
  var songtype = [];
  for (var n = 0; n < filenames.length; n++) {
    songmid.push(mid);
    songtype.push(0);
  }
  return loadCookies().then(function (cookies) {
    var uin = musicKey(cookies) ? musicUin(cookies) : "0";
    return musicu({
      req_1: {
        module: "music.vkey.GetVkey",
        method: "UrlGetVkey",
        param: {
          guid: guid, songmid: songmid, songtype: songtype,
          uin: uin, loginflag: 1, platform: "20", filename: filenames, ctx: 0
        }
      }
    }, override);
  });
}

function extractPlayableFromVkey(body, filenames) {
  var data = body && body.req_1 && body.req_1.data || {};
  var infos = data.midurlinfo || [];
  var host = pickStreamHost(data.sip);
  for (var i = 0; i < filenames.length; i++) {
    for (var j = 0; j < infos.length; j++) {
      var info = infos[j] || {};
      if (String(info.filename) === filenames[i] && info.purl) {
        return { filename: filenames[i], purl: info.purl, host: host };
      }
    }
  }
  for (var k = 0; k < infos.length; k++) {
    if (infos[k] && infos[k].purl) {
      return { filename: infos[k].filename || filenames[0], purl: infos[k].purl, host: host };
    }
  }
  return null;
}

function hasVkeyAuthError(body) {
  if (!body || typeof body !== "object") return false;
  var node = body.req_1 || {};
  if (Number(node.code) === 1000) return true;
  if (node.data && Number(node.data.retcode) === 104009) return true;
  return needsRefresh(body);
}

function tryFetchVkeyFilenames(mid, filenames) {
  var authExpired = false;
  return fetchVkeyBody(mid, filenames, null).then(function (body) {
    if (hasVkeyAuthError(body)) authExpired = true;
    var found = extractPlayableFromVkey(body, filenames);
    if (found) return { found: found, authExpired: authExpired };
    return fetchVkeyBody(mid, filenames, WRITE_COMM).then(function (altBody) {
      if (hasVkeyAuthError(altBody)) authExpired = true;
      return { found: extractPlayableFromVkey(altBody, filenames), authExpired: authExpired };
    }, function () {
      return { found: null, authExpired: authExpired };
    });
  });
}

function fetchVkeyWithMediaMidFallback(mid, quality) {
  var initialFilenames = streamFilenames(mid, quality);
  return tryFetchVkeyFilenames(mid, initialFilenames).then(function (res) {
    if (res.found || mediaMidCache[mid]) return res;
    return songDetails({ ids: [mid] }).then(function () {
      var updatedMediaMid = mediaMidCache[mid] || "";
      if (!updatedMediaMid || updatedMediaMid === mid) return res;
      var retryFilenames = streamFilenames(mid, quality);
      return tryFetchVkeyFilenames(mid, retryFilenames).then(function (retryRes) {
        return {
          found: retryRes.found,
          authExpired: res.authExpired || retryRes.authExpired
        };
      });
    }, function () { return res; });
  });
}

function resolveStreamOnce(args) {
  var mid = String(args.id || "");
  if (!mid) throw new Error("缺少歌曲 ID");
  return fetchVkeyWithMediaMidFallback(mid, args.quality).then(function (res) {
    var found = res && res.found;
    if (found) {
      return {
        url: found.host + found.purl,
        headers: {},
        mimeType: streamMime(found.filename),
        expiresAtMs: Date.now() + 15 * 60 * 1000,
        trial: false,
        cacheable: true
      };
    }
    return loadCookies().then(function (cookies) {
      var hasKey = !!musicKey(cookies);
      var msg;
      if (!hasKey) {
        msg = "需要登录：请到 设置 → 音源插件 → QQ音乐 登录后播放";
      } else if (res && res.authExpired) {
        msg = "QQ 音乐登录态已过期，请到 设置 → 音源插件 → QQ音乐 重新登录";
      } else {
        msg = "歌曲暂无可用播放地址（可能是 VIP 歌曲、登录态失效或无版权）";
      }
      var failure = new Error(msg);
      failure.staleKey = hasKey;
      failure.authExpired = !!(res && res.authExpired);
      throw failure;
    });
  }, function (error) {
    var text = error && error.message ? String(error.message) : String(error || "");
    if (/timed?\s*out|timeout|connect|reset|unreachable|network|ECONN|ETIMEDOUT|socket/i.test(text)) {
      throw new Error("官方音源暂时连不上，请稍后重试");
    }
    throw error;
  });
}

var BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Utf8(input) {
  var clean = String(input || "")
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  if (!clean) return "";
  var bytes = [];
  for (var i = 0; i < clean.length; i += 4) {
    var c1 = BASE64_CHARS.indexOf(clean.charAt(i));
    var c2 = i + 1 < clean.length ? BASE64_CHARS.indexOf(clean.charAt(i + 1)) : -1;
    if (c1 < 0 || c2 < 0) break;
    bytes.push((c1 << 2) | (c2 >> 4));
    var ch3 = i + 2 < clean.length ? clean.charAt(i + 2) : "=";
    var c3 = ch3 === "=" ? -1 : BASE64_CHARS.indexOf(ch3);
    if (c3 >= 0) {
      bytes.push(((c2 & 15) << 4) | (c3 >> 2));
      var ch4 = i + 3 < clean.length ? clean.charAt(i + 3) : "=";
      var c4 = ch4 === "=" ? -1 : BASE64_CHARS.indexOf(ch4);
      if (c4 >= 0) {
        bytes.push(((c3 & 3) << 6) | c4);
      }
    }
  }
  var out = "";
  var j = 0;
  while (j < bytes.length) {
    var b1 = bytes[j];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
      j += 1;
    } else if ((b1 & 0xE0) === 0xC0 && j + 1 < bytes.length && (bytes[j + 1] & 0xC0) === 0x80) {
      var cp2 = ((b1 & 0x1F) << 6) | (bytes[j + 1] & 0x3F);
      out += cp2 >= 0x80 ? String.fromCharCode(cp2) : "\uFFFD";
      j += 2;
    } else if ((b1 & 0xF0) === 0xE0 && j + 2 < bytes.length
        && (bytes[j + 1] & 0xC0) === 0x80 && (bytes[j + 2] & 0xC0) === 0x80) {
      var cp3 = ((b1 & 0x0F) << 12) | ((bytes[j + 1] & 0x3F) << 6) | (bytes[j + 2] & 0x3F);
      out += (cp3 >= 0x800 && (cp3 < 0xD800 || cp3 > 0xDFFF)) ? String.fromCharCode(cp3) : "\uFFFD";
      j += 3;
    } else if ((b1 & 0xF8) === 0xF0 && j + 3 < bytes.length
        && (bytes[j + 1] & 0xC0) === 0x80 && (bytes[j + 2] & 0xC0) === 0x80
        && (bytes[j + 3] & 0xC0) === 0x80) {
      var cp4 = ((b1 & 0x07) << 18) | ((bytes[j + 1] & 0x3F) << 12)
        | ((bytes[j + 2] & 0x3F) << 6) | (bytes[j + 3] & 0x3F);
      if (cp4 >= 0x10000 && cp4 <= 0x10FFFF) {
        var offset = cp4 - 0x10000;
        out += String.fromCharCode(0xD800 + (offset >> 10), 0xDC00 + (offset & 0x3FF));
      } else {
        out += "\uFFFD";
      }
      j += 4;
    } else {
      out += "\uFFFD";
      j += 1;
    }
  }
  return out;
}

function decodeLyricField(raw) {
  var text = String(raw || "");
  if (!text || !text.replace(/\s+/g, "")) return "";
  if (/^\s*\[/.test(text)) return decodeEntities(text);
  return decodeEntities(decodeBase64Utf8(text));
}

function cleanTranslationLrc(raw) {
  var text = String(raw || "");
  if (!text) return "";
  var lines = text.split(/\r\n|\r|\n/);
  var kept = [];
  var timedCount = 0;
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i].replace(/^\uFEFF/, "").replace(/^\s+|\s+$/g, "");
    if (!line) continue;
    var rest = line;
    var hasTime = false;
    while (/^\[\d+:\d+(?:[.:]\d+)?\]/.test(rest)) {
      hasTime = true;
      rest = rest.replace(/^\[\d+:\d+(?:[.:]\d+)?\]/, "");
    }
    if (hasTime) {
      var body = rest.replace(/^\s+|\s+$/g, "");
      if (!body || body === "//") continue;
      timedCount += 1;
      kept.push(line);
    } else {
      kept.push(line);
    }
  }
  return timedCount > 0 ? kept.join("\n") : "";
}

function isValidDecodedLyric(text) {
  var s = String(text || "");
  if (!s || !/\[\d+:\d+/.test(s)) return false;
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(s)) return false;
  var nonSpace = 0;
  var bad = 0;
  for (var i = 0; i < s.length; i++) {
    var code = s.charCodeAt(i);
    if (code <= 0x20) continue;
    nonSpace += 1;
    if (code === 0xFFFD) bad += 1;
  }
  return nonSpace > 0 && bad * 10 <= nonSpace;
}

function buildLyricAssets(lyricText, transText) {
  var lyric = String(lyricText || "");
  if (!isValidDecodedLyric(lyric)) return { assets: [] };
  var assets = [{ format: "lrc", role: "original", text: lyric }];
  var trans = cleanTranslationLrc(transText);
  if (isValidDecodedLyric(trans)) {
    assets.push({ format: "lrc", role: "translation", text: trans });
  }
  return { assets: assets };
}

function legacyLyrics(mid) {
  return httpGetJson(SEARCH_HOST + "/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid="
    + encodeURIComponent(mid) + "&format=json&nobase64=1&g_tk=5381",
    REF_LYRIC, UA_MOBILE).then(function (body) {
    return buildLyricAssets(
      decodeEntities(body && body.lyric ? body.lyric : ""),
      decodeEntities(body && body.trans ? body.trans : "")
    );
  });
}

function fetchPlayLyricInfo(mid, anonymous) {
  var lyricReq = {
    module: "music.musichallSong.PlayLyricInfo",
    method: "GetPlayLyricInfo",
    param: { songMID: mid, trans: 1, roma: 0, qrc: 0, crypt: 0 }
  };
  var callPromise = anonymous
    ? httpPostJson(MUSICU, {
        comm: {
          cv: 4747474, ct: 24, format: "json", inCharset: "utf-8", outCharset: "utf-8",
          notice: 0, platform: "yqq.json", needNewCode: 1, uin: "0",
          g_tk: 5381, g_tk_new_20200303: 5381
        },
        lyric: lyricReq
      }, REF_BASE)
    : musicu({ lyric: lyricReq });
  return callPromise.then(function (body) {
    var node = (body && body.lyric) || {};
    var data = node.data || {};
    return buildLyricAssets(
      decodeLyricField(data.lyric),
      decodeLyricField(data.trans)
    );
  });
}

function lyrics(args) {
  var mid = String((args && args.id) || "");
  if (!mid) return Promise.resolve({ assets: [] });
  return loadCookies().then(function (cookies) {
    if (!musicKey(cookies)) {
      return fetchPlayLyricInfo(mid, true).then(function (payload) {
        return payload.assets.length > 0 ? payload : legacyLyrics(mid);
      }, function () {
        return legacyLyrics(mid);
      });
    }
    return fetchPlayLyricInfo(mid, false).then(function (payload) {
      if (payload.assets.length > 0) return payload;
      return fetchPlayLyricInfo(mid, true).then(function (anonPayload) {
        return anonPayload.assets.length > 0 ? anonPayload : legacyLyrics(mid);
      }, function () {
        return legacyLyrics(mid);
      });
    }, function () {
      return fetchPlayLyricInfo(mid, true).then(function (anonPayload) {
        return anonPayload.assets.length > 0 ? anonPayload : legacyLyrics(mid);
      }, function () {
        return legacyLyrics(mid);
      });
    });
  });
}

// ---- 账号与分享 ------------------------------------------------------------

function account() {
  return Promise.all([loadCookies(), loadSession()]).then(function (both) {
    var cookies = both[0];
    var session = both[1] || {};
    var uin = musicUin(cookies);
    var key = musicKey(cookies);
    if (!key || uin === "0") return { loggedIn: false };
    var fallback = {
      loggedIn: true, id: uin,
      displayName: session.nick || ("QQ " + uin),
      avatarUrl: secureUrl(session.logo || ""),
      membershipTier: 0, level: 0, signature: ""
    };
    return musicu({
      info: {
        module: "userInfo.BaseUserInfoServer",
        method: "get_user_baseinfo_v2",
        param: { vec_uin: [uin] }
      },
      vip: {
        module: "userInfo.VipQueryServer",
        method: "SRFVipQuery_V2",
        param: { uin_list: [uin] }
      }
    }).then(function (body) {
      var profile = ((body.info && body.info.data || {}).map_userinfo || {})[uin] || {};
      var vip = ((body.vip && body.vip.data || {}).infoMap || {})[uin] || {};
      return {
        loggedIn: true, id: uin,
        displayName: profile.nick || fallback.displayName,
        avatarUrl: secureUrl(profile.headurl || session.logo || ""),
        membershipTier: Number(vip.iSuperVip || 0) ? 2 : (Number(vip.iVipFlag || 0) ? 1 : 0),
        level: Number(vip.iCurLevel || 0),
        signature: profile.desc || profile.mark || ""
      };
    }, function () { return fallback; });
  });
}

function share(args) {
  var id = encodeURIComponent(String(args.id || ""));
  var kind = String(args.kind || "song");
  if (kind === "song") return "https://y.qq.com/n/ryqq/songDetail/" + id;
  if (kind === "album") return "https://y.qq.com/n/ryqq/albumDetail/" + id;
  if (kind === "artist") return "https://y.qq.com/n/ryqq/singer/" + id;
  if (kind === "playlist") return "https://y.qq.com/n/ryqq/playlist/" + id;
  if (kind === "user") return "https://y.qq.com/n/ryqq/profile?uid=" + id;
  return "https://y.qq.com/";
}

// ---- 登录 ------------------------------------------------------------------

function qqBeginChallenge() {
  var query = formEncode({
    appid: QQ_APPID, e: 2, l: "M", s: 3, d: 72, v: 4, t: Math.random(),
    daid: QQ_DAID, pt_3rd_aid: QQ_PT_3RD_AID
  });
  return httpRaw("GET", PTQRSHOW + "?" + query, { referer: REF_XUI, base64: true })
    .then(function (response) {
      if (response.status < 200 || response.status >= 300) {
        throw new Error("获取二维码失败: HTTP " + response.status);
      }
      var qrsig = setCookieValue(response.setCookies, "qrsig");
      var png = String(response.bodyBase64 || "");
      if (!qrsig || !png) throw new Error("未能获取登录二维码");
      return {
        id: qrsig, methodId: "qqqr", status: "waiting",
        qrImageBase64: png,
        expiresAtMs: Date.now() + 5 * 60 * 1000
      };
    });
}

function qqPollOnce(qrsig) {
  var params = formEncode({
    u1: "https://graph.qq.com/oauth2.0/login_jump", ptqrtoken: hash33(qrsig),
    ptredirect: 0, h: 1, t: 1, g: 1, from_ui: 1, ptlang: 2052,
    action: "0-0-" + Date.now(), js_ver: 20102616, js_type: 1, pt_uistyle: 40,
    aid: QQ_APPID, daid: QQ_DAID, pt_3rd_aid: QQ_PT_3RD_AID, has_onekey: 1
  });
  return httpRaw("GET", PTQRLOGIN + "?" + params,
    { referer: REF_XUI, cookie: "qrsig=" + qrsig, timeoutMs: 20000 }).then(function (response) {
    var args = [];
    var re = /'((?:\\.|[^'])*)'/g, m;
    while ((m = re.exec(String(response.body || "")))) args.push(m[1]);
    if (!args.length) return { status: "waiting" };
    switch (args[0]) {
      case "0": return { status: "success", url: args[2] || "" };
      case "67": return { status: "scanned" };
      case "65": return { status: "expired" };
      case "68": return { status: "failed", message: "已在手机上取消登录" };
      default: return { status: "waiting" };
    }
  });
}

function headerValue(headers, name) {
  var key = Object.keys(headers || {}).filter(function (k) {
    return k.toLowerCase() === name.toLowerCase();
  })[0];
  return key ? headers[key] : "";
}

function qqAuthorize(uin, ptsigx) {
  var checkSigParams = formEncode({
    uin: uin, pttype: 1, service: "ptqrlogin", nodirect: 0, ptsigx: ptsigx,
    s_url: "https://graph.qq.com/oauth2.0/login_jump", ptlang: 2052, ptredirect: 100,
    aid: QQ_APPID, daid: QQ_DAID, j_later: 0, low_login_hour: 0, regmaster: 0,
    pt_login_type: 3, pt_aid: 0, pt_aaid: 16, pt_light: 0, pt_3rd_aid: QQ_PT_3RD_AID
  });
  return httpRaw("GET", CHECK_SIG + "?" + checkSigParams, { referer: REF_XUI, followRedirects: false })
    .then(function (checkSigResp) {
      var pSkey = setCookieValue(checkSigResp.setCookies, "p_skey");
      if (!pSkey) throw new Error("登录会话建立失败(未取得 p_skey)");
      var authorizeBody = formEncode({
        response_type: "code", client_id: QQ_PT_3RD_AID, redirect_uri: QQ_REDIRECT_URI,
        scope: "get_user_info,get_app_friends", state: "state", switch: "", from_ptlogin: 1,
        src: 1, update_auth: 1, openapi: "1010_1030", g_tk: gtk(pSkey),
        auth_time: Date.now(), ui: uuid4()
      });
      return httpRaw("POST", OAUTH_AUTHORIZE, {
        referer: REF_XUI, followRedirects: false,
        contentType: "application/x-www-form-urlencoded", body: authorizeBody,
        cookie: cookieHeaderFromSetCookies(checkSigResp.setCookies)
      });
    }).then(function (authorizeResp) {
      var location = headerValue(authorizeResp.headers, "Location");
      var match = /[?&]code=([^&]+)/.exec(location || "");
      if (!match) throw new Error("登录换取凭据失败(未取得 code)");
      return qqExchangeCode(decodeURIComponent(match[1]));
    });
}

function qqExchangeCode(code) {
  return httpPostJson(MUSICU, {
    comm: { tmeLoginType: 2, format: "json", inCharset: "utf-8", outCharset: "utf-8" },
    req_1: { module: "QQConnectLogin.LoginServer", method: "QQLogin", param: { code: code } }
  }, REF_BASE).then(function (body) {
    var data = body.req_1 && body.req_1.data || {};
    var key = String(data.musickey || "");
    var id = String(data.str_musicid || data.musicid || data.uin || "");
    if (!key || !id) throw new Error("QQ 登录未返回有效凭据");
    var loginType = Number(data.loginType || (key.indexOf("W_X") === 0 ? 1 : 2));
    var createdSec = normalizeEpochSeconds(data.musickeyCreateTime) || Math.floor(Date.now() / 1000);
    var cookies = {
      uin: id, musicid: id, musickey: key, qqmusic_key: key, qm_keyst: key,
      tmeLoginType: String(loginType),
      psrf_musickey_createtime: String(createdSec)
    };
    // Keep the OAuth/refresh material musickey renewal needs (refreshCredential).
    if (data.openid) cookies.psrf_qqopenid = String(data.openid);
    if (data.access_token) cookies.psrf_qqaccess_token = String(data.access_token);
    if (data.refresh_token) cookies.psrf_qqrefresh_token = String(data.refresh_token);
    if (data.refresh_key) cookies.refresh_key = String(data.refresh_key);
    if (data.expired_at) cookies.psrf_access_token_expiresAt = String(data.expired_at);
    var session = {
      loginType: Number(data.loginType || (key.indexOf("W_X") === 0 ? 1 : 2)),
      openid: String(data.openid || ""),
      accessToken: String(data.access_token || ""),
      refreshToken: String(data.refresh_token || ""),
      refreshKey: String(data.refresh_key || ""),
      expiredAt: Number(data.expired_at || 0),
      keyExpiresIn: Number(data.keyExpiresIn || 0),
      needRefreshKeyIn: Number(data.needRefreshKeyIn || 0),
      unionid: String(data.unionid || ""),
      nick: String(data.nick || data.nickname || ""),
      logo: String(data.logo || data.headurl || "")
    };
    return call("credentials.put", { key: "cookies", value: JSON.stringify(cookies) })
      .then(function () { return saveSession(session); })
      .then(function () {
        return {
          loggedIn: true, id: id,
          displayName: session.nick || ("QQ " + id),
          avatarUrl: session.logo, membershipTier: 0, level: 0, signature: ""
        };
      });
  });
}

function wxBeginChallenge() {
  var query = formEncode({
    appid: "wx48db31d50e334801",
    redirect_uri: "https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/",
    response_type: "code",
    scope: "snsapi_login",
    state: "STATE",
    href: "https://y.qq.com/mediastyle/music_v17/src/css/popup_wechat.css#wechat_redirect"
  });
  return httpRaw("GET", "https://open.weixin.qq.com/connect/qrconnect?" + query, { referer: REF_BASE })
    .then(function (resp) {
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error("获取微信登录页失败: HTTP " + resp.status);
      }
      var match = /uuid=([^"&]+)/.exec(String(resp.body || ""));
      if (!match) throw new Error("未能获取微信二维码 uuid");
      var uuid = match[1];
      return {
        id: "wx:" + uuid,
        methodId: "wxqr",
        status: "waiting",
        qrContent: "https://open.weixin.qq.com/connect/confirm?uuid=" + uuid,
        expiresAtMs: Date.now() + 5 * 60 * 1000
      };
    });
}

function wxPollOnce(uuid) {
  var query = formEncode({ uuid: uuid, _: Date.now() });
  return httpRaw("GET", "https://lp.open.weixin.qq.com/connect/l/qrconnect?" + query, {
    referer: "https://open.weixin.qq.com/",
    timeoutMs: 25000
  }).then(function (resp) {
    var match = /window\.wx_errcode=(\d+);window\.wx_code='([^']*)'/.exec(String(resp.body || ""));
    if (!match) return { status: "waiting" };
    switch (match[1]) {
      case "405": return { status: "success", code: match[2] || "" };
      case "404": return { status: "scanned" };
      case "402": return { status: "expired" };
      case "403": return { status: "failed", message: "已在手机上取消登录" };
      default: return { status: "waiting" };
    }
  }, function () {
    return { status: "waiting" };
  });
}

function wxExchangeCode(code) {
  return httpPostJson(MUSICU, {
    comm: { tmeLoginType: 1, format: "json", inCharset: "utf-8", outCharset: "utf-8" },
    req_1: {
      module: "music.login.LoginServer",
      method: "Login",
      param: { code: code, strAppid: "wx48db31d50e334801" }
    }
  }, REF_BASE).then(function (body) {
    var data = body.req_1 && body.req_1.data || {};
    var key = String(data.musickey || "");
    var id = String(data.str_musicid || data.musicid || data.uin || "");
    if (!key || !id) throw new Error("微信登录未返回有效凭据");
    var createdSec = normalizeEpochSeconds(data.musickeyCreateTime) || Math.floor(Date.now() / 1000);
    var cookies = {
      uin: id, musicid: id, wxuin: id,
      musickey: key, qqmusic_key: key, qm_keyst: key,
      tmeLoginType: "1",
      psrf_musickey_createtime: String(createdSec)
    };
    if (data.openid) cookies.wxopenid = String(data.openid);
    if (data.refresh_token) cookies.wxrefresh_token = String(data.refresh_token);
    if (data.unionid) cookies.wxunionid = String(data.unionid);
    if (data.refresh_key) cookies.refresh_key = String(data.refresh_key);
    var session = {
      loginType: 1,
      openid: String(data.openid || ""),
      refreshToken: String(data.refresh_token || ""),
      refreshKey: String(data.refresh_key || ""),
      unionid: String(data.unionid || ""),
      keyExpiresIn: Number(data.keyExpiresIn || 0),
      needRefreshKeyIn: Number(data.needRefreshKeyIn || 0),
      nick: String(data.nick || data.nickname || ""),
      logo: String(data.logo || data.headurl || "")
    };
    return call("credentials.put", { key: "cookies", value: JSON.stringify(cookies) })
      .then(function () { return saveSession(session); })
      .then(function () {
        return {
          loggedIn: true, id: id,
          displayName: session.nick || ("微信 " + id),
          avatarUrl: session.logo, membershipTier: 0, level: 0, signature: ""
        };
      });
  });
}

function login(args) {
  switch (args.operation) {
    case "methods":
      return [{
        id: "wxqr", type: "qr", label: "微信扫码",
        instructions: "打开手机微信，「扫一扫」这个二维码即可登录（支持自动续期）。"
      }, {
        id: "qqqr", type: "qr", label: "QQ 扫码",
        instructions: "打开手机 QQ，「扫一扫」这个二维码即可登录（支持自动续期）。"
      }, {
        id: "web", type: "web", label: "QQ / 微信网页登录",
        instructions: "打开 QQ 音乐官方登录页，用 QQ 或微信登录后自动返回。",
        webUrl: "https://y.qq.com/portal/profile.html",
        cookieUrl: "https://y.qq.com",
        credentialCookieName: "qm_keyst"
      }, {
        id: "cookie", type: "credential", label: "Cookie",
        instructions: "在 QQ 音乐客户端/网页登录后，复制含 musickey 的 Cookie；插件会提取 musickey 与 uin 并加密保存。",
        credentialLabel: "QQ 音乐 Cookie"
      }];
    case "begin":
      if (args.methodId === "wxqr") return wxBeginChallenge();
      if (args.methodId === "qqqr") return qqBeginChallenge();
      throw new Error("该登录方式不需要创建挑战");
    case "poll": {
      var challengeId = String(args.challengeId || "");
      if (!challengeId) throw new Error("缺少登录挑战 ID");
      if (challengeId.indexOf("wx:") === 0) {
        var wxUuid = challengeId.slice(3);
        var wxWaiting = { id: challengeId, methodId: "wxqr", status: "waiting" };
        return wxPollOnce(wxUuid).then(function (result) {
          if (result.status === "scanned" || result.status === "expired") {
            return { id: challengeId, methodId: "wxqr", status: result.status };
          }
          if (result.status === "failed") {
            return { id: challengeId, methodId: "wxqr", status: "failed", message: result.message || "" };
          }
          if (result.status === "success") {
            if (!result.code) {
              return { id: challengeId, methodId: "wxqr", status: "failed", message: "微信登录响应缺少 code" };
            }
            return wxExchangeCode(result.code).then(function (profile) {
              return { id: challengeId, methodId: "wxqr", status: "success", account: profile };
            }, function (error) {
              return {
                id: challengeId, methodId: "wxqr", status: "failed",
                message: String(error && error.message || error)
              };
            });
          }
          return wxWaiting;
        }, function () { return wxWaiting; });
      }
      var qrsig = challengeId;
      var waiting = { id: qrsig, methodId: "qqqr", status: "waiting" };
      return qqPollOnce(qrsig).then(function (result) {
        if (result.status === "scanned" || result.status === "expired") {
          return { id: qrsig, methodId: "qqqr", status: result.status };
        }
        if (result.status === "failed") {
          return { id: qrsig, methodId: "qqqr", status: "failed", message: result.message || "" };
        }
        if (result.status === "success") {
          var uinMatch = /[?&]uin=([^&]+)/.exec(result.url || "");
          var sigxMatch = /[?&]ptsigx=([^&]+)/.exec(result.url || "");
          if (!uinMatch || !sigxMatch) {
            return { id: qrsig, methodId: "qqqr", status: "failed", message: "登录响应缺少必要参数" };
          }
          return qqAuthorize(decodeURIComponent(uinMatch[1]), decodeURIComponent(sigxMatch[1]))
            .then(function (profile) {
              return { id: qrsig, methodId: "qqqr", status: "success", account: profile };
            }, function (error) {
              return {
                id: qrsig, methodId: "qqqr", status: "failed",
                message: String(error && error.message || error)
              };
            });
        }
        return waiting;
      }, function () { return waiting; });
    }
    case "submit": {
      var cookieStr = String(args.credential || "");
      if (!cookieStr) return { methodId: args.methodId, status: "failed", message: "Cookie 为空" };
      var parsed = {};
      cookieStr.split(";").forEach(function (part) {
        var at = part.indexOf("=");
        if (at <= 0) return;
        var name = part.slice(0, at).trim();
        var value = part.slice(at + 1).trim();
        if (!name) return;
        try {
          parsed[decodeURIComponent(name)] = decodeURIComponent(value);
        } catch (_) {
          parsed[name] = value;
        }
      });
      var uin = musicUin(parsed);
      var key = musicKey(parsed);
      if (!key) {
        return {
          methodId: args.methodId, status: "failed",
          message: "Cookie 中找不到 musickey/qm_keyst/qqmusic_key"
        };
      }
      if (!parsed.psrf_musickey_createtime) {
        parsed.psrf_musickey_createtime = String(Math.floor(Date.now() / 1000));
      }
      return call("credentials.put", { key: "cookies", value: JSON.stringify(parsed) })
        .then(function () { return call("credentials.delete", { key: "session" }); },
              function () { return call("credentials.delete", { key: "session" }); })
        .then(function () { return account(); }, function () { return null; })
        .then(function (profile) {
          return {
            methodId: args.methodId, status: "success",
            account: profile && profile.loggedIn ? profile
              : {
                  loggedIn: true, id: uin, displayName: "QQ " + uin,
                  avatarUrl: "", membershipTier: 0, level: 0, signature: ""
                }
          };
        });
    }
    case "logout":
      return call("credentials.delete", { key: "cookies" })
        .then(function () { return call("credentials.delete", { key: "session" }); },
              function () { return call("credentials.delete", { key: "session" }); })
        .then(function () { return true; }, function () { return true; });
    default:
      throw new Error("未知登录操作");
  }
}

// ---- 歌曲评论 --------------------------------------------------------------

var MAX_QQ_COMMENT_IMAGES = 9;
var MAX_QQ_NESTED_REPLIES = 20;

function httpsUrl(url) {
  var value = String(url || "").trim();
  if (!value) return "";
  if (value.indexOf("//") === 0) value = "https:" + value;
  else if (value.indexOf("http://") === 0) value = "https://" + value.slice(7);
  return value.indexOf("https://") === 0 ? value : "";
}

function httpsAvatar(url) {
  return httpsUrl(url);
}

function pushQqImage(out, seen, rawUrl) {
  if (out.length >= MAX_QQ_COMMENT_IMAGES) return;
  var url = httpsUrl(rawUrl);
  if (!url || seen[url]) return;
  seen[url] = true;
  out.push(url);
}

function qqImageUrlFromEntry(entry) {
  if (!entry) return "";
  if (typeof entry === "string") return entry;
  if (typeof entry === "object") {
    var direct = entry.OriginUrl || entry.originUrl || entry.PicUrl || entry.picUrl
      || entry.pic_url || entry.Url || entry.url || entry.MiddleUrl || entry.middleUrl
      || entry.SmallUrl || entry.smallUrl;
    if (typeof direct === "string" && direct.trim()) return direct;
  }
  return "";
}

function collectQqImages(out, seen, field) {
  if (!field || out.length >= MAX_QQ_COMMENT_IMAGES) return;
  if (Object.prototype.toString.call(field) === "[object Array]") {
    for (var i = 0; i < field.length && out.length < MAX_QQ_COMMENT_IMAGES; i++) {
      pushQqImage(out, seen, qqImageUrlFromEntry(field[i]));
    }
    return;
  }
  pushQqImage(out, seen, qqImageUrlFromEntry(field));
}

function normalizeQqCommentText(raw) {
  return String(raw || "").replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").trim();
}

function extractQqCommentImages(c) {
  if (!c || typeof c !== "object") return [];
  var out = [];
  var seen = {};
  collectQqImages(out, seen, c.PicList);
  collectQqImages(out, seen, c.ImgList);
  collectQqImages(out, seen, c.Images);
  collectQqImages(out, seen, c.Pic);
  collectQqImages(out, seen, c.PicUrl);
  collectQqImages(out, seen, c.pic_url);
  collectQqImages(out, seen, c.EmoPic);
  return out;
}

function mapQqComment(c, allowNestedReplies) {
  if (!c || typeof c !== "object") return null;
  var images = extractQqCommentImages(c);
  var text = normalizeQqCommentText(c.Content);
  if (!text && !images.length) return null;
  var rawPub = Number(c.PubTime || 0);
  var timeMs = rawPub > 0 ? (rawPub > 1e12 ? rawPub : rawPub * 1000) : 0;
  var replied = Object.prototype.toString.call(c.RepliedComments) === "[object Array]"
    && c.RepliedComments.length ? (c.RepliedComments[0] || {}) : null;
  var likes = Number(c.PraiseNum || 0);
  var nest = allowNestedReplies !== false;
  var rawSubs = nest && Object.prototype.toString.call(c.SubComments) === "[object Array]"
    ? c.SubComments : [];
  var replies = [];
  for (var i = 0; i < rawSubs.length && replies.length < MAX_QQ_NESTED_REPLIES; i++) {
    var mappedReply = mapQqComment(rawSubs[i], false);
    if (mappedReply) replies.push(mappedReply);
  }
  var rawReplyCount = Number(c.ReplyCnt || c.SubCommentCount || c.SubCommentNum || c.ReplyNum || 0);
  var replyCount = Math.max(0, isFinite(rawReplyCount) ? rawReplyCount : 0, replies.length);
  return {
    id: String((c.CmId || c.CommentId || c.SeqNo) || ""),
    author: String(c.Nick || ""),
    avatarUrl: httpsAvatar(c.Avatar),
    content: text || "[图片]",
    timeMs: timeMs,
    timeText: "",
    likeCount: likes > 0 ? likes : 0,
    liked: Number(c.IsPraised || 0) === 1,
    ipLocation: String(c.Location || ""),
    replyToAuthor: replied ? String(replied.Nick || "") : "",
    replyToContent: replied ? normalizeQqCommentText(replied.Content) : "",
    replyCount: replyCount,
    replies: replies,
    images: images
  };
}

function songComments(args) {
  var mid = String((args && args.id) || "");
  if (!mid) {
    return Promise.resolve({ items: [], nextCursor: "", totalCount: 0, supportsLatest: true });
  }
  var sort = args && args.sort === "latest" ? "latest" : "hot";
  var limit = Math.max(1, Math.min(100, Number((args && args.limit) || 20)));
  var cursorRaw = String((args && args.cursor) || "");
  var sep = cursorRaw.indexOf("|");
  var pageNum = sep >= 0 ? (parseInt(cursorRaw.slice(0, sep), 10) || 0) : (parseInt(cursorRaw, 10) || 0);
  var lastSeqNo = sep >= 0 ? cursorRaw.slice(sep + 1) : "";

  return songNumericId(mid).then(function (songId) {
    var param = {
      BizType: 1,
      BizId: String(songId),
      LastCommentSeqNo: lastSeqNo,
      PageSize: limit,
      PageNum: pageNum,
      PicEnable: 1
    };
    var method;
    if (sort === "latest") {
      method = "GetNewCommentList";
      param.HashTagID = "";
    } else {
      method = "GetHotCommentList";
      param.HotType = 1;
      param.WithAirborne = 0;
    }
    return musicu({
      req: {
        module: "music.globalComment.CommentRead",
        method: method,
        param: param
      }
    }).then(function (body) {
      var req = (body || {}).req || {};
      if (Number(req.code || 0) !== 0) {
        throw new Error("获取评论失败(" + req.code + ")");
      }
      var cl = ((req.data || {}).CommentList) || {};
      var raw = cl.Comments || [];
      var items = [];
      for (var i = 0; i < raw.length; i++) {
        var mapped = mapQqComment(raw[i], true);
        if (mapped) items.push(mapped);
      }
      var nextSeq = raw.length ? String((raw[raw.length - 1] || {}).SeqNo || "") : "";
      var hasMore = Number(cl.HasMore || 0) === 1 && raw.length > 0;
      var totalCount = (cl.Total !== undefined && cl.Total !== null) ? Number(cl.Total) : -1;
      return {
        items: items,
        nextCursor: hasMore ? (String(pageNum + 1) + "|" + nextSeq) : "",
        totalCount: totalCount,
        supportsLatest: true
      };
    });
  });
}

function songCommentReplies(args) {
  var mid = String((args && args.id) || "");
  var commentId = String((args && args.commentId) || "").trim();
  if (!mid || !commentId) {
    return Promise.resolve({ items: [], nextCursor: "", totalCount: 0, supportsLatest: false });
  }
  var limit = Math.max(1, Math.min(100, Number((args && args.limit) || 20)));
  var cursorRaw = String((args && args.cursor) || "");
  var parts = cursorRaw ? cursorRaw.split("|") : [];
  var pageNum = parseInt(parts[0] || "0", 10) || 0;
  var lastSeqNo = parts.length > 1 ? String(parts[1] || "") : "";
  var lastRankScore = parts.length > 2 ? String(parts[2] || "") : "";

  return songNumericId(mid).then(function (songId) {
    return musicu({
      req: {
        module: "music.globalComment.CommentRead",
        method: "GetReplyCommentList",
        param: {
          BizType: 1,
          BizId: String(songId),
          RootCmId: commentId,
          LastCommentSeqNo: lastSeqNo,
          PageSize: limit,
          LastRankScore: lastRankScore,
          RankType: 1,
          PicEnable: 1,
          PageNum: pageNum
        }
      }
    }).then(function (body) {
      var req = (body || {}).req || {};
      if (Number(req.code || 0) !== 0) {
        throw new Error("获取评论回复失败(" + req.code + ")");
      }
      var data = req.data || {};
      var cl = data.CommentList || data;
      var raw = cl.Comments || data.SubComments || [];
      var items = [];
      for (var i = 0; i < raw.length; i++) {
        var mapped = mapQqComment(raw[i], false);
        if (mapped) items.push(mapped);
      }
      var lastItem = raw.length ? (raw[raw.length - 1] || {}) : {};
      var nextSeq = String(lastItem.SeqNo || "");
      var nextRankScore = (lastItem.RankScore !== undefined && lastItem.RankScore !== null)
        ? String(lastItem.RankScore) : "";
      var hasMore = Number(cl.HasMore || 0) === 1 && raw.length > 0;
      var totalCount = (cl.Total !== undefined && cl.Total !== null && Number(cl.Total) > 0)
        ? Number(cl.Total) : -1;
      return {
        items: items,
        nextCursor: hasMore ? (String(pageNum + 1) + "|" + nextSeq + "|" + nextRankScore) : "",
        totalCount: totalCount,
        supportsLatest: false
      };
    });
  });
}

function commentAuthRejected(body) {
  var req = (body || {}).req || {};
  var data = req.data || {};
  return Number(req.code || 0) === 1000 || Number(data.code || 0) === 1000;
}

// Try the Android write profile first, then desktop, then the web profile;
// stop at the first one the server does not answer with the auth code 1000.
function musicuWrite(entries) {
  var profiles = [WRITE_COMM, DESKTOP_COMM, null];
  var tried = [];
  function attempt(i) {
    return musicu(entries, profiles[i]).then(function (body) {
      tried.push(profiles[i] === null ? "web" : String(profiles[i]));
      if (commentAuthRejected(body) && i + 1 < profiles.length) return attempt(i + 1);
      if (body && typeof body === "object") body.__tried = tried.join(">");
      return body;
    });
  }
  return attempt(0);
}

function commentAuthError(body, hasKey) {
  if (!hasKey) return new Error("请先登录 QQ 音乐");
  var req = (body || {}).req || {};
  return new Error("QQ 音乐拒绝了评论操作(code=" + (req.code || (req.data || {}).code) +
    ", " + ((body || {}).__tried || "") + ")，请到设置重新登录 QQ 音乐后重试");
}

function songCommentPost(args) {
  var mid = String((args && args.id) || "");
  var content = String((args && args.content) || "").trim();
  var replyToCommentId = String((args && args.replyToCommentId) || "").trim();
  if (!mid || !content) {
    return Promise.reject(new Error("评论内容不能为空"));
  }
  return songNumericId(mid).then(function (songId) {
    var param = {
      Content: content,
      BizType: 1,
      BizId: String(songId),
      BizSubType: 2
    };
    if (replyToCommentId) {
      param.RepliedCmId = replyToCommentId;
    }
    return musicuWrite({
      req: {
        module: "music.globalComment.CommentWriteServer",
        method: "AddComment",
        param: param
      }
    }).then(function (body) {
      var req = (body || {}).req || {};
      var data = req.data || {};
      var code = Number(req.code || 0);
      var dataCode = Number(data.code || 0);
      if (code === 1000 || dataCode === 1000) {
        return loadCookies().then(function (cookies) {
          throw commentAuthError(body, !!musicKey(cookies));
        });
      }
      if (code === 10009 || dataCode === 10009) {
        throw new Error("发表评论触发安全验证，请稍后再试");
      }
      if (code !== 0 || dataCode !== 0) {
        throw new Error("发表评论失败(" + (code !== 0 ? code : dataCode) + ")");
      }
      return { success: true };
    });
  });
}

function songCommentLike(args) {
  var commentId = String((args && args.commentId) || "").trim();
  var liked = !(args && args.liked === false);
  if (!commentId) {
    return Promise.reject(new Error("评论参数无效"));
  }
  return musicuWrite({
    req: {
      module: "music.globalComment.CommentWrite",
      method: "PraiseComment",
      param: {
        "new_": liked ? 1 : 0,
        CmId: commentId,
        Type: 1,
        IMEI: "",
        Ext: ""
      }
    }
  }).then(function (body) {
    var req = (body || {}).req || {};
    var data = req.data || {};
    var code = Number(req.code || 0);
    var dataCode = Number(data.code || 0);
    if (code === 1000 || dataCode === 1000) {
      return loadCookies().then(function (cookies) {
        throw commentAuthError(body, !!musicKey(cookies));
      });
    }
    if (code !== 0 || dataCode !== 0) {
      throw new Error("点赞失败(" + (code !== 0 ? code : dataCode) + ")");
    }
    return true;
  });
}

// ---- 导出 ------------------------------------------------------------------

module.exports = {
  handlers: {
    searchSongs: searchSongs,
    searchAlbums: searchAlbums,
    searchArtists: searchArtists,
    searchPlaylists: searchPlaylists,
    songDetails: songDetails,
    playlistDetails: playlistDetails,
    albumDetails: albumDetails,
    artistDetails: artistDetails,
    artistSongs: artistSongs,
    home: home,
    recent: recent,
    userPlaylists: userPlaylists,
    resolveStream: resolveStream,
    lyrics: lyrics,
    songComments: songComments,
    songCommentReplies: songCommentReplies,
    songCommentPost: songCommentPost,
    songCommentLike: songCommentLike,
    account: account,
    login: login,
    like: like,
    playlistMutation: playlistMutation,
    playlistReorder: playlistReorder,
    playlistCover: playlistCover,
    scrobble: scrobble,
    heartRecommendation: heartRecommendation,
    share: share
  }
};
