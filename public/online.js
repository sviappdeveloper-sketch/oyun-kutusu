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
    if (!window.okAccount || typeof window.okAccount.ensureUser !== 'function') {
      throw new Error('Firebase yükleyici bulunamadı');
    }
    fb = await window.okAccount.ensureReady();
    const user = await window.okAccount.ensureUser();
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
        const payload = val && typeof val === 'object' ? { ...val, ts: Date.now() } : val;
        await set(ref(fb.db, `rooms/${roomCode}/input/${myUid}`), payload);
      },
      async startRound() {
        await startGame();
      },
      async returnToLobby() {
        await returnToLobby();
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
      const svNow = fb.dbMod.serverTimestamp();
      await set(ref(fb.db, `rooms/${chosen}/meta`), {
        host: uid,
        game: '',
        phase: 'lobby',
        round: 0,
        createdAt: svNow,
        updatedAt: svNow,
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
    const { ref, remove, update, serverTimestamp } = fb.dbMod;

    try {
      detachRoomListeners();
      if (wasHost && others.length) {
        await update(ref(fb.db, `rooms/${code}/meta`), {
          host: others[0].uid,
          updatedAt: serverTimestamp(),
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

  async function startGame() {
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
      const ctx = buildCtx();
      await ctx.clearInputs();
      await h.start(ctx);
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

    $('#odaCreateBtn')?.addEventListener('click', createRoom);
    $('#odaJoinBtn')?.addEventListener('click', joinRoom);
    $('#odaLeaveBtn')?.addEventListener('click', leaveRoom);
    $('#odaShareBtn')?.addEventListener('click', shareRoom);
    $('#odaStartGameBtn')?.addEventListener('click', startGame);
    $('#odaBackLobbyBtn')?.addEventListener('click', returnToLobby);
    $('#odaPlay')?.addEventListener('click', e => {
      const act = e.target.closest('[data-oda-act]')?.dataset.odaAct;
      if (act === 'lobby') returnToLobby();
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
     * Generic "question -> answers -> (optional extra step) -> reveal -> scoreboard"
     * round component for voting and answer games (#11).
     */
    registerRoundGame(id, spec) {
      const hostRounds = new Map(); // roundId -> { secret, submissions, extra, deadline }
      const drafts = new Map(); // roundId -> local draft object
      let renderedSig = '';

      const makeId = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const nameOf = (st, uid) => (st && st.names && st.names[uid]) || 'Oyuncu';

      function getDraft(roundId) {
        if (!drafts.has(roundId)) drafts.set(roundId, {});
        return drafts.get(roundId);
      }

      async function beginRound(ctx, prevScores, prevUsed, prevRoundNum) {
        const ps = ctx.players;
        const order = ps.map(p => p.uid);
        const names = Object.fromEntries(ps.map(p => [p.uid, p.name || 'Oyuncu']));
        const scores = {};
        order.forEach(uid => { scores[uid] = (prevScores && typeof prevScores[uid] === 'number') ? prevScores[uid] : 0; });
        const roundId = makeId();
        const roundNum = (prevRoundNum || 0) + 1;
        const used = Array.isArray(prevUsed) ? prevUsed.slice() : [];
        const built = spec.createRound(ctx, { order, names, used, roundNum });
        const deadline = spec.timerSec ? Date.now() + spec.timerSec * 1000 : 0;
        hostRounds.set(roundId, {
          secret: built.secret || {},
          submissions: {},
          votes: {},
          vetoes: {},
          deadline,
        });
        await ctx.clearInputs();
        if (built.secrets) await ctx.setSecrets(built.secrets);
        await ctx.setState({
          type: id,
          roundId,
          roundNum,
          step: 'answer',
          order,
          names,
          scores,
          used: built.used || used,
          prompt: built.prompt,
          deadline,
          answeredCount: 0,
        });
      }

      function renderScoreboard(ctx, st) {
        if (!spec.scored) return '';
        const list = (st.order || [])
          .map(uid => ({ uid, name: nameOf(st, uid), pts: (st.scores && st.scores[uid]) || 0 }))
          .sort((a, b) => b.pts - a.pts || a.name.localeCompare(b.name));
        return `<h3 style="margin-top:16px;font-size:26px">Puan Tablosu</h3><ul class="oda-sb">${list.map((x, idx) => `<li><span>${idx + 1}. ${ctx.esc(x.name)}</span><b>${x.pts}</b></li>`).join('')}</ul>`;
      }

      function updateInPlace(ctx, st) {
        const root = ctx.container;
        if (!root) return;
        const tmEl = root.querySelector('#odaQTimer');
        if (tmEl && st.deadline) {
          const left = Math.max(0, Math.ceil((st.deadline - Date.now()) / 1000));
          tmEl.textContent = left > 0 ? `${left} sn` : 'Süre doldu!';
          if (left <= 0) {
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
      }

      function recordHostInput(ctx, uid, inp) {
        const st = ctx.state;
        if (!st || st.type !== id || !inp || inp.roundId !== st.roundId) return;
        const hr = hostRounds.get(st.roundId);
        if (!hr) return;
        const now = Date.now();

        if (st.step === 'answer' && inp.step === 'answer') {
          // Enforce timer deadline strictly on host clock
          if (hr.deadline && now > hr.deadline) return;
          if (spec.lockFirstAnswer && hr.submissions[uid]) return;
          hr.submissions[uid] = { value: inp.value, receivedAt: now };
          const cnt = Object.keys(hr.submissions).length;
          if (cnt !== st.answeredCount) {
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
          // Recompute public veto counts so everyone sees live majority status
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
          await beginRound(ctx, {}, [], 0);
        },
        onHostInput(ctx, uid, inp) {
          recordHostInput(ctx, uid, inp);
        },
        onTick(ctx) {
          const st = ctx.state;
          if (st && st.type === id) updateInPlace(ctx, st);
        },
        render(ctx) {
          const st = ctx.state;
          if (!st || st.type !== id) {
            renderedSig = '';
            ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3></div>';
            return;
          }
          const myIn = ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === st.step ? ctx.myInput : null;
          const myKey = myIn ? JSON.stringify(myIn.value) : '';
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
          const expired = !!(st.deadline && Date.now() > st.deadline);
          const draft = getDraft(st.roundId);
          let html = '';

          if (st.step === 'answer') {
            const tmHtml = st.deadline
              ? `<div class="oda-tm" id="odaQTimer">${expired ? 'Süre doldu!' : `${Math.max(0, Math.ceil((st.deadline - Date.now()) / 1000))} sn`}</div>`
              : '';
            const body = spec.renderAnswer(ctx, st, { myIn, expired, draft });
            const hostBtnLabel = spec.nextAfterAnswerLabel || 'Cevapları göster';
            html = `<div class="box paper"><p style="margin-bottom:4px">Tur ${st.roundNum || 1}</p><h3>${ctx.esc(title)}</h3>${tmHtml}${body}<p id="odaQCount" style="margin-top:10px">Cevaplayanlar: ${st.answeredCount || 0} / ${(st.order || []).length}</p>${ctx.isHost ? `<div class="picks" style="margin-top:10px"><button type="button" data-q-act="advance" style="--c:#d9a33a">${ctx.esc(hostBtnLabel)}</button></div>` : '<p class="oda-wait">Ev sahibi bekleniyor…</p>'}</div>`;
          } else if (st.step === 'vote' && typeof spec.renderVote === 'function') {
            const body = spec.renderVote(ctx, st, { myIn });
            html = `<div class="box paper"><p style="margin-bottom:4px">Tur ${st.roundNum || 1} · Oylama</p><h3>${ctx.esc(title)}</h3>${body}<p id="odaQCount" style="margin-top:10px">Oy verenler: ${st.votedCount || 0} / ${(st.order || []).length}</p>${ctx.isHost ? '<div class="picks" style="margin-top:10px"><button type="button" data-q-act="finish-vote" style="--c:#d9a33a">Sonucu göster</button></div>' : '<p class="oda-wait">Ev sahibi bekleniyor…</p>'}</div>`;
          } else if (st.step === 'veto' && typeof spec.renderVeto === 'function') {
            const body = spec.renderVeto(ctx, st, { myIn });
            html = `<div class="box paper"><p style="margin-bottom:4px">Tur ${st.roundNum || 1} · Kontrol ve Veto</p><h3>${ctx.esc(title)}</h3>${body}${ctx.isHost ? '<div class="picks" style="margin-top:12px"><button type="button" data-q-act="finish-veto" style="--c:#d9a33a">Puanları hesapla</button></div>' : '<p class="oda-wait">Ev sahibi bekleniyor…</p>'}</div>`;
          } else if (st.step === 'reveal') {
            const body = spec.renderReveal(ctx, st);
            const sb = renderScoreboard(ctx, st);
            const nav = ctx.isHost
              ? '<div class="picks" style="margin-top:14px"><button type="button" data-q-act="next" style="--c:#d9a33a">Sonraki</button><button type="button" data-q-act="lobby">Lobiye dön</button></div>'
              : '<p class="oda-wait">Ev sahibi bekleniyor</p>';
            html = `<div class="box paper"><p style="margin-bottom:4px">Tur ${st.roundNum || 1} · Sonuç</p><h3>${ctx.esc(title)}</h3>${body}${sb}${nav}</div>`;
          }

          ctx.container.innerHTML = html;

          const sendAnswer = value => {
            if (st.deadline && Date.now() > st.deadline) {
              ctx.toast('Süre doldu!');
              return;
            }
            ctx.sendInput({ roundId: st.roundId, step: 'answer', value });
          };

          const collectSubs = () => {
            const hr = hostRounds.get(st.roundId) || { secret: {}, submissions: {}, votes: {}, vetoes: {}, deadline: st.deadline };
            // Also pick up any in-time inputs currently in ctx.inputs not yet captured
            for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
              if (!inp || inp.roundId !== st.roundId || inp.step !== 'answer') continue;
              if (hr.submissions[uid]) continue;
              const ts = typeof inp.ts === 'number' ? inp.ts : Date.now();
              if (hr.deadline && ts > hr.deadline) continue;
              hr.submissions[uid] = { value: inp.value, receivedAt: ts };
            }
            return hr;
          };

          const finishToReveal = async (hr, extraArg) => {
            const scored = spec.scoreRound(ctx, st, hr, extraArg);
            const nextScores = { ...(st.scores || {}) };
            Object.entries(scored.deltas || {}).forEach(([uid, pts]) => {
              nextScores[uid] = (nextScores[uid] || 0) + pts;
            });
            await ctx.clearInputs();
            await ctx.setState({
              ...st,
              step: 'reveal',
              scores: nextScores,
              reveal: scored.reveal,
            });
          };

          ctx.container.oninput = e => {
            if (typeof spec.onInputChange === 'function') {
              spec.onInputChange(e, draft);
            }
          };

          ctx.container.onclick = async e => {
            const btn = e.target.closest('[data-q-act]');
            if (!btn) return;
            const act = btn.dataset.qAct;
            const val = btn.dataset.qVal || '';

            if (act === 'lobby' && ctx.isHost) {
              await ctx.returnToLobby();
              return;
            }
            if (act === 'next' && ctx.isHost) {
              await beginRound(ctx, st.scores, st.used, st.roundNum);
              return;
            }
            if (act === 'advance' && ctx.isHost) {
              const hr = collectSubs();
              if (typeof spec.afterAnswer === 'function') {
                await spec.afterAnswer(ctx, st, hr);
              } else {
                await finishToReveal(hr);
              }
              return;
            }
            if (act === 'finish-vote' && ctx.isHost) {
              const hr = hostRounds.get(st.roundId) || { secret: {}, submissions: {}, votes: {} };
              for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
                if (inp && inp.roundId === st.roundId && inp.step === 'vote' && !hr.votes[uid]) {
                  hr.votes[uid] = { value: inp.value, receivedAt: inp.ts || Date.now() };
                }
              }
              await finishToReveal(hr, hr.votes);
              return;
            }
            if (act === 'finish-veto' && ctx.isHost) {
              const hr = hostRounds.get(st.roundId) || { secret: {}, submissions: {}, vetoes: {} };
              for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
                if (inp && inp.roundId === st.roundId && inp.step === 'veto') {
                  hr.vetoes[uid] = inp.value || {};
                }
              }
              await finishToReveal(hr, hr.vetoes);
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
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireUI);
  } else {
    wireUI();
  }
})();
