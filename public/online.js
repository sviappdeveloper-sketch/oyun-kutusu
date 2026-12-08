/* Oyun Kutusu — Online Rooms Foundation (create/join by code, lobby, presence, host transfer) */
(() => {
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CODE_LEN = 5;
  const MAX_PLAYERS = 12;
  const STALE_ROOM_MS = 3 * 60 * 60 * 1000;
  const HOST_TRANSFER_MS = 20 * 1000;
  const COLORS = ['#b5473b', '#3f6e8c', '#d9a33a', '#6b3d6e', '#2f7d6d', '#c4622a', '#b5475b', '#556b2f'];
  const ONLINE_GAME_IDS = [
    'imp', 'timp', 'spy', 'fake', 'fstory', 'scale', 'wolf', 'kill',
    'likely', 'wyr', 'fof', 'quiz', 'est', 'comedy', 'letter',
    'ludo',
  ];
  const NAME_KEY = 'ok-online-name';

  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = msg => { if (window.okStore && window.okStore.toast) window.okStore.toast(msg); };

  let fb = null;
  let myUid = null;
  let roomCode = null;
  let roomMeta = null;
  let roomPlayers = {};
  let unsubs = [];
  let onDiscRef = null;
  let transferTimer = null;
  let busy = false;
  let leaving = false;
  let seenSelfInRoom = false;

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

  function defaultName() {
    try {
      const saved = localStorage.getItem(NAME_KEY);
      if (saved) return saved;
    } catch (e) {}
    const u = window.okAccount && window.okAccount.getUser ? window.okAccount.getUser() : null;
    if (u && u.displayName) return u.displayName.slice(0, 18);
    const list = window.okStore && window.okStore.getPlayers ? window.okStore.getPlayers() : [];
    if (list.length) return String(list[0]).slice(0, 18);
    return '';
  }

  function saveName(name) {
    try { localStorage.setItem(NAME_KEY, name); } catch (e) {}
  }

  async function ensureFirebaseUser() {
    if (!window.okAccount || typeof window.okAccount.ensureReady !== 'function') {
      throw new Error('Firebase yükleyici bulunamadı');
    }
    fb = await window.okAccount.ensureReady();
    const { auth, authMod } = fb;
    if (auth.currentUser) {
      myUid = auth.currentUser.uid;
      return myUid;
    }
    // Wait briefly for persisted session or sign in anonymously
    const user = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        if (unsub) unsub();
        fn(val);
      };
      const t = setTimeout(() => {
        authMod.signInAnonymously(auth).then(r => done(resolve, r.user)).catch(e => done(reject, e));
      }, 600);
      const unsub = authMod.onAuthStateChanged(auth, u => {
        if (u) done(resolve, u);
      });
    });
    myUid = user.uid;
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

  function clearTransferTimer() {
    if (transferTimer) {
      clearTimeout(transferTimer);
      transferTimer = null;
    }
  }

  function detachRoomListeners() {
    clearTransferTimer();
    unsubs.forEach(fn => { try { fn(); } catch (e) {} });
    unsubs = [];
    if (onDiscRef) {
      try { onDiscRef.cancel(); } catch (e) {}
      onDiscRef = null;
    }
  }

  function sortedPlayers() {
    return Object.entries(roomPlayers || {})
      .map(([uid, p]) => ({ uid, ...(p || {}) }))
      .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0) || a.uid.localeCompare(b.uid));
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

    const onlineList = sortedPlayers().filter(p => p.online !== false);
    if (!onlineList.length) return;
    const nextHost = onlineList[0];
    if (nextHost.uid !== myUid) return;

    transferTimer = setTimeout(async () => {
      transferTimer = null;
      if (!roomCode || !roomMeta || !fb) return;
      const curHost = roomPlayers[roomMeta.host];
      if (curHost && curHost.online !== false) return;
      const latestOnline = sortedPlayers().filter(p => p.online !== false);
      if (!latestOnline.length || latestOnline[0].uid !== myUid) return;
      try {
        const { ref, update } = fb.dbMod;
        await update(ref(fb.db, `rooms/${roomCode}/meta`), {
          host: myUid,
          updatedAt: Date.now(),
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

  function renderLobby() {
    const entryEl = $('#odaEntry');
    const lobbyEl = $('#odaLobby');
    const introEl = $('#odaIntro');
    if (!entryEl || !lobbyEl || !introEl) return;

    if (!roomCode) {
      entryEl.hidden = false;
      lobbyEl.hidden = true;
      introEl.hidden = true;
      return;
    }

    entryEl.hidden = true;
    const isHost = !!(roomMeta && roomMeta.host === myUid);
    const phase = (roomMeta && roomMeta.phase) || 'lobby';
    const gameId = (roomMeta && roomMeta.game) || '';

    if (phase === 'intro' && gameId) {
      lobbyEl.hidden = true;
      introEl.hidden = false;
      const g = getOnlineGames().find(x => x.id === gameId);
      $('#odaIntroCat').textContent = g ? `${g.cat[0]} · ${g.p} · ${g.m}` : '';
      $('#odaIntroTitle').textContent = g ? g.t : gameId;
      $('#odaIntroHow').textContent = g ? g.how : '';
      $('#odaIntroNote').textContent = isHost
        ? 'Tüm telefonlarda oyun kural kartı açık. Çevrimiçi oynanış sonraki sürümde eklenecek.'
        : 'Kurucu oyunu seçti; kuralı oku ve hazırlan.';
      $('#odaBackLobbyBtn').hidden = !isHost;
      return;
    }

    introEl.hidden = true;
    lobbyEl.hidden = false;
    $('#odaCodeBig').textContent = roomCode;
    $('#odaRoleNote').textContent = isHost
      ? 'Oda kurucusu sensin. Aşağıdan bir oyun seçebilirsin.'
      : 'Kurucunun oyun seçmesini bekliyorsun.';

    const playersList = sortedPlayers();
    const ul = $('#odaPlayers');
    ul.innerHTML = playersList.map(p => {
      const online = p.online !== false;
      const hostTag = roomMeta && roomMeta.host === p.uid ? ' <em>(Kurucu)</em>' : '';
      const selfTag = p.uid === myUid ? ' <small>sen</small>' : '';
      const kickBtn = isHost && p.uid !== myUid
        ? `<button class="oda-kick" type="button" data-kick="${esc(p.uid)}" aria-label="${esc(p.name || 'Oyuncu')} çıkar">×</button>`
        : '';
      return `<li><span class="oda-dot ${online ? 'on' : ''}" title="${online ? 'Çevrimiçi' : 'Çevrimdışı'}"></span><span class="oda-col" style="background:${esc(p.color || '#b5473b')}"></span><span class="oda-nm">${esc(p.name || 'Oyuncu')}${hostTag}${selfTag}</span>${kickBtn}</li>`;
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
    const { ref, onValue, onDisconnect, set } = fb.dbMod;

    const metaRef = ref(fb.db, `rooms/${code}/meta`);
    const playersRef = ref(fb.db, `rooms/${code}/players`);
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
      renderLobby();
      checkHostTransfer();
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
      renderLobby();
      checkHostTransfer();
    }));
  }

  function resetLocalRoom() {
    detachRoomListeners();
    roomCode = null;
    roomMeta = null;
    roomPlayers = {};
    seenSelfInRoom = false;
    renderLobby();
  }

  async function createRoom() {
    if (busy) return;
    const name = ($('#odaName')?.value || '').trim().slice(0, 18);
    if (!name) {
      toast('Önce adını yaz.');
      $('#odaName')?.focus();
      return;
    }
    saveName(name);
    setBusy(true);
    setStatus('Oda kuruluyor…');
    try {
      const uid = await ensureFirebaseUser();
      const { ref, get, set } = fb.dbMod;

      let chosen = null;
      for (let i = 0; i < 6; i++) {
        const candidate = randomCode();
        const snap = await get(ref(fb.db, `rooms/${candidate}/meta`));
        if (!snap.exists()) {
          chosen = candidate;
          break;
        }
        const m = snap.val() || {};
        if (m.updatedAt && Date.now() - m.updatedAt > STALE_ROOM_MS) {
          chosen = candidate;
          break;
        }
      }
      if (!chosen) throw new Error('Boş oda kodu bulunamadı');

      const now = Date.now();
      await set(ref(fb.db, `rooms/${chosen}/meta`), {
        host: uid,
        game: '',
        phase: 'lobby',
        round: 0,
        createdAt: now,
        updatedAt: now,
      });
      await set(ref(fb.db, `rooms/${chosen}/players/${uid}`), {
        name,
        color: COLORS[0],
        joinedAt: now,
        online: true,
      });

      roomCode = chosen;
      setStatus('');
      subscribeRoom(chosen);
      renderLobby();
    } catch (e) {
      setStatus('');
      toast('Oda kurulamadı. İnternet bağlantını kontrol et.');
    } finally {
      setBusy(false);
    }
  }

  async function joinRoom() {
    if (busy) return;
    const name = ($('#odaName')?.value || '').trim().slice(0, 18);
    const code = cleanCode($('#odaCodeIn')?.value);
    if ($('#odaCodeIn')) $('#odaCodeIn').value = code;
    if (!name) {
      toast('Önce adını yaz.');
      $('#odaName')?.focus();
      return;
    }
    if (code.length !== CODE_LEN) {
      toast('5 karakterli oda kodunu yaz.');
      $('#odaCodeIn')?.focus();
      return;
    }
    saveName(name);
    setBusy(true);
    setStatus('Odaya bağlanılıyor…');
    try {
      const uid = await ensureFirebaseUser();
      const { ref, get, set } = fb.dbMod;

      const metaSnap = await get(ref(fb.db, `rooms/${code}/meta`));
      if (!metaSnap.exists()) {
        toast('Bu kodla oda bulunamadı.');
        setStatus('');
        return;
      }
      const meta = metaSnap.val() || {};
      if (meta.updatedAt && Date.now() - meta.updatedAt > STALE_ROOM_MS) {
        toast('Bu odanın süresi dolmuş.');
        setStatus('');
        return;
      }

      const playersSnap = await get(ref(fb.db, `rooms/${code}/players`));
      const existing = playersSnap.exists() ? (playersSnap.val() || {}) : {};
      if (!existing[uid] && Object.keys(existing).length >= MAX_PLAYERS) {
        toast('Oda dolu (en fazla 12 kişi).');
        setStatus('');
        return;
      }

      const color = existing[uid]?.color || pickColor(existing);
      await set(ref(fb.db, `rooms/${code}/players/${uid}`), {
        name,
        color,
        joinedAt: existing[uid]?.joinedAt || Date.now(),
        online: true,
      });

      roomCode = code;
      setStatus('');
      subscribeRoom(code);
      renderLobby();
    } catch (e) {
      setStatus('');
      toast('Odaya katılınamadı. İnternet bağlantını kontrol et.');
    } finally {
      setBusy(false);
    }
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
    const { ref, remove, update } = fb.dbMod;

    try {
      detachRoomListeners();
      if (wasHost && others.length) {
        await update(ref(fb.db, `rooms/${code}/meta`), {
          host: others[0].uid,
          updatedAt: Date.now(),
        });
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
      const { ref, remove } = fb.dbMod;
      await remove(ref(fb.db, `rooms/${roomCode}/players/${targetUid}`));
    } catch (e) {
      toast('Oyuncu çıkarılamadı.');
    }
  }

  async function selectGame(gameId) {
    if (!roomCode || !fb || !roomMeta || roomMeta.host !== myUid) return;
    try {
      const { ref, update } = fb.dbMod;
      await update(ref(fb.db, `rooms/${roomCode}/meta`), {
        game: gameId,
        phase: 'intro',
        updatedAt: Date.now(),
      });
    } catch (e) {
      toast('Oyun seçilemedi.');
    }
  }

  async function returnToLobby() {
    if (!roomCode || !fb || !roomMeta || roomMeta.host !== myUid) return;
    try {
      const { ref, update } = fb.dbMod;
      await update(ref(fb.db, `rooms/${roomCode}/meta`), {
        game: '',
        phase: 'lobby',
        updatedAt: Date.now(),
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

    $('#odaCreateBtn')?.addEventListener('click', createRoom);
    $('#odaJoinBtn')?.addEventListener('click', joinRoom);
    $('#odaLeaveBtn')?.addEventListener('click', leaveRoom);
    $('#odaShareBtn')?.addEventListener('click', shareRoom);
    $('#odaBackLobbyBtn')?.addEventListener('click', returnToLobby);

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
    isInRoom: () => !!roomCode,
    leave: leaveRoom,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireUI);
  } else {
    wireUI();
  }
})();
