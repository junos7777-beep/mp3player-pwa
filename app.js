/* ═══════════════════════════════════════════════════════════════════════════
   MP3Player PWA — app.js
   Swift Playgrounds v28 (ContentView.swift) 기능을 웹으로 이식한 독립형 뮤직 플레이어.

   · 로컬 MP3(.m4a/.wav 등): IndexedDB에 원본 바이너리 저장 + <audio> 재생
   · YouTube: 공식 IFrame Player API(https://www.youtube.com/iframe_api)로 소리만 재생
   · 저장 키(v28 동일): SavedTracks_v1, SavedPlaylists_v1, ActiveQueueIDs_v1,
     RecentTrackIDs_v1, CurrentTrackID_v1, PlaybackRate_v1, FolderProgress_v1, TrackABRegions_v1
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ───────────────────────── 1. 상수 ───────────────────────── */
  const APP_VERSION = '1.0.24';

  const KEYS = {
    tracks: 'SavedTracks_v1',
    playlists: 'SavedPlaylists_v1',
    queue: 'ActiveQueueIDs_v1',
    recent: 'RecentTrackIDs_v1',
    current: 'CurrentTrackID_v1',
    rate: 'PlaybackRate_v1',
    progress: 'FolderProgress_v1',
    ab: 'TrackABRegions_v1',
    // PWA 확장 키
    theme: 'Theme_v1',
    bannerDismissed: 'InstallBannerDismissed_v1',
    lastUpdated: 'LastUpdated_v1',
    listSummary: 'ListSummary_v1',
    // v1.0.7 확장 키
    windowSize: 'WindowSize_v1',
    session: 'PlaybackSession_v1'
  };
  const ALL_STORAGE_KEYS = Object.values(KEYS);

  const DB_NAME = 'mp3player-pwa-db';
  const DB_VERSION = 1;
  const STORE = 'blobs';

  const RATE_MIN = 0.5;
  const RATE_MAX = 2.0;
  const SEEK_STEP = 15;
  const NP_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const QUICK_RATES = [0.75, 1, 1.25, 1.5, 2];
  const DEFAULT_FOLDER = '기본 폴더';
  const YT_FOLDER = 'YouTube';
  const TAB_LABELS = { home: '홈', playlists: '플레이리스트', library: '보관함', search: '검색' };
  const AUDIO_EXT_RE = /\.(mp3|m4a|m4a|wav|aac|flac|ogg|oga|opus|caf|aiff?)$/i;

  const REPEAT_ORDER = { off: 'all', all: 'one', one: 'off' };
  const REPEAT_LABEL = { off: '반복 끔', all: '전체 반복', one: '한 곡 반복' };

  /* ───────────────────────── 2. 유틸 ───────────────────────── */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
  function icon(name, cls) {
    return `<svg class="icon${cls ? ' ' + cls : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }
  function uuid() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (e) { /* fallthrough */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function fmt(seconds) {
    const v = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${Math.floor(v / 60)}:${pad2(v % 60)}`;
  }
  function fmtRate(r) {
    const n = Math.round((Number(r) || 1) * 100) / 100;
    return `${n}x`;
  }
  function relLabel(iso) {
    const d = new Date(iso);
    const t = d.getTime();
    if (!Number.isFinite(t)) return '방금 업데이트됨';
    const mins = Math.max(1, Math.floor((Date.now() - t) / 60000));
    if (mins < 60) return `${mins}분 전 업데이트됨`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}시간 전 업데이트됨`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}일 전 업데이트됨`;
    return `${d.getMonth() + 1}월 ${d.getDate()}일 업데이트됨`;
  }
  function relShortLabel(iso) {
    const d = new Date(iso);
    const t = d.getTime();
    if (!Number.isFinite(t)) return '';
    const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (sec < 60) return '방금 전';
    const mins = Math.floor(sec / 60);
    if (mins < 60) return `${mins}분 전`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}일 전`;
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  function arraysEqual(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function formatBytes(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = Math.floor(Math.log(num) / Math.log(1024));
    i = Math.min(i, units.length - 1);
    const v = num / Math.pow(1024, i);
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  }
  function isStandalone() {
    try {
      if (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches)) return true;
      if (window.navigator.standalone === true) return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function platformInfo() {
    const ua = navigator.userAgent || '';
    const iPadOS = /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1;
    const ios = /iPhone|iPad|iPod/.test(ua) || iPadOS;
    const android = /Android/.test(ua);
    return { ios, android, iPadOS };
  }
  function titleFromFileName(name) {
    let s = String(name || '').replace(/\.[^.]+$/, '');
    s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/^\d{1,3}[\s.\-)\]]+/, '').trim(); // 앞의 트랙 번호(예: "01 - ") 제거
    return s || '제목 없음';
  }
  function debounce(fn, ms) {
    let t = null;
    return function () { const args = arguments; clearTimeout(t); t = setTimeout(() => fn.apply(null, args), ms); };
  }

  /* localStorage 래퍼 (사파리 사생활 보호 모드에서도 죽지 않게) */
  function lsGet(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function lsSet(key, value) { try { window.localStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function lsRemove(key) { try { window.localStorage.removeItem(key); } catch (e) { /* ignore */ } }
  function lsGetJSON(key, fallback) {
    const raw = lsGet(key);
    if (raw == null) return fallback;
    try { const v = JSON.parse(raw); return v == null ? fallback : v; } catch (e) { return fallback; }
  }
  function lsSetJSON(key, value) { return lsSet(key, JSON.stringify(value)); }

  /* ── v1.0.7: 이전 창 크기 기억 (데스크톱 브라우저/팝업에서 동작, iPadOS 단독 앱은 OS가 창 크기를 제어) ── */
  const WINDOW_SIZE_LIMITS = { minW: 320, maxW: 7680, minH: 240, maxH: 4320 };
  function parseWindowSize(raw) {
    let v = raw;
    if (typeof raw === 'string') { try { v = JSON.parse(raw); } catch (e) { return null; } }
    if (!v || typeof v !== 'object') return null;
    const w = Math.round(Number(v.w));
    const h = Math.round(Number(v.h));
    if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
    if (w < WINDOW_SIZE_LIMITS.minW || w > WINDOW_SIZE_LIMITS.maxW) return null;
    if (h < WINDOW_SIZE_LIMITS.minH || h > WINDOW_SIZE_LIMITS.maxH) return null;
    return { w, h };
  }
  function saveWindowSize() {
    try {
      const size = parseWindowSize({ w: window.outerWidth, h: window.outerHeight });
      if (!size) return false;
      return lsSetJSON(KEYS.windowSize, size);
    } catch (e) { return false; }
  }
  const saveWindowSizeDebounced = debounce(saveWindowSize, 300);
  function restoreWindowSize() {
    try {
      const size = parseWindowSize(lsGet(KEYS.windowSize));
      if (!size) return false;
      if (window.outerWidth === size.w && window.outerHeight === size.h) return true;
      window.resizeTo(size.w, size.h);
      return true;
    } catch (e) { return false; }
  }

  /* ───────────────────────── 3. IndexedDB ───────────────────────── */
  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB를 사용할 수 없어요.')); return; }
      let req;
      try { req = window.indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB 열기 실패'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    }).catch((err) => { dbPromise = null; throw err; });
    return dbPromise;
  }
  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB 오류'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB 중단'));
    });
  }
  async function idbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbPut(key, value) {
    const db = await openDB();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    return txDone(tx);
  }
  /* v1.0.3: IndexedDB 저장이 아직 끝나지 않은 트랙 → 저장 완료를 기다리는 Promise.
   * 방금 추가된 곡을 저장 전에 재생/선택하려 하면 이 Promise를 await한 뒤 다시 조회합니다. */
  const pendingTrackPuts = new Map();
  function registerPendingTrackPut(trackID) {
    let resolveFn;
    const promise = new Promise((resolve) => { resolveFn = resolve; });
    pendingTrackPuts.set(trackID, promise);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (pendingTrackPuts.get(trackID) === promise) pendingTrackPuts.delete(trackID);
      resolveFn();
    };
  }
  async function idbDelete(key) {
    const db = await openDB();
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    return txDone(tx);
  }
  async function idbKeys() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }
  function idbDeleteDatabase() {
    return new Promise((resolve) => {
      try {
        const req = window.indexedDB.deleteDatabase(DB_NAME);
        req.onsuccess = () => resolve(true);
        req.onerror = () => resolve(false);
        req.onblocked = () => resolve(false);
      } catch (e) { resolve(false); }
    });
  }

  /* ───────────────────────── 4. 상태 ───────────────────────── */
  const state = {
    tracks: [],
    playlists: [],
    activeQueueIDs: [],
    currentTrackID: null,
    recentTrackIDs: [],
    folderProgress: {},
    abRegions: {},
    playbackRate: 1.0,

    isPlaying: false,
    isShuffle: false,
    repeatMode: 'all', // v28 기본값: 전체 반복
    currentTime: 0,
    duration: 0,
    abStart: null,
    abEnd: null,
    abLoopEnabled: false,

    searchText: '',
    lastUpdated: new Date().toISOString(),
    tab: 'library',
    selectedPlaylistID: null,
    themePref: 'system',
    recentLimit: 30,

    // 재생 엔진 내부
    ytActive: false,
    ytWantedPlaying: false,
    ytResumeTime: 0,
    ytPlayerPresent: false,
    ytVideoOn: false,
    audioReady: false,
    currentObjectURL: null,
    lastProgressSave: 0,
    dragging: false,
    pendingPickerTarget: null,
    assignTrackID: null,
    ytTargetPlaylistID: null,
    actionContext: null,
    // 순번 이동 컨트롤이 열린 곡: { key: 'library' | 'pl:<playlistID>', trackID }
    reorder: null
  };

  const artworkURLs = new Map(); // trackID(local) -> objectURL
  const audioEl = $('#audioEl');

  /* ───────────────────────── 5. 데이터 접근 헬퍼 ───────────────────────── */
  let idCache = { arr: null, len: -1, map: null };
  function trackByID(id) {
    const a = state.tracks;
    if (idCache.arr !== a || idCache.len !== a.length) idCache = { arr: a, len: a.length, map: new Map(a.map((t) => [t.id, t])) };
    return idCache.map.get(id) || null;
  }
  /* 아직 저장 중인 파일: 저장을 기다리지 않고 바로 재생 */
  const pendingFiles = new Map();
  function currentTrack() { return state.currentTrackID ? trackByID(state.currentTrackID) : null; }
  function playlistByID(id) { return state.playlists.find((p) => p.id === id) || null; }
  function defaultPlaylist(name) {
    return { id: uuid(), name, trackIDs: [], updatedAt: new Date().toISOString() };
  }
  function progressKey(track) {
    return track.kind === 'yt' ? `${YT_FOLDER}/${track.videoID}` : track.folder;
  }
  function abKey(track) {
    return track.kind === 'yt' ? `${track.folder}/${track.videoID}` : `${track.folder}/${track.fileName}`;
  }
  function trackArtURL(track) {
    if (!track) return null;
    if (track.kind === 'yt') return `https://i.ytimg.com/vi/${encodeURIComponent(track.videoID)}/hqdefault.jpg`;
    return artworkURLs.get(track.id) || null;
  }
  function filteredTracks() {
    const q = state.searchText.trim().toLowerCase();
    if (!q) return state.tracks;
    return state.tracks.filter((t) =>
      (t.title || '').toLowerCase().includes(q) ||
      (t.artist || '').toLowerCase().includes(q) ||
      (t.folder || '').toLowerCase().includes(q)
    );
  }
  function visibleQueueIDs() {
    if (state.tab === 'search') return filteredTracks().map((t) => t.id);
    return state.tracks.map((t) => t.id);
  }
  function allQueueIDs() { return state.tracks.map((t) => t.id); }

  /* ───────────────────────── 6. 저장 ───────────────────────── */
  function normalizeSavedTrack(item) {
    if (!item || typeof item !== 'object' || !item.id) return null;
    const base = {
      id: String(item.id),
      folder: item.folder || DEFAULT_FOLDER,
      title: item.title || '제목 없음',
      artist: item.artist || 'MP3',
      duration: Number(item.duration) || 0,
      addedAt: item.addedAt || new Date().toISOString()
    };
    if (item.youtubeVideoID) {
      return Object.assign(base, {
        kind: 'yt',
        videoID: String(item.youtubeVideoID),
        folder: item.folder || YT_FOLDER,
        artist: item.artist || 'YouTube Audio',
        title: item.title || `YouTube (${item.youtubeVideoID})`,
        hasArtwork: false
      });
    }
    if (item.relativePath) {
      return Object.assign(base, {
        kind: 'local',
        fileName: String(item.relativePath),
        hasArtwork: !!item.artworkFile,
        size: typeof item.size === 'number' ? item.size : null
      });
    }
    return null;
  }

  function saveTracks() {
    const encoded = state.tracks.map((t) => ({
      id: t.id,
      relativePath: t.kind === 'local' ? t.fileName : '',
      folder: t.folder,
      title: t.title,
      artist: t.artist,
      duration: t.duration,
      artworkFile: t.kind === 'local' && t.hasArtwork ? `${t.id}.jpg` : null,
      youtubeVideoID: t.kind === 'yt' ? t.videoID : null,
      addedAt: t.addedAt,
      size: t.kind === 'local' ? (t.size == null ? null : t.size) : null
    }));
    lsSetJSON(KEYS.tracks, encoded);
  }
  function savePlaylists() { lsSetJSON(KEYS.playlists, state.playlists); }
  function saveProgress() { lsSetJSON(KEYS.progress, state.folderProgress); }
  function saveABRegions() { lsSetJSON(KEYS.ab, state.abRegions); }
  function saveRate() { lsSet(KEYS.rate, String(state.playbackRate)); }
  function saveLastUpdated() { state.lastUpdated = new Date().toISOString(); lsSet(KEYS.lastUpdated, state.lastUpdated); }
  function saveSessionState() {
    lsSetJSON(KEYS.queue, state.activeQueueIDs);
    lsSetJSON(KEYS.recent, state.recentTrackIDs);
    if (state.currentTrackID) lsSet(KEYS.current, state.currentTrackID);
    else lsRemove(KEYS.current);
    // v1.0.7: 다시 열었을 때 실제로 재생 중이 아닌데 '재생 중'으로 거짓 표시되지 않도록
    // 실제 오디오/YouTube 상태를 기준으로만 isPlaying을 기록합니다.
    const actual = getActualPlaybackState();
    lsSetJSON(KEYS.session, {
      trackID: state.currentTrackID || null,
      isPlaying: !!(state.currentTrackID && actual.playing),
      currentTime: Math.max(0, Number(actual.currentTime) || 0),
      duration: Math.max(0, Number(actual.duration) || 0),
      playbackRate: state.playbackRate,
      savedAt: Date.now()
    });
  }
  /* v1.0.7: 저장된 재생 세션을 읽되, 새 컨텍스트에서는 실제 재생이 없으므로 isPlaying은 항상 false로 시작합니다. */
  function loadSessionSnapshot() {
    const snap = lsGetJSON(KEYS.session, null);
    if (!snap || typeof snap !== 'object') return null;
    const rate = Number(snap.playbackRate);
    return {
      trackID: snap.trackID ? String(snap.trackID) : null,
      isPlaying: false,
      savedIsPlaying: !!snap.isPlaying,
      currentTime: Math.max(0, Number(snap.currentTime) || 0),
      duration: Math.max(0, Number(snap.duration) || 0),
      playbackRate: (Number.isFinite(rate) && rate >= RATE_MIN && rate <= RATE_MAX) ? Math.round(rate * 20) / 20 : null,
      savedAt: Number(snap.savedAt) || 0
    };
  }

  /* 목록 맨 밑 요약(직전 추가 건수 + 총 곡수) — 보관함과 플레이리스트별로 마지막 추가 결과를 기억 */
  const listSummary = { library: { added: 0, at: null }, playlists: {} };

  function normalizeSummaryEntry(e) {
    if (!e || typeof e !== 'object') return { added: 0, at: null };
    return {
      added: Math.max(0, Math.floor(Number(e.added) || 0)),
      at: (typeof e.at === 'string' && e.at) ? e.at : null
    };
  }
  function loadListSummary() {
    listSummary.library = { added: 0, at: null };
    listSummary.playlists = {};
    const raw = lsGetJSON(KEYS.listSummary, null);
    if (!raw || typeof raw !== 'object') return;
    listSummary.library = normalizeSummaryEntry(raw.library);
    if (raw.playlists && typeof raw.playlists === 'object') {
      for (const id of Object.keys(raw.playlists)) {
        listSummary.playlists[id] = normalizeSummaryEntry(raw.playlists[id]);
      }
    }
  }
  function saveListSummary() { lsSetJSON(KEYS.listSummary, listSummary); }
  /* 직전 추가 1회분의 건수를 기록(누적하지 않고 마지막 추가 결과로 대체) */
  function recordListAdd(kind, addedCount, playlistID) {
    const n = Math.floor(Number(addedCount) || 0);
    if (n <= 0) return;
    const at = new Date().toISOString();
    if (kind === 'playlist') {
      if (!playlistID) return;
      listSummary.playlists[playlistID] = { added: n, at };
    } else {
      listSummary.library = { added: n, at };
    }
    saveListSummary();
  }

  function loadAllState() {
    return (async () => {
      loadListSummary();
      // 플레이리스트
      const plRaw = lsGetJSON(KEYS.playlists, null);
      if (Array.isArray(plRaw)) {
        state.playlists = plRaw
          .filter((p) => p && p.id && typeof p.name === 'string')
          .map((p) => ({
            id: String(p.id),
            name: p.name || '이름 없는 목록',
            trackIDs: Array.isArray(p.trackIDs) ? p.trackIDs.map(String) : [],
            updatedAt: p.updatedAt || new Date().toISOString()
          }));
      }
      if (!Array.isArray(plRaw)) { state.playlists = [defaultPlaylist('발라드')]; savePlaylists(); }

      // 트랙 (IndexedDB에 원본이 없는 로컬 항목은 제외)
      let keys = new Set();
      try { keys = new Set(await idbKeys()); } catch (e) { keys = new Set(); }
      const trRaw = lsGetJSON(KEYS.tracks, []);
      const tracks = [];
      if (Array.isArray(trRaw)) {
        for (const item of trRaw) {
          const t = normalizeSavedTrack(item);
          if (!t) continue;
          if (t.kind === 'local' && keys.size && !keys.has(t.id)) continue;
          tracks.push(t);
        }
      }
      state.tracks = tracks;
      const valid = new Set(tracks.map((t) => t.id));

      const q = lsGetJSON(KEYS.queue, []);
      state.activeQueueIDs = Array.isArray(q) ? q.map(String).filter((id) => valid.has(id)) : [];
      if (!state.activeQueueIDs.length) state.activeQueueIDs = tracks.map((t) => t.id);

      const rec = lsGetJSON(KEYS.recent, []);
      state.recentTrackIDs = Array.isArray(rec) ? rec.map(String).filter((id) => valid.has(id)) : [];

      const prog = lsGetJSON(KEYS.progress, {});
      state.folderProgress = (prog && typeof prog === 'object' && !Array.isArray(prog)) ? prog : {};

      const ab = lsGetJSON(KEYS.ab, {});
      state.abRegions = (ab && typeof ab === 'object' && !Array.isArray(ab)) ? ab : {};

      const rate = parseFloat(lsGet(KEYS.rate));
      state.playbackRate = (rate >= RATE_MIN && rate <= RATE_MAX) ? Math.round(rate * 20) / 20 : 1.0;

      const pref = lsGet(KEYS.theme);
      state.themePref = (pref === 'dark' || pref === 'light' || pref === 'system') ? pref : 'system';

      state.lastUpdated = lsGet(KEYS.lastUpdated) || new Date().toISOString();

      // 플레이리스트에서 사라진 곡 ID 정리
      let changed = false;
      for (const pl of state.playlists) {
        const filtered = pl.trackIDs.filter((id) => valid.has(id));
        if (filtered.length !== pl.trackIDs.length) { pl.trackIDs = filtered; changed = true; }
      }
      if (changed) savePlaylists();

      // 현재 곡 복원
      const cur = lsGet(KEYS.current);
      if (cur && valid.has(cur)) state.currentTrackID = cur;
      else if (state.recentTrackIDs[0] || state.activeQueueIDs[0]) state.currentTrackID = state.recentTrackIDs[0] || state.activeQueueIDs[0];

      const ct = currentTrack();
      if (ct) {
        state.duration = ct.duration || 0;
        loadABRegion(ct);
        const entry = state.folderProgress[progressKey(ct)];
        if (entry && entry.duration > 0 && (!entry.trackID || entry.trackID === ct.id)) {
          state.currentTime = Math.min(entry.time || 0, ct.duration || entry.time || 0);
        }
      }
      // v1.0.7: 저장된 세션 스냅샷은 위치만 참고하고, 새 창에서는 절대 isPlaying=true로 시작하지 않습니다.
      // (다른 창/탭에서 실제 재생 중이면 동기화 계층이 SYNC_REQUEST로 확인해 그때만 true로 미러링합니다.)
      const snap = loadSessionSnapshot();
      state.isPlaying = false;
      if (snap) {
        if (snap.playbackRate != null) state.playbackRate = snap.playbackRate;
        if (snap.trackID && snap.trackID === state.currentTrackID && !(state.currentTime > 0) && snap.currentTime > 0) {
          state.currentTime = state.duration > 0 ? Math.min(snap.currentTime, state.duration) : snap.currentTime;
        }
      }
    })();
  }

  async function loadAllArtworkURLs() {
    const locals = state.tracks.filter((t) => t.kind === 'local' && t.hasArtwork && !artworkURLs.has(t.id));
    await Promise.all(locals.map(async (t) => {
      try {
        const rec = await idbGet(t.id);
        if (rec && rec.artwork) artworkURLs.set(t.id, URL.createObjectURL(rec.artwork));
        else t.hasArtwork = false;
      } catch (e) { /* ignore */ }
    }));
  }

  /* ───────────────────────── 7. ID3v2 태그 파서 (제목/아티스트/앨범아트) ───────────────────────── */
  function readU32(bytes, pos) {
    return ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
  }
  function readU32Syncsafe(bytes, pos) {
    return ((bytes[pos] & 0x7f) << 21) | ((bytes[pos + 1] & 0x7f) << 14) | ((bytes[pos + 2] & 0x7f) << 7) | (bytes[pos + 3] & 0x7f);
  }
  function asciiBytes(bytes, pos, len) {
    let s = '';
    for (let i = 0; i < len && pos + i < bytes.length; i++) s += String.fromCharCode(bytes[pos + i]);
    return s;
  }
  function decodeWith(encoding, bytes) {
    try {
      if (typeof TextDecoder !== 'undefined') return new TextDecoder(encoding).decode(bytes);
    } catch (e) { /* 아래 폴백 사용 */ }
    try {
      // TextDecoder가 없는 환경용 최소 폴백
      if (encoding === 'utf-8' || encoding === 'utf8') {
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        try { return decodeURIComponent(escape(binary)); } catch (e2) { return binary; }
      }
      if (encoding === 'utf-16le' || encoding === 'utf-16be') {
        let s = '';
        const le = encoding === 'utf-16le';
        for (let i = 0; i + 1 < bytes.length; i += 2) {
          const code = le ? (bytes[i] | (bytes[i + 1] << 8)) : ((bytes[i] << 8) | bytes[i + 1]);
          if (code !== 0) s += String.fromCharCode(code);
        }
        return s;
      }
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    } catch (e3) { return ''; }
  }

  /* Blob/File을 ArrayBuffer로 읽기 (구형 사파리 호환 FileReader 폴백) */
  async function readHeadBuffer(file) {
    const h = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    const hasTag = h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33;
    const tagSize = hasTag ? 10 + ((h[6] & 127) << 21 | (h[7] & 127) << 14 | (h[8] & 127) << 7 | (h[9] & 127)) : 10;
    const slice = file.slice(0, Math.min(file.size, tagSize, 3 * 1024 * 1024));
    if (slice && typeof slice.arrayBuffer === 'function') return slice.arrayBuffer();
    return new Promise((resolve, reject) => {
      try {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('read failed'));
        reader.readAsArrayBuffer(slice);
      } catch (e) { reject(e); }
    });
  }
  function decodeID3Text(frame) {
    if (!frame || frame.length < 1) return '';
    const enc = frame[0];
    let data = frame.subarray(1);
    let text = '';
    if (enc === 0) text = decodeWith('iso-8859-1', data);
    else if (enc === 3) text = decodeWith('utf-8', data);
    else if (enc === 1) {
      if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) text = decodeWith('utf-16le', data.subarray(2));
      else if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) text = decodeWith('utf-16be', data.subarray(2));
      else text = decodeWith('utf-16le', data);
    } else if (enc === 2) text = decodeWith('utf-16be', data);
    return String(text || '').replace(/\u0000+$/g, '').replace(/\u0000/g, ' ').trim();
  }
  function decodeAPIC(frame, isV22) {
    try {
      if (!frame || frame.length < 8) return null;
      const enc = frame[0];
      let pos = 1;
      let mime = 'image/jpeg';
      if (isV22) {
        const fmt = asciiBytes(frame, pos, 3).toUpperCase();
        pos += 3;
        mime = fmt === 'PNG' ? 'image/png' : (fmt === 'JPG' ? 'image/jpeg' : 'image/' + fmt.toLowerCase());
      } else {
        let end = pos;
        while (end < frame.length && frame[end] !== 0) end++;
        mime = decodeWith('iso-8859-1', frame.subarray(pos, end)) || 'image/jpeg';
        pos = end + 1;
      }
      if (pos >= frame.length) return null;
      pos += 1; // picture type
      // description (인코딩별 종료 문자)
      if (enc === 1 || enc === 2) {
        while (pos + 1 < frame.length && !(frame[pos] === 0 && frame[pos + 1] === 0)) pos += 2;
        pos += 2;
      } else {
        while (pos < frame.length && frame[pos] !== 0) pos++;
        pos += 1;
      }
      if (pos >= frame.length) return null;
      let imageBytes = frame.subarray(pos);
      // 앞쪽의 0 패딩 제거
      let start = 0;
      while (start < imageBytes.length && imageBytes[start] === 0) start++;
      imageBytes = imageBytes.subarray(start);
      if (imageBytes.length < 100) return null;
      if (!/^image\//.test(mime)) mime = 'image/jpeg';
      return new Blob([imageBytes], { type: mime });
    } catch (e) { return null; }
  }
  function parseID3(buffer) {
    try {
      const bytes = new Uint8Array(buffer);
      if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;
      const ver = bytes[3];
      if (ver !== 2 && ver !== 3 && ver !== 4) return null;
      const flags = bytes[5];
      const size = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f);
      let pos = 10;
      const end = Math.min(bytes.length, 10 + size);
      if (flags & 0x40) { // 확장 헤더
        if (ver === 4) pos += readU32Syncsafe(bytes, pos);
        else pos += readU32(bytes, pos) + 4;
      }
      const out = { title: null, artist: null, album: null, picture: null };
      const headerLen = ver === 2 ? 6 : 10;
      let guard = 0;
      while (pos + headerLen <= end && guard++ < 512) {
        let id; let frameSize;
        if (ver === 2) {
          id = asciiBytes(bytes, pos, 3);
          frameSize = (bytes[pos + 3] << 16) | (bytes[pos + 4] << 8) | bytes[pos + 5];
          pos += 6;
        } else {
          id = asciiBytes(bytes, pos, 4);
          if (!id || id.charCodeAt(0) === 0) break;
          frameSize = ver === 4 ? readU32Syncsafe(bytes, pos + 4) : readU32(bytes, pos + 4);
          pos += 10;
        }
        if (frameSize <= 0 || frameSize > end - pos || pos + frameSize > end) break;
        const frame = bytes.subarray(pos, pos + frameSize);
        pos += frameSize;
        if (!/^[A-Z0-9]{3,4}$/.test(id)) continue;
        if (id === 'TIT2' || id === 'TT2') { if (!out.title) out.title = decodeID3Text(frame); }
        else if (id === 'TPE1' || id === 'TP1') { if (!out.artist) out.artist = decodeID3Text(frame); }
        else if (id === 'TALB' || id === 'TAL') { if (!out.album) out.album = decodeID3Text(frame); }
        else if ((id === 'APIC' || id === 'PIC') && !out.picture) { out.picture = decodeAPIC(frame, id === 'PIC'); }
      }
      return out;
    } catch (e) { return null; }
  }

  function probeDuration(url) {
    return new Promise((resolve) => {
      let done = false;
      const audio = new Audio();
      audio.preload = 'metadata';
      const finish = (v) => {
        if (done) return; done = true;
        clearTimeout(timer);
        try { audio.removeAttribute('src'); audio.load(); } catch (e) { /* ignore */ }
        resolve(v);
      };
      const timer = setTimeout(() => finish(0), 9000);
      audio.addEventListener('loadedmetadata', () => {
        const d = audio.duration;
        finish(Number.isFinite(d) && d > 0 ? d : 0);
      }, { once: true });
      audio.addEventListener('error', () => finish(0), { once: true });
      try { audio.src = url; } catch (e) { finish(0); }
    });
  }

  /* ───────────────────────── 8. 재생 엔진 (로컬) ───────────────────────── */
  let playRequestSeq = 0;
  let tickerId = null;
  let lastPosStateAt = 0;
  let pendingLocalStart = null;

  /* ── v1.0.7: 실제 오디오/YouTube 상태 읽기 & UI 재정합 ── */
  function localAudioActuallyPlaying() {
    if (state.ytActive) return false;
    try { return !!(audioEl && audioEl.src && state.audioReady && !audioEl.paused && !audioEl.ended); }
    catch (e) { return false; }
  }
  function getActualPlaybackState() {
    if (state.ytActive) {
      let ps = -1;
      let ct = state.currentTime || 0;
      let dur = state.duration || 0;
      const p = yt.player;
      if (p && yt.ready) {
        try { ps = Number(p.getPlayerState()); } catch (e) { ps = -1; }
        try { const v = Number(p.getCurrentTime()); if (Number.isFinite(v)) ct = v; } catch (e) { /* ignore */ }
        try { const d = Number(p.getDuration()); if (Number.isFinite(d) && d > 0) dur = d; } catch (e) { /* ignore */ }
      }
      const playing = ps === 1 || ps === 3;
      return { playing, currentTime: ct, duration: dur, playerState: ps, ended: ps === 0 };
    }
    let hasSrc = false;
    let playing = false;
    let ct = state.currentTime || 0;
    let dur = state.duration || 0;
    let ended = false;
    try {
      hasSrc = !!(audioEl && audioEl.src && state.audioReady);
      if (hasSrc) {
        playing = !audioEl.paused && !audioEl.ended;
        ended = !!audioEl.ended;
        const v = Number(audioEl.currentTime);
        if (Number.isFinite(v)) ct = v;
        if (Number.isFinite(audioEl.duration) && audioEl.duration > 0) dur = audioEl.duration;
      }
    } catch (e) { /* ignore */ }
    return { playing, currentTime: ct, duration: dur, hasSrc, ended };
  }
  /** 백그라운드 복귀·포커스·pageshow 시 실제 재생 중인 오디오/YouTube에 맞춰
   *  state.isPlaying·현재 위치·UI·MediaSession을 즉시 되맞춥니다. */
  function reconcileWithActualPlayback() {
    if (sync.applyingRemote || isFollower()) return false;
    const actual = getActualPlaybackState();
    const prevPlaying = state.isPlaying;
    const prevTime = state.currentTime;
    if (state.ytActive) {
      if (actual.playing) state.isPlaying = true;
      else if (actual.playerState === 2 || actual.playerState === 0 || actual.playerState === -1 || actual.playerState === 5) state.isPlaying = false;
      if (actual.duration > 0) state.duration = actual.duration;
      if (!state.dragging) state.currentTime = Math.max(0, actual.currentTime || 0);
      if (state.isPlaying) startTicker(); else stopTicker();
      if (actual.playing) syncYouTubeMeta();
    } else {
      state.isPlaying = !!(actual.playing && state.currentTrackID);
      if (actual.hasSrc) {
        if (actual.duration > 0) state.duration = actual.duration;
        if (!state.dragging) state.currentTime = clamp(actual.currentTime || 0, 0, state.duration || actual.currentTime || 0);
      }
      if (state.isPlaying) startTicker(); else stopTicker();
    }
    renderAll();
    updateMediaSession();
    return state.isPlaying !== prevPlaying || Math.abs(state.currentTime - prevTime) > 0.4;
  }

  function startTicker() {
    if (tickerId) return;
    tickerId = setInterval(tick, 250);
  }
  function stopTicker() {
    if (tickerId) { clearInterval(tickerId); tickerId = null; }
  }
  function currentActualTime() {
    if (state.ytActive) {
      const p = yt.player;
      if (p && yt.ready) { try { return Number(p.getCurrentTime()) || 0; } catch (e) { return state.currentTime; } }
      return state.currentTime;
    }
    if (audioEl.src && state.audioReady) return Number(audioEl.currentTime) || 0;
    return state.currentTime;
  }

  function tick() {
    checkSleep();
    if (isFollower()) { advanceMirrorTime(); return; }
    if (!state.isPlaying) { stopTicker(); return; }
    if (state.ytActive) {
      const p = yt.player;
      if (!p || !yt.ready) return;
      let ct = 0; let dur = 0;
      try { ct = Number(p.getCurrentTime()) || 0; dur = Number(p.getDuration()) || 0; } catch (e) { return; }
      // 버퍼링 상태로 멈춰 재생이 시작되지 않는 경우(자동재생 차단·임베드 거부 등) 안전하게 정지 상태로 되돌립니다.
      if (yt.state === 3 && ct < 0.5 && !yt.stallHandled && Date.now() - (yt.playRequestedAt || yt.loadedAt || 0) > 9000) {
        yt.stallHandled = true;
        const cur = currentTrack();
        if (cur) handleYtPlayFailure(cur, '유튜브가 재생을 시작하지 않아요. 네트워크를 확인하거나 YouTube에서 열어 주세요.');
        return;
      }
      if (!state.dragging) state.currentTime = ct;
      if (dur > 1 && Math.abs(dur - state.duration) > 0.05) {
        state.duration = dur;
        const t = currentTrack();
        if (t) t.duration = dur;
      }
      if (ct > 1) state.ytResumeTime = ct;
    } else {
      if (!audioEl.src) return;
      if (!state.dragging) state.currentTime = Number(audioEl.currentTime) || 0;
      const d = audioEl.duration;
      if (Number.isFinite(d) && d > 0 && Math.abs(d - state.duration) > 0.05) {
        state.duration = d;
        const t = currentTrack();
        if (t) t.duration = d;
      }
    }
    // A-B 구간 반복
    if (state.abLoopEnabled && state.abStart != null && state.abEnd != null && state.abEnd > state.abStart + 0.1 && state.currentTime >= state.abEnd) {
      seekTo(state.abStart);
      state.currentTime = state.abStart;
    }
    persistProgress(false);
    updateTimeUI();
    if (Date.now() - lastPosStateAt > 900) {
      lastPosStateAt = Date.now();
      updateMediaSessionPosition();
    }
  }

  function persistProgress(force) {
    if (superseded) return;
    const t = currentTrack();
    if (!t || !(state.duration > 0)) return;
    const now = Date.now();
    if (!force && now - state.lastProgressSave < 2000) return;
    state.lastProgressSave = now;
    const entry = {
      time: Math.max(0, state.currentTime),
      duration: state.duration,
      updatedAt: new Date().toISOString(),
      trackID: t.id
    };
    if (t.kind === 'yt') entry.videoID = t.videoID;
    state.folderProgress[progressKey(t)] = entry;
    saveProgress();
  }

  function getResumeTime(track) {
    const entry = state.folderProgress[progressKey(track)];
    if (!entry) return 0;
    if (entry.duration > 0 && entry.time >= entry.duration - 2) return 0; // 끝 부분은 처음부터
    if (track.kind === 'local' && entry.trackID && entry.trackID !== track.id) return 0; // 다른 곡에서 남은 폴더 진도는 이어붙이지 않음
    const d = track.duration || state.duration || 0;
    const t = Math.max(0, Number(entry.time) || 0);
    return d > 0 ? Math.min(t, Math.max(0, d - 1)) : t;
  }

  function applyAudioRate() {
    try {
      audioEl.playbackRate = state.playbackRate;
      audioEl.preservesPitch = true;
      audioEl.webkitPreservesPitch = true;
    } catch (e) { /* ignore */ }
  }

  function waitForAudioMeta(seq) {
    return new Promise((resolve) => {
      if (seq !== playRequestSeq) { resolve(false); return; }
      if (audioEl.readyState >= 1) { resolve(true); return; }
      let done = false;
      const finish = () => {
        if (done) return; done = true;
        audioEl.removeEventListener('loadedmetadata', finish);
        audioEl.removeEventListener('error', finish);
        clearTimeout(timer);
        resolve(seq === playRequestSeq);
      };
      const timer = setTimeout(finish, 1800);
      audioEl.addEventListener('loadedmetadata', finish);
      audioEl.addEventListener('error', finish);
    });
  }

  function pauseLocalAudio() {
    try { if (!audioEl.paused) audioEl.pause(); } catch (e) { /* ignore */ }
  }

  /**
   * 트랙 재생 (v28 PlayerVM.play 이식)
   * @param {string} trackID
   * @param {string[]} queue
   * @param {boolean} autoPlay
   */
  /* v1.0.8: 이전 창이 백그라운드에서 재생 중인데 응답이 없을 때, 마지막 기록 + 지난 시간으로 위치 계산 */
  let orphan = null;
  /* v1.0.9: 곡이 끝났으면 재생 목록을 따라 다음 곡까지 계산 (셔플은 예측 불가) */
  function orphanPosition(m) {
    let id = m.trackID;
    let dur = m.duration;
    let t = m.time + (Date.now() - m.at) / 1000 * m.rate;
    const q = state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs();
    for (let n = 0; n < 2000; n++) {
      if (!(dur > 0)) return { id, time: 0, duration: 0 };
      if (t < dur) return { id, time: t, duration: dur };
      t -= dur;
      if (m.repeatMode === 'one') continue;
      const order = playOrder(q);
      let i = order.indexOf(id) + 1;
      if (i === 0) return null;
      if (i >= order.length) { if (m.repeatMode !== 'all') return null; i = 0; }
      id = order[i];
      const next = trackByID(id);
      if (!next || next.kind === 'yt') return null;
      dur = next.duration || 0;
    }
    return null;
  }
  function endOrphanEstimate() { if (orphan) { clearInterval(orphan.timer); orphan = null; } }
  function syncFromMirror() {
    if (isFollower() || state.ytActive || (audioEl.src && !audioEl.paused)) return;
    let m = null;
    try { m = JSON.parse(lsGet(SYNC_LS_KEY)); } catch (e) { m = null; }
    if (!m || m.type !== 'STATE' || m.from === sync.ctxId || !m.isPlaying || m.ytActive) { endOrphanEstimate(); return; }
    if (m.at <= sync.lastLocalActionAt || Date.now() - m.at > 6 * 3600 * 1000) return;
    startOrphanEstimate(m);
  }
  function stopOrphanEstimate() {
    if (!orphan) return;
    clearInterval(orphan.timer);
    postSyncMessage({ id: uuid(), type: 'CMD', from: sync.ctxId, to: orphan.from, cmd: 'stop', at: Date.now() }, false);
    orphan = null;
  }
  function startOrphanEstimate(m) {
    if (!trackByID(m.trackID)) return;
    const base = { from: m.from, trackID: m.trackID, at: m.at, time: m.currentTime || 0, duration: m.duration || 0, rate: m.playbackRate || 1, repeatMode: m.repeatMode, shuffle: !!m.isShuffle };
    if (!orphanPosition(base)) return;
    endOrphanEstimate();
    orphan = base;
    state.audioReady = false; // ▶를 누르면 계산한 곡·위치를 새로 불러옴
    const step = () => {
      if (!orphan) return;
      let now = null;
      try { now = JSON.parse(lsGet(SYNC_LS_KEY)); } catch (e) { now = null; }
      if (now && now.at !== orphan.at) { endOrphanEstimate(); syncFromMirror(); return; }
      if (isFollower() || (audioEl.src && !audioEl.paused)) { endOrphanEstimate(); return; }
      const p = orphanPosition(orphan);
      if (!p) { endOrphanEstimate(); return; }
      const changed = state.currentTrackID !== p.id;
      state.currentTrackID = p.id;
      state.duration = p.duration;
      if (!state.dragging) state.currentTime = p.time;
      if (changed) renderAll(); else updateTimeUI();
    };
    orphan.timer = setInterval(step, 500);
    step();
    renderAll();
  }

  async function playTrack(trackID, queue, autoPlay) {
    interrupted = false;
    if (hidden().delete(trackID)) saveHidden();
    if (orphan) {
      const p = orphanPosition(orphan);
      // ▶(현재 곡)를 누른 경우에만 계산한 위치에서 이어 재생
      if (p && p.id === trackID && pendingLocalStart == null) pendingLocalStart = p.time;
      stopOrphanEstimate();
    }
    if (typeof autoPlay !== 'boolean') autoPlay = true;
    // v1.0.7: 다른 창/탭이 재생을 소유 중이면 그쪽을 멈추게 하고 이 창에서 직접 재생을 시작합니다.
    if (isFollower()) leaveFollowerForLocalPlayback();
    persistProgress(true);
    const track = trackByID(trackID);
    if (!track) return;
    const q = (queue && queue.length) ? queue.slice() : allQueueIDs();
    state.activeQueueIDs = q;
    const seq = ++playRequestSeq;

    if (track.kind === 'yt') {
      state.ytActive = true;
      state.isPlaying = false;
      stopTicker();
      pauseLocalAudio();
      state.currentTrackID = track.id;
      const startSec = pendingLocalStart != null ? pendingLocalStart : getResumeTime(track);
      pendingLocalStart = null;
      state.currentTime = startSec;
      state.duration = track.duration || 0;
      state.ytResumeTime = startSec;
      recordRecent(track.id);
      saveSessionState();
      loadABRegion(track);
      state.isPlaying = autoPlay;
      state.ytWantedPlaying = autoPlay;
      renderAll();
      updateMediaSession();
      loadYouTube(track.videoID, startSec, autoPlay);
      if (autoPlay) { startTicker(); scheduleYtStartGuard(track.id); }
      return;
    }

    // ── 로컬 트랙 ──
    if (state.ytActive) {
      state.ytActive = false;
      state.ytWantedPlaying = false;
      state.isPlaying = false;
      ytPause();
    }
    state.isPlaying = false;
    stopTicker();
    state.currentTrackID = track.id;
    state.currentTime = 0;
    state.duration = track.duration || 0;
    state.audioReady = false;
    loadABRegion(track);
    recordRecent(track.id);
    saveSessionState();
    renderAll();
    updateMediaSession();

    let rec = null;
    if (pendingFiles.has(track.id)) rec = { blob: pendingFiles.get(track.id) };
    else { try { rec = await idbGet(track.id); } catch (e) { rec = null; } }
    if (seq !== playRequestSeq) return;
    // v1.0.3: 방금 추가되어 아직 IndexedDB 저장 중인 곡이면 저장 완료를 기다린 뒤 다시 조회
    if (!rec || !rec.blob) {
      const pending = pendingTrackPuts.get(track.id);
      if (pending) {
        try { await pending; } catch (e) { /* ignore */ }
        if (seq !== playRequestSeq) return;
        if (!trackByID(track.id)) return;
        try { rec = await idbGet(track.id); } catch (e) { rec = null; }
        if (seq !== playRequestSeq) return;
      }
    }
    if (!rec || !rec.blob) {
      showToast('오디오 데이터를 찾을 수 없어요. 곡을 다시 추가해 주세요.');
      return;
    }
    if (state.currentObjectURL) {
      try { URL.revokeObjectURL(state.currentObjectURL); } catch (e) { /* ignore */ }
      state.currentObjectURL = null;
    }
    const url = URL.createObjectURL(rec.blob);
    state.currentObjectURL = url;
    try {
      audioEl.src = url;
      audioEl.load();
    } catch (e) { /* ignore */ }
    state.audioReady = true;
    await waitForAudioMeta(seq);
    if (seq !== playRequestSeq) return;

    const d = audioEl.duration;
    if (Number.isFinite(d) && d > 0) {
      state.duration = d;
      if (Math.abs((track.duration || 0) - d) > 0.5) { track.duration = d; saveTracks(); }
    }
    applyAudioRate();
    const resume = pendingLocalStart != null ? pendingLocalStart : getResumeTime(track);
    pendingLocalStart = null;
    const maxStart = Math.max(0, (state.duration || 0) - 0.5);
    const startPos = state.duration > 0 ? Math.min(resume, maxStart) : resume;
    try { audioEl.currentTime = startPos; } catch (e) { /* ignore */ }
    state.currentTime = startPos;

    if (autoPlay) {
      state.isPlaying = true;
      startTicker();
      renderAll();
      try {
        const p = audioEl.play();
        if (p && typeof p.catch === 'function') {
          p.catch((err) => {
            if (seq !== playRequestSeq) return;
            state.isPlaying = false;
            stopTicker();
            if (err && err.name === 'NotAllowedError') showToast('재생을 시작하려면 재생 버튼을 다시 눌러 주세요.');
            renderAll();
            updateMediaSession();
          });
        }
      } catch (e) { /* ignore */ }
    } else {
      state.isPlaying = false;
      renderAll();
    }
    updateMediaSession();
  }

  /* v1.0.24: 다른 소리에 끊기면 즉시 정지하고 ▶ 아이콘으로 바꿈. 직접 누르기 전에는 다시 틀지 않음 */
  let interrupted = false;
  function showStopped() {
    if (!state.isPlaying) return;
    state.isPlaying = false;
    if (!state.dragging) state.currentTime = Number(audioEl.currentTime) || state.currentTime;
    stopTicker();
    persistProgress(true);
    renderAll();
    updateMediaSession();
    broadcastSyncState(true);
  }
  function interruptStop() {
    interrupted = true;
    if (!audioEl.paused) audioEl.pause();
    showStopped();
  }
  function watchInterruption() {
    let lastPos = -1; let movedAt = 0; let pausedCount = 0;
    const check = () => {
      if (state.ytActive || isFollower() || !state.isPlaying) { lastPos = -1; pausedCount = 0; return; }
      if (audioEl.paused) {
        // 소리는 멈췄는데 화면만 재생 중인 상태 (이벤트를 놓친 경우)
        if (state.audioReady && ++pausedCount >= 4) { pausedCount = 0; showStopped(); }
        return;
      }
      pausedCount = 0;
      const pos = audioEl.currentTime;
      if (pos !== lastPos || audioEl.seeking || audioEl.readyState < 3) { lastPos = pos; movedAt = Date.now(); return; }
      // 재생 중이라는데 2초 넘게 위치가 그대로면 다른 소리에 끊긴 것
      if (Date.now() - movedAt > 2000) { lastPos = -1; interruptStop(); }
    };
    setInterval(check, 500);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastPos = -1; setTimeout(check, 100); } });
  }

  function togglePlay() {
    interrupted = false;
    // v1.0.7: 다른 창/탭이 실제 재생을 소유하고 있으면 재생/일시정지를 그쪽에 원격 전달
    if (isFollower()) {
      if (sendSyncCommand(state.isPlaying ? 'pause' : 'play')) return;
    }
    if (state.ytActive) {
      if (state.isPlaying) {
        state.ytWantedPlaying = false;
        state.isPlaying = false;
        ytPause();
        stopTicker();
        persistProgress(true);
        renderAll();
        updateMediaSession();
      } else {
        const t = currentTrack();
        if (!t || t.kind !== 'yt') return;
        state.ytWantedPlaying = true;
        state.isPlaying = true;
        if (!yt.ready || !yt.player) {
          loadYouTube(t.videoID, state.currentTime || state.ytResumeTime || 0, true);
        } else {
          ytSetRate(state.playbackRate);
          ytPlay();
        }
        startTicker();
        renderAll();
        updateMediaSession();
        scheduleYtStartGuard(t.id);
      }
      return;
    }

    const t = currentTrack();
    if (!t) {
      const first = state.activeQueueIDs[0] || (state.tracks[0] && state.tracks[0].id) || null;
      if (first) playTrack(first, state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs(), true);
      return;
    }
    if (!audioEl.src || !state.audioReady) {
      playTrack(t.id, state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs(), true);
      return;
    }
    if (!audioEl.paused && !audioEl.ended) {
      state.isPlaying = false;
      pauseLocalAudio();
      stopTicker();
      persistProgress(true);
      renderAll();
      updateMediaSession();
    } else {
      applyAudioRate();
      state.isPlaying = true;
      startTicker();
      renderAll();
      try {
        const p = audioEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => { state.isPlaying = false; stopTicker(); renderAll(); updateMediaSession(); });
      } catch (e) { /* ignore */ }
      updateMediaSession();
    }
  }

  function handleEnded() {
    if (checkClaim()) return; // 밀려난 창은 다음 곡으로 넘어가지 않음
    state.isPlaying = false;
    stopTicker();
    persistProgress(true);
    if (sleepAfterSong) {
      sleepAfterSong = false; sleepAt = 0; sleepKind = 'off';
      updateSleepUI();
      renderAll(); updateMediaSession(); broadcastSyncState(true);
      showToast('취침 타이머로 정지했어요.');
      return;
    }
    nextTrack(false);
  }

  function nextTrack(manual) {
    if (typeof manual !== 'boolean') manual = true;
    if (isFollower()) { sendSyncCommand('next'); return; }
    persistProgress(true);
    const queue = state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs();
    if (!queue.length) return;
    const cur = state.currentTrackID;
    const i = queue.indexOf(cur);
    if (i < 0) { playTrack(queue[0], queue, true); return; }
    if (!manual && state.repeatMode === 'one') { playTrack(cur, queue, true); return; }
    const order = playOrder(queue);
    const j = order.indexOf(cur);
    if (j + 1 < order.length) {
      playTrack(order[j + 1], queue, true);
    } else if (state.repeatMode === 'all' || manual) {
      playTrack(order[0], queue, true);
    } else {
      // 반복 끔 + 목록 끝
      state.isPlaying = false;
      stopTicker();
      if (state.ytActive) { state.ytWantedPlaying = false; ytPause(); } else pauseLocalAudio();
      renderAll();
      updateMediaSession();
    }
  }

  function prevTrack() {
    if (isFollower()) { sendSyncCommand('prev'); return; }
    if (state.currentTime > 3) { seekTo(0); return; }
    const queue = state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs();
    if (!queue.length) return;
    const i = queue.indexOf(state.currentTrackID);
    if (i < 0) { playTrack(queue[0], queue, true); return; }
    const order = playOrder(queue);
    const prevIdx = (order.indexOf(state.currentTrackID) - 1 + order.length) % order.length;
    playTrack(order[prevIdx], queue, true);
  }

  function seekTo(t) {
    const total = state.duration > 0 ? state.duration : 0;
    let c = Number(t);
    if (!Number.isFinite(c)) c = 0;
    c = total > 0 ? clamp(c, 0, total) : Math.max(0, c);
    if (isFollower()) {
      if (sendSyncCommand('seek', c)) {
        // 낙관적 UI 반영(소유자의 STATE가 곧 덮어씀)
        state.currentTime = c;
        updateTimeUI();
        return;
      }
    }
    if (state.ytActive) {
      ytSeek(c);
      state.currentTime = c;
      persistProgress(true);
      updateTimeUI();
      updateMediaSessionPosition();
      broadcastSyncState(true);
      return;
    }
    if (audioEl.src && state.audioReady) {
      try { audioEl.currentTime = c; } catch (e) { /* ignore */ }
    }
    state.currentTime = c;
    persistProgress(true);
    updateTimeUI();
    updateMediaSessionPosition();
    broadcastSyncState(true);
  }
  function seekBy(delta) { seekTo((state.dragging ? state.currentTime : currentActualTime()) + delta); }

  function setPlaybackRate(rate) {
    const clamped = Math.max(RATE_MIN, Math.min(RATE_MAX, Math.round((Number(rate) || 1) * 20) / 20));
    if (isFollower()) {
      if (sendSyncCommand('rate', clamped)) {
        state.playbackRate = clamped;
        updateRateUI();
        updateMiniTime();
        return;
      }
    }
    state.playbackRate = clamped;
    saveRate();
    applyAudioRate();
    if (state.ytActive) ytSetRate(clamped);
    updateRateUI();
    updateMiniTime();
    updateMediaSession();
    broadcastSyncState(true);
  }

  function recordRecent(id) {
    state.recentTrackIDs = state.recentTrackIDs.filter((x) => x !== id);
    state.recentTrackIDs.unshift(id);
    if (state.recentTrackIDs.length > 1000) state.recentTrackIDs = state.recentTrackIDs.slice(0, 1000);
  }

  /* ───────── A-B 구간 반복 (v28 이식) ───────── */
  function loadABRegion(track) {
    const region = state.abRegions[abKey(track)];
    if (region && typeof region.start === 'number' && typeof region.end === 'number') {
      state.abStart = region.start;
      state.abEnd = region.end;
    } else {
      state.abStart = null;
      state.abEnd = null;
    }
    state.abLoopEnabled = false;
  }
  function saveABRegionForCurrentTrack() {
    const t = currentTrack();
    if (!t || state.abStart == null) return;
    const end = state.abEnd == null ? state.abStart : state.abEnd;
    state.abRegions[abKey(t)] = { start: state.abStart, end };
    saveABRegions();
  }
  function markABPointA() {
    if (!currentTrack()) return;
    const now = Math.max(0, state.currentTime || 0);
    state.abStart = now;
    if (state.abEnd != null && state.abEnd <= now + 0.1) { state.abEnd = null; state.abLoopEnabled = false; }
    saveABRegionForCurrentTrack();
    renderNowPlaying();
    updateTimeUI();
  }
  function markABPointB() {
    if (!currentTrack()) return;
    const now = Math.max(0, state.currentTime || 0);
    const start = state.abStart != null ? state.abStart : 0;
    if (now > start + 0.1) {
      state.abStart = start;
      state.abEnd = now;
      state.abLoopEnabled = true;
      seekTo(start);
    } else {
      state.abStart = now;
      state.abEnd = Math.max(now + 0.5, start);
      state.abLoopEnabled = true;
    }
    saveABRegionForCurrentTrack();
    renderNowPlaying();
    updateTimeUI();
  }
  function toggleABLoop() {
    if (state.abLoopEnabled) {
      state.abLoopEnabled = false;
    } else if (state.abStart != null && state.abEnd != null && state.abEnd > state.abStart + 0.1) {
      state.abLoopEnabled = true;
      if (state.currentTime < state.abStart || state.currentTime > state.abEnd) seekTo(state.abStart);
    } else {
      markABPointA();
    }
    saveABRegionForCurrentTrack();
    renderNowPlaying();
    updateTimeUI();
  }
  function clearABLoop() {
    state.abStart = null;
    state.abEnd = null;
    state.abLoopEnabled = false;
    const t = currentTrack();
    if (t) { delete state.abRegions[abKey(t)]; saveABRegions(); }
    renderNowPlaying();
    updateTimeUI();
  }

  /* ───────────────────────── 9. YouTube IFrame Player API ───────────────────────── */
  const yt = {
    scriptLoading: false,
    apiReady: false,
    player: null,
    ready: false,
    pendingLoad: null,
    waiters: [],
    state: -1,
    hasPlayed: false,
    loadedAt: 0,
    playRequestedAt: 0,
    stallHandled: false
  };

  function ensureYouTubeAPI() {
    return new Promise((resolve) => {
      if (window.YT && window.YT.Player) {
        yt.apiReady = true;
        if (!yt.player) createYTPlayer();
        resolve();
        return;
      }
      yt.waiters.push(resolve);
      if (yt.scriptLoading) return;
      yt.scriptLoading = true;
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        try { if (typeof prev === 'function') prev(); } catch (e) { /* ignore */ }
        yt.apiReady = true;
        createYTPlayer();
        const list = yt.waiters.splice(0);
        list.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
      };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        yt.scriptLoading = false;
        const list = yt.waiters.splice(0);
        list.forEach((fn) => { try { fn(); } catch (e) { /* ignore */ } });
        showToast('YouTube 플레이어를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.');
      };
      document.head.appendChild(s);
    });
  }

  function createYTPlayer() {
    if (yt.player || !(window.YT && window.YT.Player)) return;
    const vars = {
      playsinline: 1,
      controls: 0,
      rel: 0,
      enablejsapi: 1,
      iv_load_policy: 3,
      disablekb: 1,
      fs: 0,
      modestbranding: 1
    };
    if (location.protocol === 'http:' || location.protocol === 'https:') vars.origin = location.origin;
    try {
      yt.player = new window.YT.Player('ytPlayer', {
        width: 320,
        height: 180,
        host: 'https://www.youtube-nocookie.com',
        playerVars: vars,
        events: { onReady: onYTReady, onStateChange: onYTStateChange, onError: onYTError }
      });
    } catch (e) {
      showToast('YouTube 플레이어를 만들지 못했어요.');
    }
  }

  function onYTReady() {
    yt.ready = true;
    state.ytPlayerPresent = true;
    if (yt.pendingLoad) {
      const pending = yt.pendingLoad;
      yt.pendingLoad = null;
      applyYTLoad(pending.videoID, pending.start, pending.autoPlay);
    }
  }

  function applyYTLoad(videoID, start, autoPlay) {
    const p = yt.player;
    if (!p) return;
    state.ytWantedPlaying = !!autoPlay;
    yt.hasPlayed = false;
    yt.stallHandled = false;
    yt.playRequestedAt = Date.now();
    yt.loadedAt = Date.now();
    const startSec = Math.max(0, Number(start) || 0);
    try {
      if (autoPlay) {
        p.loadVideoById({ videoId: videoID, startSeconds: startSec });
        setTimeout(() => {
          if (!state.ytActive || !state.ytWantedPlaying) return;
          const cur = currentTrack();
          if (!cur || cur.kind !== 'yt' || cur.videoID !== videoID) return;
          try { p.setPlaybackRate(state.playbackRate); } catch (e) { /* ignore */ }
          try { p.playVideo(); } catch (e) { /* ignore */ }
        }, 400);
      } else {
        p.cueVideoById({ videoId: videoID, startSeconds: startSec });
      }
    } catch (e) { /* ignore */ }
  }

  function loadYouTube(videoID, startSec, autoPlay) {
    ensureYouTubeAPI().then(() => {
      if (!state.ytActive) return;
      const cur = currentTrack();
      if (!cur || cur.kind !== 'yt' || cur.videoID !== videoID) return; // 바뀐 요청은 무시
      if (yt.ready && yt.player) applyYTLoad(videoID, startSec, autoPlay);
      else yt.pendingLoad = { videoID, start: startSec, autoPlay };
    });
  }

  function onYTStateChange(e) {
    const ps = e && typeof e.data === 'number' ? e.data : -1;
    yt.state = ps;
    if (!state.ytActive) return;
    if (ps === 1) { // 재생 중
      yt.hasPlayed = true;
      yt.playRequestedAt = 0;
      state.isPlaying = true;
      state.ytWantedPlaying = true;
      startTicker();
      syncYouTubeMeta();
      renderAll();
      updateMediaSession();
    } else if (ps === 2) { // 일시정지
      // 로드 직후의 일시적 상태 변화는 무시
      if (!yt.hasPlayed && Date.now() - (yt.loadedAt || 0) < 1500) return;
      if (state.isPlaying) {
        state.isPlaying = false;
        state.ytWantedPlaying = false;
        stopTicker();
        persistProgress(true);
        renderAll();
        updateMediaSession();
      }
    } else if (ps === 0) { // 종료
      if (state.duration > 0) state.currentTime = state.duration;
      handleEnded();
    } else if (ps === 3) { // 버퍼링
      if (state.isPlaying) startTicker();
    }
  }

  function onYTError(e) {
    const code = e && typeof e.data === 'number' ? e.data : 0;
    state.isPlaying = false;
    state.ytWantedPlaying = false;
    stopTicker();
    let msg;
    if (code === 101 || code === 150 || code === 152) msg = `이 영상은 업로더가 외부 앱 재생(임베드)을 차단했습니다. (오류 ${code})\nYouTube 앱이나 Safari에서 열어 주세요.`;
    else if (code === 100) msg = '영상을 찾을 수 없거나 삭제되었습니다. (오류 100)';
    else if (code === 2) msg = '올바르지 않은 영상 주소입니다. (오류 2)';
    else if (code === 5) msg = 'YouTube 플레이어를 재생할 수 없어요. (오류 5)';
    else msg = `유튜브 재생 오류 (코드: ${code})`;
    const t = currentTrack();
    const buttons = [];
    if (t && t.kind === 'yt') buttons.push({ label: 'YouTube에서 열기', value: 'open', kind: 'default' });
    buttons.push({ label: '확인', value: 'ok', kind: 'primary' });
    renderAll();
    openModal({ title: '재생할 수 없어요', message: msg, buttons }).then((res) => {
      if (res && res.value === 'open' && t && t.kind === 'yt') {
        const url = `https://www.youtube.com/watch?v=${encodeURIComponent(t.videoID)}`;
        const w = window.open(url, '_blank', 'noopener,noreferrer');
        if (!w) location.href = url;
      }
    });
  }

  function syncYouTubeMeta() {
    const p = yt.player;
    const cur = currentTrack();
    if (!p || !cur || cur.kind !== 'yt') return;
    let changed = false;
    let data = null;
    try { if (p.getVideoData) data = p.getVideoData(); } catch (e) { data = null; }
    if (data && data.video_id === cur.videoID) {
      if (data.title && cur.title === `YouTube (${cur.videoID})`) { cur.title = data.title; changed = true; }
      if (data.author && cur.artist === 'YouTube Audio') { cur.artist = data.author; changed = true; }
    }
    let dur = 0;
    try { dur = Number(p.getDuration()) || 0; } catch (e) { dur = 0; }
    if (dur > 1 && Math.abs((cur.duration || 0) - dur) > 1) { cur.duration = dur; state.duration = dur; changed = true; }
    if (changed) { saveTracks(); renderAll(); updateMediaSession(); }
  }

  function ytPlay() { const p = yt.player; if (p && p.playVideo) { yt.playRequestedAt = Date.now(); yt.stallHandled = false; try { p.playVideo(); } catch (e) { /* ignore */ } } }
  function ytPause() { const p = yt.player; if (p && p.pauseVideo) { try { p.pauseVideo(); } catch (e) { /* ignore */ } } }
  function ytStop() { const p = yt.player; if (p && p.stopVideo) { try { p.stopVideo(); } catch (e) { /* ignore */ } } }
  function ytSeek(sec) { const p = yt.player; if (p && p.seekTo) { try { p.seekTo(sec, true); } catch (e) { /* ignore */ } } }
  function ytSetRate(r) { const p = yt.player; if (p && p.setPlaybackRate) { try { p.setPlaybackRate(r); } catch (e) { /* ignore */ } } }

  let ytStartGuardTimer = null;
  function openYouTubeExternal(videoID) {
    const url = `https://www.youtube.com/watch?v=${encodeURIComponent(videoID)}`;
    const w = window.open(url, '_blank', 'noopener,noreferrer');
    if (!w) location.href = url;
  }
  function handleYtPlayFailure(cur, message) {
    state.isPlaying = false;
    state.ytWantedPlaying = false;
    stopTicker();
    renderAll();
    updateMediaSession();
    showToast(message, {
      duration: 5200,
      actionLabel: 'YouTube에서 열기',
      onAction: () => { if (cur && cur.kind === 'yt') openYouTubeExternal(cur.videoID); }
    });
  }
  /**
   * YouTube는 자동재생 차단·임베드 거부 등을 onError 없이 조용히 멈춰 두기도 합니다.
   * 재생을 요청했는데 일정 시간 안에 실제 재생(1)·버퍼링(3) 상태가 아니면 정직하게 일시정지로 되돌립니다.
   */
  function scheduleYtStartGuard(trackId) {
    clearTimeout(ytStartGuardTimer);
    ytStartGuardTimer = setTimeout(() => {
      if (!state.ytActive || !state.isPlaying) return;
      const cur = currentTrack();
      if (!cur || cur.id !== trackId) return;
      if (yt.state === 1 || yt.state === 3) return; // 정상 재생/버퍼링 중
      handleYtPlayFailure(cur, '유튜브 재생을 시작하지 못했어요. 다시 재생을 눌러 보거나 YouTube에서 열어 주세요.');
    }, 3500);
  }

  /* ───────────────────────── 10. Media Session ───────────────────────── */
  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action, handler) => { try { ms.setActionHandler(action, handler); } catch (e) { /* 미지원 액션 */ } };
    set('play', () => {
      if (state.ytActive) {
        const t = currentTrack();
        if (!t) return;
        state.ytWantedPlaying = true;
        state.isPlaying = true;
        if (!yt.ready || !yt.player) loadYouTube(t.videoID, state.currentTime || 0, true);
        else { ytSetRate(state.playbackRate); ytPlay(); }
        startTicker(); renderAll(); updateMediaSession();
      } else if (!state.isPlaying) {
        togglePlay();
      }
    });
    set('pause', () => { if (state.isPlaying) togglePlay(); });
    set('stop', () => { if (state.isPlaying) togglePlay(); persistProgress(true); });
    set('previoustrack', () => prevTrack());
    set('nexttrack', () => nextTrack(true));
    // v1.0.11: 10초 이동 대신 제어 센터에 이전 곡·다음 곡 버튼 표시
    set('seekbackward', null);
    set('seekforward', null);
    set('seekto', (details) => { if (details && typeof details.seekTime === 'number') seekTo(details.seekTime); });
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const t = currentTrack();
    if (!t) {
      try { ms.metadata = null; ms.playbackState = 'none'; } catch (e) { /* ignore */ }
      return;
    }
    try {
      const art = trackArtURL(t);
      const artwork = [];
      if (art) artwork.push({ src: art, sizes: '480x360', type: 'image/jpeg' });
      ms.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.folder, artwork });
      ms.playbackState = state.isPlaying ? 'playing' : 'paused';
    } catch (e) { /* ignore */ }
    updateMediaSessionPosition();
  }
  function updateMediaSessionPosition() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    if (typeof ms.setPositionState !== 'function') return;
    if (!(state.duration > 0)) return;
    try {
      ms.setPositionState({
        duration: state.duration,
        playbackRate: state.playbackRate,
        position: clamp(state.currentTime, 0, state.duration)
      });
    } catch (e) { /* ignore */ }
  }

  /* ───────────────────────── 10-B. v1.0.7: 탭/창 간 재생 상태 동기화 ───────────────────────── */
  const SYNC_CHANNEL_NAME = 'mp3player-sync';
  const SYNC_LS_KEY = 'MP3PlayerSyncState_v1';
  const SYNC_HEARTBEAT_MS = 1000;
  const SYNC_STALE_MS = 8000;                // 상태 미러/하트비트 신선도 기준
  const SYNC_CMD_TIMEOUT_MS = 1500;

  const sync = {
    ctxId: uuid(),
    channel: null,
    supported: false,
    ownerId: null,          // 실제 재생을 소유한 컨텍스트 ID
    remote: null,           // 마지막으로 받은 원격 STATE
    lastRemoteAt: 0,
    lastSentAt: 0,
    lastLocalActionAt: 0,
    heartbeatTimer: null,
    seenIds: new Set(),
    applyingRemote: false,
    pendingCmd: null,
    stateSeq: 0
  };

  /* v1.0.10: 재생 소유권. 가장 최근에 재생을 시작한 창만 소리를 냄.
     메시지가 안 닿는 창도 재생 중에 스스로 확인할 수 있게 저장소에 기록 */
  const CLAIM_KEY = 'MP3PlayerClaim_v1';
  let myClaimAt = 0; let superseded = false; let idbCheckedAt = 0;
  function claimPlayback() {
    myClaimAt = Date.now(); superseded = false;
    const claim = { id: sync.ctxId, at: myClaimAt };
    lsSet(CLAIM_KEY, JSON.stringify(claim));
    idbPut(CLAIM_KEY, claim).catch(() => {});
  }
  function yieldIfOlder(claim) {
    if (!claim || claim.id === sync.ctxId || !(claim.at > myClaimAt)) return false;
    superseded = true;
    if (!audioEl.paused) {
      state.isPlaying = false;
      stopTicker();
      pauseLocalAudio();
      renderAll();
    }
    return true;
  }
  function checkClaim() {
    let c = null;
    try { c = JSON.parse(lsGet(CLAIM_KEY)); } catch (e) { c = null; }
    if (yieldIfOlder(c)) return true;
    if (Date.now() - idbCheckedAt > 1000) {
      idbCheckedAt = Date.now();
      idbGet(CLAIM_KEY).then(yieldIfOlder).catch(() => {});
    }
    return superseded;
  }
  function initClaim() {
    audioEl.addEventListener('play', () => {
      // 뒤에 있는 밀려난 창은 다시 소유권을 가져오지 못함
      if (document.hidden && checkClaim()) return;
      claimPlayback();
    });
    audioEl.addEventListener('timeupdate', () => { if (!audioEl.paused) checkClaim(); });
    window.addEventListener('storage', (e) => { if (e.key === CLAIM_KEY) checkClaim(); });
  }

  function isFollower() {
    return !!(sync.ownerId && sync.ownerId !== sync.ctxId && sync.remote);
  }
  function isSyncOwner() { return sync.ownerId === sync.ctxId; }
  function localAudioActive() {
    if (state.ytActive) return !!(yt.player && yt.ready) || !!state.isPlaying;
    try { return !!(audioEl && audioEl.src && state.audioReady); } catch (e) { return false; }
  }

  function buildSyncState() {
    const actual = getActualPlaybackState();
    return {
      trackID: state.currentTrackID || null,
      isPlaying: !!actual.playing,
      ytActive: !!state.ytActive,
      currentTime: state.dragging ? (state.currentTime || 0) : Math.max(0, Number(actual.currentTime) || 0),
      duration: Math.max(0, Number(state.duration || actual.duration) || 0),
      playbackRate: state.playbackRate,
      isShuffle: !!state.isShuffle,
      repeatMode: state.repeatMode,
      sleep: { kind: sleepKind, endsAt: sleepAt || 0, afterSong: !!sleepAfterSong },
      updatedAt: Date.now()
    };
  }

  function postSyncMessage(msg, mirrorToLS) {
    if (!msg || (superseded && msg.type === 'STATE')) return;
    try { if (sync.channel) sync.channel.postMessage(msg); } catch (e) { /* ignore */ }
    if (mirrorToLS) {
      try {
        const mirror = Object.assign({}, msg);
        delete mirror.to;
        lsSet(SYNC_LS_KEY, JSON.stringify(mirror));
      } catch (e) { /* ignore */ }
    }
  }

  /** 내가 실제 재생 컨텍스트(소유자)일 때만 현재 상태를 브로드캐스트합니다.
   *  allowInactive=true면 정지(곡 없음) 상태도 알려 다른 창이 비우도록 합니다. */
  function broadcastSyncState(force, allowInactive) {
    if (!sync.supported) return;
    if (isFollower()) return;
    if (!localAudioActive() && !allowInactive) return;
    const now = Date.now();
    if (!force && now - sync.lastSentAt < 350) return;
    sync.lastSentAt = now;
    sync.lastLocalActionAt = now;
    sync.ownerId = sync.ctxId;
    const msg = Object.assign({ id: uuid(), type: 'STATE', from: sync.ctxId, ownerId: sync.ctxId, at: now }, buildSyncState());
    postSyncMessage(msg, true);
  }

  /** 새로 열린 창/복귀 시 기존 컨텍스트에 재생 상태를 요청합니다. */
  function requestSyncState() {
    if (!sync.supported) return;
    if (isSyncOwner() && localAudioActive()) return; // 이미 내가 재생 소유자
    postSyncMessage({ id: uuid(), type: 'SYNC_REQUEST', from: sync.ctxId, at: Date.now() }, false);
    // 1) BroadcastChannel 응답이 없을 때만 localStorage 미러 폴백
    setTimeout(() => {
      if (isFollower() || isSyncOwner()) return;
      let m = null;
      const raw = lsGet(SYNC_LS_KEY);
      if (raw) { try { m = JSON.parse(raw); } catch (e) { m = null; } }
      const age = m ? Date.now() - (Number(m.at) || 0) : Infinity;
      const usable = !!(m && m.type === 'STATE' && m.from !== sync.ctxId && age <= SYNC_STALE_MS);
      if (!usable) { reconcileWithActualPlayback(); return; }
      if (!sync.channel) {
        // BroadcastChannel 미지원 환경: 신선한 미러를 사용하고 생존 확인
        handleSyncMessage(m);
        probeSyncOwner();
        return;
      }
      // BC는 있는데 응답이 없음 → 미러의 소유자가 정말 살아 있는지 핑으로 확인
      const target = m.from;
      const seqAtPing = sync.stateSeq;
      postSyncMessage({ id: uuid(), type: 'CMD', from: sync.ctxId, to: target, cmd: 'ping', at: Date.now() }, false);
      setTimeout(() => {
        if (sync.stateSeq > seqAtPing) return; // 소유자가 살아서 STATE를 보내옴
        reconcileWithActualPlayback();
      }, 700);
    }, 220);
    // 2) 응답이 없으면 실제(로컬) 상태 기준으로 정리 (거짓 '재생 중' 방지)
    setTimeout(() => {
      if (!sync.remote && !isSyncOwner()) reconcileWithActualPlayback();
    }, 450);
  }

  /** 미러(팔로워) 상태의 소유자가 정말 살아있는지 확인합니다. 무응답이면 죽은 컨텍스트로 보고 로컬(정지) 상태로 복귀. */
  function probeSyncOwner() {
    if (!isFollower()) return;
    const target = sync.ownerId;
    const seqAtProbe = sync.stateSeq;
    postSyncMessage({ id: uuid(), type: 'CMD', from: sync.ctxId, to: target, cmd: 'ping', at: Date.now() }, false);
    setTimeout(() => {
      if (sync.ownerId !== target) return;
      if (sync.stateSeq > seqAtProbe) return; // 소유자 생존 확인됨(STATE 수신)
      sync.ownerId = null;
      sync.remote = null;
      sync.lastRemoteAt = 0;
      sync.pendingCmd = null;
      state.isPlaying = false;
      stopTicker();
      reconcileWithActualPlayback();
      renderAll();
    }, 2500);
  }

  function handleSyncMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    if (msg.from === sync.ctxId) return;
    if (msg.id) {
      if (sync.seenIds.has(msg.id)) return;
      sync.seenIds.add(msg.id);
      if (sync.seenIds.size > 240) {
        const first = sync.seenIds.values().next().value;
        sync.seenIds.delete(first);
      }
    }
    if (msg.to && msg.to !== sync.ctxId) return;
    // 내가 최신 소유자로 재생 중이면 다른 창의 상태는 무시
    if (msg.type === 'STATE' && myClaimAt && !superseded && !audioEl.paused) return;
    if (msg.type === 'SYNC_REQUEST') { handleSyncRequest(msg); return; }
    if (msg.type === 'STATE') { handleRemoteSyncState(msg); return; }
    if (msg.type === 'CMD') { handleSyncCommand(msg); return; }
  }

  function handleSyncRequest(msg) {
    if (isFollower()) return;
    if (!localAudioActive()) return; // 실제로 재생/로드 중인 컨텍스트만 응답
    sync.ownerId = sync.ctxId;
    const now = Date.now();
    const stateMsg = Object.assign({ id: uuid(), type: 'STATE', from: sync.ctxId, to: msg.from, ownerId: sync.ctxId, at: now }, buildSyncState());
    postSyncMessage(stateMsg, false);
  }

  function handleRemoteSyncState(msg) {
    const remoteAt = Number(msg.at) || 0;
    const localPlayingNow = localAudioActuallyPlaying() || (state.ytActive && !!getActualPlaybackState().playing);
    if (localPlayingNow && msg.isPlaying) {
      if (remoteAt > sync.lastLocalActionAt + 400) {
        // 두 컨텍스트가 동시에 소리를 내면 더 최근 상태를 따르고 이쪽 소리를 멈춥니다(중복 재생 방지).
        sync.applyingRemote = true;
        try {
          if (state.ytActive) { ytPause(); state.ytWantedPlaying = false; }
          else pauseLocalAudio();
          state.isPlaying = false;
          stopTicker();
          persistProgress(true);
        } finally { sync.applyingRemote = false; }
      } else {
        // 내가 더 최신 소유자 → 내 상태를 다시 알림
        broadcastSyncState(true);
        return;
      }
    }
    sync.ownerId = msg.ownerId || msg.from;
    sync.remote = msg;
    sync.lastRemoteAt = Date.now();
    sync.stateSeq++;
    applyRemoteState(msg);
  }

  function applyRemoteState(msg) {
    sync.applyingRemote = true;
    try {
      if (!msg.trackID) {
        // 소유자가 정지(곡 없음) 상태
        if (!state.ytActive) { try { if (audioEl && !audioEl.paused) audioEl.pause(); } catch (e) { /* ignore */ } }
        state.currentTrackID = null;
        state.isPlaying = false;
        state.currentTime = 0;
        state.duration = 0;
        if (msg.sleep) applyRemoteSleep(msg.sleep);
        stopTicker();
        renderAll();
        updateMediaSession();
        return;
      }
      const trackChanged = !!(msg.trackID && msg.trackID !== state.currentTrackID);
      if (msg.trackID && trackByID(msg.trackID)) {
        if (trackChanged) {
          state.currentTrackID = msg.trackID;
          const t = trackByID(msg.trackID);
          if (t) { state.duration = Number(msg.duration) || t.duration || 0; loadABRegion(t); }
          if (!state.ytActive) { try { if (audioEl && !audioEl.paused) audioEl.pause(); } catch (e) { /* ignore */ } }
        } else if (Number(msg.duration) > 0) {
          state.duration = Number(msg.duration);
        }
      }
      const rate = Number(msg.playbackRate);
      if (Number.isFinite(rate) && rate >= RATE_MIN && rate <= RATE_MAX) {
        state.playbackRate = Math.round(rate * 20) / 20;
      }
      if (typeof msg.isShuffle === 'boolean') state.isShuffle = msg.isShuffle;
      if (msg.repeatMode && REPEAT_LABEL[msg.repeatMode]) state.repeatMode = msg.repeatMode;
      state.isPlaying = !!msg.isPlaying;
      const at = Number(msg.at) || Date.now();
      const elapsed = Math.max(0, (Date.now() - at) / 1000);
      let t = Math.max(0, Number(msg.currentTime) || 0);
      if (state.isPlaying) t += elapsed * (state.playbackRate || 1);
      if (state.duration > 0) t = Math.min(t, state.duration);
      state.currentTime = t;
      if (msg.sleep) applyRemoteSleep(msg.sleep);
      stopTicker();
      if (state.isPlaying) startTicker();
      renderAll();
      updateMediaSession();
    } finally { sync.applyingRemote = false; }
  }

  /** 팔로워(미러) 창의 시간을 소유자의 STATE 기준으로 외삽해 UI를 갱신합니다. */
  function advanceMirrorTime() {
    const r = sync.remote;
    if (!r || !state.isPlaying) { stopTicker(); return; }
    const at = Number(r.at) || Date.now();
    const elapsed = Math.max(0, (Date.now() - at) / 1000);
    let t = Math.max(0, Number(r.currentTime) || 0) + elapsed * (Number(r.playbackRate) || state.playbackRate || 1);
    if (state.duration > 0) t = Math.min(t, state.duration);
    if (!state.dragging) state.currentTime = t;
    updateTimeUI();
    if (Date.now() - lastPosStateAt > 900) { lastPosStateAt = Date.now(); updateMediaSessionPosition(); }
  }

  /** 팔로워에서 누른 제어 명령을 소유자에게 전달합니다. */
  function sendSyncCommand(cmd, value) {
    if (!isFollower()) return false;
    const target = sync.ownerId;
    const seqAtSend = sync.stateSeq;
    const msg = { id: uuid(), type: 'CMD', from: sync.ctxId, to: target, cmd, value, at: Date.now() };
    sync.pendingCmd = { cmd, value, at: msg.at, target, seqAtSend };
    postSyncMessage(msg, false);
    setTimeout(() => {
      const pend = sync.pendingCmd;
      if (!pend || pend.at !== msg.at) return;      // 다른 명령/응답으로 대체됨
      sync.pendingCmd = null;
      if (sync.ownerId !== target) return;           // 이미 소유자 변경
      if (sync.stateSeq > seqAtSend) return;         // 소유자가 STATE로 반응함
      // 소유자가 응답하지 않음 → 이 창이 직접 이어받아 실행
      promoteToLocalOwner(cmd, value);
    }, SYNC_CMD_TIMEOUT_MS);
    return true;
  }

  /** 목록에서 곡을 직접 골라 재생할 때 등: 팔로워를 벗어나 이 창에서 재생합니다. */
  function leaveFollowerForLocalPlayback() {
    if (!isFollower()) return;
    const oldOwner = sync.ownerId;
    postSyncMessage({ id: uuid(), type: 'CMD', from: sync.ctxId, to: oldOwner, cmd: 'stop', at: Date.now() }, false);
    sync.ownerId = sync.ctxId;
    sync.remote = null;
    sync.lastRemoteAt = 0;
    sync.pendingCmd = null;
  }

  function promoteToLocalOwner(cmd, value) {
    const trackID = state.currentTrackID;
    const pos = state.currentTime || 0;
    sync.ownerId = sync.ctxId;
    sync.remote = null;
    sync.lastRemoteAt = 0;
    if (cmd === 'stop') {
      state.isPlaying = false; state.currentTime = 0;
      stopTicker(); renderAll(); updateMediaSession();
      return;
    }
    if (!trackID || !trackByID(trackID)) return;
    const seekTarget = Number(value);
    pendingLocalStart = (cmd === 'seek' && Number.isFinite(seekTarget)) ? seekTarget : pos;
    const queue = state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs();
    const wantPlay = cmd === 'play' || ((cmd === 'seek' || cmd === 'next' || cmd === 'prev' || cmd === 'rate') && state.isPlaying);
    playTrack(trackID, queue, wantPlay);
  }

  function handleSyncCommand(msg) {
    if (isFollower()) return;             // 팔로워는 명령을 실행하지 않음
    if (!localAudioActive()) return;      // 실제 재생 컨텍스트만 실행
    sync.ownerId = sync.ctxId;
    const cmd = msg.cmd;
    const value = Number(msg.value);
    if (cmd === 'play') {
      if (!state.isPlaying) {
        if (state.ytActive || (audioEl.src && state.audioReady)) togglePlay();
        else if (state.currentTrackID) {
          pendingLocalStart = state.currentTime || 0;
          playTrack(state.currentTrackID, state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs(), true);
        }
      }
    } else if (cmd === 'pause') {
      if (state.isPlaying) togglePlay();
    } else if (cmd === 'toggle') {
      togglePlay();
    } else if (cmd === 'seek' && Number.isFinite(value)) {
      seekTo(value);
    } else if (cmd === 'next') {
      nextTrack(true);
    } else if (cmd === 'prev') {
      prevTrack();
    } else if (cmd === 'stop') {
      stopEverything();
    } else if (cmd === 'rate' && Number.isFinite(value)) {
      setPlaybackRate(value);
    } else if (cmd === 'ping') {
      // 생존 확인용 — 아래에서 STATE를 즉시 재전송
    }
    sync.lastLocalActionAt = Date.now();
    setTimeout(() => broadcastSyncState(true), 60);
  }

  function initSync() {
    sync.supported = true;
    try {
      if (typeof window.BroadcastChannel === 'function') {
        sync.channel = new window.BroadcastChannel(SYNC_CHANNEL_NAME);
        sync.channel.onmessage = (ev) => { try { handleSyncMessage(ev && ev.data); } catch (e) { /* ignore */ } };
      }
    } catch (e) { sync.channel = null; }
    // localStorage fallback: BroadcastChannel 미지원/백그라운드 컨텍스트의 상태 미러
    window.addEventListener('storage', (e) => {
      if (!e || e.key !== SYNC_LS_KEY || !e.newValue) return;
      let m = null;
      try { m = JSON.parse(e.newValue); } catch (err) { return; }
      if (m) handleSyncMessage(m);
    });
    sync.heartbeatTimer = setInterval(() => {
      if (isFollower()) return;
      if (!localAudioActive()) return;
      const gap = state.isPlaying ? SYNC_HEARTBEAT_MS - 150 : 2800;
      if (Date.now() - sync.lastSentAt >= gap) broadcastSyncState(true);
    }, 500);
    requestSyncState();
  }

  /* ───────────────────────── 11. YouTube URL 파서 / oEmbed ───────────────────────── */
  function extractYouTubeID(input) {
    const s = String(input || '').trim();
    if (!s) return null;
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    let url;
    try { url = new URL(s); } catch (e) {
      try { url = new URL('https://' + s); } catch (e2) { return null; }
    }
    const host = (url.hostname || '').toLowerCase();
    if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
      const id = url.pathname.split('/').filter(Boolean)[0] || '';
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (!(/(^|\.)youtube\.com$/.test(host) || /(^|\.)youtube-nocookie\.com$/.test(host))) return null;
    const v = url.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
    const parts = url.pathname.split('/').filter(Boolean);
    for (const marker of ['shorts', 'embed', 'live', 'v']) {
      const idx = parts.indexOf(marker);
      if (idx >= 0 && parts[idx + 1] && /^[A-Za-z0-9_-]{11}$/.test(parts[idx + 1])) return parts[idx + 1];
    }
    return null;
  }

  async function fetchJSONWithTimeout(url, ms) {
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { try { if (ctrl) ctrl.abort(); } catch (e) { /* ignore */ } }, ms || 5000);
    try {
      const res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined, credentials: 'omit', mode: 'cors' });
      clearTimeout(timer);
      if (!res.ok) return null;
      return await res.json();
    } catch (e) {
      clearTimeout(timer);
      return null;
    }
  }

  async function fetchYouTubeMeta(videoID) {
    const watch = `https://www.youtube.com/watch?v=${videoID}`;
    const enc = encodeURIComponent(watch);
    const endpoints = [
      `https://www.youtube.com/oembed?url=${enc}&format=json`,
      `https://noembed.com/embed?url=${enc}`
    ];
    for (const url of endpoints) {
      const data = await fetchJSONWithTimeout(url, 5000);
      if (data && data.title) {
        return {
          title: String(data.title),
          author: data.author_name ? String(data.author_name) : '',
          thumbnail: data.thumbnail_url ? String(data.thumbnail_url) : ''
        };
      }
    }
    return null;
  }

  /* ───────────────────────── 12. 플레이리스트 / 트랙 조작 ───────────────────────── */
  function createPlaylist(name) {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    const pl = defaultPlaylist(trimmed.slice(0, 60));
    state.playlists.unshift(pl);
    savePlaylists();
    return pl;
  }
  function renamePlaylist(id, name) {
    const pl = playlistByID(id);
    const trimmed = String(name || '').trim();
    if (!pl || !trimmed) return false;
    pl.name = trimmed.slice(0, 60);
    pl.updatedAt = new Date().toISOString();
    savePlaylists();
    return true;
  }
  function deletePlaylist(id) {
    state.playlists = state.playlists.filter((p) => p.id !== id);
    if (state.selectedPlaylistID === id) state.selectedPlaylistID = null;
    if (listSummary.playlists[id]) { delete listSummary.playlists[id]; saveListSummary(); }
    if (state.reorder && state.reorder.key === `pl:${id}`) state.reorder = null;
    savePlaylists();
  }
  function attachToPlaylist(trackID, playlistID, skipSave) {
    const pl = playlistByID(playlistID);
    if (!pl || !trackByID(trackID)) return false;
    if (!pl.trackIDs.includes(trackID)) {
      pl.trackIDs.push(trackID);
      pl.updatedAt = new Date().toISOString();
      if (!skipSave) savePlaylists();
      return true;
    }
    return false;
  }
  function toggleTrackInPlaylist(trackID, playlistID) {
    const pl = playlistByID(playlistID);
    if (!pl) return;
    const i = pl.trackIDs.indexOf(trackID);
    if (i >= 0) pl.trackIDs.splice(i, 1);
    else pl.trackIDs.push(trackID);
    pl.updatedAt = new Date().toISOString();
    savePlaylists();
  }

  /* ── 순번 이동(위/아래) ── */
  function reorderKey(playlistID) { return playlistID ? `pl:${playlistID}` : 'library'; }

  /* 곡을 한 칸 위(-1) 또는 아래(+1)로 옮기고 저장합니다. playlistID가 없으면 보관함 전체 순서를 바꿉니다. */
  function moveTrackByStep(trackID, step, playlistID) {
    if (step !== -1 && step !== 1) return false;
    if (playlistID) {
      const pl = playlistByID(playlistID);
      if (!pl) return false;
      const i = pl.trackIDs.indexOf(trackID);
      const j = i + step;
      if (i < 0 || j < 0 || j >= pl.trackIDs.length) return false;
      const other = pl.trackIDs[j];
      pl.trackIDs[j] = pl.trackIDs[i];
      pl.trackIDs[i] = other;
      pl.updatedAt = new Date().toISOString();
      savePlaylists();
      // 지금 재생 큐가 이 플레이리스트와 같은 곡들로 구성돼 있으면 큐 순서도 함께 맞춥니다.
      if (state.activeQueueIDs.length === pl.trackIDs.length && pl.trackIDs.every((id) => state.activeQueueIDs.indexOf(id) >= 0)) {
        state.activeQueueIDs = pl.trackIDs.slice();
        saveSessionState();
      }
      return true;
    }
    // 보관함 전체 순서
    const i = state.tracks.findIndex((t) => t.id === trackID);
    const j = i + step;
    if (i < 0 || j < 0 || j >= state.tracks.length) return false;
    const other = state.tracks[j];
    state.tracks[j] = state.tracks[i];
    state.tracks[i] = other;
    const qi = state.activeQueueIDs.indexOf(trackID);
    const qj = state.activeQueueIDs.indexOf(other.id);
    if (qi >= 0 && qj >= 0) {
      state.activeQueueIDs[qi] = other.id;
      state.activeQueueIDs[qj] = trackID;
    }
    saveTracks();
    saveSessionState();
    return true;
  }

  function stopEverything() {
    if (isFollower()) { sendSyncCommand('stop'); return; }
    playRequestSeq++;
    stopTicker();
    state.isPlaying = false;
    state.ytWantedPlaying = false;
    if (state.ytActive) { state.ytActive = false; ytPause(); }
    try { audioEl.pause(); audioEl.removeAttribute('src'); audioEl.load(); } catch (e) { /* ignore */ }
    if (state.currentObjectURL) { try { URL.revokeObjectURL(state.currentObjectURL); } catch (e) { /* ignore */ } state.currentObjectURL = null; }
    state.audioReady = false;
    state.currentTrackID = null;
    state.currentTime = 0;
    state.duration = 0;
    state.abStart = null;
    state.abEnd = null;
    state.abLoopEnabled = false;
    saveSessionState();
    updateMediaSession();
    broadcastSyncState(true, true);
  }

  async function removeTrack(id) {
    const t = trackByID(id);
    if (!t) return;
    const wasCurrent = state.currentTrackID === id;
    const wasPlaying = state.isPlaying;
    state.tracks = state.tracks.filter((x) => x.id !== id);
    state.activeQueueIDs = state.activeQueueIDs.filter((x) => x !== id);
    state.recentTrackIDs = state.recentTrackIDs.filter((x) => x !== id);
    for (const pl of state.playlists) {
      const i = pl.trackIDs.indexOf(id);
      if (i >= 0) { pl.trackIDs.splice(i, 1); pl.updatedAt = new Date().toISOString(); }
    }
    delete state.abRegions[abKey(t)];
    const pk = progressKey(t);
    if (t.kind === 'yt') delete state.folderProgress[pk];
    else if (state.folderProgress[pk] && state.folderProgress[pk].trackID === id) delete state.folderProgress[pk];
    const url = artworkURLs.get(id);
    if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ } artworkURLs.delete(id); }

    savePlaylists(); saveTracks(); saveProgress(); saveABRegions(); saveSessionState();

    if (wasCurrent) {
      const nextID = state.activeQueueIDs[0] || (state.tracks[0] && state.tracks[0].id) || null;
      if (nextID) playTrack(nextID, state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs(), wasPlaying);
      else stopEverything();
    }
    try { await idbDelete(id); } catch (e) { /* ignore */ }
    renderAll();
    showToast('삭제했어요.');
  }

  function nextRepeat(mode) { return REPEAT_ORDER[mode] || 'all'; }

  /* ───────────────────────── 13. 로컬 파일 추가 ───────────────────────── */
  async function addLocalFiles(fileList, targetPlaylistID) {
    const files = Array.from(fileList || []).filter((f) => (f.type && f.type.indexOf('audio/') === 0) || AUDIO_EXT_RE.test(f.name));
    if (!files.length) { showToast('추가할 수 있는 오디오 파일이 없어요.'); return; }

    let added = 0; let skipped = 0; let addedToPlaylist = 0;
    const jobs = [];
    const byName = new Map();
    state.tracks.forEach((t) => { if (t.kind === 'local') { if (!byName.has(t.fileName)) byName.set(t.fileName, []); byName.get(t.fileName).push(t); } });
    const pl = targetPlaylistID ? playlistByID(targetPlaylistID) : null;
    const inPl = new Set(pl ? pl.trackIDs : []);
    const attach = (id) => {
      if (!pl || inPl.has(id)) return false;
      inPl.add(id); pl.trackIDs.push(id); pl.updatedAt = new Date().toISOString();
      return true;
    };

    for (const file of files) {
      const same = byName.get(file.name) || [];
      const dup = same.find((t) => t.size == null || t.size === file.size);
      if (dup) {
        if (attach(dup.id)) addedToPlaylist++;
        skipped++;
        continue;
      }

      const id = uuid();
      const track = {
        id,
        kind: 'local',
        fileName: file.name,
        folder: DEFAULT_FOLDER,
        title: titleFromFileName(file.name),
        artist: 'MP3',
        duration: 0,
        hasArtwork: false,
        addedAt: new Date().toISOString(),
        size: file.size
      };
      state.tracks.push(track);
      byName.set(file.name, same.concat(track));
      pendingFiles.set(id, file);
      state.activeQueueIDs.push(id);
      if (attach(id)) addedToPlaylist++;
      jobs.push({ file, track, putDone: registerPendingTrackPut(id) });
      added++;
    }

    if (added > 0) {
      recordListAdd('library', added);
      if (targetPlaylistID) recordListAdd('playlist', addedToPlaylist, targetPlaylistID);
      saveLastUpdated();
      saveTracks(); savePlaylists(); saveSessionState();
      requestPersistentStorage();
      if (state.currentTrackID == null && jobs[0]) {
        playTrack(jobs[0].track.id, state.activeQueueIDs, false);
      } else {
        renderAll();
      }
      showToast(skipped > 0 ? `${added}곡 즉시 추가 (중복 ${skipped}곡 제외, 저장 중, 앱을 닫지 마세요)` : `${added}곡 즉시 추가 (저장 중, 앱을 닫지 마세요)`);

      // 2. 저장 + 태그 읽기 (동시 4개). 3. 길이 분석은 저장이 모두 끝난 뒤에
      const updateRow = (track) => {
        document.querySelectorAll(`.track-row[data-track-id="${track.id}"]`).forEach((row) => {
          const set = (sel, v) => { const el = row.querySelector(sel); if (el) el.textContent = v; };
          set('.track-title', track.title);
          set('.track-sub', `${track.artist} · ${track.folder}`);
          if (state.currentTrackID !== track.id) set('.track-time', fmt(track.duration));
        });
      };
      let failed = 0;
      const save = async ({ file, track, putDone }) => {
        try {
          let meta = null;
          try { meta = parseID3(await readHeadBuffer(file)); } catch (e) { meta = null; }
          if (!trackByID(track.id)) { pendingFiles.delete(track.id); return; }
          const artwork = (meta && meta.picture) || null;
          if (meta && meta.title && meta.title.trim()) track.title = meta.title.trim();
          if (meta && meta.artist && meta.artist.trim()) track.artist = meta.artist.trim();
          await idbPut(track.id, { blob: file, artwork, addedAt: track.addedAt });
          if (!trackByID(track.id)) await idbDelete(track.id);
          pendingFiles.delete(track.id);
          if (artwork) { track.hasArtwork = true; artworkURLs.set(track.id, URL.createObjectURL(artwork)); }
          updateRow(track);
        } catch (err) {
          failed++;
        } finally {
          putDone();
          saving.done++; showSaving();
        }
      };
      const runPool = async (size, fn) => {
        let cursor = 0;
        const worker = async () => { while (cursor < jobs.length) await fn(jobs[cursor++]); };
        await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker));
      };
      saving.total += jobs.length; showSaving();
      (async () => {
        await runPool(4, save);
        saveTracks();
        renderAll();
        showToast(failed ? `${failed}곡 저장 실패 (저장 공간을 확인해 주세요)` : `${added}곡 저장 완료`);
        await runPool(2, async ({ file, track }) => {
          if (!trackByID(track.id) || track.duration > 0) return;
          const url = URL.createObjectURL(file);
          track.duration = await probeDuration(url);
          URL.revokeObjectURL(url);
          updateRow(track);
        });
        saveTracks();
      })();
    } else if (skipped > 0) {
      if (targetPlaylistID && addedToPlaylist > 0) recordListAdd('playlist', addedToPlaylist, targetPlaylistID);
      savePlaylists();
      renderAll();
      showToast(targetPlaylistID ? '이미 보관함에 있는 곡이라 플레이리스트에 담았어요.' : '이미 보관함에 있는 곡이에요.');
    }
  }

  function requestPersistentStorage() {
    try {
      if (navigator.storage && typeof navigator.storage.persist === 'function') {
        navigator.storage.persist().catch(() => {});
      }
    } catch (e) { /* ignore */ }
  }

  /* ───────────────────────── 14. YouTube 트랙 추가 ───────────────────────── */
  async function addYouTubeTrack(input, targetPlaylistID) {
    const videoID = extractYouTubeID(input);
    if (!videoID) {
      await openModal({
        title: '잘못된 유튜브 링크',
        message: '올바른 YouTube 링크(youtube.com, youtu.be, shorts 등)를 입력해 주세요.',
        buttons: [{ label: '확인', value: 'ok', kind: 'primary' }]
      });
      return false;
    }
    const existing = state.tracks.find((t) => t.kind === 'yt' && t.videoID === videoID);
    if (existing) {
      if (targetPlaylistID) {
        const attached = attachToPlaylist(existing.id, targetPlaylistID);
        if (attached) recordListAdd('playlist', 1, targetPlaylistID);
        savePlaylists();
      }
      playTrack(existing.id, state.activeQueueIDs.length ? state.activeQueueIDs : allQueueIDs(), true);
      showToast('이미 추가된 영상이라 바로 재생했어요.');
      return true;
    }
    const id = uuid();
    const track = {
      id,
      kind: 'yt',
      videoID,
      folder: YT_FOLDER,
      title: `YouTube (${videoID})`,
      artist: 'YouTube Audio',
      duration: 0,
      hasArtwork: false,
      addedAt: new Date().toISOString()
    };
    state.tracks.push(track);
    state.activeQueueIDs.push(id);
    recordListAdd('library', 1);
    if (targetPlaylistID && attachToPlaylist(id, targetPlaylistID)) recordListAdd('playlist', 1, targetPlaylistID);
    saveLastUpdated();
    saveTracks(); savePlaylists(); saveSessionState();
    playTrack(id, state.activeQueueIDs, true);

    // 제목/아티스트 보강 (oEmbed → 실패 시 플레이어 메타데이터가 채움)
    fetchYouTubeMeta(videoID).then((meta) => {
      if (!meta) return;
      const t = trackByID(id);
      if (!t) return;
      let changed = false;
      if (meta.title && t.title === `YouTube (${videoID})`) { t.title = meta.title; changed = true; }
      if (meta.author && t.artist === 'YouTube Audio') { t.artist = meta.author; changed = true; }
      if (changed) { saveTracks(); renderAll(); updateMediaSession(); }
    });
    return true;
  }

  /* ───────────────────────── 15. 렌더링: 공통 조각 ───────────────────────── */
  function imgTag(url) {
    return `<img src="${esc(url)}" alt="" decoding="async" onerror="this.remove()">`;
  }
  function collageInner(list) {
    if (list.length >= 4) return list.slice(0, 4).map(imgTag).join('');
    if (list.length > 0) return imgTag(list[0]);
    return `<div class="collage-placeholder">${icon('note')}</div>`;
  }
  function collageHTML(urls, sizeClass) {
    const list = (urls || []).filter(Boolean).slice(0, 4);
    return `<div class="collage collage-${sizeClass}${list.length >= 4 ? ' collage--grid' : ''}">${collageInner(list)}</div>`;
  }
  function setCollage(el, urls) {
    if (!el) return;
    const list = (urls || []).filter(Boolean).slice(0, 4);
    el.classList.toggle('collage--grid', list.length >= 4);
    el.innerHTML = collageInner(list);
  }

  function reorderBarHTML(t, playlistID, index, count) {
    const pidAttr = playlistID ? ` data-playlist-id="${esc(playlistID)}"` : '';
    const first = index <= 0;
    const last = index >= count - 1;
    return `<div class="track-reorder" role="group" aria-label="${esc(t.title)} 순번 이동">
        <button class="reorder-btn" type="button" data-action="moveUp" data-id="${esc(t.id)}"${pidAttr}${first ? ' disabled' : ''} aria-label="${esc(t.title)} 위로 이동">▲ 위로</button>
        <button class="reorder-btn" type="button" data-action="moveDown" data-id="${esc(t.id)}"${pidAttr}${last ? ' disabled' : ''} aria-label="${esc(t.title)} 아래로 이동">▼ 아래로</button>
        <button class="reorder-close" type="button" data-action="closeReorder" aria-label="순번 이동 닫기">✕</button>
      </div>`;
  }

  function trackRowHTML(t, playlistID, reorderOpts) {
    if (!t) return '';
    const isCurrent = state.currentTrackID === t.id;
    const total = Math.max(isCurrent && state.duration > 0 ? state.duration : (t.duration || 0), 1);
    const progress = isCurrent ? clamp(state.currentTime / total, 0, 1) : 0;
    const art = trackArtURL(t);
    const showWave = isCurrent && state.isPlaying;
    const canReorder = !!(reorderOpts && reorderOpts.count > 0);
    const reorderOpen = false; // v1.0.8: 위로/아래로 버튼 제거
    const rowLabel = canReorder ? `${t.title} 재생 · 탭하면 위/아래로 옮기는 버튼이 열립니다` : `${t.title} 재생`;
    return `<div class="track-row-wrap" data-track-id="${esc(t.id)}" data-playlist-id="${playlistID ? esc(playlistID) : ''}">
      <button class="track-swipe-del" type="button" data-action="swipeDelete" data-id="${esc(t.id)}" data-playlist-id="${playlistID ? esc(playlistID) : ''}" aria-label="삭제">${playlistID ? '삭제' : '파일 삭제'}</button>
      ${playlistID ? '' : `<button class="track-swipe-del track-swipe-hide" type="button" data-action="swipeHide" data-id="${esc(t.id)}">리스트에서<br>삭제</button>`}
      <div class="track-row${isCurrent ? ' is-current' : ''}" data-track-id="${esc(t.id)}" role="button" tabindex="0" aria-label="${esc(rowLabel)}">
        <div class="track-main">
          <span class="track-drag-handle" aria-label="순서 이동">⋮⋮</span>
          ${showWave ? `<span class="track-wave">${icon('waveform')}</span>` : ''}
          ${collageHTML(art ? [art] : [], 'sm')}
          <div class="track-text">
            <div class="track-title">${esc(t.title)}</div>
            <div class="track-sub">${esc(t.artist)} · ${esc(t.folder)}</div>
          </div>
          <span class="track-time">${isCurrent ? `${fmt(state.currentTime)} / ${fmt(total)}` : fmt(t.duration)}</span>
          <button class="icon-btn track-more" type="button" data-action="trackMenu" data-id="${esc(t.id)}" data-playlist-id="${playlistID ? esc(playlistID) : ''}" aria-label="곡 메뉴">${icon('more')}</button>
        </div>
        ${isCurrent ? `<div class="track-progress"><span style="width:${(progress * 100).toFixed(2)}%"></span></div>` : ''}
      </div>${reorderOpen ? '\n      ' + reorderBarHTML(t, playlistID, reorderOpts.index, reorderOpts.count) : ''}
    </div>`;
  }
  /* reorderScope가 truthy인 목록(보관함·플레이리스트 상세)은 곡을 탭하면 위/아래 이동 버튼이 열립니다. */
  /* v1.0.18: 목록은 재생 중인 곡의 다음 곡부터 (마지막 뒤에는 처음 곡으로 이어짐) */
  /* v1.0.20: 셔플은 미리 정한 순서대로 재생 → 목록이 실제 다음 곡을 보여줌 */
  const SHUFFLE_KEY = 'MP3PlayerShuffle_v1';
  let shuffleKeys = null;
  const saveShuffle = () => lsSet(SHUFFLE_KEY, JSON.stringify(shuffleKeys));
  /* v1.0.23: '리스트에서 삭제'한 곡은 파일은 두고 재생 순서에서만 제외 */
  const HIDDEN_KEY = 'MP3PlayerHidden_v1';
  let hiddenSet = null;
  function hidden() {
    if (!hiddenSet) { let a = []; try { a = JSON.parse(lsGet(HIDDEN_KEY)) || []; } catch (e) { a = []; } hiddenSet = new Set(a); }
    return hiddenSet;
  }
  const saveHidden = () => lsSet(HIDDEN_KEY, JSON.stringify(Array.from(hidden())));
  function playOrder(list) {
    const ids = hidden().size ? list.filter((id) => !hidden().has(id) || id === state.currentTrackID) : list;
    if (!state.isShuffle) {
      if (shuffleKeys || lsGet(SHUFFLE_KEY)) { shuffleKeys = null; lsRemove(SHUFFLE_KEY); }
      return ids;
    }
    if (!shuffleKeys) shuffleKeys = lsGetJSON(SHUFFLE_KEY, null) || {};
    let added = false;
    ids.forEach((id) => { if (!(id in shuffleKeys)) { shuffleKeys[id] = Math.random(); added = true; } });
    if (added) saveShuffle();
    return ids.slice().sort((a, b) => shuffleKeys[a] - shuffleKeys[b]);
  }
  function upNext(list) {
    const ids = playOrder(list);
    const k = ids.indexOf(state.currentTrackID);
    if (k < 0) return ids;
    return state.repeatMode === 'off' ? ids.slice(k + 1) : ids.slice(k + 1).concat(ids.slice(0, k));
  }
  /* 끌어서 바꾼 화면 순서를 원래 목록 순서로 되돌림 */
  function fromUpNext(shown, full) {
    const k = full.indexOf(state.currentTrackID);
    if (k < 0 || shown.includes(full[k])) return shown;
    if (state.repeatMode === 'off') return full.slice(0, k + 1).concat(shown);
    const tail = full.length - 1 - k;
    return shown.slice(tail).concat(full[k], shown.slice(0, tail));
  }
  /* 재생 중이면 조작 버튼을 큰 자켓 아래로 옮김 (검색·플레이리스트 목록에서는 하단 유지) */
  let miniHome = null;
  function placeMiniPlayer() {
    const mini = $('#miniPlayer');
    if (!miniHome) miniHome = { parent: mini.parentNode, next: mini.nextSibling };
    const inPl = state.tab === 'playlists';
    const play = inPl ? (state.selectedPlaylistID ? $('#pdPlay') : null) : (state.tab === 'search' ? null : $('#cvPlay'));
    const row = play && currentTrack() ? play.parentElement : null;
    ['#cvPlay', '#pdPlay'].forEach((sel) => { const r = $(sel).parentElement; r.style.display = r === row ? 'none' : ''; });
    mini.classList.toggle('is-inline', !!row);
    if (row) { if (mini.nextSibling !== row) row.before(mini); }
    else if (mini.parentNode !== miniHome.parent) miniHome.parent.insertBefore(mini, miniHome.next);
  }
  function rowsHTML(ids, playlistID, reorderScope) {
    if (!ids || !ids.length) return '';
    let out = '';
    const count = ids.length;
    for (let i = 0; i < count; i++) {
      const t = trackByID(ids[i]);
      if (t) out += trackRowHTML(t, playlistID, reorderScope ? { index: i, count } : null);
    }
    return out;
  }

  /* 목록 맨 밑 요약 바: 직전 추가 건수 + 총 곡수 */
  function listSummaryHTML(kind, total, playlistID) {
    const count = Math.max(0, Math.floor(Number(total) || 0));
    if (count <= 0) return '';
    const entry = (kind === 'playlist') ? (playlistID ? listSummary.playlists[playlistID] : null) : listSummary.library;
    const added = entry ? Math.max(0, Math.floor(Number(entry.added) || 0)) : 0;
    const when = (added > 0 && entry && entry.at) ? relShortLabel(entry.at) : '';
    const main = added > 0
      ? `<span class="list-summary-added">+${added}곡 추가됨</span><span class="list-summary-sep" aria-hidden="true">·</span><span class="list-summary-total">총 ${count}곡</span>`
      : `<span class="list-summary-total">총 ${count}곡</span>`;
    const sub = added > 0 ? `<div class="list-summary-when">${esc(when ? `${when} 추가` : '방금 추가')}</div>` : '';
    return `<div class="list-summary" data-summary="${esc(kind)}" role="status" aria-live="polite">
      <div class="list-summary-main">${main}</div>${sub}
    </div>`;
  }

  function emptyLibraryHTML() {
    return `<div class="empty-state">
      <div class="empty-icon">${icon('library')}</div>
      <p class="empty-title">아직 음악이 없어요</p>
      <p class="empty-desc">기기에 있는 MP3 파일을 넣거나 YouTube 링크를 추가해 보세요. 추가한 곡은 이 기기에 저장되어 앱을 다시 열어도 그대로 남아 있습니다.</p>
      <div class="empty-actions">
        <button class="btn btn--primary btn--capsule" type="button" data-action="pickFiles">MP3 파일 추가</button>
        <button class="btn btn--ghost btn--capsule" type="button" data-action="openYoutube">유튜브 오디오</button>
      </div>
    </div>`;
  }

  /* ───────────────────────── 16. 렌더링: 상단바 / 배너 / 탭 ───────────────────────── */
  function renderBanner() {
    const banner = $('#installBanner');
    if (!banner) return;
    const dismissed = lsGet(KEYS.bannerDismissed) === '1';
    const show = !isStandalone() && !dismissed;
    banner.hidden = !show;
    document.body.classList.toggle('has-banner', show);
  }

  function renderTopbar() {
    const tab = state.tab;
    const pl = (tab === 'playlists' && state.selectedPlaylistID) ? playlistByID(state.selectedPlaylistID) : null;
    const back = $('#backBtn');
    const title = $('#topbarTitle');
    const newBtn = $('#newPlaylistBtn');
    if (pl) {
      back.hidden = false;
      title.textContent = pl.name;
      newBtn.hidden = true;
    } else {
      back.hidden = true;
      title.textContent = TAB_LABELS[tab] || 'MP3Player';
      newBtn.hidden = tab !== 'playlists';
    }
    // v1.0.22: 보관함·플레이리스트 안에서는 제목 대신 정렬·선택 버튼
    const tools = tab === 'library' || !!pl;
    $('#listTools').hidden = !tools;
    title.hidden = tab === 'library' && !pl;
    $$('.tab-btn').forEach((b) => b.setAttribute('aria-current', String(b.dataset.tab === tab)));
  }

  /* ───────────────────────── 17. 렌더링: 메인 뷰 ───────────────────────── */
  function setActionRow(prefix, queueIDs, playlistID) {
    const cur = currentTrack();
    const isThisQueue = !!(cur && arraysEqual(state.activeQueueIDs, queueIDs));
    const playingThis = isThisQueue && state.isPlaying;
    const playIcon = $('#' + prefix + 'PlayIcon');
    if (playIcon) playIcon.setAttribute('href', playingThis ? '#i-pause' : '#i-play');
    const playLabel = $('#' + prefix + 'PlayLabel');
    if (playLabel) playLabel.textContent = playingThis ? '일시정지' : '재생';
    const shuf = $('#' + prefix + 'Shuffle');
    if (shuf) {
      shuf.setAttribute('aria-pressed', String(state.isShuffle));
      shuf.classList.toggle('is-active', state.isShuffle);
    }
    const rep = $('#' + prefix + 'Repeat');
    if (rep) {
      const on = state.repeatMode !== 'off';
      rep.setAttribute('aria-pressed', String(on));
      rep.classList.toggle('is-active', on);
      rep.classList.toggle('is-dim', !on);
      rep.setAttribute('aria-label', '반복 모드: ' + REPEAT_LABEL[state.repeatMode]);
    }
    const repIcon = $('#' + prefix + 'RepeatIcon');
    if (repIcon) repIcon.setAttribute('href', state.repeatMode === 'one' ? '#i-repeat-one' : '#i-repeat');
  }

  function renderMain() {
    const tab = state.tab;
    let detailPl = (tab === 'playlists' && state.selectedPlaylistID) ? playlistByID(state.selectedPlaylistID) : null;
    if (tab === 'playlists' && state.selectedPlaylistID && !detailPl) {
      state.selectedPlaylistID = null;
      detailPl = null;
    }
    const isCollection = (tab === 'home' || tab === 'library' || tab === 'search');
    $('#collectionView').hidden = !isCollection;
    $('#playlistsView').hidden = !(tab === 'playlists' && !detailPl);
    $('#detailView').hidden = !(tab === 'playlists' && !!detailPl);

    if (isCollection) renderCollectionView(tab);
    else if (tab === 'playlists' && !detailPl) renderPlaylistsView();
    else if (detailPl) renderDetailView(detailPl);
  }

  function renderCollectionView(tab) {
    const cur = currentTrack();
    const isSearch = tab === 'search';
    const list = isSearch ? filteredTracks() : state.tracks;
    const queueIDs = list.map((t) => t.id);

    const headerArts = cur
      ? (trackArtURL(cur) ? [trackArtURL(cur)] : [])
      : list.map((t) => trackArtURL(t)).filter(Boolean).slice(0, 4);
    setCollage($('#cvCollage'), headerArts);

    $('#cvTitle').textContent = cur ? cur.title : (TAB_LABELS[tab] || '보관함');
    const sub = $('#cvSubtitle');
    if (cur) { sub.hidden = false; sub.textContent = `${cur.artist} · ${cur.folder}`; }
    else { sub.hidden = true; sub.textContent = ''; }

    const meta = $('#cvMeta');
    if (isSearch) {
      meta.textContent = state.searchText.trim() ? `${list.length}곡 찾음` : `전체 ${state.tracks.length}곡`;
    } else if (list.length === 0) {
      meta.textContent = 'MP3 파일을 추가하세요';
    } else {
      meta.textContent = `${list.length}곡 · ${relLabel(state.lastUpdated)}`;
    }

    setActionRow('cv', queueIDs, null);

    const showHome = tab === 'home' && state.tracks.length > 0;
    $('#cvHome').hidden = !showHome;
    if (showHome) { renderRecent(); renderFolders(); }

    const sw = $('#cvSearchWrap');
    sw.hidden = !isSearch;
    if (isSearch) {
      const inp = $('#searchInput');
      if (document.activeElement !== inp && inp.value !== state.searchText) inp.value = state.searchText;
    }

    const trackEl = $('#cvTracks');
    trackEl.dataset.queue = 'cv';
    if (state.tracks.length === 0) {
      trackEl.innerHTML = emptyLibraryHTML();
    } else if (isSearch && !state.searchText.trim()) {
      trackEl.innerHTML = `<p class="empty-note" style="text-align:center;padding:28px 16px;">검색어를 입력하면 곡, 아티스트, 폴더에서 바로 찾아요.</p>`;
    } else if (list.length === 0) {
      trackEl.innerHTML = `<p class="empty-note" style="text-align:center;padding:28px 16px;">“${esc(state.searchText.trim())}”에 맞는 곡이 없어요.</p>`;
    } else {
      trackEl.innerHTML = rowsHTML(isSearch ? queueIDs : upNext(queueIDs), null, isSearch ? null : 'library') + listSummaryHTML('library', state.tracks.length);
    }
  }

  function renderRecent() {
    const el = $('#recentList');
    el.dataset.queue = 'recent';
    const ids = state.recentTrackIDs.slice(0, state.recentLimit);
    el.innerHTML = rowsHTML(ids, null);
    $('#recentEmpty').hidden = state.recentTrackIDs.length > 0;
    const more = $('#recentMoreBtn');
    const remaining = state.recentTrackIDs.length - ids.length;
    more.hidden = remaining <= 0;
    more.textContent = `더 보기 (${remaining}곡 남음)`;
  }

  function getFolderSummaries() {
    const localTracks = state.tracks.filter((t) => t.kind === 'local');
    const counts = new Map();
    for (const t of localTracks) counts.set(t.folder, (counts.get(t.folder) || 0) + 1);
    const out = [];
    for (const [folder, count] of counts.entries()) {
      out.push({ folder, count, entry: state.folderProgress[folder] || null, icon: 'folder' });
    }
    out.sort((a, b) => a.folder.localeCompare(b.folder, 'ko'));
    const ytTracks = state.tracks.filter((t) => t.kind === 'yt');
    if (ytTracks.length) {
      let latest = null;
      for (const t of ytTracks) {
        const e = state.folderProgress[`${YT_FOLDER}/${t.videoID}`];
        if (e && (!latest || String(e.updatedAt || '') > String(latest.updatedAt || ''))) latest = e;
      }
      out.push({ folder: YT_FOLDER, count: ytTracks.length, entry: latest, icon: 'youtube' });
    }
    return out;
  }

  function renderFolders() {
    const list = getFolderSummaries();
    const el = $('#folderList');
    $('#folderEmpty').hidden = list.length > 0;
    el.innerHTML = list.map((s) => {
      const e = s.entry;
      const hasProg = !!(e && e.duration > 0);
      const sub = hasProg ? `${s.count}곡 · ${fmt(e.time)} / ${fmt(e.duration)}` : `${s.count}곡 · 진도 기록 없음`;
      return `<div class="folder-card">
        <span class="folder-card-icon">${icon(s.icon)}</span>
        <div class="folder-card-info">
          <div class="folder-name">${esc(s.folder)}</div>
          <div class="folder-sub">${esc(sub)}</div>
        </div>
        <button class="resume-btn" type="button" data-action="resumeFolder" data-folder="${esc(s.folder)}">이어듣기</button>
      </div>`;
    }).join('');
  }

  function resumeFolder(folder) {
    let ids = [];
    let startID = null;
    if (folder === YT_FOLDER) {
      const ytTracks = state.tracks.filter((t) => t.kind === 'yt');
      ids = ytTracks.map((t) => t.id);
      const entries = Object.entries(state.folderProgress)
        .filter(([k]) => k.indexOf(YT_FOLDER + '/') === 0)
        .sort((a, b) => String(b[1] && b[1].updatedAt || '').localeCompare(String(a[1] && a[1].updatedAt || '')));
      if (entries.length) {
        const key = entries[0][0];
        const e = entries[0][1] || {};
        const vid = key.slice(YT_FOLDER.length + 1);
        const match = (e.trackID && ytTracks.find((t) => t.id === e.trackID)) || ytTracks.find((t) => t.videoID === vid);
        if (match) startID = match.id;
      }
      if (!startID) startID = ids[0] || null;
    } else {
      const folderTracks = state.tracks.filter((t) => t.kind === 'local' && t.folder === folder);
      ids = folderTracks.map((t) => t.id);
      const entry = state.folderProgress[folder];
      const match = entry && entry.trackID ? folderTracks.find((t) => t.id === entry.trackID) : null;
      startID = (match || folderTracks[0] || {}).id || null;
    }
    if (!startID) return;
    playTrack(startID, ids, true);
    showToast(`“${folder}” 이어듣기`);
  }

  function renderPlaylistsView() {
    const listEl = $('#playlistList');
    const emptyEl = $('#playlistEmpty');
    if (!state.playlists.length) {
      listEl.innerHTML = '';
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    listEl.innerHTML = state.playlists.map((pl) => {
      const arts = pl.trackIDs.map((id) => trackByID(id)).filter(Boolean).map((t) => trackArtURL(t)).filter(Boolean).slice(0, 4);
      return `<div class="playlist-row" data-playlist-id="${esc(pl.id)}" role="button" tabindex="0" aria-label="${esc(pl.name)} 열기">
        ${collageHTML(arts, 'md')}
        <div class="playlist-info">
          <div class="playlist-name">${esc(pl.name)}</div>
          <div class="playlist-count">${pl.trackIDs.length}곡 · ${esc(relLabel(pl.updatedAt))}</div>
        </div>
        <button class="icon-btn" type="button" data-action="renamePlaylist" data-id="${esc(pl.id)}" aria-label="${esc(pl.name)} 이름 변경">${icon('pencil')}</button>
        <button class="icon-btn" type="button" data-action="deletePlaylist" data-id="${esc(pl.id)}" aria-label="${esc(pl.name)} 삭제">${icon('trash')}</button>
      </div>`;
    }).join('');
  }

  function renderDetailView(pl) {
    $('#pdTitle').textContent = pl.name;
    $('#pdMeta').textContent = pl.trackIDs.length === 0 ? '이 목록이 비어 있어요' : `${pl.trackIDs.length}곡 · ${relLabel(pl.updatedAt)}`;
    const cur = currentTrack();
    const plArts = pl.trackIDs.map((id) => trackByID(id)).filter(Boolean).map((t) => trackArtURL(t)).filter(Boolean).slice(0, 4);
    const headerArts = (cur && trackArtURL(cur)) ? [trackArtURL(cur)] : plArts;
    setCollage($('#pdCollage'), headerArts);
    setActionRow('pd', pl.trackIDs.slice(), pl.id);
    const trackEl = $('#pdTracks');
    trackEl.dataset.queue = 'pd';
    if (!pl.trackIDs.length) {
      trackEl.innerHTML = `<div class="empty-state">
        <div class="empty-icon">${icon('note')}</div>
        <p class="empty-title">이 목록에 곡이 없어요</p>
        <p class="empty-desc">보관함에서 곡 오른쪽 ⋯ 메뉴의 “플레이리스트에 담기”로 곡을 넣어 보세요.</p>
      </div>`;
    } else {
      trackEl.innerHTML = rowsHTML(upNext(pl.trackIDs), pl.id, 'playlist') + listSummaryHTML('playlist', pl.trackIDs.length, pl.id);
    }
  }

  /* ───────────────────────── 18. 렌더링: 미니 플레이어 / 지금 재생 중 ───────────────────────── */
  function renderMiniPlayer() {
    const mini = $('#miniPlayer');
    const t = currentTrack();
    document.body.classList.toggle('is-playing', !!state.isPlaying); // 레코드판 회전
    if (!t) { mini.hidden = true; return; }
    mini.hidden = false;
    const art = trackArtURL(t);
    setCollage($('#miniCover'), art ? [art] : []);
    $('#miniTitle').textContent = t.title;
    $('#miniPlayIcon').setAttribute('href', state.isPlaying ? '#i-pause' : '#i-play');
    $('#miniPlay').setAttribute('aria-label', state.isPlaying ? '일시정지' : '재생');
    const mark = (sel, on) => {
      const el = $(sel);
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-pressed', String(on));
    };
    mark('#miniShuffle', !!state.isShuffle);
    mark('#miniRepeat', state.repeatMode !== 'off');
    $('#miniRepeat use').setAttribute('href', state.repeatMode === 'one' ? '#i-repeat-one' : '#i-repeat');
    $('#miniRepeat').setAttribute('aria-label', REPEAT_LABEL[state.repeatMode]);
    updateMiniTime();
  }
  function updateMiniTime() {
    const t = currentTrack();
    if (!t) return;
    const sub = $('#miniSub');
    if (sub) sub.textContent = `${t.artist} · ${fmt(state.currentTime)} / ${fmt(state.duration)} · ${fmtRate(state.playbackRate)}`;
    $('#miniElapsed').textContent = fmt(state.currentTime);
    $('#miniRemain').textContent = '-' + fmt(Math.max(0, state.duration - state.currentTime));
    const total = Math.max(state.duration, 1);
    const bar = $('#miniProgress');
    if (bar) bar.style.width = `${(clamp(state.currentTime / total, 0, 1) * 100).toFixed(2)}%`;
  }

  function renderRateChips() {
    const np = $('#npRates');
    if (np) {
      np.innerHTML = NP_RATES.map((r) => `<button class="rate-chip${Math.abs(state.playbackRate - r) < 0.01 ? ' is-selected' : ''}" type="button" data-np-rate="${r}" aria-pressed="${Math.abs(state.playbackRate - r) < 0.01}">${fmtRate(r)}</button>`).join('');
    }
    const sc = $('#rateChips');
    if (sc) {
      sc.innerHTML = QUICK_RATES.map((r) => `<button class="rate-chip${Math.abs(state.playbackRate - r) < 0.01 ? ' is-selected' : ''}" type="button" data-rate="${r}">${fmtRate(r)}</button>`).join('');
    }
    const range = $('#rateRange');
    if (range && document.activeElement !== range) range.value = String(state.playbackRate);
    const out = $('#rateOut');
    if (out) out.textContent = fmtRate(state.playbackRate);
  }
  function updateRateUI() {
    $$('#npRates [data-np-rate], #rateChips [data-rate]').forEach((b) => {
      const r = parseFloat(b.dataset.npRate || b.dataset.rate);
      const sel = Math.abs(state.playbackRate - r) < 0.01;
      b.classList.toggle('is-selected', sel);
      if (b.dataset.npRate) b.setAttribute('aria-pressed', String(sel));
    });
    const range = $('#rateRange');
    if (range) range.value = String(state.playbackRate);
    const out = $('#rateOut');
    if (out) out.textContent = fmtRate(state.playbackRate);
  }

  function renderNowPlaying() {
    const t = currentTrack();
    const npTitle = $('#npTitle');
    if (npTitle) npTitle.textContent = t ? t.title : '재생 중 아님';
    const npArtist = $('#npArtist');
    if (npArtist) npArtist.textContent = t ? `${t.artist} · ${t.folder}` : '';
    const npCover = $('#npCover');
    if (npCover) {
      const art = t ? trackArtURL(t) : null;
      setCollage(npCover, art ? [art] : []);
    }
    // YouTube 영상 보기 버튼
    const vbtn = $('#npVideoBtn');
    const spacer = $('#npHeaderSpacer');
    if (vbtn) {
      const canVideo = !!(t && t.kind === 'yt' && state.ytActive && state.ytPlayerPresent);
      vbtn.hidden = !canVideo;
      if (spacer) spacer.hidden = canVideo;
      if (!canVideo && state.ytVideoOn) setYtVideoOn(false);
      else {
        vbtn.setAttribute('aria-pressed', String(state.ytVideoOn));
        const lbl = $('#npVideoLabel');
        if (lbl) lbl.textContent = state.ytVideoOn ? '영상 숨기기' : '영상 보기';
      }
    }
    // 재생 버튼
    const playIcon = $('#npPlayIcon');
    if (playIcon) playIcon.setAttribute('href', state.isPlaying ? '#i-pause' : '#i-play');
    const npPlay = $('#npPlay');
    if (npPlay) npPlay.setAttribute('aria-label', state.isPlaying ? '일시정지' : '재생');

    // A-B 버튼
    const btnA = $('#npBtnA'); const btnB = $('#npBtnB'); const btnAB = $('#npBtnAB');
    if (btnA) btnA.classList.toggle('is-active', state.abStart != null && state.abEnd == null);
    if (btnB) btnB.classList.toggle('is-active', state.abEnd != null);
    if (btnAB) btnAB.setAttribute('aria-pressed', String(state.abLoopEnabled));
    const status = $('#npABStatus');
    if (status) {
      status.classList.remove('is-a', 'is-loop');
      if (state.abStart != null && state.abEnd != null) {
        status.textContent = `구간: ${fmt(state.abStart)} ~ ${fmt(state.abEnd)}${state.abLoopEnabled ? ' · 반복 중' : ''}`;
        if (state.abLoopEnabled) status.classList.add('is-loop');
      } else if (state.abStart != null) {
        status.textContent = `A 지점: ${fmt(state.abStart)} · B를 지정하세요`;
        status.classList.add('is-a');
      } else {
        status.textContent = '';
      }
    }

    renderRateChips();

    const shuf = $('#npShuffle');
    if (shuf) {
      shuf.setAttribute('aria-pressed', String(state.isShuffle));
      const lbl = $('#npShuffleLabel');
      if (lbl) lbl.textContent = state.isShuffle ? '셔플 켜짐' : '셔플 꺼짐';
    }
    const rep = $('#npRepeat');
    if (rep) {
      const on = state.repeatMode !== 'off';
      rep.setAttribute('aria-pressed', String(on));
      const lbl = $('#npRepeatLabel');
      if (lbl) lbl.textContent = REPEAT_LABEL[state.repeatMode];
      const repIcon = $('#npRepeatIcon');
      if (repIcon) repIcon.setAttribute('href', state.repeatMode === 'one' ? '#i-repeat-one' : '#i-repeat');
    }
    // v1.0.7: 취침 타이머 상태/선택 강조(관리 메뉴와 같은 상태를 공유)
    updateSleepUI();
  }

  function updateTimelineUI() {
    const total = state.duration > 0 ? state.duration : 0;
    const ratio = total > 0 ? clamp(state.currentTime / total, 0, 1) : 0;
    const pct = (ratio * 100).toFixed(2) + '%';
    const fill = $('#npFill'); const thumb = $('#npThumb');
    if (fill) fill.style.width = pct;
    if (thumb) thumb.style.left = pct;

    const a = state.abStart; const b = state.abEnd;
    const pinA = $('#npPinA'); const pinB = $('#npPinB'); const band = $('#npABBand');
    if (pinA) {
      if (a != null && total > 0) { pinA.hidden = false; pinA.style.left = (clamp(a / total, 0, 1) * 100).toFixed(2) + '%'; }
      else pinA.hidden = true;
    }
    if (pinB) {
      if (b != null && total > 0) { pinB.hidden = false; pinB.style.left = (clamp(b / total, 0, 1) * 100).toFixed(2) + '%'; }
      else pinB.hidden = true;
    }
    if (band) {
      if (a != null && b != null && b > a && total > 0) {
        band.style.opacity = '1';
        band.style.left = (clamp(a / total, 0, 1) * 100).toFixed(2) + '%';
        band.style.width = (clamp((b - a) / total, 0, 1) * 100).toFixed(2) + '%';
      } else {
        band.style.opacity = '0';
      }
    }
    const tc = $('#npTimeCur'); if (tc) tc.textContent = fmt(state.currentTime);
    const tt = $('#npTimeTotal'); if (tt) tt.textContent = fmt(total);
    const ta = $('#npTimeA');
    if (ta) { if (a != null) { ta.hidden = false; ta.textContent = `A ${fmt(a)}`; } else ta.hidden = true; }
    const tb = $('#npTimeB');
    if (tb) { if (b != null) { tb.hidden = false; tb.textContent = `B ${fmt(b)}`; } else tb.hidden = true; }
    const tl = $('#npTimeline');
    if (tl) {
      tl.setAttribute('aria-valuemin', '0');
      tl.setAttribute('aria-valuemax', String(Math.round(total)));
      tl.setAttribute('aria-valuenow', String(Math.round(state.currentTime)));
      tl.setAttribute('aria-valuetext', `${fmt(state.currentTime)} / ${fmt(total)}`);
    }
  }

  function updateTimeUI() {
    const cur = currentTrack();
    if (cur) updateMiniTime();
    const total = Math.max(state.duration, 1);
    const progress = clamp(state.currentTime / total, 0, 1);
    $$('.track-row.is-current').forEach((row) => {
      const timeEl = row.querySelector('.track-time');
      if (timeEl) timeEl.textContent = `${fmt(state.currentTime)} / ${fmt(total)}`;
      const bar = row.querySelector('.track-progress span');
      if (bar) bar.style.width = (progress * 100).toFixed(2) + '%';
    });
    updateTimelineUI();
  }

  function openNowPlaying() {
    if (!currentTrack()) return;
    renderNowPlaying();
    updateTimeUI();
    openOverlay('#nowPlaying');
  }

  function renderAll() {
    renderBanner();
    renderTopbar();
    renderMain();
    renderMiniPlayer();
    placeMiniPlayer();
    renderNowPlaying();
    updateTimeUI();
    // v1.0.7: 상태가 바뀔 때마다 다른 창/탭/백그라운드 컨텍스트와 재생 상태를 공유
    broadcastSyncState(false);
  }

  /* ───────────────────────── 19. YouTube 영상 보기 위치 ───────────────────────── */
  function setYtVideoOn(on) {
    const t = currentTrack();
    const allowed = !!(on && t && t.kind === 'yt' && state.ytActive && state.ytPlayerPresent);
    state.ytVideoOn = allowed;
    document.body.classList.toggle('yt-video-on', allowed);
    const host = $('#ytHost');
    if (!host) return;
    if (allowed) {
      const cover = $('#npCover').getBoundingClientRect();
      const wrap = $('#npCoverWrap').getBoundingClientRect();
      let w = Math.max(120, cover.width || 224);
      let h = w * 9 / 16;
      if (h > (wrap.height || 224)) { h = wrap.height || 224; w = h * 16 / 9; }
      const left = wrap.left + (wrap.width - w) / 2;
      const top = wrap.top + (wrap.height - h) / 2;
      host.style.left = `${Math.round(left)}px`;
      host.style.top = `${Math.round(top)}px`;
      host.style.width = `${Math.round(w)}px`;
      host.style.height = `${Math.round(h)}px`;
    } else {
      host.style.left = '0px';
      host.style.top = '0px';
      host.style.width = '320px';
      host.style.height = '180px';
    }
    const btn = $('#npVideoBtn');
    if (btn && !btn.hidden) {
      btn.setAttribute('aria-pressed', String(allowed));
      const lbl = $('#npVideoLabel');
      if (lbl) lbl.textContent = allowed ? '영상 숨기기' : '영상 보기';
    }
  }

  /* ───────────────────────── 20. 오버레이 / 모달 / 토스트 ───────────────────────── */
  const overlayStack = [];
  let lastFocus = null;
  let modalResolver = null;

  function openOverlay(sel) {
    const el = $(sel);
    if (!el || !el.hidden) return;
    lastFocus = document.activeElement;
    el.hidden = false;
    overlayStack.push(sel);
    requestAnimationFrame(() => {
      const target = el.querySelector('input:not([hidden]), button:not([hidden]):not([disabled])');
      if (target) { try { target.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    });
  }
  function closeOverlay(sel) {
    const el = $(sel);
    if (!el || el.hidden) return;
    el.hidden = true;
    const i = overlayStack.lastIndexOf(sel);
    if (i >= 0) overlayStack.splice(i, 1);
    if (sel === '#nowPlaying') {
      state.dragging = false;
      if (state.ytVideoOn) setYtVideoOn(false);
      // 스와이프로 내리던 도중 닫힘 등 → 시트 위치/투명도 원복
      const npSheet = el.querySelector('.np-sheet');
      if (npSheet) { npSheet.style.transform = ''; npSheet.style.transition = ''; npSheet.classList.remove('is-dragging'); }
      el.style.opacity = '';
    }
    if (lastFocus && document.contains(lastFocus) && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }
  function closeTopmost() {
    if (!overlayStack.length) return false;
    const top = overlayStack[overlayStack.length - 1];
    if (top === '#modalBackdrop') resolveModal(null);
    else closeOverlay(top);
    return true;
  }

  function openModal(opts) {
    return new Promise((resolve) => {
      modalResolver = resolve;
      const bd = $('#modalBackdrop');
      $('#modalTitle').textContent = opts.title || '';
      const msg = $('#modalMessage');
      const text = opts.message || '';
      msg.textContent = text;
      msg.hidden = !text;

      const extra = $('#modalExtra');
      extra.innerHTML = '';
      let hasExtra = false;
      if (Array.isArray(opts.steps) && opts.steps.length) {
        hasExtra = true;
        const ol = document.createElement('ol');
        ol.className = 'modal-steps';
        opts.steps.forEach((step, idx) => {
          const li = document.createElement('li');
          const num = document.createElement('span');
          num.className = 'step-num';
          num.textContent = String(idx + 1);
          const span = document.createElement('span');
          span.textContent = step;
          li.appendChild(num); li.appendChild(span);
          ol.appendChild(li);
        });
        extra.appendChild(ol);
      }
      if (opts.note) {
        hasExtra = true;
        const p = document.createElement('p');
        p.className = 'modal-note';
        p.textContent = opts.note;
        extra.appendChild(p);
      }
      extra.hidden = !hasExtra;

      const input = $('#modalInput');
      if (opts.input) {
        input.hidden = false;
        input.type = opts.input.type || 'text';
        input.value = opts.input.value || '';
        input.placeholder = opts.input.placeholder || '';
        input.maxLength = opts.input.maxLength || 60;
      } else {
        input.hidden = true;
        input.value = '';
      }

      const actions = $('#modalActions');
      actions.innerHTML = '';
      const buttons = Array.isArray(opts.buttons) && opts.buttons.length ? opts.buttons : [{ label: '확인', value: 'ok', kind: 'primary' }];
      buttons.forEach((b, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn btn--${b.kind || 'default'}`;
        btn.textContent = b.label;
        btn.addEventListener('click', () => {
          resolveModal({ value: b.value, inputValue: input.hidden ? null : input.value });
        });
        actions.appendChild(btn);
        if (idx === buttons.length - 1) btn.dataset.primary = '1';
      });

      bd.hidden = false;
      overlayStack.push('#modalBackdrop');
      requestAnimationFrame(() => {
        if (!input.hidden) { try { input.focus({ preventScroll: true }); input.select(); } catch (e) { /* ignore */ } }
        else {
          const primary = actions.querySelector('[data-primary]');
          if (primary) { try { primary.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
        }
      });
    });
  }
  function resolveModal(result) {
    const bd = $('#modalBackdrop');
    if (bd.hidden) return;
    bd.hidden = true;
    const i = overlayStack.lastIndexOf('#modalBackdrop');
    if (i >= 0) overlayStack.splice(i, 1);
    const r = modalResolver;
    modalResolver = null;
    if (r) r(result);
    if (lastFocus && document.contains(lastFocus) && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
  }
  function confirmModal(opts) {
    return openModal({
      title: opts.title,
      message: opts.message,
      steps: opts.steps,
      buttons: [
        { label: opts.cancelLabel || '취소', value: false, kind: 'ghost' },
        { label: opts.confirmLabel || '확인', value: true, kind: opts.danger ? 'danger' : 'primary' }
      ]
    }).then((r) => !!(r && r.value === true));
  }
  function promptModal(opts) {
    return openModal({
      title: opts.title,
      message: opts.message,
      input: { value: (opts.input && opts.input.value) || '', placeholder: (opts.input && opts.input.placeholder) || '', maxLength: (opts.input && opts.input.maxLength) || 60 },
      buttons: [
        { label: opts.cancelLabel || '취소', value: null, kind: 'ghost' },
        { label: opts.confirmLabel || '확인', value: 'ok', kind: 'primary' }
      ]
    }).then((r) => ((r && r.value === 'ok') ? String(r.inputValue == null ? '' : r.inputValue).trim() : null));
  }

  let toastTimer = null;
  function showToast(message, opts) {
    opts = opts || {};
    const el = $('#toast');
    if (!el) return;
    el.innerHTML = '';
    const span = document.createElement('span');
    span.className = 'toast-msg';
    span.textContent = message;
    el.appendChild(span);
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', () => { hideToast(); opts.onAction(); });
      el.appendChild(btn);
    }
    el.hidden = false;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, opts.duration || 2800);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    const el = $('#toast');
    if (el) el.hidden = true;
  }

  /* ───────────────────────── 21. 테마 ───────────────────────── */
  let darkQuery = null;
  try { darkQuery = window.matchMedia('(prefers-color-scheme: dark)'); } catch (e) { darkQuery = null; }

  function resolvedTheme(pref) {
    if (pref === 'dark') return 'dark';
    if (pref === 'light') return 'light';
    return (darkQuery && darkQuery.matches) ? 'dark' : 'light';
  }
  function applyTheme(pref) {
    state.themePref = (pref === 'dark' || pref === 'light' || pref === 'system') ? pref : 'system';
    const resolved = resolvedTheme(state.themePref);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    // 상태바 색 동기화: 시스템일 때는 HTML의 media 설정을 그대로, 수동 선택 시 명시 색으로 고정
    const metas = $$('meta[name="theme-color"]');
    if (metas.length >= 2) {
      if (state.themePref === 'system') {
        metas[0].setAttribute('media', '(prefers-color-scheme: dark)');
        metas[0].setAttribute('content', '#09090b');
        metas[1].setAttribute('media', '(prefers-color-scheme: light)');
        metas[1].setAttribute('content', '#f4f4f5');
      } else {
        metas[0].setAttribute('media', 'all');
        metas[0].setAttribute('content', resolved === 'dark' ? '#09090b' : '#f4f4f5');
        metas[1].setAttribute('media', 'not all');
        metas[1].setAttribute('content', resolved === 'dark' ? '#09090b' : '#f4f4f5');
      }
    }
    updateThemeSegUI();
  }
  function setThemePref(pref) {
    applyTheme(pref);
    lsSet(KEYS.theme, state.themePref);
  }
  function updateThemeSegUI() {
    $$('#themeSeg [data-theme-choice]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.themeChoice === state.themePref));
    });
  }

  /* ───────────────────────── 22. 설정 / 저장공간 / 초기화 ───────────────────────── */
  async function measureAppBytes() {
    let total = 0;
    try {
      const keys = await idbKeys();
      for (const key of keys) {
        const rec = await idbGet(key);
        if (rec) {
          if (rec.blob && rec.blob.size) total += rec.blob.size;
          if (rec.artwork && rec.artwork.size) total += rec.artwork.size;
        }
      }
    } catch (e) { /* ignore */ }
    return total;
  }

  async function refreshStorageInfo() {
    let usage = 0; let quota = 0; let supported = false;
    try {
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        usage = est.usage || 0;
        quota = est.quota || 0;
        supported = true;
      }
    } catch (e) { supported = false; }
    const appBytes = await measureAppBytes();
    const usedShown = Math.max(appBytes, 0);
    const usedEl = $('#stUsed');
    if (usedEl) usedEl.textContent = (supported || appBytes > 0) ? formatBytes(usedShown) : '확인 불가';
    const quotaEl = $('#stQuota');
    if (quotaEl) quotaEl.textContent = supported ? formatBytes(quota) : '확인 불가';
    const pct = (quota > 0) ? Math.min(100, (Math.max(usedShown, usage) / quota) * 100) : 0;
    const bar = $('#stBar');
    if (bar) bar.style.width = `${pct > 0 ? Math.max(pct, 1.5) : 0}%`;
    const countsEl = $('#stCounts');
    if (countsEl) {
      const localCount = state.tracks.filter((t) => t.kind === 'local').length;
      const ytCount = state.tracks.length - localCount;
      countsEl.textContent = `곡 ${state.tracks.length}개 (MP3 ${localCount} · YouTube ${ytCount}) · 목록 ${state.playlists.length}개`;
    }
  }

  function openSettings() {
    updateThemeSegUI();
    renderRateChips();
    openOverlay('#settingsSheet');
    refreshStorageInfo();
  }

  async function resetAllData() {
    // 재생 완전 정지 + 오브젝트 URL 해제
    if (isFollower()) leaveFollowerForLocalPlayback();
    stopEverything();
    if (state.ytActive) { state.ytActive = false; }
    artworkURLs.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } });
    artworkURLs.clear();
    for (const key of ALL_STORAGE_KEYS) lsRemove(key);
    try {
      if (dbPromise) {
        const db = await dbPromise.catch(() => null);
        if (db && typeof db.close === 'function') db.close();
      }
    } catch (e) { /* ignore */ }
    dbPromise = null;
    await idbDeleteDatabase();

    state.tracks = [];
    state.playlists = [defaultPlaylist('발라드')];
    state.activeQueueIDs = [];
    state.currentTrackID = null;
    state.recentTrackIDs = [];
    state.folderProgress = {};
    state.abRegions = {};
    state.playbackRate = 1.0;
    state.isPlaying = false;
    state.isShuffle = false;
    state.repeatMode = 'all';
    state.currentTime = 0;
    state.duration = 0;
    state.abStart = null;
    state.abEnd = null;
    state.abLoopEnabled = false;
    state.searchText = '';
    state.selectedPlaylistID = null;
    state.reorder = null;
    listSummary.library = { added: 0, at: null };
    listSummary.playlists = {};
    state.lastUpdated = new Date().toISOString();
    state.recentLimit = 30;
    state.ytActive = false;
    state.ytWantedPlaying = false;
    state.ytPlayerPresent = false;
    state.ytVideoOn = false;
    state.audioReady = false;
    document.body.classList.remove('yt-video-on');

    try { audioEl.removeAttribute('src'); audioEl.load(); } catch (e) { /* ignore */ }
    try { ytStop(); yt.pendingLoad = null; } catch (e) { /* ignore */ }
    const searchInput = $('#searchInput');
    if (searchInput) searchInput.value = '';
    if (state.tab === 'playlists') state.selectedPlaylistID = null;

    applyTheme('system');
    closeOverlay('#settingsSheet');
    renderAll();
    updateMediaSession();
    showToast('모든 데이터를 초기화했어요.');
  }

  /* ───────────────────────── 23. 설치 안내 ───────────────────────── */
  function openInstallGuide() {
    if (isStandalone()) {
      openModal({
        title: '홈 화면에 추가',
        message: '지금은 이미 독립 앱(standalone) 모드로 실행 중이에요. 홈 화면의 MP3Player 아이콘으로 실행하면 이렇게 주소창 없는 전체화면 앱으로 열립니다.',
        buttons: [{ label: '확인', value: 'ok', kind: 'primary' }]
      });
      return;
    }
    const p = platformInfo();
    let steps;
    if (p.ios) {
      steps = [
        'Safari에서 이 페이지를 연 상태에서 공유 버튼(□↑)을 탭하세요.',
        '아래로 내려 “홈 화면에 추가”를 선택하세요.',
        '오른쪽 위 “추가”를 탭하면 홈 화면에 MP3Player 아이콘이 생깁니다.',
        '홈 화면의 MP3Player 아이콘으로 실행하면 주소창 없는 전체화면 앱으로 열립니다.'
      ];
    } else if (p.android) {
      steps = [
        'Chrome에서 이 페이지를 연 상태에서 오른쪽 위 메뉴(⋮)를 탭하세요.',
        '“앱 설치” 또는 “홈 화면에 추가”를 선택하세요.',
        '홈 화면의 MP3Player 아이콘으로 실행하면 독립 앱처럼 열립니다.'
      ];
    } else {
      steps = [
        'Chrome 또는 Edge 주소창 오른쪽의 설치 아이콘(또는 메뉴의 “앱 설치”)을 클릭하세요.',
        '설치된 MP3Player 앱을 열면 주소창 없는 독립 창으로 실행됩니다.'
      ];
    }
    openModal({
      title: '홈 화면에 추가',
      message: '',
      steps,
      note: 'Safari 탭이 아니라 홈 화면의 MP3Player 아이콘으로 실행해야 단독 앱처럼 열립니다. 이 페이지는 HTTPS 주소로 열려 있어야 홈 화면 추가·오프라인 캐시가 동작합니다.',
      buttons: [{ label: '확인', value: 'ok', kind: 'primary' }]
    });
  }

  /* ───────────────────────── 24. 타임라인 드래그 ───────────────────────── */
  function initTimeline() {
    const el = $('#npTimeline');
    if (!el) return;
    let activePointer = null;
    const ratioFromEvent = (e) => {
      const rect = el.getBoundingClientRect();
      if (!rect.width) return 0;
      return clamp((e.clientX - rect.left) / rect.width, 0, 1);
    };
    const preview = (ratio) => {
      if (!(state.duration > 0)) return;
      state.currentTime = ratio * state.duration;
      updateTimelineUI();
      const tc = $('#npTimeCur');
      if (tc) tc.textContent = fmt(state.currentTime);
    };
    el.addEventListener('pointerdown', (e) => {
      if (!currentTrack() || !(state.duration > 0)) return;
      activePointer = e.pointerId;
      state.dragging = true;
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      preview(ratioFromEvent(e));
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => {
      if (!state.dragging || e.pointerId !== activePointer) return;
      preview(ratioFromEvent(e));
    });
    const finish = (e, commit) => {
      if (!state.dragging) return;
      if (e && activePointer != null && e.pointerId !== activePointer) return;
      state.dragging = false;
      activePointer = null;
      try { if (e && el.releasePointerCapture) el.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      if (commit && e && state.duration > 0) seekTo(ratioFromEvent(e) * state.duration);
      else if (commit) seekTo(state.currentTime);
      else { state.currentTime = currentActualTime(); updateTimeUI(); }
    };
    el.addEventListener('pointerup', (e) => finish(e, true));
    el.addEventListener('pointercancel', (e) => finish(e, false));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); seekBy(-5); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekBy(5); }
    });
  }

  /* ───────────────────────── 25. 액션 시트 / 담기 시트 ───────────────────────── */
  function openTrackMenu(trackID, contextPlaylistID) {
    const t = trackByID(trackID);
    if (!t) return;
    state.actionContext = { trackID, contextPlaylistID: contextPlaylistID || null };
    $('#actionTitle').textContent = '곡 메뉴';
    const items = [
      { key: 'play', icon: 'play', label: '바로 재생' },
      { key: 'assign', icon: 'folder-plus', label: '플레이리스트에 담기' }
    ];
    if (contextPlaylistID) items.push({ key: 'removeFromPlaylist', icon: 'close', label: '이 목록에서 빼기', danger: true });
    else items.push({ key: 'deleteTrack', icon: 'trash', label: '보관함에서 삭제', danger: true });
    const list = $('#actionList');
    list.innerHTML = `<p class="action-title-sub">${esc(t.title)} · ${esc(t.artist)}</p>` + items.map((it) =>
      `<button class="action-item${it.danger ? ' action-item--danger' : ''}" type="button" data-action-item="${it.key}">${icon(it.icon)}<span>${esc(it.label)}</span></button>`
    ).join('');
    openOverlay('#actionSheet');
  }

  function handleActionItem(key) {
    const ctx = state.actionContext;
    if (!ctx) return;
    const { trackID, contextPlaylistID } = ctx;
    if (key === 'play') {
      closeOverlay('#actionSheet');
      let queue;
      if (contextPlaylistID) {
        const pl = playlistByID(contextPlaylistID);
        queue = pl ? pl.trackIDs.slice() : null;
      } else {
        queue = visibleQueueIDs();
      }
      if (!queue || !queue.length) queue = allQueueIDs();
      playTrack(trackID, queue, true);
    } else if (key === 'assign') {
      closeOverlay('#actionSheet');
      openAssignSheet(trackID);
    } else if (key === 'removeFromPlaylist' && contextPlaylistID) {
      closeOverlay('#actionSheet');
      toggleTrackInPlaylist(trackID, contextPlaylistID);
      renderAll();
      showToast('목록에서 뺐어요.');
    } else if (key === 'deleteTrack') {
      closeOverlay('#actionSheet');
      const t = trackByID(trackID);
      if (!t) return;
      confirmModal({
        title: '보관함에서 삭제',
        message: `“${t.title}”을(를) 보관함에서 삭제할까요?\n이 기기에 저장된 파일도 함께 삭제됩니다.`,
        confirmLabel: '삭제',
        danger: true
      }).then((ok) => { if (ok) removeTrack(trackID); });
    }
  }

  function openAssignSheet(trackID) {
    const t = trackByID(trackID);
    if (!t) return;
    state.assignTrackID = trackID;
    $('#assignTrackName').textContent = `${t.title} · ${t.artist}`;
    renderAssignList();
    openOverlay('#assignSheet');
  }
  function renderAssignList() {
    const t = trackByID(state.assignTrackID);
    const list = $('#assignList');
    if (!state.playlists.length) {
      list.innerHTML = '<p class="assign-empty">아직 플레이리스트가 없어요. 아래에서 새로 만들어 담아 보세요.</p>';
      return;
    }
    list.innerHTML = state.playlists.map((pl) => {
      const included = !!(t && pl.trackIDs.includes(t.id));
      return `<button class="assign-row${included ? ' is-included' : ''}" type="button" data-assign-playlist="${esc(pl.id)}" aria-pressed="${included}">
        <span class="assign-check">${icon('check')}</span>
        <span class="assign-name">${esc(pl.name)}</span>
        <span class="assign-count">${pl.trackIDs.length}곡</span>
      </button>`;
    }).join('');
  }

  /* ───────────────────────── 26. 플레이리스트 프롬프트 ───────────────────────── */
  async function promptNewPlaylist(onCreated) {
    const name = await promptModal({ title: '새 플레이리스트', input: { value: '', placeholder: '이름 (예: 드라이브)' }, confirmLabel: '만들기' });
    if (name == null) return null;
    if (!name) { showToast('이름을 입력해 주세요.'); return null; }
    const pl = createPlaylist(name);
    renderAll();
    if (typeof onCreated === 'function') onCreated(pl);
    return pl;
  }
  async function promptRenamePlaylist(id) {
    const pl = playlistByID(id);
    if (!pl) return;
    const name = await promptModal({ title: '플레이리스트 이름 변경', input: { value: pl.name, placeholder: '이름 (예: 드라이브)' }, confirmLabel: '저장' });
    if (name == null) return;
    if (!name) { showToast('이름을 입력해 주세요.'); return; }
    renamePlaylist(id, name);
    renderAll();
    showToast('이름을 바꿨어요.');
  }
  async function confirmDeletePlaylist(id) {
    const pl = playlistByID(id);
    if (!pl) return;
    const ok = await confirmModal({
      title: '플레이리스트 삭제',
      message: `“${pl.name}” 목록을 삭제할까요?\n곡 자체는 보관함에 그대로 남습니다.`,
      confirmLabel: '삭제',
      danger: true
    });
    if (!ok) return;
    deletePlaylist(id);
    renderAll();
    showToast('플레이리스트를 삭제했어요.');
  }

  /* ───────────────────────── 27. YouTube 추가 시트 / 설정 UI ───────────────────────── */
  function openYouTubeSheet() {
    state.ytTargetPlaylistID = (state.tab === 'playlists' && state.selectedPlaylistID) ? state.selectedPlaylistID : null;
    const input = $('#ytUrlInput');
    input.value = '';
    openOverlay('#ytSheet');
    setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }, 180);
  }
  async function submitYouTubeSheet() {
    const input = $('#ytUrlInput');
    const val = input.value.trim();
    if (!val) { showToast('유튜브 링크를 입력해 주세요.'); return; }
    const target = state.ytTargetPlaylistID;
    state.ytTargetPlaylistID = null;
    closeOverlay('#ytSheet');
    await addYouTubeTrack(val, target);
  }
  async function pasteIntoYouTubeInput() {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') throw new Error('no clipboard');
      const txt = await navigator.clipboard.readText();
      if (txt && txt.trim()) {
        $('#ytUrlInput').value = txt.trim();
        $('#ytUrlInput').focus();
      } else showToast('클립보드가 비어 있어요.');
    } catch (e) {
      showToast('붙여넣기가 허용되지 않았어요. 입력칸을 길게 눌러 붙여넣어 주세요.');
    }
  }

  let addMenuOpen = false;
  function toggleAddMenu(force) {
    const menu = $('#addMenu');
    const btn = $('#addBtn');
    const open = (typeof force === 'boolean') ? force : !addMenuOpen;
    addMenuOpen = open;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  }

  function triggerFilePicker(targetPlaylistID) {
    state.pendingPickerTarget = targetPlaylistID || null;
    const fi = $('#fileInput');
    fi.value = '';
    try { fi.click(); } catch (e) { /* ignore */ }
  }

  /* ───────────────────────── 28. 이벤트 바인딩 ───────────────────────── */
  function wireActionRow(prefix, getQueueIDs, getPlaylistID) {
    const shuf = $('#' + prefix + 'Shuffle');
    if (shuf) shuf.addEventListener('click', () => {
      state.isShuffle = !state.isShuffle;
      renderAll();
      showToast(state.isShuffle ? '셔플 켜짐' : '셔플 꺼짐', { duration: 1300 });
    });
    const rep = $('#' + prefix + 'Repeat');
    if (rep) rep.addEventListener('click', () => {
      state.repeatMode = nextRepeat(state.repeatMode);
      renderAll();
      showToast('반복: ' + REPEAT_LABEL[state.repeatMode], { duration: 1300 });
    });
    const play = $('#' + prefix + 'Play');
    if (play) play.addEventListener('click', () => {
      const queueIDs = getQueueIDs();
      if (!queueIDs.length) { triggerFilePicker(getPlaylistID()); return; }
      const cur = currentTrack();
      if (cur && arraysEqual(state.activeQueueIDs, queueIDs)) { togglePlay(); return; }
      const startID = state.isShuffle ? queueIDs[Math.floor(Math.random() * queueIDs.length)] : queueIDs[0];
      playTrack(startID, queueIDs, true);
    });
  }

  function queueForContainer(container) {
    const kind = container && container.dataset ? container.dataset.queue : '';
    if (kind === 'recent') return state.recentTrackIDs.slice();
    if (kind === 'pd') {
      const pl = playlistByID(state.selectedPlaylistID);
      return pl ? pl.trackIDs.slice() : [];
    }
    return visibleQueueIDs();
  }

  function bindEvents() {
    /* ── 상단 바 ── */
    $('#backBtn').addEventListener('click', () => { state.selectedPlaylistID = null; state.reorder = null; renderAll(); const m = $('#main'); if (m) m.scrollTop = 0; });
    $('#newPlaylistBtn').addEventListener('click', () => { promptNewPlaylist(); });
    $('#settingsBtn').addEventListener('click', () => { toggleAddMenu(false); openSettings(); });
    $('#addBtn').addEventListener('click', (e) => { e.stopPropagation(); toggleAddMenu(); });
    document.addEventListener('click', (e) => {
      if (addMenuOpen && !e.target.closest('.menu-wrap')) toggleAddMenu(false);
    });
    $('#addMenu').addEventListener('click', (e) => {
      const item = e.target.closest('[data-menu]');
      if (!item) return;
      toggleAddMenu(false);
      const kind = item.dataset.menu;
      if (kind === 'pickFiles') {
        const target = (state.tab === 'playlists' && state.selectedPlaylistID) ? state.selectedPlaylistID : null;
        triggerFilePicker(target);
      } else if (kind === 'addYouTube') {
        openYouTubeSheet();
      }
    });

    /* ── 설치 배너 ── */
    $('#installHowBtn').addEventListener('click', openInstallGuide);
    $('#installCloseBtn').addEventListener('click', () => { lsSet(KEYS.bannerDismissed, '1'); renderBanner(); });

    /* ── 탭 바 ── */
    $$('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        toggleAddMenu(false);
        if (tab === 'playlists') state.selectedPlaylistID = null;
        else state.selectedPlaylistID = null;
        state.tab = tab;
        state.reorder = null;
        renderAll();
        const m = $('#main'); if (m) m.scrollTop = 0;
      });
    });

    /* ── 메인 영역 (이벤트 위임) ── */
    const main = $('#main');
    main.addEventListener('click', (e) => {
      const actionEl = e.target.closest('[data-action]');
      if (actionEl) {
        const action = actionEl.dataset.action;
        if (action === 'swipeHide') {
          e.stopPropagation();
          hidden().add(actionEl.dataset.id); saveHidden(); renderAll();
          showToast('리스트에서 뺐어요. 파일은 남아 있습니다.');
          return;
        }
        if (action === 'swipeDelete') {
          e.stopPropagation();
          const tid = actionEl.dataset.id;
          const pid = actionEl.dataset.playlistId || '';
          const t = trackByID(tid);
          confirmModal({
            title: pid ? '플레이리스트에서 뺄까요?' : '보관함에서 삭제',
            message: t ? `“${t.title}”을(를) ${pid ? '이 목록에서 뺄까요?' : '보관함에서 삭제할까요?'}` : '선택한 곡을 삭제할까요?',
            confirmLabel: '삭제',
            danger: true
          }).then((ok) => {
            if (!ok) return;
            if (pid) { toggleTrackInPlaylist(tid, pid); renderAll(); showToast('목록에서 뺐어요.'); }
            else { removeTrack(tid); }
          });
          return;
        }
        if (action === 'trackMenu') {
          e.stopPropagation();
          openTrackMenu(actionEl.dataset.id, actionEl.dataset.playlistId || null);
          return;
        }
        if (action === 'renamePlaylist') { e.stopPropagation(); promptRenamePlaylist(actionEl.dataset.id); return; }
        if (action === 'deletePlaylist') { e.stopPropagation(); confirmDeletePlaylist(actionEl.dataset.id); return; }
        if (action === 'resumeFolder') { resumeFolder(actionEl.dataset.folder); return; }
        if (action === 'pickFiles') { triggerFilePicker(null); return; }
        if (action === 'openYoutube') { openYouTubeSheet(); return; }
        if (action === 'moveUp' || action === 'moveDown') {
          e.stopPropagation();
          const tid = actionEl.dataset.id;
          const pid = actionEl.dataset.playlistId || null;
          if (moveTrackByStep(tid, action === 'moveUp' ? -1 : 1, pid)) {
            state.reorder = { key: reorderKey(pid), trackID: tid };
            const wrap = actionEl.closest('.track-row-wrap');
            const up = action === 'moveUp';
            const other = up ? wrap.previousElementSibling : wrap.nextElementSibling;
            if (other && other.classList.contains('track-row-wrap')) {
              other[up ? 'before' : 'after'](wrap);
              const isEdge = (el) => !el || !el.classList.contains('track-row-wrap');
              wrap.querySelector('[data-action="moveUp"]').disabled = isEdge(wrap.previousElementSibling);
              wrap.querySelector('[data-action="moveDown"]').disabled = isEdge(wrap.nextElementSibling);
              wrap.scrollIntoView({ block: 'nearest' });
            } else renderAll();
          }
          return;
        }
        if (action === 'closeReorder') {
          e.stopPropagation();
          state.reorder = null;
          renderAll();
          return;
        }
      }
      const row = e.target.closest('.track-row');
      if (row) {
        const container = row.closest('[data-queue]');
        const queue = queueForContainer(container);
        // 보관함·플레이리스트 상세에서 곡을 탭하면: 기존처럼 바로 재생 + 그 곡의 위/아래 이동 버튼이 펼쳐집니다.
        const qkind = container && container.dataset ? container.dataset.queue : '';
        let reorderPid = null; let canReorder = false;
        if (qkind === 'pd' && state.selectedPlaylistID && playlistByID(state.selectedPlaylistID)) {
          canReorder = true; reorderPid = state.selectedPlaylistID;
        } else if (qkind === 'cv' && state.tab !== 'search') {
          canReorder = true; reorderPid = null;
        }
        state.reorder = canReorder ? { key: reorderKey(reorderPid), trackID: row.dataset.trackId } : null;
        playTrack(row.dataset.trackId, queue.length ? queue : visibleQueueIDs(), true);
        return;
      }
      const prow = e.target.closest('.playlist-row');
      if (prow) {
        state.selectedPlaylistID = prow.dataset.playlistId;
        state.tab = 'playlists';
        state.reorder = null;
        renderAll();
        const m = $('#main'); if (m) m.scrollTop = 0;
      }
    });
    main.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const t = e.target;
      if (t && t.classList && (t.classList.contains('track-row') || t.classList.contains('playlist-row'))) {
        e.preventDefault();
        t.click();
      }
    });

    /* ── 검색 ── */
    $('#searchInput').addEventListener('input', (e) => {
      state.searchText = e.target.value || '';
      renderMain();
    });
    $('#recentMoreBtn').addEventListener('click', () => {
      state.recentLimit += 30;
      renderRecent();
    });

    /* ── 플레이리스트 상세 도구 ── */
    $('#pdRename').addEventListener('click', () => { if (state.selectedPlaylistID) promptRenamePlaylist(state.selectedPlaylistID); });
    $('#pdDelete').addEventListener('click', () => { if (state.selectedPlaylistID) confirmDeletePlaylist(state.selectedPlaylistID); });

    /* ── 액션 행 ── */
    wireActionRow('cv', visibleQueueIDs, () => null);
    wireActionRow('pd', () => { const pl = playlistByID(state.selectedPlaylistID); return pl ? pl.trackIDs.slice() : []; }, () => state.selectedPlaylistID);

    /* ── 미니 플레이어 ── */
    $('#miniPlayer').addEventListener('click', (e) => { if (e.target.closest('button')) return; openNowPlaying(); });
    $('#miniPlayer').addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === $('#miniPlayer')) { e.preventDefault(); openNowPlaying(); }
    });
    $('#miniPlay').addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
    const setMode = (e, change, msg) => { e.stopPropagation(); change(); renderAll(); saveSessionState(); broadcastSyncState(true); showToast(msg(), { duration: 1300 }); };
    $('#miniRepeat').addEventListener('click', (e) => setMode(e, () => { state.repeatMode = nextRepeat(state.repeatMode); }, () => '반복: ' + REPEAT_LABEL[state.repeatMode]));
    $('#miniShuffle').addEventListener('click', (e) => setMode(e, () => { state.isShuffle = !state.isShuffle; }, () => state.isShuffle ? '셔플 켜짐' : '셔플 꺼짐'));
    ['#cvCollage', '#pdCollage'].forEach((sel) => $(sel).addEventListener('click', () => { if (currentTrack()) openNowPlaying(); }));
    $('#miniPrev').addEventListener('click', (e) => { e.stopPropagation(); prevTrack(); });
    $('#miniNext').addEventListener('click', (e) => { e.stopPropagation(); nextTrack(true); });

    /* ── 지금 재생 중 ── */
    $('#npClose').addEventListener('click', () => closeOverlay('#nowPlaying'));
    /* ── 지금 재생 중 시트: 손가락으로 아래로 쓸어내려 줄이기(닫기) ──
       · iOS Safari는 스크롤이 시작되면 pointer 이벤트를 pointercancel로 끊기 때문에
         터치는 Touch Events(touchmove passive:false + preventDefault)로, 마우스/펜은 Pointer Events로 처리합니다.
       · 그립/헤더 영역은 물론, 본문(np-body)이 스크롤 최상단(scrollTop <= 0)일 때도 아래로 당기면 시트가 따라 내려옵니다.
       · 버튼·타임라인·레인지 등 조작 요소 위에서 시작한 터치는 절대 가로채지 않습니다. */
    (function bindNowPlayingSwipeDown() {
      const backdrop = $('#nowPlaying');
      const sheet = backdrop ? backdrop.querySelector('.np-sheet') : null;
      if (!sheet) return;
      const header = sheet.querySelector('.np-header');
      const grabber = sheet.querySelector('.sheet-grabber');
      const body = sheet.querySelector('.np-body');
      const CLOSE_DIST = 88;        // 이만큼(px) 내리면 닫기
      const FLICK_VELOCITY = 0.45;  // px/ms 이상 빠르게 내리면 조금만 내려도 닫기
      const FLICK_MIN_DIST = 22;    // 빠른 플릭으로 인정할 최소 이동 거리(px)
      const MAX_FLICK_AGE = 120;    // 속도 계산에 쓰는 최근 이동 시간(ms)

      let active = false;   // 제스처로 잡고 있는 중
      let moved = false;    // 아래로 드래그 확정 여부
      let fromBody = false;
      let startX = 0, startY = 0, dy = 0;
      let samples = [];
      let pointerId = null;
      let closeTimer = null, resetTimer = null;

      function excluded(target) {
        return !!(target && target.closest && target.closest(
          'button, a, input, textarea, select, label, iframe, video, .timeline, .np-ab-row, .np-rates, .np-transport, .np-modes'
        ));
      }
      function canStart(target) {
        if (!target || !sheet.contains(target) || excluded(target)) return false;
        if (header && header.contains(target)) return true;
        if (grabber && (grabber === target || grabber.contains(target))) return true;
        if (body && body.contains(target)) return body.scrollTop <= 0; // 스크롤 최상단일 때만
        return false;
      }

      function begin(x, y, target) {
        if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
        if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
        active = true; moved = false;
        startX = x; startY = y; dy = 0;
        fromBody = !!(body && body.contains(target));
        samples = [{ t: performance.now(), y }];
        sheet.style.transition = 'none';
        sheet.classList.add('is-dragging');
      }
      function resetSheet() {
        active = false; moved = false; dy = 0;
        sheet.classList.remove('is-dragging');
        sheet.style.transition = '';
        sheet.style.transform = '';
        if (backdrop) backdrop.style.opacity = '';
      }
      function cancelDrag() {
        if (!active) return;
        resetSheet();
      }
      /* true를 반환하면 브라우저 기본 스크롤/바운스를 막습니다. */
      function moveTo(x, y) {
        if (!active) return false;
        const mx = x - startX;
        const my = y - startY;
        if (fromBody && body.scrollTop > 0) { cancelDrag(); return false; } // 본문 스크롤에 양보
        if (!moved) {
          if (Math.abs(my) < 8 && Math.abs(mx) < 8) return false; // 탭인지 드래그인지 아직 모름
          if (my <= 0 || Math.abs(mx) > Math.abs(my)) {
            // 위로 움직이거나 가로로 움직이면 시트 드래그가 아니라 일반 스크롤에 맡김
            cancelDrag();
            return false;
          }
          moved = true;
        }
        if (my <= 0) { dy = 0; sheet.style.transform = ''; }
        else {
          dy = my;
          sheet.style.transform = `translateY(${dy}px)`;
          if (backdrop) backdrop.style.opacity = String(Math.max(0.35, 1 - (dy / (window.innerHeight || 700)) * 0.65));
        }
        const now = performance.now();
        samples.push({ t: now, y });
        while (samples.length > 2 && now - samples[0].t > MAX_FLICK_AGE) samples.shift();
        return true;
      }
      function finish() {
        if (!active) return;
        active = false;
        sheet.classList.remove('is-dragging');
        if (backdrop) backdrop.style.opacity = '';
        let velocity = 0;
        if (samples.length > 1) {
          const first = samples[0];
          const last = samples[samples.length - 1];
          velocity = (last.y - first.y) / Math.max(1, last.t - first.t);
        }
        const shouldClose = moved && (dy > CLOSE_DIST || (dy > FLICK_MIN_DIST && velocity > FLICK_VELOCITY));
        sheet.style.transition = 'transform 0.26s cubic-bezier(0.22, 0.9, 0.3, 1)';
        if (shouldClose) {
          sheet.style.transform = 'translateY(100%)';
          closeTimer = setTimeout(() => {
            closeTimer = null;
            resetSheet();
            closeOverlay('#nowPlaying');
          }, 240);
        } else {
          sheet.style.transform = '';
          resetTimer = setTimeout(() => { resetTimer = null; if (!active) sheet.style.transition = ''; }, 280);
        }
      }

      /* 터치 (iOS Safari / Android Chrome) */
      sheet.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) { if (active) cancelDrag(); return; }
        const t = e.touches[0];
        if (!canStart(e.target)) return;
        begin(t.clientX, t.clientY, e.target);
      }, { passive: true });

      sheet.addEventListener('touchmove', (e) => {
        if (!active) return;
        if (e.touches.length !== 1) { cancelDrag(); return; }
        const t = e.touches[0];
        if (moveTo(t.clientX, t.clientY)) {
          if (e.cancelable) e.preventDefault(); // 브라우저 스크롤/바운스 대신 시트가 손가락을 따라오게
        }
      }, { passive: false });

      sheet.addEventListener('touchend', () => { finish(); }, { passive: true });
      sheet.addEventListener('touchcancel', () => {
        if (!active) return;
        if (moved && dy > 0) finish(); else cancelDrag();
      }, { passive: true });

      /* 마우스·펜 (데스크톱) */
      sheet.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') return; // 터치는 위 Touch Events에서 처리
        if (typeof e.button === 'number' && e.button !== 0) return;
        if (!canStart(e.target)) return;
        pointerId = e.pointerId;
        begin(e.clientX, e.clientY, e.target);
        try { sheet.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      });
      sheet.addEventListener('pointermove', (e) => {
        if (e.pointerType === 'touch' || !active || e.pointerId !== pointerId) return;
        if (moveTo(e.clientX, e.clientY) && e.cancelable) e.preventDefault();
      });
      const endPointer = (e) => {
        if (e.pointerType === 'touch' || !active || e.pointerId !== pointerId) return;
        pointerId = null;
        finish();
      };
      sheet.addEventListener('pointerup', endPointer);
      sheet.addEventListener('pointercancel', endPointer);
    })();

    /* ── 플레이리스트 좌측 스와이프 삭제 + 위/아래 드래그 순서 이동 ── */
    (function bindTrackSwipeAndReorder() {
      let sx = 0, sy = 0, dx = 0, lock = null, activeRow = null;
      let SWIPE_W = 76;

      let dragging = false; let pressTimer = null; let swallowUntil = 0;
      const cancelPress = () => { clearTimeout(pressTimer); pressTimer = null; };
      const canDrag = (wrap) => !!wrap && !!wrap.parentElement && state.tab !== 'search';
      function startDrag(wrap, y) {
        const list = wrap.parentElement;
        let startY = y;
        dragging = true;
        wrap.classList.add('is-reordering');
          const scroller = document.getElementById('main');
          let lastY = y;
          const onMove = (ev) => {
            lastY = ev.clientY;
            const box = scroller.getBoundingClientRect();
            const step = ev.clientY < box.top + 60 ? -14 : ev.clientY > box.bottom - 90 ? 14 : 0;
            if (step) { const before = scroller.scrollTop; scroller.scrollTop += step; startY -= scroller.scrollTop - before; }
            const moveY = ev.clientY - startY;
            wrap.style.transform = `translateY(${moveY}px)`;
            const siblings = Array.from(list.querySelectorAll('.track-row-wrap:not(.is-reordering)'));
            for (const sib of siblings) {
              const r = sib.getBoundingClientRect();
              if (ev.clientY < r.top + r.height / 2) {
                if (wrap.nextElementSibling !== sib) { const o = wrap.offsetTop; list.insertBefore(wrap, sib); startY += wrap.offsetTop - o; wrap.style.transform = `translateY(${ev.clientY - startY}px)`; }
                return;
              }
            }
            // 목록 맨 끝에는 하단 요약 바가 있을 수 있으므로 그 앞에 넣습니다.
            const footer = Array.from(list.children).find((el) => el.classList && el.classList.contains('list-summary'));
            if (footer) list.insertBefore(wrap, footer); else list.appendChild(wrap);
          };
          const onUp = () => {
            clearInterval(autoScroll);
            dragging = false;
            swallowUntil = Date.now() + 400;
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            document.removeEventListener('pointercancel', onUp);
            wrap.classList.remove('is-reordering');
            wrap.style.transform = '';
            let ids = Array.from(list.querySelectorAll('.track-row-wrap')).map((el) => el.dataset.trackId);
            const plId = wrap.dataset.playlistId;
            const full = plId ? ((playlistByID(plId) || {}).trackIDs || []) : allQueueIDs();
            ids = fromUpNext(ids, playOrder(full));
            if (state.isShuffle) {
              // 셔플 중 끌어서 바꾸면 재생 순서만 변경
              ids.forEach((id, i) => { shuffleKeys[id] = i / ids.length; });
              saveShuffle();
              renderAll();
              return;
            }
            ids = ids.concat(full.filter((id) => !ids.includes(id))); // 리스트에서 뺀 곡은 뒤에 보존
            if (plId) {
              const pl = playlistByID(plId);
              if (pl) {
                pl.trackIDs = ids.filter((id) => pl.trackIDs.includes(id));
                pl.updatedAt = new Date().toISOString();
                savePlaylists();
              }
            } else {
              const map = new Map(state.tracks.map((t) => [t.id, t]));
              const reordered = ids.map((id) => map.get(id)).filter(Boolean);
              const rest = state.tracks.filter((t) => !ids.includes(t.id));
              state.tracks = reordered.concat(rest);
              state.activeQueueIDs = ids.slice();
              saveTracks();
              saveSessionState();
            }
          };
          document.addEventListener('pointermove', onMove);
          document.addEventListener('pointerup', onUp);
          document.addEventListener('pointercancel', onUp);
          // 가장자리에서는 손가락을 멈춰도 계속 스크롤
          const autoScroll = setInterval(() => { if (Math.abs(lastY - y) > 10) onMove({ clientY: lastY }); }, 30);
      }
      // 끄는 동안 화면 스크롤·길게 누르기 메뉴·놓은 뒤의 재생을 막음
      document.addEventListener('touchmove', (e) => { if (dragging) e.preventDefault(); }, { passive: false });
      document.addEventListener('contextmenu', (e) => { if (e.target.closest('.track-row')) e.preventDefault(); });
      document.addEventListener('click', (e) => {
        if (Date.now() < swallowUntil && e.target.closest('.track-row-wrap')) { e.stopPropagation(); e.preventDefault(); }
      }, true);
      document.addEventListener('pointerup', cancelPress);
      document.addEventListener('pointercancel', cancelPress);

      document.addEventListener('pointerdown', (e) => {
        cancelPress();
        if (dragging || e.button > 0) return;
        const handle = e.target.closest('.track-drag-handle');
        if (handle) {
          const wrap = handle.closest('.track-row-wrap');
          if (canDrag(wrap)) { e.preventDefault(); startDrag(wrap, e.clientY); }
          return;
        }

        const row = e.target.closest('.track-row');
        if (!row || e.target.closest('button')) return;
        document.querySelectorAll('.track-row.is-swiped').forEach((el) => {
          if (el !== row) { el.classList.remove('is-swiped'); el.style.transform = ''; }
        });
        SWIPE_W = row.closest('.track-row-wrap')?.querySelector('.track-swipe-hide') ? 152 : 76;
        activeRow = row; sx = e.clientX; sy = e.clientY; dx = 0; lock = null;
        row.style.transition = 'none';
        const wrap = row.closest('.track-row-wrap');
        if (canDrag(wrap) && !row.classList.contains('is-swiped')) {
          const y = e.clientY;
          pressTimer = setTimeout(() => {
            activeRow = null;
            if (navigator.vibrate) navigator.vibrate(30);
            startDrag(wrap, y);
          }, 400);
        }
      });

      document.addEventListener('pointermove', (e) => {
        if (!activeRow) return;
        const mx = e.clientX - sx, my = e.clientY - sy;
        if (Math.abs(mx) > 8 || Math.abs(my) > 8) cancelPress();
        if (!lock && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
          lock = Math.abs(mx) > Math.abs(my) ? 'h' : 'v';
        }
        if (lock !== 'h') return;
        const base = activeRow.classList.contains('is-swiped') ? -SWIPE_W : 0;
        dx = Math.min(0, Math.max(-SWIPE_W * 1.25, base + mx));
        activeRow.style.transform = `translateX(${dx}px)`;
      });

      const endSwipe = () => {
        if (!activeRow) return;
        activeRow.style.transition = 'transform 0.2s ease';
        if (lock === 'h' && dx <= -SWIPE_W * 0.5) {
          activeRow.classList.add('is-swiped');
          activeRow.style.transform = `translateX(${-SWIPE_W}px)`;
        } else {
          activeRow.classList.remove('is-swiped');
          activeRow.style.transform = '';
        }
        activeRow = null;
      };
      document.addEventListener('pointerup', endSwipe);
      document.addEventListener('pointercancel', endSwipe);
    })();
    $('#npPlay').addEventListener('click', togglePlay);
    $('#npPrev').addEventListener('click', prevTrack);
    $('#npNext').addEventListener('click', () => nextTrack(true));
    $('#npRew').addEventListener('click', () => seekBy(-SEEK_STEP));
    $('#npFwd').addEventListener('click', () => seekBy(SEEK_STEP));
    $('#npShuffle').addEventListener('click', () => { state.isShuffle = !state.isShuffle; renderAll(); showToast(state.isShuffle ? '셔플 켜짐' : '셔플 꺼짐', { duration: 1300 }); });
    $('#npRepeat').addEventListener('click', () => { state.repeatMode = nextRepeat(state.repeatMode); renderAll(); showToast('반복: ' + REPEAT_LABEL[state.repeatMode], { duration: 1300 }); });
    $('#npBtnA').addEventListener('click', markABPointA);
    $('#npBtnB').addEventListener('click', markABPointB);
    $('#npBtnAB').addEventListener('click', toggleABLoop);
    $('#npBtnABC').addEventListener('click', clearABLoop);
    $('#npVideoBtn').addEventListener('click', () => setYtVideoOn(!state.ytVideoOn));
    const sleepBtns = $('#npSleepBtns');
    if (sleepBtns) {
      sleepBtns.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sleep]');
        if (!b) return;
        const k = b.dataset.sleep;
        if (k === '0') clearSleepTimer();
        else setSleepTimer(k);
      });
    }
    $('#npRates').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-np-rate]');
      if (!chip) return;
      setPlaybackRate(parseFloat(chip.dataset.npRate));
    });

    /* ── 설정 ── */
    $('#settingsClose').addEventListener('click', () => closeOverlay('#settingsSheet'));
    $('#themeSeg').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-theme-choice]');
      if (btn) setThemePref(btn.dataset.themeChoice);
    });
    $('#rateRange').addEventListener('input', (e) => { setPlaybackRate(parseFloat(e.target.value)); });
    $('#rateChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-rate]');
      if (chip) setPlaybackRate(parseFloat(chip.dataset.rate));
    });
    $('#stRefresh').addEventListener('click', () => { refreshStorageInfo(); showToast('저장공간 정보를 다시 확인했어요.', { duration: 1500 }); });
    $('#openInstallGuide').addEventListener('click', openInstallGuide);
    $('#resetAllBtn').addEventListener('click', async () => {
      const ok = await confirmModal({
        title: '전체 초기화',
        message: '저장된 모든 곡(MP3 원본 포함), 플레이리스트, 재생 기록, A-B 구간, 설정을 이 기기에서 삭제합니다.\n되돌릴 수 없어요.',
        confirmLabel: '모두 삭제',
        danger: true
      });
      if (ok) await resetAllData();
    });

    /* ── 유튜브 시트 ── */
    $('#ytClose').addEventListener('click', () => closeOverlay('#ytSheet'));
    $('#ytCancel').addEventListener('click', () => closeOverlay('#ytSheet'));
    $('#ytAdd').addEventListener('click', submitYouTubeSheet);
    $('#ytPaste').addEventListener('click', pasteIntoYouTubeInput);
    $('#ytUrlInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitYouTubeSheet(); } });

    /* ── 담기 시트 ── */
    $('#assignDone').addEventListener('click', () => closeOverlay('#assignSheet'));
    $('#assignList').addEventListener('click', (e) => {
      const row = e.target.closest('[data-assign-playlist]');
      if (!row || !state.assignTrackID) return;
      toggleTrackInPlaylist(state.assignTrackID, row.dataset.assignPlaylist);
      renderAssignList();
      renderAll();
    });
    $('#assignNew').addEventListener('click', async () => {
      const tid = state.assignTrackID;
      if (!tid) return;
      const name = await promptModal({ title: '새 플레이리스트', input: { value: '', placeholder: '이름 (예: 드라이브)' }, confirmLabel: '만들고 담기' });
      if (name == null) return;
      if (!name) { showToast('이름을 입력해 주세요.'); return; }
      const pl = createPlaylist(name);
      attachToPlaylist(tid, pl.id);
      renderAssignList();
      renderAll();
      showToast(`“${pl.name}”에 담았어요.`);
    });

    /* ── 액션 시트 ── */
    $('#actionClose').addEventListener('click', () => closeOverlay('#actionSheet'));
    $('#actionList').addEventListener('click', (e) => {
      const item = e.target.closest('[data-action-item]');
      if (item) handleActionItem(item.dataset.actionItem);
    });

    /* ── 모달 ── */
    $('#modalBackdrop').addEventListener('click', (e) => { if (e.target === $('#modalBackdrop')) resolveModal(null); });
    $('#modalInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const primary = $('#modalActions [data-primary]');
        if (primary) primary.click();
      }
    });

    /* ── 시트 바깥(배경) 탭으로 닫기 ── */
    $$('.sheet-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => { if (e.target === bd) closeOverlay('#' + bd.id); });
    });

    /* ── 파일 입력 ── */
    $('#fileInput').addEventListener('change', async () => {
      const fi = $('#fileInput');
      const files = Array.from(fi.files || []);
      const target = state.pendingPickerTarget;
      state.pendingPickerTarget = null;
      fi.value = '';
      if (!files.length) return;
      await addLocalFiles(files, target);
    });

    /* ── 오디오 엘리먼트 이벤트 (v1.0.7: 실제 오디오 상태와 UI를 항상 1:1로 유지) ── */
    audioEl.addEventListener('play', () => {
      if (state.ytActive || sync.applyingRemote || isFollower()) return;
      if (interrupted) { audioEl.pause(); return; } // iPadOS의 자동 재개 차단
      state.isPlaying = true;
      state.audioReady = true;
      startTicker();
      renderAll();
      updateMediaSession();
    });
    audioEl.addEventListener('playing', () => {
      setupMediaSession(); // v1.0.13: iPadOS는 재생 중에 등록해야 이전/다음 버튼이 반영됨
      if (state.ytActive || sync.applyingRemote || isFollower()) return;
      state.isPlaying = true;
      state.audioReady = true;
      startTicker();
      renderAll();
      updateMediaSession();
      broadcastSyncState(true);
    });
    // v1.0.23: 다른 소리에 끼어들기를 당하면 완전히 정지 (자동 재개 안 함)
    if (navigator.audioSession && navigator.audioSession.addEventListener) {
      navigator.audioSession.addEventListener('statechange', () => {
        if (navigator.audioSession.state !== 'interrupted' || state.ytActive || (audioEl.paused && !state.isPlaying)) return;
        interruptStop();
      });
    }
    audioEl.addEventListener('pause', () => {
      if (state.ytActive || sync.applyingRemote) return;
      // 실제로 멈춘 게 아니라 트랙 전환을 위해 잠시 멈춘 경우는 건너뜁니다.
      if (!audioEl.paused) return;
      if (!state.isPlaying) return;
      state.isPlaying = false;
      if (!state.dragging) state.currentTime = Number(audioEl.currentTime) || state.currentTime;
      stopTicker();
      persistProgress(true);
      renderAll();
      updateMediaSession();
      broadcastSyncState(true);
    });
    audioEl.addEventListener('timeupdate', () => {
      if (state.ytActive || state.dragging || sync.applyingRemote || isFollower()) return;
      if (!audioEl.src || !state.audioReady) return;
      const t = Number(audioEl.currentTime);
      if (Number.isFinite(t)) state.currentTime = t;
      updateTimeUI();
    });
    audioEl.addEventListener('ended', () => {
      if (state.ytActive) return;
      handleEnded();
    });
    audioEl.addEventListener('error', () => {
      if (state.ytActive || !audioEl.getAttribute('src')) return;
      state.isPlaying = false;
      stopTicker();
      showToast('이 오디오 파일은 재생할 수 없어요. 다른 파일이나 형식으로 다시 시도해 주세요.', { duration: 3600 });
      renderAll();
    });
    audioEl.addEventListener('loadedmetadata', () => {
      const d = audioEl.duration;
      if (Number.isFinite(d) && d > 0) {
        if (Math.abs(d - state.duration) > 0.05) state.duration = d;
        const t = currentTrack();
        if (t && t.kind === 'local' && Math.abs((t.duration || 0) - d) > 0.5) { t.duration = d; saveTracks(); }
        // 메타데이터 로드 시점의 실제 오디오 상태로 재생 표시를 맞춥니다(거짓 '재생 중' 방지).
        if (!sync.applyingRemote && !isFollower()) {
          state.isPlaying = !!(audioEl.src && !audioEl.paused && !audioEl.ended && state.currentTrackID);
          if (state.isPlaying) startTicker(); else stopTicker();
        }
        updateTimeUI();
        renderAll();
      }
    });
    audioEl.addEventListener('seeked', () => { updateTimeUI(); });

    /* ── 키보드 (Escape) ── */
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (closeTopmost()) { e.preventDefault(); return; }
        if (addMenuOpen) toggleAddMenu(false);
      }
    });

    /* ── 화면 회전/크기 변경: YouTube 영상 위치 재계산 + 창 크기 기억(v1.0.7) ── */
    window.addEventListener('resize', () => {
      if (state.ytVideoOn) setYtVideoOn(true);
      saveWindowSizeDebounced();
    });
    const npBody = $('.np-body');
    if (npBody) npBody.addEventListener('scroll', () => { if (state.ytVideoOn) setYtVideoOn(true); }, { passive: true });

    /* ── 시스템 테마 변경 ── */
    if (darkQuery) {
      const onChange = () => { if (state.themePref === 'system') applyTheme('system'); };
      if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
      else if (darkQuery.addListener) darkQuery.addListener(onChange);
    }

    /* ── 백그라운드/복귀 처리 (v1.0.7: 실제 재생 상태·원격 컨텍스트와 즉시 재동기화) ── */
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        persistProgress(true);
        saveSessionState();
        if (state.ytActive && state.isPlaying) state.ytResumeTime = Math.max(state.currentTime || 0, state.ytResumeTime || 0);
        ytRecoverAttempted = false;
        broadcastSyncState(true);
      } else {
        handleForegroundReturn();
      }
    });
    window.addEventListener('pagehide', () => { persistProgress(true); saveSessionState(); broadcastSyncState(true); });
    window.addEventListener('pageshow', (e) => {
      // bfcache(persisted) 복원 포함: 실제 오디오 상태 기준으로 UI를 되맞추고 원격 상태도 확인
      handleForegroundReturn();
      if (e && e.persisted) requestSyncState();
    });
    window.addEventListener('focus', () => { handleForegroundReturn(); });
    document.addEventListener('resume', () => { handleForegroundReturn(); });
    window.addEventListener('beforeunload', () => { persistProgress(true); saveSessionState(); });

    let mirrorTimer = null;
    const resync = () => { clearTimeout(mirrorTimer); mirrorTimer = setTimeout(syncFromMirror, 1200); };
    window.addEventListener('focus', resync);
    window.addEventListener('pageshow', resync);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resync(); });
    window.addEventListener('storage', (e) => { if (e.key === SYNC_LS_KEY && !orphan) resync(); });

    /* ── 해시 딥링크 (manifest shortcuts) ── */
    window.addEventListener('hashchange', () => {
      const h = (location.hash || '').replace('#', '');
      if (TAB_LABELS[h] && h !== state.tab) {
        state.selectedPlaylistID = null;
        state.tab = h;
        renderAll();
      }
    });
  }

  let ytRecoverAttempted = false;
  let lastForegroundSyncAt = 0;
  function handleForegroundReturn() {
    // v1.0.7: 복귀 시 실제 <audio>/YouTube 상태를 먼저 UI·state에 즉시 재동기화
    const now = Date.now();
    if (isFollower()) {
      if (document.visibilityState === 'visible' && now - lastForegroundSyncAt > 400) {
        lastForegroundSyncAt = now;
        requestSyncState();
        setTimeout(() => { if (isFollower()) probeSyncOwner(); }, 500);
      }
      return;
    }
    reconcileWithActualPlayback();
    if (document.visibilityState === 'visible' && now - lastForegroundSyncAt > 400) {
      lastForegroundSyncAt = now;
      requestSyncState();
    }
    // YouTube는 백그라운드에서 OS가 멈출 수 있음 → 복귀 시 한 번만 조용히 재개 시도 (루프 없음)
    if (state.ytActive && state.isPlaying && !ytRecoverAttempted) {
      ytRecoverAttempted = true;
      setTimeout(() => {
        if (document.hidden || !state.ytActive || !state.isPlaying) return;
        const p = yt.player;
        if (!p || !yt.ready) return;
        let ps = -1;
        try { ps = p.getPlayerState(); } catch (e) { return; }
        if (ps === 1 || ps === 3) { syncYouTubeMeta(); return; }
        if (ps === 0) { nextTrack(false); return; }
        try {
          p.setPlaybackRate(state.playbackRate);
          let ct = 0;
          try { ct = Number(p.getCurrentTime()) || 0; } catch (e) { ct = 0; }
          const target = Math.max(state.currentTime || 0, state.ytResumeTime || 0);
          if (Math.abs(ct - target) > 1.5) p.seekTo(target, true);
          p.playVideo();
        } catch (e) { /* ignore */ }
      }, 350);
    }
    if (currentTrack()) { updateTimeUI(); updateMediaSession(); }
  }

  /* ───────────────────────── 29. Service Worker 등록 ───────────────────────── */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isSecure = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!isSecure) return; // file:// 등에서는 Service Worker를 등록할 수 없음
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      try { if (reg && reg.update) reg.update(); } catch (e) { /* ignore */ }
    }).catch(() => { /* 오프라인 캐시는 없어도 앱은 동작 */ });
  }

  /* ───────────────────────── 30. 초기화 ───────────────────────── */
  /* ── v1.0.5: 관리 메뉴(선택·정렬·취침 타이머·백업), 저장 진행률 ── */
  const saving = { done: 0, total: 0 };
  function showSaving() {
    let el = document.getElementById('saveBar');
    if (!el) { el = document.createElement('div'); el.id = 'saveBar'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.hidden = saving.done >= saving.total;
    el.textContent = `${saving.done}/${saving.total}곡 저장 중…`;
    if (el.hidden) saving.done = saving.total = 0;
  }
  window.addEventListener('beforeunload', (e) => { if (saving.total) { e.preventDefault(); e.returnValue = ''; } });

  function panel(html) {
    closePanel();
    const el = document.createElement('div');
    el.id = 'xPanel';
    el.innerHTML = `<div class="x-box">${html}<button type="button" data-x="close">닫기</button></div>`;
    document.body.appendChild(el);
    return el;
  }
  function closePanel() { const el = document.getElementById('xPanel'); if (el) el.remove(); }
  const openList = () => (state.tab === 'playlists' && state.selectedPlaylistID) ? playlistByID(state.selectedPlaylistID) : null;
  const btn = (key, label) => `<button type="button" data-x="${key}">${label}</button>`;

  /* ── v1.0.7: 취침 타이머 — 지금 재생 중(Now Playing)과 관리 메뉴가 같은 상태/함수를 공유 ── */
  let sleepAt = 0;            // 종료 시각(ms). 0이면 시간 타이머 없음
  let sleepAfterSong = false; // 이 곡이 끝나면 정지
  let sleepKind = 'off';      // 'off' | '15' | '30' | '60' | 'song'

  function sleepTimerActive() { return !!(sleepAt || sleepAfterSong); }
  function sleepTimerLabel() {
    if (sleepAfterSong) return '취침 타이머 · 곡 끝';
    if (sleepAt) {
      const remain = Math.max(0, Math.ceil((sleepAt - Date.now()) / 1000));
      return `취침 타이머 · ${fmt(remain)}`;
    }
    return '취침 타이머 · 꺼짐';
  }
  function updateSleepUI() {
    const label = $('#npSleepStatus');
    if (label) {
      label.textContent = sleepTimerLabel();
      label.classList.toggle('is-on', sleepTimerActive());
    }
    $$('#npSleepBtns [data-sleep]').forEach((b) => {
      const k = b.dataset.sleep;
      const on = k !== '0' && sleepTimerActive() && sleepKind === k && (k === 'song' ? sleepAfterSong : !!sleepAt);
      b.setAttribute('aria-pressed', String(on));
    });
    const panelLabel = document.querySelector('#xPanel .sleep-panel-status');
    if (panelLabel) panelLabel.textContent = sleepTimerLabel();
  }
  function setSleepTimer(kind) {
    const v = String(kind == null ? '0' : kind).trim();
    if (v === 'song' || v === 'end') {
      sleepAfterSong = true; sleepAt = 0; sleepKind = 'song';
      showToast('이 곡이 끝나면 정지할게요.', { duration: 1600 });
    } else {
      const mins = Number(v);
      sleepAfterSong = false;
      if (Number.isFinite(mins) && mins > 0) {
        sleepAt = Date.now() + mins * 60000;
        sleepKind = String(mins);
        showToast(`취침 타이머 ${mins}분 설정`, { duration: 1600 });
      } else {
        sleepAt = 0; sleepKind = 'off';
        showToast('타이머를 껐어요.', { duration: 1600 });
      }
    }
    updateSleepUI();
    broadcastSyncState(true);
  }
  function clearSleepTimer() {
    sleepAt = 0; sleepAfterSong = false; sleepKind = 'off';
    updateSleepUI();
    showToast('타이머를 껐어요.', { duration: 1600 });
    broadcastSyncState(true);
  }
  function applyRemoteSleep(s) {
    if (!s || typeof s !== 'object') return;
    sleepAfterSong = !!s.afterSong;
    sleepAt = sleepAfterSong ? 0 : (Number(s.endsAt) || 0);
    sleepKind = s.kind ? String(s.kind) : (sleepAfterSong ? 'song' : (sleepAt ? 'custom' : 'off'));
    if (!sleepAfterSong && !sleepAt) sleepKind = 'off';
    updateSleepUI();
  }
  function stopPlaybackForSleep() {
    if (isFollower()) { sendSyncCommand('pause'); return; }
    if (state.isPlaying) togglePlay();
  }
  function checkSleep() {
    if (sleepAt && Date.now() >= sleepAt) {
      sleepAt = 0; sleepAfterSong = false; sleepKind = 'off';
      stopPlaybackForSleep();
      updateSleepUI();
      showToast('취침 타이머로 정지했어요.');
      broadcastSyncState(true);
      return;
    }
    if (sleepAt || sleepAfterSong) updateSleepUI();
  }
  setInterval(checkSleep, 1000);

  async function sortList(by) {
    const pl = openList();
    if (!await confirmModal({ title: '정렬할까요?', message: '지금 순서는 새 순서로 바뀌고, 셔플은 꺼집니다.', confirmLabel: '정렬' })) return;
    state.isShuffle = false;
    const cmp = (a, b) => by === 'added' ? String(b.addedAt).localeCompare(String(a.addedAt))
      : by === 'oldest' ? String(a.addedAt).localeCompare(String(b.addedAt))
      : String(a[by]).localeCompare(String(b[by]), 'ko', { numeric: true });
    const sorted = (pl ? pl.trackIDs.map(trackByID).filter(Boolean) : state.tracks.slice()).sort(cmp);
    const ids = sorted.map((t) => t.id);
    if (pl) { pl.trackIDs = ids; savePlaylists(); } else { state.tracks = sorted; saveTracks(); }
    state.activeQueueIDs = ids.slice();
    saveSessionState(); renderAll();
  }

  function openSelect() {
    const pl = openList();
    const list = pl ? pl.trackIDs.map(trackByID).filter(Boolean) : state.tracks;
    const el = panel(`<input type="search" placeholder="제목·가수 검색">${btn('all', '보이는 곡 전체 선택/해제')}
      <div class="x-list">${list.map((t) => `<label><input type="checkbox" value="${esc(t.id)}"> ${esc(t.title)} · ${esc(t.artist)}</label>`).join('')}</div>
      ${btn('assign', '플레이리스트에 담기')}${btn('remove', pl ? '이 목록에서 빼기' : '보관함에서 삭제')}`);
    el.querySelector('input[type=search]').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      el.querySelectorAll('label').forEach((l) => { l.hidden = !l.textContent.toLowerCase().includes(q); });
    });
    el.dataset.pl = pl ? pl.id : '';
  }
  const checkedIDs = () => Array.from(document.querySelectorAll('#xPanel .x-list input:checked')).map((i) => i.value);

  async function bulkRemove(ids, plID) {
    closePanel();
    if (!await confirmModal({ title: `${ids.length}곡을 ${plID ? '뺄까요?' : '삭제할까요?'}`, message: plID ? '보관함에는 남습니다.' : '저장된 음악 파일도 지워집니다.', confirmLabel: plID ? '빼기' : '삭제', danger: true })) return;
    const gone = new Set(ids);
    const keep = (id) => !gone.has(id);
    if (plID) {
      const pl = playlistByID(plID);
      pl.trackIDs = pl.trackIDs.filter(keep); savePlaylists(); renderAll();
      return;
    }
    if (gone.has(state.currentTrackID)) stopEverything();
    for (const id of ids) {
      const t = trackByID(id);
      if (t) { delete state.abRegions[abKey(t)]; if (t.kind === 'yt') delete state.folderProgress[progressKey(t)]; }
      if (artworkURLs.has(id)) { URL.revokeObjectURL(artworkURLs.get(id)); artworkURLs.delete(id); }
      pendingFiles.delete(id);
    }
    Object.keys(state.folderProgress).forEach((k) => { if (gone.has(state.folderProgress[k].trackID)) delete state.folderProgress[k]; });
    state.tracks = state.tracks.filter((t) => keep(t.id));
    state.activeQueueIDs = state.activeQueueIDs.filter(keep);
    state.recentTrackIDs = state.recentTrackIDs.filter(keep);
    state.playlists.forEach((p) => { p.trackIDs = p.trackIDs.filter(keep); });
    savePlaylists(); saveTracks(); saveProgress(); saveABRegions(); saveSessionState(); renderAll();
    for (const id of ids) { try { await idbDelete(id); } catch (e) { /* ignore */ } }
    showToast(`${ids.length}곡 삭제했어요.`);
  }

  const songKey = (t) => t.kind === 'yt' ? `yt|${t.videoID}` : `${t.fileName}|${t.size}`;
  async function backup() {
    const data = { app: 'mp3player-backup', library: state.tracks.map(songKey),
      playlists: state.playlists.map((p) => ({ name: p.name, songs: p.trackIDs.map(trackByID).filter(Boolean).map(songKey) })) };
    const file = new File([JSON.stringify(data)], 'playlist-backup.json', { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  async function restore(file) {
    let data = null;
    try { data = JSON.parse(await file.text()); } catch (e) { /* 아래에서 처리 */ }
    if (!data || data.app !== 'mp3player-backup') { showToast('백업 파일이 아니에요.'); return; }
    if (!await confirmModal({ title: '복원할까요?', message: '곡 순서와, 이름이 같은 플레이리스트가 백업 내용으로 바뀝니다.', confirmLabel: '복원' })) return;
    const have = new Map(state.tracks.map((t) => [songKey(t), t]));
    const found = (keys) => keys.map((k) => have.get(k)).filter(Boolean);
    const first = found(data.library); const used = new Set(first);
    state.tracks = first.concat(state.tracks.filter((t) => !used.has(t)));
    let missing = data.library.length - first.length;
    for (const saved of data.playlists) {
      let pl = state.playlists.find((p) => p.name === saved.name);
      if (!pl) { pl = defaultPlaylist(saved.name); state.playlists.push(pl); }
      pl.trackIDs = found(saved.songs).map((t) => t.id);
    }
    saveTracks(); savePlaylists(); renderAll();
    showToast(missing ? `복원 완료 (${missing}곡은 파일이 없어 제외)` : '복원 완료');
  }

  function bindExtras() {
    $('#sortSelect').addEventListener('change', (e) => { const by = e.target.value; e.target.value = ''; if (by) sortList(by); });
    $('#selectBtn').addEventListener('click', openSelect);
    const open = document.createElement('button');
    open.type = 'button'; open.className = 'pill-btn'; open.textContent = '관리';
    document.querySelector('.topbar-actions').prepend(open);
    open.addEventListener('click', () => {
      panel(`${btn('select', '여러 곡 선택')}${hidden().size ? btn('unhide', `리스트에서 뺀 곡 되돌리기 (${hidden().size})`) : ''}<p>정렬</p>${btn('s:title', '제목순')}${btn('s:artist', '가수순')}${btn('s:added', '최근 추가순')}
        <p class="sleep-panel-status">${esc(sleepTimerLabel())}</p>${btn('t:15', '15분')}${btn('t:30', '30분')}${btn('t:60', '60분')}${btn('t:song', '곡 끝')}${btn('t:0', '끄기')}
        <p>백업 (음악 파일 제외)</p>${btn('backup', '백업 저장')}<label class="x-file">백업 복원<input type="file" accept=".json,application/json" hidden></label>`);
    });
    document.addEventListener('change', (e) => {
      if (!e.target.closest('.x-file') || !e.target.files[0]) return;
      const f = e.target.files[0]; closePanel(); restore(f);
    });
    document.addEventListener('click', (e) => {
      if (e.target.id === 'xPanel') { closePanel(); return; }
      const b = e.target.closest('#xPanel [data-x]');
      if (!b) return;
      const k = b.dataset.x;
      if (k === 'close') closePanel();
      else if (k === 'select') openSelect();
      else if (k === 'unhide') { hidden().clear(); saveHidden(); closePanel(); renderAll(); }
      else if (k === 'all') {
        const boxes = Array.from(document.querySelectorAll('#xPanel label:not([hidden]) input'));
        const on = boxes.some((i) => !i.checked); boxes.forEach((i) => { i.checked = on; });
      } else if (k === 'assign' || k === 'remove') {
        const ids = checkedIDs();
        if (!ids.length) { showToast('곡을 선택해 주세요.'); return; }
        if (k === 'remove') { bulkRemove(ids, document.getElementById('xPanel').dataset.pl); return; }
        if (!state.playlists.length) { showToast('플레이리스트를 먼저 만들어 주세요.'); return; }
        const el = panel(`<p>${ids.length}곡을 담을 목록</p>${state.playlists.map((p) => btn(`to:${esc(p.id)}`, esc(p.name))).join('')}`);
        el.dataset.ids = ids.join(',');
      } else if (k.startsWith('to:')) {
        const id = k.slice(3);
        document.getElementById('xPanel').dataset.ids.split(',').forEach((t) => attachToPlaylist(t, id, true));
        savePlaylists(); closePanel(); renderAll(); showToast('담았어요.');
      } else if (k.startsWith('s:')) { closePanel(); sortList(k.slice(2)); }
      else if (k.startsWith('t:')) {
        const v = k.slice(2);
        closePanel();
        // v1.0.7: Now Playing의 취침 타이머와 같은 상태/함수 공유
        if (v === '0') clearSleepTimer(); else setSleepTimer(v);
      } else if (k === 'backup') { closePanel(); backup(); }
    });
  }

  async function init() {
    // v1.0.12: 다른 앱 소리와 섞이지 않는 '재생' 오디오 세션 (Safari 16.4 이상)
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* 미지원 */ }
    restoreWindowSize();
    bindEvents();
    bindExtras();
    initTimeline();
    setupMediaSession();

    try { await openDB(); } catch (e) { /* IndexedDB 없이도 UI는 동작 */ }
    await loadAllState();

    // manifest shortcuts 해시 (#library, #search …)
    const h = (location.hash || '').replace('#', '');
    if (TAB_LABELS[h]) state.tab = h;

    applyTheme(state.themePref);
    initClaim();
    watchInterruption();
    initSync();
    renderAll();
    setTimeout(syncFromMirror, 1500); // 살아 있는 이전 창이 먼저 응답할 시간을 줌
    if (currentTrack()) updateMediaSession();
    loadAllArtworkURLs().then(() => { if (artworkURLs.size) renderAll(); });

    registerServiceWorker();
    requestPersistentStorage();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // 디버깅용 (콘솔 확인)
  try { window.__mp3player = { state: state, yt: yt, sync: sync, version: APP_VERSION, parseID3: parseID3, extractYouTubeID: extractYouTubeID, setSleepTimer: setSleepTimer, clearSleepTimer: clearSleepTimer, sleepTimerLabel: sleepTimerLabel, parseWindowSize: parseWindowSize, saveWindowSize: saveWindowSize, restoreWindowSize: restoreWindowSize, reconcileWithActualPlayback: reconcileWithActualPlayback }; } catch (e) { /* ignore */ }
})();
