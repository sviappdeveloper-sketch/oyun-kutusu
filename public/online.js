/* Oyun Kutusu — Online Rooms Foundation (create/join by code, lobby, presence, host transfer) */
(() => {
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CODE_LEN = 5;
  const MAX_PLAYERS = 12;
  const MAX_NAME_LEN = 16;
  const MAX_LOBBIES = 30;
  const PASS_MAX_TRIES = 5;
  const PASS_COOLDOWN_MS = 30 * 1000;
  const REPORT_EMAIL = 'iletisim@sviapp.com';
  const STALE_ROOM_MS = 3 * 60 * 60 * 1000;
  const HOST_TRANSFER_MS = 20 * 1000;
  const COLORS = ['#b5473b', '#3f6e8c', '#d9a33a', '#6b3d6e', '#2f7d6d', '#c4622a', '#b5475b', '#556b2f'];
  const ONLINE_GAME_IDS = [
    'imp', 'timp', 'spy', 'fake', 'fstory', 'scale', 'wolf', 'kill',
    'likely', 'wyr', 'fof', 'quiz', 'est', 'comedy', 'letter',
    'ludo',
  ];
  const NAME_KEY = 'ok-online-name';
  const BAD_WORDS = [
    'amk', 'aq', 'amina', 'amcik', 'orospu', 'orspu', 'oc', 'piç', 'pic', 'siktir', 'sikik', 'sikim', 'sikeyim',
    'yarrak', 'yarak', 'gotveren', 'götveren', 'ibne', 'puşt', 'pust', 'kahpe', 'kaltak', 'pezevenk', 'salak',
    'gerizekali', 'aptal', 'mal', 'fuck', 'shit', 'bitch', 'asshole', 'cunt', 'dick', 'pussy', 'whore', 'slut',
    'bastard', 'nigger', 'nigga', 'faggot', 'retard', 'porn', 'sex',
  ];
  const VIS_HINTS = {
    ozel: 'Listede görünmez; yalnızca 5 karakterli oda koduyla katılınır.',
    acik: 'Oyun Odaları listesinde görünür; herkes katılabilir.',
    sifreli: 'Oyun Odaları listesinde 🔒 ile görünür; 4 haneli şifre gerekir.',
  };

  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = msg => { if (window.okStore && window.okStore.toast) window.okStore.toast(msg); };

  let fb = null;
  let myUid = null;
  let serverOffsetMs = 0;
  let serverOffsetListening = false;
  let serverOffsetReady = false;
  let serverOffsetWaiters = [];
  let roomCode = null;
  let roomMeta = null;
  let roomPlayers = {};
  let roomState = null;
  let mySecret = null;
  let roomInputs = {};
  let inputUnsubs = new Map();
  let unsubs = [];
  let onDiscRef = null;
  let transferTimer = null;
  let tickTimer = null;
  let busy = false;
  let leaving = false;
  let seenSelfInRoom = false;
  let confirmOpen = false;
  let selectedVis = 'ozel';
  let lobbiesUnsub = null;
  let lastLobbySyncSig = '';
  const passTries = new Map(); // code -> { count, until }
  const gameHandlers = new Map();

  const rnd = n => Math.floor(Math.random() * n);
  const pick = a => a[rnd(a.length)];
  const shuffle = a => {
    const out = a.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = rnd(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };

  function cleanCode(raw) {
    return String(raw || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .replace(/[0O1I]/g, '')
      .slice(0, CODE_LEN);
  }

  function randomCode() {
    let out = '';
    for (let i = 0; i < CODE_LEN; i++) {
      out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    }
    return out;
  }

  function cleanPin(raw) {
    return String(raw || '').replace(/\D/g, '').slice(0, 4);
  }

  function normForFilter(s) {
    return String(s || '')
      .toLocaleLowerCase('tr-TR')
      .replace(/[ç]/g, 'c')
      .replace(/[ğ]/g, 'g')
      .replace(/[ıİ]/g, 'i')
      .replace(/[ö]/g, 'o')
      .replace(/[ş]/g, 's')
      .replace(/[ü]/g, 'u')
      .replace(/0/g, 'o')
      .replace(/1/g, 'i')
      .replace(/3/g, 'e')
      .replace(/4/g, 'a')
      .replace(/5/g, 's')
      .replace(/\$/g, 's');
  }

  function sanitizeName(raw) {
    const trimmed = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LEN);
    if (!trimmed) return '';
    const norm = normForFilter(trimmed);
    const words = norm.split(/[^a-z]+/).filter(Boolean);
    const compact = norm.replace(/[^a-z]/g, '');
    for (const bw of BAD_WORDS) {
      const nbw = normForFilter(bw);
      if (words.includes(nbw)) return 'Oyuncu';
      if (nbw.length >= 4 && compact.includes(nbw)) return 'Oyuncu';
    }
    return trimmed;
  }

  function makeRoomTitle(hostName) {
    const safe = sanitizeName(hostName) || 'Oyuncu';
    return `${safe}'in odası`.slice(0, 40);
  }

  function makeReportHref(code) {
    const c = cleanCode(code) || 'ODA';
    const subj = encodeURIComponent(`Oyun Kutusu Oda Bildirimi (${c})`);
    const body = encodeURIComponent(`Oda kodu: ${c}\nAçıklama: `);
    return `mailto:${REPORT_EMAIL}?subject=${subj}&body=${body}`;
  }

  // SHA-256 hex (Web Crypto with pure-JS fallback for non-secure http contexts)
  async function sha256Hex(text) {
    const str = String(text || '');
    try {
      if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
        const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (e) {}
    return sha256Fallback(str);
  }

  function sha256Fallback(ascii) {
    const rightRotate = (v, a) => (v >>> a) | (v << (32 - a));
    const maxWord = Math.pow(2, 32);
    const words = [];
    const bytes = unescape(encodeURIComponent(ascii));
    const bitLen = bytes.length * 8;
    const hash = [];
    const k = [];
    let primeCounter = 0;
    const isComposite = {};
    for (let cand = 2; primeCounter < 64; cand++) {
      if (!isComposite[cand]) {
        for (let i = 0; i < 313; i += cand) isComposite[i] = cand;
        hash[primeCounter] = (Math.pow(cand, 0.5) * maxWord) | 0;
        k[primeCounter++] = (Math.pow(cand, 1 / 3) * maxWord) | 0;
      }
    }
    const padded = bytes + '\x80';
    let padLen = padded.length;
    while (padLen % 64 - 56) padLen++;
    const full = padded + '\x00'.repeat(padLen - padded.length);
    for (let i = 0; i < full.length; i++) {
      words[i >> 2] |= full.charCodeAt(i) << ((3 - i) % 4) * 8;
    }
    words[words.length] = (bitLen / maxWord) | 0;
    words[words.length] = bitLen;
    for (let j = 0; j < words.length;) {
      const w = words.slice(j, j += 16);
      const oldHash = hash.slice(0);
      for (let i = 0; i < 64; i++) {
        const w15 = w[i - 15], w2 = w[i - 2];
        const a = hash[0], e = hash[4];
        const t1 = hash[7]
          + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
          + ((e & hash[5]) ^ ((~e) & hash[6]))
          + k[i]
          + (w[i] = (i < 16) ? w[i] : (
            w[i - 16]
            + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
            + w[i - 7]
            + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
          ) | 0);
        const t2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
          + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash.unshift((t1 + t2) | 0);
        hash[4] = (hash[4] + t1) | 0;
        hash.pop();
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
    }
    let out = '';
    for (let i = 0; i < 8; i++) {
      for (let j = 3; j >= 0; j--) {
        const b = (hash[i] >> (j * 8)) & 255;
        out += ((b < 16) ? '0' : '') + b.toString(16);
      }
    }
    return out;
  }

  function defaultName() {
    try {
      const saved = localStorage.getItem(NAME_KEY);
      if (saved) return sanitizeName(saved) || '';
    } catch (e) {}
    const u = window.okAccount && window.okAccount.getUser ? window.okAccount.getUser() : null;
    if (u && u.displayName) return sanitizeName(u.displayName);
    const list = window.okStore && window.okStore.getPlayers ? window.okStore.getPlayers() : [];
    if (list.length) return sanitizeName(String(list[0]));
    return '';
  }

  function saveName(name) {
    const clean = sanitizeName(name);
    if (!clean) return;
    try { localStorage.setItem(NAME_KEY, clean); } catch (e) {}
    if ($('#odaName') && $('#odaName').value !== clean) $('#odaName').value = clean;
    if ($('#roomsName') && $('#roomsName').value !== clean) $('#roomsName').value = clean;
  }

  function setSelectedVis(vis) {
    selectedVis = (vis === 'acik' || vis === 'sifreli') ? vis : 'ozel';
    document.querySelectorAll('#odaVisPick [data-vis]').forEach(btn => {
      btn.setAttribute('aria-pressed', btn.dataset.vis === selectedVis ? 'true' : 'false');
    });
    const hint = $('#odaVisHint');
    if (hint) hint.textContent = VIS_HINTS[selectedVis] || VIS_HINTS.ozel;
    const pwWrap = $('#odaPassWrap');
    if (pwWrap) {
      pwWrap.hidden = selectedVis !== 'sifreli';
      if (selectedVis === 'sifreli') {
        const pwIn = $('#odaCreatePass');
        if (pwIn) pwIn.focus();
      }
    }
  }

  function getCooldownLeftSec(code) {
    const rec = passTries.get(code);
    if (!rec || !rec.until) return 0;
    const left = Math.ceil((rec.until - Date.now()) / 1000);
    if (left <= 0) {
      passTries.delete(code);
      return 0;
    }
    return left;
  }

  function recordWrongPassword(code) {
    const rec = passTries.get(code) || { count: 0, until: 0 };
    rec.count += 1;
    if (rec.count >= PASS_MAX_TRIES) {
      rec.until = Date.now() + PASS_COOLDOWN_MS;
      rec.count = 0;
    }
    passTries.set(code, rec);
    return rec;
  }

  function promptPasswordModal(code, titleText, initialErr) {
    const modal = $('#odaPassModal');
    if (!modal) return Promise.resolve(null);
    const msgEl = $('#odaPassMsg');
    const inEl = $('#odaJoinPassIn');
    const errEl = $('#odaPassErr');
    const okBtn = $('#odaPassOk');
    const noBtn = $('#odaPassCancel');
    if (msgEl) msgEl.textContent = titleText ? `${titleText} için 4 haneli şifreyi yaz:` : 'Bu odaya katılmak için 4 haneli şifreyi yaz:';
    if (inEl) {
      inEl.value = '';
      inEl.oninput = () => { inEl.value = cleanPin(inEl.value); };
    }
    if (errEl) {
      errEl.textContent = initialErr || '';
      errEl.hidden = !initialErr;
    }
    modal.classList.add('on');
    setTimeout(() => inEl?.focus(), 40);

    return new Promise(resolve => {
      let settled = false;
      const done = val => {
        if (settled) return;
        settled = true;
        modal.classList.remove('on');
        if (okBtn) okBtn.onclick = null;
        if (noBtn) noBtn.onclick = null;
        if (inEl) inEl.onkeydown = null;
        modal.onclick = null;
        resolve(val);
      };
      const submit = () => {
        const left = getCooldownLeftSec(code);
        if (left > 0) {
          if (errEl) {
            errEl.textContent = `Çok fazla yanlış deneme. ${left} sn sonra tekrar dene.`;
            errEl.hidden = false;
          }
          return;
        }
        const pin = cleanPin(inEl?.value);
        if (pin.length !== 4) {
          if (errEl) {
            errEl.textContent = '4 haneli sayısal şifre yaz.';
            errEl.hidden = false;
          }
          inEl?.focus();
          return;
        }
        done(pin);
      };
      if (okBtn) okBtn.onclick = submit;
      if (noBtn) noBtn.onclick = () => done(null);
      if (inEl) inEl.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
      modal.onclick = e => { if (e.target === modal) done(null); };
    });
  }

  function syncLobbyIndex(force) {
    if (!isHostNow() || !roomCode || !roomMeta || !fb) return;
    const vis = roomMeta.visibility;
    if (vis !== 'acik' && vis !== 'sifreli') return;
    const hostPlayer = roomPlayers[roomMeta.host] || roomPlayers[myUid] || {};
    const title = makeRoomTitle(hostPlayer.name || defaultName() || 'Oyuncu');
    const gid = roomMeta.game || '';
    const gObj = gid ? getOnlineGames().find(x => x.id === gid) : null;
    const gameName = gObj ? gObj.t : 'Lobide';
    const playerCount = Object.keys(roomPlayers || {}).length;
    const inGame = roomMeta.phase === 'play';
    const sig = `${roomCode}|${vis}|${title}|${gameName}|${playerCount}|${inGame}`;
    if (!force && sig === lastLobbySyncSig) return;
    lastLobbySyncSig = sig;
    const { ref, set, serverTimestamp } = fb.dbMod;
    set(ref(fb.db, `lobbies/${roomCode}`), {
      title,
      type: vis,
      game: gameName,
      players: playerCount,
      max: MAX_PLAYERS,
      inGame,
      createdAt: typeof roomMeta.createdAt === 'number' ? roomMeta.createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  async function removeLobbyIndex(code) {
    if (!fb || !code) return;
    const { ref, remove } = fb.dbMod;
    await remove(ref(fb.db, `lobbies/${code}`)).catch(() => {});
  }

  function serverNow() {
    return Date.now() + serverOffsetMs;
  }

  function ensureServerOffset() {
    if (!fb || !fb.db || !fb.dbMod) return Promise.resolve();
    const { ref, onValue } = fb.dbMod;
    if (!serverOffsetListening) {
      serverOffsetListening = true;
      onValue(ref(fb.db, '.info/serverTimeOffset'), snap => {
        serverOffsetMs = Number(snap.val()) || 0;
      }, () => {});
      onValue(ref(fb.db, '.info/connected'), snap => {
        if (snap.val() && !serverOffsetReady) {
          serverOffsetReady = true;
          const waiters = serverOffsetWaiters.splice(0);
          waiters.forEach(fn => { try { fn(); } catch (e) {} });
        }
      }, () => {});
    }
    if (serverOffsetReady) return Promise.resolve();
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      serverOffsetWaiters.push(finish);
      setTimeout(finish, 2000);
    });
  }

  async function ensureFirebaseUser() {
    if (!window.okAccount || typeof window.okAccount.ensureUser !== 'function') {
      throw new Error('Firebase yükleyici bulunamadı');
    }
    fb = await window.okAccount.ensureReady();
    const user = await window.okAccount.ensureUser();
    myUid = user.uid;
    await ensureServerOffset();
    return myUid;
  }

  function setBusy(on) {
    busy = on;
    ['#odaCreateBtn', '#odaJoinBtn', '#odaLeaveBtn', '#odaShareBtn'].forEach(sel => {
      const el = $(sel);
      if (el) el.disabled = on;
    });
  }

  function setStatus(msg) {
    const el = $('#odaStatus');
    if (el) el.textContent = msg || '';
  }

  function showConfirmModal({ title = 'Emin misin?', message = '', yesLabel = 'Evet', noLabel = 'Hayır' } = {}) {
    const modal = $('#odaConfirmModal');
    if (!modal) return Promise.resolve(true);
    if (confirmOpen) return Promise.resolve(false);
    confirmOpen = true;
    const tEl = $('#odaConfirmTitle');
    const mEl = $('#odaConfirmMsg');
    const yBtn = $('#odaConfirmYes');
    const nBtn = $('#odaConfirmNo');
    if (tEl) tEl.textContent = title;
    if (mEl) mEl.textContent = message;
    if (yBtn) yBtn.textContent = yesLabel;
    if (nBtn) nBtn.textContent = noLabel;
    modal.classList.add('on');
    return new Promise(resolve => {
      let settled = false;
      const done = val => {
        if (settled) return;
        settled = true;
        confirmOpen = false;
        modal.classList.remove('on');
        if (yBtn) yBtn.onclick = null;
        if (nBtn) nBtn.onclick = null;
        modal.onclick = null;
        resolve(val);
      };
      if (yBtn) yBtn.onclick = () => done(true);
      if (nBtn) nBtn.onclick = () => done(false);
      modal.onclick = e => { if (e.target === modal) done(false); };
    });
  }

  function enterRoomHistory() {
    try {
      if (location.hash !== '#oda-ic') {
        if (location.hash !== '#oda') {
          history.pushState(null, '', '#oda');
        }
        history.pushState(null, '', '#oda-ic');
      }
    } catch (e) {
      try { location.hash = 'oda-ic'; } catch (_) {}
    }
  }

  function exitRoomHistory() {
    try {
      if (location.hash === '#oda-ic') {
        history.back();
      } else if (location.hash !== '#oda') {
        location.hash = 'oda';
      }
    } catch (e) {
      try { location.hash = 'oda'; } catch (_) {}
    }
  }

  async function requestBackConfirm() {
    if (!roomCode || confirmOpen) return;
    const ok = await showConfirmModal({
      title: 'Odadan çık',
      message: 'Odadan çıkmak istiyor musun?',
      yesLabel: 'Evet',
      noLabel: 'Hayır',
    });
    if (ok) {
      await leaveRoom();
    }
  }

  function isUidInActiveGame(uid, st) {
    if (!uid || !st) return true;
    if (Array.isArray(st.order)) return st.order.includes(uid);
    if (Array.isArray(st.seatUids)) return st.seatUids.includes(uid);
    return true;
  }

  function isWaitingNow() {
    if (!roomCode || !roomMeta || roomMeta.phase !== 'play' || !myUid) return false;
    if (roomPlayers[myUid] && roomPlayers[myUid].waiting) return true;
    if (roomState && !isUidInActiveGame(myUid, roomState)) return true;
    return false;
  }

  async function clearWaitingPlayers() {
    if (!isHostNow() || !fb || !roomCode) return;
    const { ref, update } = fb.dbMod;
    const waitingUids = Object.entries(roomPlayers || {})
      .filter(([, p]) => p && p.waiting)
      .map(([uid]) => uid);
    if (!waitingUids.length) return;
    await Promise.all(
      waitingUids.map(uid => update(ref(fb.db, `rooms/${roomCode}/players/${uid}`), { waiting: false }).catch(() => {}))
    );
  }

  async function recordRoomWin(winnerUid) {
    if (!isHostNow() || !fb || !roomCode || !winnerUid) return;
    const { ref, update, serverTimestamp } = fb.dbMod;
    const prevWins = (roomMeta && roomMeta.wins && typeof roomMeta.wins === 'object') ? { ...roomMeta.wins } : {};
    prevWins[winnerUid] = (Number(prevWins[winnerUid]) || 0) + 1;
    await update(ref(fb.db, `rooms/${roomCode}/meta`), {
      wins: prevWins,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  function clearTransferTimer() {
    if (transferTimer) {
      clearTimeout(transferTimer);
      transferTimer = null;
    }
  }

  function clearTickTimer() {
    if (tickTimer) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  }

  function detachInputListeners() {
    inputUnsubs.forEach(fn => { try { fn(); } catch (e) {} });
    inputUnsubs.clear();
    roomInputs = {};
  }

  function detachRoomListeners() {
    clearTransferTimer();
    clearTickTimer();
    detachInputListeners();
    unsubs.forEach(fn => { try { fn(); } catch (e) {} });
    unsubs = [];
    if (onDiscRef) {
      try { onDiscRef.cancel(); } catch (e) {}
      onDiscRef = null;
    }
  }

  function sortedByJoin() {
    return Object.entries(roomPlayers || {})
      .map(([uid, p]) => ({ uid, ...(p || {}) }))
      .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.uid.localeCompare(b.uid));
  }

  function sortedPlayers() {
    const rankArr = (roomMeta && Array.isArray(roomMeta.lastRanking)) ? roomMeta.lastRanking : [];
    const rankIdx = new Map(rankArr.map((uid, i) => [uid, i]));
    return Object.entries(roomPlayers || {})
      .map(([uid, p]) => ({ uid, ...(p || {}) }))
      .sort((a, b) => {
        const ra = rankIdx.has(a.uid) ? rankIdx.get(a.uid) : Infinity;
        const rb = rankIdx.has(b.uid) ? rankIdx.get(b.uid) : Infinity;
        if (ra !== rb) return ra - rb;
        return (a.joinedAt || 0) - (b.joinedAt || 0) || a.uid.localeCompare(b.uid);
      });
  }

  function pickColor(existingPlayers) {
    const used = new Set(Object.values(existingPlayers || {}).map(p => p && p.color).filter(Boolean));
    for (const c of COLORS) {
      if (!used.has(c)) return c;
    }
    return COLORS[Object.keys(existingPlayers || {}).length % COLORS.length];
  }

  function checkHostTransfer() {
    clearTransferTimer();
    if (!roomCode || !roomMeta || !myUid) return;
    const hostUid = roomMeta.host;
    const hostEntry = roomPlayers[hostUid];
    const hostOnline = !!(hostEntry && hostEntry.online !== false);
    if (hostOnline) return;

    const onlineList = sortedByJoin().filter(p => p.online !== false);
    if (!onlineList.length) return;
    const nextHost = onlineList[0];
    if (nextHost.uid !== myUid) return;

    transferTimer = setTimeout(async () => {
      transferTimer = null;
      if (!roomCode || !roomMeta || !fb) return;
      const curHost = roomPlayers[roomMeta.host];
      if (curHost && curHost.online !== false) return;
      const latestOnline = sortedByJoin().filter(p => p.online !== false);
      if (!latestOnline.length || latestOnline[0].uid !== myUid) return;
      try {
        const { ref, update, serverTimestamp } = fb.dbMod;
        await update(ref(fb.db, `rooms/${roomCode}/meta`), {
          host: myUid,
          updatedAt: serverTimestamp(),
        });
        toast('Oda kurucusu sen oldun');
      } catch (e) {
        // Another client may have taken over first.
      }
    }, HOST_TRANSFER_MS);
  }

  function getOnlineGames() {
    const all = window.okStore && window.okStore.getGames ? window.okStore.getGames() : [];
    const byId = new Map(all.map(g => [g.id, g]));
    return ONLINE_GAME_IDS.map(id => byId.get(id)).filter(Boolean);
  }

  function isHostNow() {
    return !!(roomCode && roomMeta && myUid && roomMeta.host === myUid);
  }

  function activeHandler() {
    const gid = roomMeta && roomMeta.game;
    return gid ? gameHandlers.get(gid) || null : null;
  }

  function buildCtx() {
    const gid = (roomMeta && roomMeta.game) || '';
    const game = getOnlineGames().find(x => x.id === gid) || null;
    const isHost = isHostNow();
    const players = sortedPlayers();
    const container = $('#odaPlay');
    return {
      code: roomCode,
      myUid,
      isHost,
      meta: roomMeta,
      gameId: gid,
      game,
      players,
      playerMap: roomPlayers,
      state: roomState,
      secret: mySecret,
      myInput: myUid ? (roomInputs[myUid] || null) : null,
      inputs: roomInputs,
      content: window.okStore && window.okStore.getContent ? window.okStore.getContent() : {},
      container,
      esc,
      toast,
      rnd,
      pick,
      shuffle,
      async setState(nextState) {
        if (!isHostNow() || !fb || !roomCode) return;
        const { ref, set, update, serverTimestamp } = fb.dbMod;
        await set(ref(fb.db, `rooms/${roomCode}/state`), nextState);
        await update(ref(fb.db, `rooms/${roomCode}/meta`), { updatedAt: serverTimestamp() }).catch(() => {});
      },
      async patchState(partial) {
        if (!isHostNow() || !fb || !roomCode) return;
        const { ref, update, serverTimestamp } = fb.dbMod;
        await update(ref(fb.db, `rooms/${roomCode}/state`), partial);
        await update(ref(fb.db, `rooms/${roomCode}/meta`), { updatedAt: serverTimestamp() }).catch(() => {});
      },
      async setSecrets(map) {
        if (!isHostNow() || !fb || !roomCode) return;
        const { ref, set } = fb.dbMod;
        const entries = Object.entries(map || {});
        await Promise.all(entries.map(([uid, val]) => set(ref(fb.db, `rooms/${roomCode}/secret/${uid}`), val)));
      },
      async setSecretFor(uid, val) {
        if (!isHostNow() || !fb || !roomCode || !uid) return;
        const { ref, set } = fb.dbMod;
        await set(ref(fb.db, `rooms/${roomCode}/secret/${uid}`), val);
      },
      async clearInputs(uids) {
        if (!isHostNow() || !fb || !roomCode) return;
        const { ref, set } = fb.dbMod;
        const list = Array.isArray(uids) ? uids : Object.keys(roomPlayers || {});
        await Promise.all(list.map(uid => set(ref(fb.db, `rooms/${roomCode}/input/${uid}`), null).catch(() => {})));
      },
      async sendInput(val) {
        if (!fb || !roomCode || !myUid) return;
        const { ref, set } = fb.dbMod;
        const payload = val && typeof val === 'object' ? { ...val, ts: serverNow() } : val;
        await set(ref(fb.db, `rooms/${roomCode}/input/${myUid}`), payload);
      },
      async startRound(opts) {
        await startGame(opts);
      },
      async returnToLobby() {
        await returnToLobby();
      },
      async chooseAnotherGame() {
        await returnToLobby();
        setTimeout(() => {
          const box = $('#odaGamesBox');
          if (box && !box.hidden) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      },
      async clearWaitingPlayers() {
        await clearWaitingPlayers();
      },
      async recordWin(winnerUid) {
        await recordRoomWin(winnerUid);
      },
      confirm: showConfirmModal,
      serverNow,
      async saveRanking(orderedUids) {
        if (!isHostNow() || !fb || !roomCode || !Array.isArray(orderedUids) || !orderedUids.length) return;
        const { ref, update, serverTimestamp } = fb.dbMod;
        await update(ref(fb.db, `rooms/${roomCode}/meta`), {
          lastRanking: orderedUids,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      },
    };
  }

  function syncInputListeners() {
    if (!roomCode || !fb || !myUid) {
      detachInputListeners();
      return;
    }
    const wanted = new Set();
    if (roomPlayers[myUid]) wanted.add(myUid);
    if (isHostNow()) {
      Object.keys(roomPlayers || {}).forEach(uid => wanted.add(uid));
    }
    // Unsubscribe removed or no-longer-allowed UIDs
    for (const [uid, unsub] of inputUnsubs.entries()) {
      if (!wanted.has(uid)) {
        try { unsub(); } catch (e) {}
        inputUnsubs.delete(uid);
        delete roomInputs[uid];
      }
    }
    const { ref, onValue } = fb.dbMod;
    for (const uid of wanted) {
      if (inputUnsubs.has(uid)) continue;
      const inRef = ref(fb.db, `rooms/${roomCode}/input/${uid}`);
      const unsub = onValue(inRef, snap => {
        if (snap.exists()) roomInputs[uid] = snap.val();
        else delete roomInputs[uid];
        const h = activeHandler();
        if (roomMeta && roomMeta.phase === 'play' && h) {
          const ctx = buildCtx();
          if (isHostNow() && typeof h.onHostInput === 'function') {
            try { h.onHostInput(ctx, uid, roomInputs[uid] || null); } catch (e) {}
          }
          renderPlay();
        }
      }, () => {});
      inputUnsubs.set(uid, unsub);
    }
  }

  function ensurePlayTick() {
    const active = !!(roomCode && roomMeta && roomMeta.phase === 'play');
    if (!active) {
      clearTickTimer();
      return;
    }
    if (tickTimer) return;
    tickTimer = setInterval(() => {
      if (!roomCode || !roomMeta || roomMeta.phase !== 'play') {
        clearTickTimer();
        return;
      }
      const h = activeHandler();
      if (!h) return;
      const ctx = buildCtx();
      if (typeof h.onTick === 'function') {
        try { h.onTick(ctx); } catch (e) {}
      }
      if (isHostNow() && typeof h.onHostTick === 'function') {
        try { h.onHostTick(ctx); } catch (e) {}
      }
    }, 1000);
  }

  function renderWaitingView(playEl) {
    const gid = (roomMeta && roomMeta.game) || '';
    const game = getOnlineGames().find(x => x.id === gid) || null;
    const title = game ? game.t : (gid || 'Oyun');
    const st = roomState || {};
    const roundBadge = (st.roundNum && st.maxRounds)
      ? `<p style="margin-bottom:4px">Tur ${st.roundNum} / ${st.maxRounds}</p>`
      : (st.roundNum ? `<p style="margin-bottom:4px">Tur ${st.roundNum}</p>` : '');
    let sbHtml = '';
    if (st.scores && Array.isArray(st.order) && st.order.length) {
      const times = st.times || {};
      const names = st.names || {};
      const list = st.order
        .map(uid => ({
          uid,
          name: names[uid] || (roomPlayers[uid] && roomPlayers[uid].name) || 'Oyuncu',
          pts: typeof st.scores[uid] === 'number' ? st.scores[uid] : 0,
          timeMs: typeof times[uid] === 'number' ? times[uid] : 0,
        }))
        .sort((a, b) => b.pts - a.pts || a.timeMs - b.timeMs || a.name.localeCompare(b.name, 'tr'));
      const fmtSec = ms => `${(Math.max(0, ms || 0) / 1000).toFixed(1).replace('.', ',')} sn`;
      sbHtml = `<h3 style="margin-top:14px;font-size:26px">Mevcut Puan Tablosu</h3><ul class="oda-sb">${list.map((x, idx) => `<li><span>${idx + 1}. ${esc(x.name)} <small style="color:var(--soft)">(${esc(fmtSec(x.timeMs))})</small></span><b>${x.pts}</b></li>`).join('')}</ul>`;
    } else if (Array.isArray(st.order) && st.order.length) {
      const names = st.names || {};
      const rows = st.order.map(uid => `<li><span class="oda-nm">${esc(names[uid] || (roomPlayers[uid] && roomPlayers[uid].name) || 'Oyuncu')}</span><span>Oyunda</span></li>`).join('');
      sbHtml = `<h3 style="margin-top:14px;font-size:24px">Oyundaki Oyuncular</h3><ul class="oda-list">${rows}</ul>`;
    } else if (Array.isArray(st.names) && st.names.length) {
      const rows = st.names.map(nm => `<li><span class="oda-nm">${esc(nm)}</span><span>Oyunda</span></li>`).join('');
      sbHtml = `<h3 style="margin-top:14px;font-size:24px">Oyundaki Oyuncular</h3><ul class="oda-list">${rows}</ul>`;
    }
    playEl.innerHTML = `<div class="box paper">${roundBadge}<h3>${esc(title)}</h3><p style="color:var(--ink);font-size:20px;margin:8px 0">Oyun devam ediyor, bitince katılacaksın</p><p class="oda-wait" style="margin-top:0">Oyun bittiğinde otomatik olarak sıradaki oyuna dahil olacaksın.</p>${sbHtml}<div class="picks" style="margin-top:14px"><button type="button" data-oda-act="leave-confirm">Odadan çık</button></div></div>`;
  }

  function renderPlay() {
    const playEl = $('#odaPlay');
    if (!playEl) return;
    if (!roomCode || !roomMeta || roomMeta.phase !== 'play') {
      playEl.hidden = true;
      playEl.innerHTML = '';
      clearTickTimer();
      return;
    }
    playEl.hidden = false;
    if (isWaitingNow()) {
      clearTickTimer();
      renderWaitingView(playEl);
      return;
    }
    ensurePlayTick();
    const h = activeHandler();
    if (!h || typeof h.render !== 'function') {
      playEl.innerHTML = `<div class="box paper"><h3>Oyun yüklenemedi</h3><p>Bu oyun çevrimiçi modda henüz hazır değil.</p>${isHostNow() ? '<div class="picks" style="margin-top:12px"><button type="button" data-oda-act="lobby">Lobiye dön</button></div>' : ''}</div>`;
      return;
    }
    const ctx = buildCtx();
    try {
      h.render(ctx);
    } catch (e) {
      playEl.innerHTML = `<div class="box paper"><h3>Bir hata oluştu</h3><p>Turu yeniden başlatabilirsin.</p>${isHostNow() ? '<div class="picks" style="margin-top:12px"><button type="button" data-oda-act="lobby">Lobiye dön</button></div>' : ''}</div>`;
    }
  }

  function renderLobby() {
    const entryEl = $('#odaEntry');
    const lobbyEl = $('#odaLobby');
    const introEl = $('#odaIntro');
    const playEl = $('#odaPlay');
    if (!entryEl || !lobbyEl || !introEl) return;

    if (!roomCode) {
      entryEl.hidden = false;
      lobbyEl.hidden = true;
      introEl.hidden = true;
      if (playEl) { playEl.hidden = true; playEl.innerHTML = ''; }
      clearTickTimer();
      return;
    }

    entryEl.hidden = true;
    const isHost = isHostNow();
    const phase = (roomMeta && roomMeta.phase) || 'lobby';
    const gameId = (roomMeta && roomMeta.game) || '';

    if (phase === 'play' && gameId) {
      lobbyEl.hidden = true;
      introEl.hidden = true;
      renderPlay();
      return;
    }

    if (playEl) { playEl.hidden = true; playEl.innerHTML = ''; }
    clearTickTimer();

    if (phase === 'intro' && gameId) {
      lobbyEl.hidden = true;
      introEl.hidden = false;
      const g = getOnlineGames().find(x => x.id === gameId);
      const h = gameHandlers.get(gameId);
      const minP = h && h.minPlayers ? h.minPlayers : 2;
      const maxP = h && h.maxPlayers ? h.maxPlayers : MAX_PLAYERS;
      const pCount = sortedPlayers().length;
      $('#odaIntroCat').textContent = g ? `${g.cat[0]} · ${g.p} · ${g.m}` : '';
      $('#odaIntroTitle').textContent = g ? g.t : gameId;
      $('#odaIntroHow').textContent = g ? g.how : '';
      const startBtn = $('#odaStartGameBtn');
      if (h) {
        const enough = pCount >= minP && pCount <= maxP;
        if (isHost) {
          if (pCount < minP) {
            $('#odaIntroNote').textContent = `Bu oyun için en az ${minP} oyuncu gerekiyor (şu an ${pCount}).`;
          } else if (pCount > maxP) {
            $('#odaIntroNote').textContent = `Bu oyun en fazla ${maxP} kişiyle oynanır (şu an ${pCount}).`;
          } else {
            $('#odaIntroNote').textContent = `Odada ${pCount} oyuncu hazır. Başlattığında herkes kendi telefonundan oynar.`;
          }
        } else {
          $('#odaIntroNote').textContent = 'Kurucu oyunu seçti; başlamasını bekliyorsun.';
        }
        if (startBtn) {
          startBtn.hidden = !isHost;
          startBtn.disabled = !enough;
        }
      } else {
        $('#odaIntroNote').textContent = isHost
          ? 'Tüm telefonlarda oyun kural kartı açık. Bu oyunun çevrimiçi oynanışı sonraki sürümde eklenecek.'
          : 'Kurucu oyunu seçti; kuralı oku ve hazırlan.';
        if (startBtn) startBtn.hidden = true;
      }
      $('#odaBackLobbyBtn').hidden = !isHost;
      return;
    }

    introEl.hidden = true;
    lobbyEl.hidden = false;
    $('#odaCodeBig').textContent = roomCode;
    const vis = (roomMeta && roomMeta.visibility) || 'ozel';
    const visTag = vis === 'acik' ? ' · Açık oda' : (vis === 'sifreli' ? ' · Şifreli oda 🔒' : '');
    $('#odaRoleNote').textContent = (isHost
      ? 'Oda kurucusu sensin. Aşağıdan bir oyun seçebilirsin.'
      : 'Kurucunun oyun seçmesini bekliyorsun.') + visTag;
    const repBtn = $('#odaReportBtn');
    if (repBtn) {
      const isPublic = vis === 'acik' || vis === 'sifreli';
      repBtn.hidden = !isPublic;
      if (isPublic) repBtn.href = makeReportHref(roomCode);
    }

    const playersList = sortedPlayers();
    const winsMap = (roomMeta && roomMeta.wins && typeof roomMeta.wins === 'object') ? roomMeta.wins : {};
    const ul = $('#odaPlayers');
    ul.innerHTML = playersList.map(p => {
      const online = p.online !== false;
      const hostTag = roomMeta && roomMeta.host === p.uid ? ' <em>(Kurucu)</em>' : '';
      const selfTag = p.uid === myUid ? ' <small>sen</small>' : '';
      const winCount = Number(winsMap[p.uid]) || 0;
      const winTag = winCount > 0 ? ` <span class="oda-badge" title="Kazanılan oyun">${winCount} galibiyet</span>` : '';
      const kickBtn = isHost && p.uid !== myUid
        ? `<button class="oda-kick" type="button" data-kick="${esc(p.uid)}" aria-label="${esc(p.name || 'Oyuncu')} çıkar">×</button>`
        : '';
      return `<li><span class="oda-dot ${online ? 'on' : ''}" title="${online ? 'Çevrimiçi' : 'Çevrimdışı'}"></span><span class="oda-col" style="background:${esc(p.color || '#b5473b')}"></span><span class="oda-nm">${esc(p.name || 'Oyuncu')}${hostTag}${selfTag}${winTag}</span>${kickBtn}</li>`;
    }).join('') || '<li style="opacity:.6">Oyuncu bekleniyor…</li>';

    const gamesBox = $('#odaGamesBox');
    if (gamesBox) {
      gamesBox.hidden = !isHost;
      if (isHost) {
        const listEl = $('#odaGamesList');
        if (listEl && !listEl.dataset.built) {
          listEl.dataset.built = '1';
          listEl.innerHTML = getOnlineGames().map(g =>
            `<button type="button" data-ogame="${esc(g.id)}" style="--c:${esc(g.cat[1])}"><b>${esc(g.t)}</b><small>${esc(g.cat[0])} · ${esc(g.p)}</small></button>`
          ).join('');
        }
      }
    }
  }

  function subscribeRoom(code) {
    detachRoomListeners();
    seenSelfInRoom = false;
    roomState = null;
    mySecret = null;
    roomInputs = {};
    const { ref, onValue, onDisconnect, set } = fb.dbMod;

    const metaRef = ref(fb.db, `rooms/${code}/meta`);
    const playersRef = ref(fb.db, `rooms/${code}/players`);
    const stateRef = ref(fb.db, `rooms/${code}/state`);
    const mySecretRef = ref(fb.db, `rooms/${code}/secret/${myUid}`);
    const myOnlineRef = ref(fb.db, `rooms/${code}/players/${myUid}/online`);
    const connRef = ref(fb.db, '.info/connected');

    unsubs.push(onValue(connRef, snap => {
      if (!snap.val() || !roomCode || leaving) return;
      onDiscRef = onDisconnect(myOnlineRef);
      onDiscRef.set(false).catch(() => {});
      set(myOnlineRef, true).catch(() => {});
    }));

    unsubs.push(onValue(metaRef, snap => {
      if (!snap.exists()) {
        if (!leaving) {
          toast('Oda kapatıldı');
          resetLocalRoom();
        }
        return;
      }
      roomMeta = snap.val();
      syncInputListeners();
      renderLobby();
      checkHostTransfer();
      syncLobbyIndex();
    }));

    unsubs.push(onValue(playersRef, snap => {
      roomPlayers = snap.exists() ? (snap.val() || {}) : {};
      if (roomPlayers[myUid]) {
        seenSelfInRoom = true;
      } else if (seenSelfInRoom && !leaving) {
        toast('Odadan çıkarıldın');
        resetLocalRoom();
        return;
      }
      syncInputListeners();
      renderLobby();
      checkHostTransfer();
      syncLobbyIndex();
    }));

    unsubs.push(onValue(stateRef, snap => {
      roomState = snap.exists() ? snap.val() : null;
      if (roomMeta && roomMeta.phase === 'play') renderPlay();
    }, () => {}));

    unsubs.push(onValue(mySecretRef, snap => {
      mySecret = snap.exists() ? snap.val() : null;
      if (roomMeta && roomMeta.phase === 'play') renderPlay();
    }, () => {}));
  }

  function resetLocalRoom() {
    detachRoomListeners();
    roomCode = null;
    roomMeta = null;
    roomPlayers = {};
    roomState = null;
    mySecret = null;
    roomInputs = {};
    seenSelfInRoom = false;
    lastLobbySyncSig = '';
    renderLobby();
    exitRoomHistory();
  }

  async function createRoom() {
    if (busy) return;
    const rawName = ($('#odaName')?.value || '').trim();
    if (!rawName) {
      toast('Önce adını yaz.');
      $('#odaName')?.focus();
      return;
    }
    const name = sanitizeName(rawName);
    const vis = selectedVis;
    let pin = '';
    if (vis === 'sifreli') {
      pin = cleanPin($('#odaCreatePass')?.value);
      if (pin.length !== 4) {
        toast('Şifreli oda için 4 haneli sayısal şifre yaz.');
        $('#odaCreatePass')?.focus();
        return;
      }
    }
    saveName(name);
    setBusy(true);
    setStatus('Oda kuruluyor…');
    try {
      const uid = await ensureFirebaseUser();
      const { ref, get, set, serverTimestamp } = fb.dbMod;

      let chosen = null;
      for (let i = 0; i < 10; i++) {
        const candidate = randomCode();
        const snap = await get(ref(fb.db, `rooms/${candidate}/meta`));
        if (!snap.exists()) {
          chosen = candidate;
          break;
        }
        const m = snap.val() || {};
        if (vis === 'ozel' && m.updatedAt && serverNow() - m.updatedAt > STALE_ROOM_MS) {
          chosen = candidate;
          break;
        }
      }
      if (!chosen) throw new Error('Boş oda kodu bulunamadı');

      const now = serverNow();
      const svNow = serverTimestamp();
      await set(ref(fb.db, `rooms/${chosen}/meta`), {
        host: uid,
        game: '',
        phase: 'lobby',
        round: 0,
        visibility: vis,
        createdAt: svNow,
        updatedAt: svNow,
      });
      if (vis === 'sifreli') {
        const hash = await sha256Hex(chosen + pin);
        try {
          await set(ref(fb.db, `rooms/${chosen}/lock`), { hash });
        } catch (lockErr) {
          await set(ref(fb.db, `rooms/${chosen}/meta`), null).catch(() => {});
          throw lockErr;
        }
        if ($('#odaCreatePass')) $('#odaCreatePass').value = '';
      }
      await set(ref(fb.db, `rooms/${chosen}/players/${uid}`), {
        name,
        color: COLORS[0],
        joinedAt: now,
        online: true,
      });
      if (vis === 'acik' || vis === 'sifreli') {
        await set(ref(fb.db, `lobbies/${chosen}`), {
          title: makeRoomTitle(name),
          type: vis,
          game: 'Lobide',
          players: 1,
          max: MAX_PLAYERS,
          inGame: false,
          createdAt: svNow,
          updatedAt: svNow,
        }).catch(() => {});
      }

      roomCode = chosen;
      lastLobbySyncSig = '';
      setStatus('');
      enterRoomHistory();
      subscribeRoom(chosen);
      renderLobby();
    } catch (e) {
      setStatus('');
      const msg = String((e && e.message) || '');
      if (msg.includes('PERMISSION_DENIED') || (e && e.code === 'PERMISSION_DENIED')) {
        toast('Bu oda türü henüz sunucuda etkinleştirilmedi.');
      } else {
        toast('Oda kurulamadı. İnternet bağlantını kontrol et.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function joinRoomByCode(rawCode, opts = {}) {
    if (busy) return false;
    const nameInput = opts.fromList ? $('#roomsName') : $('#odaName');
    const rawName = (nameInput?.value || $('#odaName')?.value || defaultName() || '').trim();
    const code = cleanCode(rawCode != null ? rawCode : $('#odaCodeIn')?.value);
    if (!opts.fromList && $('#odaCodeIn')) $('#odaCodeIn').value = code;
    if (!rawName) {
      toast('Önce adını yaz.');
      nameInput?.focus();
      return false;
    }
    if (code.length !== CODE_LEN) {
      toast('5 karakterli oda kodunu yaz.');
      $('#odaCodeIn')?.focus();
      return false;
    }
    const name = sanitizeName(rawName);
    saveName(name);

    const statusEl = opts.fromList ? $('#roomsStatus') : $('#odaStatus');
    const setLocalStatus = m => { if (statusEl) statusEl.textContent = m || ''; };
    setBusy(true);
    setLocalStatus('Odaya bağlanılıyor…');
    try {
      const uid = await ensureFirebaseUser();
      const { ref, get, set } = fb.dbMod;

      const metaSnap = await get(ref(fb.db, `rooms/${code}/meta`));
      if (!metaSnap.exists()) {
        toast('Bu kodla oda bulunamadı.');
        setLocalStatus('');
        return false;
      }
      const meta = metaSnap.val() || {};
      if (meta.updatedAt && serverNow() - meta.updatedAt > STALE_ROOM_MS) {
        toast('Bu odanın süresi dolmuş.');
        setLocalStatus('');
        return false;
      }

      try {
        const kickedSnap = await get(ref(fb.db, `rooms/${code}/kicked/${uid}`));
        if (kickedSnap.exists() && kickedSnap.val()) {
          toast('Bu odadan çıkarıldın, tekrar katılamazsın.');
          setLocalStatus('');
          return false;
        }
      } catch (e) {}

      const playersSnap = await get(ref(fb.db, `rooms/${code}/players`));
      const existing = playersSnap.exists() ? (playersSnap.val() || {}) : {};
      if (!existing[uid] && Object.keys(existing).length >= MAX_PLAYERS) {
        toast('Oda dolu');
        setLocalStatus('');
        return false;
      }

      const needPass = meta.visibility === 'sifreli' && !existing[uid] && meta.host !== uid;
      let passHash = '';
      if (needPass) {
        const left = getCooldownLeftSec(code);
        if (left > 0) {
          toast(`Çok fazla yanlış deneme. ${left} sn sonra tekrar dene.`);
          setLocalStatus('');
          return false;
        }
        let pin = opts.pass ? cleanPin(opts.pass) : '';
        if (pin.length !== 4) {
          setBusy(false);
          setLocalStatus('');
          pin = await promptPasswordModal(code, opts.title || '', opts.passErr || '');
          if (!pin) return false;
          setBusy(true);
          setLocalStatus('Şifre doğrulanıyor…');
        }
        passHash = await sha256Hex(code + pin);
      }

      const color = existing[uid]?.color || pickColor(existing);
      const joiningRunningGame = meta.phase === 'play' && !existing[uid];
      const payload = {
        name,
        color,
        joinedAt: existing[uid]?.joinedAt || serverNow(),
        online: true,
        waiting: joiningRunningGame ? true : Boolean(existing[uid]?.waiting && meta.phase === 'play'),
      };
      // Password proof goes to an unreadable node (players/* is readable by everyone signed in).
      if (passHash && !existing[uid]) {
        try {
          await set(ref(fb.db, `rooms/${code}/joinkeys/${uid}`), passHash);
        } catch (keyErr) {
          // Wrong password: the players/ write below is then refused by the rules and handled there (message + cool-down).
        }
      }

      try {
        await set(ref(fb.db, `rooms/${code}/players/${uid}`), payload);
      } catch (writeErr) {
        const isPerm = (writeErr && writeErr.code === 'PERMISSION_DENIED') || String((writeErr && writeErr.message) || '').includes('PERMISSION_DENIED');
        if (isPerm) {
          let wasKicked = false;
          try {
            const ks = await get(ref(fb.db, `rooms/${code}/kicked/${uid}`));
            wasKicked = ks.exists() && !!ks.val();
          } catch (_) {}
          if (wasKicked) {
            toast('Bu odadan çıkarıldın, tekrar katılamazsın.');
            setLocalStatus('');
            return false;
          }
          if (needPass) {
            const rec = recordWrongPassword(code);
            const left = getCooldownLeftSec(code);
            toast(left > 0 ? `Şifre yanlış. ${left} sn bekle.` : 'Şifre yanlış');
            setLocalStatus('');
            return false;
          }
        }
        throw writeErr;
      }

      passTries.delete(code);
      roomCode = code;
      setLocalStatus('');
      if (location.hash !== '#oda' && location.hash !== '#oda-ic') {
        document.querySelectorAll('.scr').forEach(x => x.classList.toggle('on', x.id === 'online'));
        closeRoomsScreen();
      }
      enterRoomHistory();
      subscribeRoom(code);
      renderLobby();
      return true;
    } catch (e) {
      setLocalStatus('');
      toast('Odaya katılınamadı. İnternet bağlantını kontrol et.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    return joinRoomByCode($('#odaCodeIn')?.value, { fromList: false });
  }

  async function leaveRoom() {
    if (!roomCode || !fb || !myUid) {
      resetLocalRoom();
      return;
    }
    leaving = true;
    const code = roomCode;
    const wasHost = !!(roomMeta && roomMeta.host === myUid);
    const others = sortedPlayers().filter(p => p.uid !== myUid && p.online !== false);
    const { ref, remove, update, serverTimestamp } = fb.dbMod;

    try {
      detachRoomListeners();
      if (wasHost && others.length) {
        await update(ref(fb.db, `rooms/${code}/meta`), {
          host: others[0].uid,
          updatedAt: serverTimestamp(),
        });
      } else if (wasHost || !others.length) {
        await removeLobbyIndex(code);
      }
      await remove(ref(fb.db, `rooms/${code}/players/${myUid}`));
    } catch (e) {
      // Ignore network errors while leaving.
    } finally {
      leaving = false;
      resetLocalRoom();
    }
  }

  async function kickPlayer(targetUid) {
    if (!roomCode || !fb || !roomMeta || roomMeta.host !== myUid || targetUid === myUid) return;
    try {
      const { ref, remove, set } = fb.dbMod;
      await set(ref(fb.db, `rooms/${roomCode}/kicked/${targetUid}`), true).catch(() => {});
      await remove(ref(fb.db, `rooms/${roomCode}/players/${targetUid}`));
    } catch (e) {
      toast('Oyuncu çıkarılamadı.');
    }
  }

  function renderRoomsList(entries) {
    const listEl = $('#roomsList');
    const stEl = $('#roomsStatus');
    if (!listEl) return;
    if (stEl) stEl.textContent = '';
    const now = serverNow();
    const visible = (entries || [])
      .filter(it => it && it.code && (it.type === 'acik' || it.type === 'sifreli'))
      .filter(it => !it.updatedAt || (now - it.updatedAt) <= STALE_ROOM_MS)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .slice(0, MAX_LOBBIES);

    if (!visible.length) {
      listEl.innerHTML = `<div class="box paper" style="text-align:center"><p style="margin:6px 0 14px;color:var(--ink)">Şu an açık oda yok — sen kur!</p><div class="picks" style="justify-content:center"><button type="button" data-rooms-act="create-open" style="--c:#d9a33a">Oda kur</button></div></div>`;
      return;
    }

    listEl.innerHTML = visible.map(it => {
      const count = Number(it.players) || 0;
      const maxP = Number(it.max) || MAX_PLAYERS;
      const isFull = count >= maxP;
      const lockIcon = it.type === 'sifreli' ? ' <span aria-label="Şifreli">🔒</span>' : '';
      const gameBadge = it.inGame ? '<span class="oda-badge">Oyunda</span>' : '';
      const fullBadge = isFull ? '<span class="oda-badge" style="background:var(--red);color:var(--paper)">Dolu</span>' : '';
      return `<div class="room-card">
        <button type="button" class="room-card-btn" data-rooms-join="${esc(it.code)}" data-rooms-title="${esc(it.title || 'Oda')}" data-rooms-full="${isFull ? '1' : '0'}">
          <span class="room-card-top"><b>${esc(it.title || 'Oda')}</b>${lockIcon}${gameBadge}${fullBadge}</span>
          <span class="room-card-meta"><span>${esc(it.game || 'Lobide')}</span></span>
        </button>
        <div class="room-card-right">
          <span class="room-cnt">${count}/${maxP}</span>
          <a class="room-rep" href="${esc(makeReportHref(it.code))}">Bildir</a>
        </div>
      </div>`;
    }).join('');
  }

  function closeRoomsScreen() {
    if (lobbiesUnsub) {
      try { lobbiesUnsub(); } catch (e) {}
      lobbiesUnsub = null;
    }
  }

  async function openRoomsScreen() {
    const rn = $('#roomsName');
    if (rn && !rn.value) rn.value = ($('#odaName')?.value || defaultName() || '');
    closeRoomsScreen();
    const stEl = $('#roomsStatus');
    const listEl = $('#roomsList');
    if (stEl) stEl.textContent = 'Odalar yükleniyor…';
    if (listEl) listEl.innerHTML = '';
    try {
      await ensureFirebaseUser();
      const { ref, onValue, query, orderByChild, limitToLast } = fb.dbMod;
      const baseRef = ref(fb.db, 'lobbies');
      const qRef = (typeof query === 'function' && typeof orderByChild === 'function' && typeof limitToLast === 'function')
        ? query(baseRef, orderByChild('updatedAt'), limitToLast(MAX_LOBBIES))
        : baseRef;
      lobbiesUnsub = onValue(qRef, snap => {
        const val = snap.exists() ? (snap.val() || {}) : {};
        const items = Object.entries(val).map(([code, data]) => ({ code, ...(data || {}) }));
        renderRoomsList(items);
      }, () => {
        if (stEl) stEl.textContent = 'Açık odalar şu an yüklenemedi.';
        renderRoomsList([]);
      });
    } catch (e) {
      if (stEl) stEl.textContent = 'İnternet bağlantını kontrol et.';
      renderRoomsList([]);
    }
  }

  async function selectGame(gameId) {
    if (!roomCode || !fb || !roomMeta || roomMeta.host !== myUid) return;
    try {
      const { ref, set, update, serverTimestamp } = fb.dbMod;
      await set(ref(fb.db, `rooms/${roomCode}/state`), null).catch(() => {});
      await update(ref(fb.db, `rooms/${roomCode}/meta`), {
        game: gameId,
        phase: 'intro',
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      toast('Oyun seçilemedi.');
    }
  }

  async function startGame(opts) {
    if (!roomCode || !fb || !roomMeta || roomMeta.host !== myUid) return;
    const h = activeHandler();
    if (!h || typeof h.start !== 'function') {
      toast('Bu oyun çevrimiçi modda henüz hazır değil.');
      return;
    }
    const pCount = sortedPlayers().length;
    const minP = h.minPlayers || 2;
    const maxP = h.maxPlayers || MAX_PLAYERS;
    if (pCount < minP) {
      toast(`En az ${minP} oyuncu gerekiyor.`);
      return;
    }
    if (pCount > maxP) {
      toast(`En fazla ${maxP} oyuncu katılabilir.`);
      return;
    }
    const startBtn = $('#odaStartGameBtn');
    if (startBtn) startBtn.disabled = true;
    try {
      await clearWaitingPlayers();
      const ctx = buildCtx();
      await ctx.clearInputs();
      await h.start(ctx, opts || {});
      const { ref, update, serverTimestamp } = fb.dbMod;
      await update(ref(fb.db, `rooms/${roomCode}/meta`), {
        phase: 'play',
        round: (roomMeta.round || 0) + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      toast('Oyun başlatılamadı.');
    } finally {
      if (startBtn) startBtn.disabled = false;
    }
  }

  async function returnToLobby() {
    if (!roomCode || !fb || !roomMeta || roomMeta.host !== myUid) return;
    try {
      const { ref, set, update, serverTimestamp } = fb.dbMod;
      const uids = Object.keys(roomPlayers || {});
      await Promise.all([
        clearWaitingPlayers(),
        set(ref(fb.db, `rooms/${roomCode}/state`), null).catch(() => {}),
        ...uids.map(uid => set(ref(fb.db, `rooms/${roomCode}/input/${uid}`), null).catch(() => {})),
        ...uids.map(uid => set(ref(fb.db, `rooms/${roomCode}/secret/${uid}`), null).catch(() => {})),
      ]);
      await update(ref(fb.db, `rooms/${roomCode}/meta`), {
        game: '',
        phase: 'lobby',
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      toast('Lobiye dönülemedi.');
    }
  }

  async function shareRoom() {
    if (!roomCode) return;
    const url = `https://sviapp.com/oyun-kutusu/oda/${roomCode}`;
    const text = `Oyun Kutusu odama katıl! Kod: ${roomCode}\n${url}`;
    const N = window.OyunKutusuNative;
    if (N && typeof N.share === 'function') {
      try { N.share(text); return; } catch (e) {}
    }
    if (navigator.share) {
      try { await navigator.share({ title: 'Oyun Kutusu Odası', text, url }); return; } catch (e) {}
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('Oda bağlantısı kopyalandı');
    } catch (e) {
      toast(`Oda kodu: ${roomCode}`);
    }
  }

  function wireUI() {
    const nameIn = $('#odaName');
    if (nameIn && !nameIn.value) nameIn.value = defaultName();

    const codeIn = $('#odaCodeIn');
    if (codeIn) {
      codeIn.addEventListener('input', () => { codeIn.value = cleanCode(codeIn.value); });
    }
    const createPassIn = $('#odaCreatePass');
    if (createPassIn) {
      createPassIn.addEventListener('input', () => { createPassIn.value = cleanPin(createPassIn.value); });
    }
    $('#odaVisPick')?.addEventListener('click', e => {
      const b = e.target.closest('[data-vis]');
      if (b) setSelectedVis(b.dataset.vis);
    });
    const roomsNameIn = $('#roomsName');
    if (roomsNameIn && !roomsNameIn.value) roomsNameIn.value = defaultName();
    $('#roomsRefreshBtn')?.addEventListener('click', () => openRoomsScreen());
    $('#roomsList')?.addEventListener('click', e => {
      const createBtn = e.target.closest('[data-rooms-act="create-open"]');
      if (createBtn) {
        setSelectedVis('acik');
        location.hash = 'oda';
        return;
      }
      const joinBtn = e.target.closest('[data-rooms-join]');
      if (joinBtn) {
        if (joinBtn.dataset.roomsFull === '1') {
          toast('Oda dolu');
          return;
        }
        joinRoomByCode(joinBtn.dataset.roomsJoin, {
          fromList: true,
          title: joinBtn.dataset.roomsTitle || '',
        });
      }
    });

    $('#odaCreateBtn')?.addEventListener('click', createRoom);
    $('#odaJoinBtn')?.addEventListener('click', joinRoom);
    $('#odaLeaveBtn')?.addEventListener('click', leaveRoom);
    $('#odaShareBtn')?.addEventListener('click', shareRoom);
    $('#odaStartGameBtn')?.addEventListener('click', startGame);
    $('#odaBackLobbyBtn')?.addEventListener('click', returnToLobby);
    $('#odaPlay')?.addEventListener('click', e => {
      const act = e.target.closest('[data-oda-act]')?.dataset.odaAct;
      if (act === 'lobby') returnToLobby();
      if (act === 'leave-confirm') requestBackConfirm();
    });

    $('#odaPlayers')?.addEventListener('click', e => {
      const b = e.target.closest('[data-kick]');
      if (b) kickPlayer(b.dataset.kick);
    });
    $('#odaGamesList')?.addEventListener('click', e => {
      const b = e.target.closest('[data-ogame]');
      if (b) selectGame(b.dataset.ogame);
    });

    // Support deep link ?oda=XXXXX
    try {
      const qCode = cleanCode(new URLSearchParams(location.search).get('oda'));
      if (qCode && codeIn) codeIn.value = qCode;
    } catch (e) {}

    renderLobby();
  }

  window.okOnline = {
    onOpen() {
      const nameIn = $('#odaName');
      if (nameIn && !nameIn.value) nameIn.value = defaultName();
      renderLobby();
    },
    registerGame(ids, handler) {
      const list = Array.isArray(ids) ? ids : [ids];
      list.forEach(id => gameHandlers.set(id, handler));
      if (roomCode) renderLobby();
    },
    /**
     * Generic "question -> answers -> (optional extra step) -> reveal -> scoreboard -> final"
     * round component for voting and answer games (#11, #48).
     */
    registerRoundGame(id, spec) {
      const DEFAULT_TIMER_SEC = 20;
      const DEFAULT_MAX_ROUNDS = 10;
      const hostRounds = new Map(); // roundId -> { secret, submissions, votes, vetoes, startedAt, timerSec, deadline, advancing }
      const drafts = new Map(); // roundId -> local draft object
      let renderedSig = '';

      const makeId = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const nameOf = (st, uid) => (st && st.names && st.names[uid]) || 'Oyuncu';
      const fmtSec = ms => `${(Math.max(0, ms || 0) / 1000).toFixed(1).replace('.', ',')} sn`;
      const maxRoundsOf = st => Math.max(1, Number((st && st.maxRounds) || spec.maxRounds) || DEFAULT_MAX_ROUNDS);
      const roundHeaderOf = st => {
        const cur = st.roundNum || 1;
        const tot = maxRoundsOf(st);
        return st.level ? `Seviye ${st.level} · Tur ${cur} / ${tot}` : `Tur ${cur} / ${tot}`;
      };

      function getDraft(roundId) {
        if (!drafts.has(roundId)) drafts.set(roundId, {});
        return drafts.get(roundId);
      }

      function rankPlayers(st) {
        const scores = (st && st.scores) || {};
        const times = (st && st.times) || {};
        return ((st && st.order) || [])
          .map(uid => ({
            uid,
            name: nameOf(st, uid),
            pts: typeof scores[uid] === 'number' ? scores[uid] : 0,
            timeMs: typeof times[uid] === 'number' ? times[uid] : 0,
          }))
          .sort((a, b) => b.pts - a.pts || a.timeMs - b.timeMs || a.name.localeCompare(b.name, 'tr'));
      }

      function rankSpeedBonus(entries) {
        // entries: [{ uid, elapsedMs, basePts }]
        const sorted = (entries || [])
          .slice()
          .sort((a, b) => (a.elapsedMs ?? Infinity) - (b.elapsedMs ?? Infinity));
        const bonuses = {};
        sorted.forEach((item, idx) => {
          bonuses[item.uid] = idx === 0 ? 2 : (idx === 1 ? 1 : 0);
        });
        const fastest = sorted.length
          ? {
            uid: sorted[0].uid,
            bonus: bonuses[sorted[0].uid] || 0,
            totalPts: (sorted[0].basePts || 0) + (bonuses[sorted[0].uid] || 0),
            elapsedMs: sorted[0].elapsedMs || 0,
          }
          : null;
        return { bonuses, fastest, sorted };
      }

      async function beginRound(ctx, prevScores, prevUsed, prevRoundNum, prevTimes, explicitOrder) {
        const ps = ctx.players;
        const byUid = new Map(ps.map(p => [p.uid, p]));
        let order;
        if (Array.isArray(explicitOrder) && explicitOrder.length) {
          const valid = explicitOrder.filter(uid => byUid.has(uid));
          const extras = ps.map(p => p.uid).filter(uid => !valid.includes(uid));
          order = valid.concat(extras);
        } else {
          order = ps.map(p => p.uid);
        }
        const names = Object.fromEntries(order.map(uid => [uid, (byUid.get(uid) && byUid.get(uid).name) || 'Oyuncu']));
        const scores = {};
        const times = {};
        order.forEach(uid => {
          scores[uid] = (prevScores && typeof prevScores[uid] === 'number') ? prevScores[uid] : 0;
          times[uid] = (prevTimes && typeof prevTimes[uid] === 'number') ? prevTimes[uid] : 0;
        });
        const roundId = makeId();
        const roundNum = (prevRoundNum || 0) + 1;
        const maxRounds = Math.max(1, Number(spec.maxRounds) || DEFAULT_MAX_ROUNDS);
        const hasLevels = maxRounds >= 8;
        const level = hasLevels ? (roundNum <= Math.ceil(maxRounds / 2) ? 1 : 2) : 0;
        const used = Array.isArray(prevUsed) ? prevUsed.slice() : [];
        const built = spec.createRound(ctx, { order, names, used, roundNum, maxRounds, level });
        const baseTimerSec = Math.max(5, Number(spec.timerSec) || DEFAULT_TIMER_SEC);
        const timerSec = (level === 2 && baseTimerSec <= 30) ? Math.max(12, baseTimerSec - 5) : baseTimerSec;
        const startedAt = serverNow();
        const deadline = startedAt + timerSec * 1000;
        hostRounds.set(roundId, {
          secret: built.secret || {},
          submissions: {},
          votes: {},
          vetoes: {},
          startedAt,
          timerSec,
          deadline,
          advancing: false,
        });
        await ctx.clearInputs();
        if (built.secrets) await ctx.setSecrets(built.secrets);
        await ctx.setState({
          type: id,
          roundId,
          roundNum,
          maxRounds,
          level,
          step: 'answer',
          order,
          names,
          scores,
          times,
          used: built.used || used,
          prompt: built.prompt,
          timerSec,
          deadline,
          answeredCount: 0,
        });
      }

      function renderScoreboard(ctx, st, heading) {
        if (!spec.scored) return '';
        const list = rankPlayers(st);
        const title = heading || 'Puan Tablosu';
        return `<h3 style="margin-top:16px;font-size:26px">${ctx.esc(title)}</h3><ul class="oda-sb">${list.map((x, idx) => `<li><span>${idx + 1}. ${ctx.esc(x.name)} <small style="color:var(--soft)">(${ctx.esc(fmtSec(x.timeMs))})</small></span><b>${x.pts}</b></li>`).join('')}</ul>`;
      }

      function renderRoundStatuses(ctx, st) {
        const rs = (st && st.roundStatuses) || {};
        const passed = [];
        const timedOut = [];
        (st.order || []).forEach(uid => {
          if (rs[uid] === 'pass') passed.push(nameOf(st, uid));
          else if (rs[uid] === 'timeout') timedOut.push(nameOf(st, uid));
        });
        const parts = [];
        if (passed.length) parts.push(`<b>Pas:</b> ${ctx.esc(passed.join(', '))} (0 puan)`);
        if (timedOut.length) parts.push(`<b>Süre doldu:</b> ${ctx.esc(timedOut.join(', '))} (0 puan)`);
        return parts.length ? `<p style="margin-top:8px;font-size:16px;color:var(--soft)">${parts.join(' · ')}</p>` : '';
      }

      function isAnswerReady(st, hr) {
        const total = (st && st.order ? st.order.length : 0);
        const count = hr ? Object.keys(hr.submissions || {}).length : (st ? (st.answeredCount || 0) : 0);
        const deadline = (hr && hr.deadline) || (st && st.deadline) || 0;
        const expired = Boolean(deadline && serverNow() >= deadline);
        return (total > 0 && count >= total) || expired;
      }

      function collectSubs(ctx, st) {
        const hr = hostRounds.get(st.roundId) || {
          secret: {},
          submissions: {},
          votes: {},
          vetoes: {},
          startedAt: (st.deadline || serverNow()) - ((st.timerSec || DEFAULT_TIMER_SEC) * 1000),
          timerSec: st.timerSec || DEFAULT_TIMER_SEC,
          deadline: st.deadline || 0,
          advancing: false,
        };
        const timerMs = (hr.timerSec || DEFAULT_TIMER_SEC) * 1000;
        const allowedOrder = new Set(st.order || []);
        for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
          if (!allowedOrder.has(uid)) continue;
          if (!inp || inp.roundId !== st.roundId || inp.step !== 'answer') continue;
          if (hr.submissions[uid]) continue;
          const ts = typeof inp.ts === 'number' ? inp.ts : serverNow();
          if (hr.deadline && ts > hr.deadline) continue;
          const elapsedMs = Math.max(0, Math.min(timerMs, ts - hr.startedAt));
          hr.submissions[uid] = {
            value: inp.passed ? null : inp.value,
            passed: Boolean(inp.passed),
            receivedAt: ts,
            elapsedMs,
          };
        }
        return hr;
      }

      async function finishToReveal(ctx, st, hr, extraArg) {
        const timerMs = (hr.timerSec || st.timerSec || DEFAULT_TIMER_SEC) * 1000;
        const roundStatuses = {};
        const nextTimes = { ...(st.times || {}) };
        (st.order || []).forEach(uid => {
          const sub = hr.submissions && hr.submissions[uid];
          if (!sub) {
            roundStatuses[uid] = 'timeout';
            nextTimes[uid] = (nextTimes[uid] || 0) + timerMs;
          } else if (sub.passed) {
            roundStatuses[uid] = 'pass';
            nextTimes[uid] = (nextTimes[uid] || 0) + timerMs;
          } else {
            roundStatuses[uid] = 'answered';
            const el = typeof sub.elapsedMs === 'number'
              ? sub.elapsedMs
              : Math.max(0, Math.min(timerMs, (sub.receivedAt || serverNow()) - (hr.startedAt || 0)));
            nextTimes[uid] = (nextTimes[uid] || 0) + el;
          }
        });

        const helperCtx = { ...ctx, rankSpeedBonus };
        const scored = spec.scoreRound(helperCtx, st, hr, extraArg);
        const nextScores = { ...(st.scores || {}) };
        Object.entries(scored.deltas || {}).forEach(([uid, pts]) => {
          nextScores[uid] = (nextScores[uid] || 0) + pts;
        });

        const nextState = {
          ...st,
          step: 'reveal',
          answeredCount: Object.keys(hr.submissions || {}).length,
          scores: nextScores,
          times: nextTimes,
          roundStatuses,
          reveal: scored.reveal,
        };

        await ctx.clearInputs();
        await ctx.setState(nextState);
        if (spec.scored) {
          const ranked = rankPlayers(nextState).map(x => x.uid);
          await ctx.saveRanking(ranked);
        }
      }

      async function advanceFromAnswer(ctx, st, hr) {
        if (!ctx.isHost || !st || st.step !== 'answer') return;
        if (hr.advancing) return;
        if (!isAnswerReady(st, hr)) return;
        hr.advancing = true;
        try {
          if (typeof spec.afterAnswer === 'function') {
            const helperCtx = {
              ...ctx,
              rankSpeedBonus,
              finishToReveal: extraArg => finishToReveal(ctx, st, hr, extraArg),
            };
            await spec.afterAnswer(helperCtx, st, hr);
          } else {
            await finishToReveal(ctx, st, hr);
          }
        } catch (e) {
          hr.advancing = false;
        }
      }

      function updateInPlace(ctx, st) {
        const root = ctx.container;
        if (!root) return;
        const tmEl = root.querySelector('#odaQTimer');
        let expired = false;
        if (tmEl && st.deadline) {
          const left = Math.max(0, Math.ceil((st.deadline - serverNow()) / 1000));
          expired = left <= 0;
          tmEl.textContent = left > 0 ? `${left} sn` : 'Süre doldu!';
          if (expired) {
            root.querySelectorAll('[data-q-lock]').forEach(el => { el.disabled = true; });
          }
        }
        const cntEl = root.querySelector('#odaQCount');
        if (cntEl) {
          if (st.step === 'answer') {
            cntEl.textContent = `Cevaplayanlar: ${st.answeredCount || 0} / ${(st.order || []).length}`;
          } else if (st.step === 'vote') {
            cntEl.textContent = `Oy verenler: ${st.votedCount || 0} / ${(st.order || []).length}`;
          }
        }
        if (st.step === 'answer' && ctx.isHost) {
          const advBtn = root.querySelector('[data-q-act="advance"]');
          if (advBtn) {
            const total = (st.order || []).length;
            const ready = (total > 0 && (st.answeredCount || 0) >= total) || expired;
            advBtn.disabled = !ready;
          }
        }
      }

      function recordHostInput(ctx, uid, inp) {
        const st = ctx.state;
        if (!st || st.type !== id || !inp || inp.roundId !== st.roundId) return;
        if (!Array.isArray(st.order) || !st.order.includes(uid)) return;
        const hr = hostRounds.get(st.roundId);
        if (!hr) return;
        const now = serverNow();

        if (st.step === 'answer' && inp.step === 'answer') {
          if (hr.advancing) return;
          // Enforce timer deadline strictly on host clock
          if (hr.deadline && now > hr.deadline) return;
          const prev = hr.submissions[uid];
          if (prev && (prev.passed || spec.lockFirstAnswer)) return;
          const timerMs = (hr.timerSec || DEFAULT_TIMER_SEC) * 1000;
          const elapsedMs = Math.max(0, Math.min(timerMs, now - hr.startedAt));
          hr.submissions[uid] = {
            value: inp.passed ? null : inp.value,
            passed: Boolean(inp.passed),
            receivedAt: now,
            elapsedMs,
          };
          const cnt = Object.keys(hr.submissions).length;
          if ((st.order || []).length > 0 && cnt >= (st.order || []).length) {
            advanceFromAnswer(ctx, st, hr);
          } else if (cnt !== st.answeredCount) {
            ctx.patchState({ answeredCount: cnt }).catch(() => {});
          }
        } else if (st.step === 'vote' && inp.step === 'vote') {
          hr.votes[uid] = { value: inp.value, receivedAt: now };
          const cnt = Object.keys(hr.votes).length;
          if (cnt !== st.votedCount) {
            ctx.patchState({ votedCount: cnt }).catch(() => {});
          }
        } else if (st.step === 'veto' && inp.step === 'veto') {
          hr.vetoes[uid] = inp.value || {};
          const vetoCounts = {};
          Object.values(hr.vetoes).forEach(map => {
            Object.entries(map || {}).forEach(([k, on]) => {
              if (on) vetoCounts[k] = (vetoCounts[k] || 0) + 1;
            });
          });
          ctx.patchState({ vetoCounts }).catch(() => {});
        }
      }

      const handler = {
        minPlayers: spec.minPlayers || 2,
        maxPlayers: spec.maxPlayers || MAX_PLAYERS,
        async start(ctx) {
          renderedSig = '';
          await beginRound(ctx, {}, [], 0, {});
        },
        onHostInput(ctx, uid, inp) {
          recordHostInput(ctx, uid, inp);
        },
        onTick(ctx) {
          const st = ctx.state;
          if (st && st.type === id) updateInPlace(ctx, st);
        },
        onHostTick(ctx) {
          const st = ctx.state;
          if (!st || st.type !== id || st.step !== 'answer') return;
          const hr = collectSubs(ctx, st);
          if (isAnswerReady(st, hr)) {
            advanceFromAnswer(ctx, st, hr);
          }
        },
        render(ctx) {
          const st = ctx.state;
          if (!st || st.type !== id) {
            renderedSig = '';
            ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3></div>';
            return;
          }
          const myIn = ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === st.step ? ctx.myInput : null;
          const myKey = myIn ? JSON.stringify({ v: myIn.value, p: Boolean(myIn.passed) }) : '';
          const secKey = ctx.secret && ctx.secret.ownAnswerId ? ctx.secret.ownAnswerId : '';
          const vetoSig = st.step === 'veto' ? JSON.stringify(st.vetoCounts || {}) : '';
          const sig = `${st.roundId}|${st.step}|${ctx.isHost ? 'H' : 'G'}|${myKey}|${secKey}|${vetoSig}`;

          // Preserve focused inputs during answer/vote steps when only counts change
          if (sig === renderedSig && (st.step === 'answer' || st.step === 'vote')) {
            updateInPlace(ctx, st);
            return;
          }
          renderedSig = sig;

          const title = ctx.game ? ctx.game.t : id;
          const roundLabel = roundHeaderOf(st);
          const isLastRound = (st.roundNum || 1) >= maxRoundsOf(st);
          const expired = !!(st.deadline && serverNow() >= st.deadline);
          const passed = Boolean(myIn && myIn.passed);
          const draft = getDraft(st.roundId);
          let html = '';

          if (st.step === 'answer') {
            const tmHtml = st.deadline
              ? `<div class="oda-tm" id="odaQTimer">${expired ? 'Süre doldu!' : `${Math.max(0, Math.ceil((st.deadline - serverNow()) / 1000))} sn`}</div>`
              : '';
            const body = spec.renderAnswer(ctx, st, { myIn, expired, passed, draft });
            const hostBtnLabel = spec.nextAfterAnswerLabel || 'Cevapları göster';
            const total = (st.order || []).length;
            const ready = (total > 0 && (st.answeredCount || 0) >= total) || expired;
            const passLocked = passed || expired || (Boolean(spec.lockFirstAnswer) && Boolean(myIn));
            const passHtml = `<div class="picks" style="margin-top:8px"><button type="button" data-q-lock data-q-act="pass" ${passLocked ? 'disabled' : ''}>${passed ? 'Pas geçildi ✓' : 'Pas geç'}</button></div>`;
            html = `<div class="box paper"><p style="margin-bottom:4px">${ctx.esc(roundLabel)}</p><h3>${ctx.esc(title)}</h3>${tmHtml}${body}${passHtml}<p id="odaQCount" style="margin-top:10px">Cevaplayanlar: ${st.answeredCount || 0} / ${total}</p>${ctx.isHost ? `<div class="picks" style="margin-top:10px"><button type="button" data-q-act="advance" style="--c:#d9a33a" ${ready ? '' : 'disabled'}>${ctx.esc(hostBtnLabel)}</button></div>` : '<p class="oda-wait">Herkes cevaplayınca ya da süre dolunca sonuç açılır…</p>'}</div>`;
          } else if (st.step === 'vote' && typeof spec.renderVote === 'function') {
            const body = spec.renderVote(ctx, st, { myIn });
            html = `<div class="box paper"><p style="margin-bottom:4px">${ctx.esc(roundLabel)} · Oylama</p><h3>${ctx.esc(title)}</h3>${body}<p id="odaQCount" style="margin-top:10px">Oy verenler: ${st.votedCount || 0} / ${(st.order || []).length}</p>${ctx.isHost ? '<div class="picks" style="margin-top:10px"><button type="button" data-q-act="finish-vote" style="--c:#d9a33a">Sonucu göster</button></div>' : '<p class="oda-wait">Ev sahibi bekleniyor…</p>'}</div>`;
          } else if (st.step === 'veto' && typeof spec.renderVeto === 'function') {
            const body = spec.renderVeto(ctx, st, { myIn });
            html = `<div class="box paper"><p style="margin-bottom:4px">${ctx.esc(roundLabel)} · Kontrol ve Veto</p><h3>${ctx.esc(title)}</h3>${body}${ctx.isHost ? '<div class="picks" style="margin-top:12px"><button type="button" data-q-act="finish-veto" style="--c:#d9a33a">Puanları hesapla</button></div>' : '<p class="oda-wait">Ev sahibi bekleniyor…</p>'}</div>`;
          } else if (st.step === 'reveal') {
            const body = spec.renderReveal(ctx, st);
            const statusesHtml = renderRoundStatuses(ctx, st);
            const sb = renderScoreboard(ctx, st);
            const nav = ctx.isHost
              ? (isLastRound
                ? '<div class="picks" style="margin-top:14px"><button type="button" data-q-act="finish-game" style="--c:#d9a33a">Final sonucunu gör</button></div>'
                : '<div class="picks" style="margin-top:14px"><button type="button" data-q-act="next" style="--c:#d9a33a">Sonraki</button><button type="button" data-q-act="finish-early">Oyunu bitir</button><button type="button" data-q-act="lobby">Lobiye dön</button></div>')
              : '<p class="oda-wait">Ev sahibi bekleniyor…</p>';
            html = `<div class="box paper"><p style="margin-bottom:4px">${ctx.esc(roundLabel)} · Sonuç</p><h3>${ctx.esc(title)}</h3>${body}${statusesHtml}${sb}${nav}</div>`;
          } else if (st.step === 'final') {
            const ranked = rankPlayers(st);
            const winner = spec.scored && ranked.length ? ranked[0] : null;
            const winHtml = winner
              ? `<div class="oda-tm" style="font-size:clamp(30px,9vw,44px);margin:8px 0">Kazanan: ${ctx.esc(winner.name)}</div><p style="text-align:center;color:var(--soft);margin-bottom:8px">${winner.pts} puan · ${ctx.esc(fmtSec(winner.timeMs))}</p>`
              : '<p style="text-align:center;color:var(--ink);font-size:20px;margin:10px 0">Tüm turlar tamamlandı!</p>';
            const sb = renderScoreboard(ctx, st, 'Final Sıralaması');
            const nav = ctx.isHost
              ? '<div class="picks" style="margin-top:14px"><button type="button" data-q-act="pick-game" style="--c:#d9a33a">Başka oyun seç</button><button type="button" data-q-act="replay-game">Aynı oyunu tekrar oyna</button></div>'
              : '<p class="oda-wait">Ev sahibi yeni oyun seçiyor…</p>';
            html = `<div class="box paper"><p style="margin-bottom:4px">Oyun Bitti · ${st.roundNum || 1} / ${maxRoundsOf(st)} Tur</p><h3>${ctx.esc(title)}</h3>${winHtml}${sb}${nav}</div>`;
          }

          ctx.container.innerHTML = html;

          const sendAnswer = value => {
            if (passed) return;
            if (st.deadline && serverNow() >= st.deadline) {
              ctx.toast('Süre doldu!');
              return;
            }
            ctx.sendInput({ roundId: st.roundId, step: 'answer', passed: false, value });
          };

          ctx.container.oninput = e => {
            if (typeof spec.onInputChange === 'function') {
              spec.onInputChange(e, draft);
            }
          };

          ctx.container.onclick = async e => {
            const btn = e.target.closest('[data-q-act]');
            if (!btn || btn.disabled) return;
            const act = btn.dataset.qAct;
            const val = btn.dataset.qVal || '';

            if (act === 'pass' && st.step === 'answer') {
              if (passed) return;
              if (st.deadline && serverNow() >= st.deadline) {
                ctx.toast('Süre doldu!');
                return;
              }
              ctx.sendInput({ roundId: st.roundId, step: 'answer', passed: true, value: null });
              return;
            }
            if (act === 'lobby' && ctx.isHost) {
              if (spec.scored) {
                await ctx.saveRanking(rankPlayers(st).map(x => x.uid));
              }
              await ctx.returnToLobby();
              return;
            }
            if (act === 'pick-game' && ctx.isHost) {
              if (spec.scored) {
                await ctx.saveRanking(rankPlayers(st).map(x => x.uid));
              }
              await ctx.chooseAnotherGame();
              return;
            }
            if ((act === 'finish-game' || act === 'finish-early') && ctx.isHost) {
              if (act === 'finish-early') {
                const ok = await ctx.confirm({
                  title: 'Oyunu bitir',
                  message: 'Oyunu şimdi bitirmek istiyor musun?',
                  yesLabel: 'Evet',
                  noLabel: 'Hayır',
                });
                if (!ok) return;
              }
              const ranked = rankPlayers(st);
              if (spec.scored && ranked.length) {
                await ctx.saveRanking(ranked.map(x => x.uid));
                if (!st.tallyRecorded && ranked[0].pts > 0) {
                  await ctx.recordWin(ranked[0].uid);
                }
              }
              await ctx.setState({ ...st, step: 'final', tallyRecorded: true });
              return;
            }
            if ((act === 'replay-game' || act === 'restart-ranked') && ctx.isHost) {
              const rankedUids = spec.scored ? rankPlayers(st).map(x => x.uid) : (st.order || []);
              if (spec.scored && rankedUids.length) {
                await ctx.saveRanking(rankedUids);
              }
              await ctx.clearWaitingPlayers();
              const freshCtx = buildCtx();
              await beginRound(freshCtx, {}, st.used, 0, {}, rankedUids);
              return;
            }
            if (act === 'next' && ctx.isHost) {
              if ((st.roundNum || 1) >= maxRoundsOf(st)) {
                const ranked = rankPlayers(st);
                if (spec.scored && ranked.length) {
                  await ctx.saveRanking(ranked.map(x => x.uid));
                  if (!st.tallyRecorded && ranked[0].pts > 0) {
                    await ctx.recordWin(ranked[0].uid);
                  }
                }
                await ctx.setState({ ...st, step: 'final', tallyRecorded: true });
                return;
              }
              await beginRound(ctx, st.scores, st.used, st.roundNum, st.times, st.order);
              return;
            }
            if (act === 'advance' && ctx.isHost) {
              const hr = collectSubs(ctx, st);
              if (!isAnswerReady(st, hr)) {
                ctx.toast('Herkes cevaplamadan ya da süre dolmadan açılamaz.');
                return;
              }
              await advanceFromAnswer(ctx, st, hr);
              return;
            }
            if (act === 'finish-vote' && ctx.isHost) {
              const hr = hostRounds.get(st.roundId) || { secret: {}, submissions: {}, votes: {}, startedAt: serverNow(), timerSec: st.timerSec || DEFAULT_TIMER_SEC };
              for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
                if (inp && inp.roundId === st.roundId && inp.step === 'vote' && !hr.votes[uid]) {
                  hr.votes[uid] = { value: inp.value, receivedAt: inp.ts || serverNow() };
                }
              }
              await finishToReveal(ctx, st, hr, hr.votes);
              return;
            }
            if (act === 'finish-veto' && ctx.isHost) {
              const hr = hostRounds.get(st.roundId) || { secret: {}, submissions: {}, vetoes: {}, startedAt: serverNow(), timerSec: st.timerSec || DEFAULT_TIMER_SEC };
              for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
                if (inp && inp.roundId === st.roundId && inp.step === 'veto') {
                  hr.vetoes[uid] = inp.value || {};
                }
              }
              await finishToReveal(ctx, st, hr, hr.vetoes);
              return;
            }
            if (typeof spec.onAction === 'function') {
              spec.onAction(ctx, st, { act, val, btn, draft, sendAnswer });
            }
          };
        },
      };

      gameHandlers.set(id, handler);
      if (roomCode) renderLobby();
    },
    isInRoom: () => !!roomCode,
    leave: leaveRoom,
    requestBackConfirm,
    confirmDialog: showConfirmModal,
    onOpenRooms: openRoomsScreen,
    onCloseRooms: closeRoomsScreen,
    sanitizeName,
    sha256Hex,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireUI);
  } else {
    wireUI();
  }
})();
