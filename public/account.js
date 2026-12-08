/* Oyun Kutusu — Optional Firebase Auth & user sync (lazy-loaded SDK) */
(() => {
  const FB_VER = '11.6.0';
  const FB_BASE = `https://www.gstatic.com/firebasejs/${FB_VER}`;
  const $ = s => document.querySelector(s);

  const N = window.OyunKutusuNative;
  const platform = () => {
    try { return N && typeof N.platform === 'function' ? N.platform() : 'web'; }
    catch (e) { return 'web'; }
  };
  const hasNativeGoogle = () => !!(N && typeof N.googleSignIn === 'function');
  const hasNativeApple = () => platform() === 'ios' && !!(N && typeof N.appleSignIn === 'function');

  let sdkPromise = null;
  let configPromise = null;
  let anonPromise = null;
  let auth = null;
  let db = null;
  let fb = null;
  let currentUser = null;
  let unsubUserDb = null;
  let syncedUid = null;
  let lastPushedJson = '';
  let applyingRemote = false;
  let busy = false;
  let offline = false;

  const toast = msg => {
    if (window.okStore && typeof window.okStore.toast === 'function') {
      window.okStore.toast(msg);
    }
  };

  function setBusy(on) {
    busy = on;
    ['#accGoogle', '#accApple', '#accEmailIn', '#accEmailUp', '#accReset', '#accOut'].forEach(sel => {
      const el = $(sel);
      if (el) el.disabled = on;
    });
  }

  function formatAuthError(err) {
    const code = err && err.code ? String(err.code) : '';
    switch (code) {
      case 'auth/invalid-email': return 'Geçerli bir e-posta adresi yaz.';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential': return 'E-posta veya şifre hatalı.';
      case 'auth/email-already-in-use':
      case 'auth/credential-already-in-use': return 'Bu hesap zaten kayıtlı.';
      case 'auth/weak-password': return 'Şifre en az 6 karakter olmalı.';
      case 'auth/too-many-requests': return 'Çok fazla deneme yapıldı, biraz sonra tekrar dene.';
      case 'auth/network-request-failed': return 'İnternet bağlantısı yok.';
      default: return (err && err.message && err.message !== 'cancel') ? 'Giriş yapılamadı, tekrar dene.' : '';
    }
  }

  const ACC_CACHE_KEY = 'ok-acc-cache';
  const PERSON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
  const readAccCache = () => {
    try {
      const raw = localStorage.getItem(ACC_CACHE_KEY);
      if (raw) return JSON.parse(raw);
      const legacy = localStorage.getItem('ok-acc-label');
      return legacy ? { name: legacy, email: '', photoURL: '' } : null;
    } catch (e) { return null; }
  };
  const writeAccCache = info => {
    try {
      if (info) localStorage.setItem(ACC_CACHE_KEY, JSON.stringify(info));
      else localStorage.removeItem(ACC_CACHE_KEY);
      localStorage.removeItem('ok-acc-label');
    } catch (e) {}
  };

  function initialOf(name, email) {
    const src = (name || email || 'H').trim();
    return src ? src.charAt(0).toLocaleUpperCase('tr') : 'H';
  }

  function renderAvatar(el, info) {
    if (!el) return;
    el.innerHTML = '';
    if (!info) {
      el.innerHTML = PERSON_SVG;
      return;
    }
    const letter = initialOf(info.name, info.email);
    if (info.photoURL) {
      const img = document.createElement('img');
      img.src = info.photoURL;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      img.onerror = () => { el.textContent = letter; };
      el.appendChild(img);
    } else {
      el.textContent = letter;
    }
  }

  function renderUI() {
    const box = $('#accBox');
    const menuBtn = $('#accMenuBtn');
    const menuLbl = $('#accMenuLbl');
    const avBtn = $('#accAvatarBtn');
    const prof = $('#accProfile');
    const sheetAv = $('#accSheetAv');
    const sheetName = $('#accSheetName');
    const sheetEmail = $('#accSheetEmail');

    const signedIn = !!(currentUser && !currentUser.isAnonymous);
    let info = null;
    if (signedIn) {
      info = {
        name: currentUser.displayName || '',
        email: currentUser.email || '',
        photoURL: currentUser.photoURL || '',
      };
      writeAccCache(info);
    } else if (fb) {
      writeAccCache(null);
    } else {
      info = readAccCache();
    }

    const effectiveSignedIn = !!info;
    renderAvatar(avBtn, info);
    if (avBtn) {
      avBtn.setAttribute('aria-label', effectiveSignedIn ? `Hesabım: ${info.name || info.email}` : 'Giriş yap');
    }
    if (menuBtn) menuBtn.hidden = effectiveSignedIn;
    if (menuLbl) menuLbl.textContent = 'Giriş yap';

    if (!box) return;
    const status = $('#accStatus');
    const gBtn = $('#accGoogle');
    const aBtn = $('#accApple');
    const eToggle = $('#accEmailToggle');
    const eForm = $('#accEmailForm');
    const outBtn = $('#accOut');

    if (prof) {
      prof.hidden = !signedIn;
      if (signedIn && info) {
        renderAvatar(sheetAv, info);
        if (sheetName) sheetName.textContent = info.name || info.email || 'Hesap';
        if (sheetEmail) {
          sheetEmail.textContent = info.name && info.email ? info.email : '';
          sheetEmail.hidden = !(info.name && info.email);
        }
      }
    }

    if (status) {
      status.hidden = signedIn;
      if (!signedIn) {
        status.textContent = offline ? 'Misafir (çevrimdışı)' : 'Misafir';
      }
    }

    if (gBtn) gBtn.hidden = signedIn || !hasNativeGoogle();
    if (aBtn) aBtn.hidden = signedIn || !hasNativeApple();
    if (eToggle) eToggle.hidden = signedIn;
    if (eForm && signedIn) eForm.hidden = true;
    if (outBtn) outBtn.hidden = !signedIn;
  }

  function loadConfig() {
    if (window.OK_FIREBASE) return Promise.resolve(window.OK_FIREBASE);
    if (configPromise) return configPromise;
    configPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'firebase-config.js';
      s.onload = () => window.OK_FIREBASE ? resolve(window.OK_FIREBASE) : reject(new Error('missing-config'));
      s.onerror = () => reject(new Error('config-load-failed'));
      document.head.appendChild(s);
    }).catch(err => {
      configPromise = null;
      throw err;
    });
    return configPromise;
  }

  async function ensureReady() {
    if (fb && auth && db) return fb;
    if (sdkPromise) return sdkPromise;
    sdkPromise = (async () => {
      const cfg = await loadConfig();
      const [appMod, authMod, dbMod] = await Promise.all([
        import(`${FB_BASE}/firebase-app.js`),
        import(`${FB_BASE}/firebase-auth.js`),
        import(`${FB_BASE}/firebase-database.js`),
      ]);
      const app = appMod.getApps().length ? appMod.getApps()[0] : appMod.initializeApp(cfg);
      auth = authMod.getAuth(app);
      db = dbMod.getDatabase(app);
      fb = { app, auth, db, authMod, dbMod };
      offline = false;

      authMod.onAuthStateChanged(auth, user => {
        currentUser = user;
        renderUI();
        if (user && !user.isAnonymous) {
          startUserSync(user);
        } else {
          stopUserSync();
          if (!user) {
            signInAnonOnce().catch(() => {});
          }
        }
      });

      return fb;
    })().catch(err => {
      sdkPromise = null;
      offline = true;
      renderUI();
      throw err;
    });
    return sdkPromise;
  }

  function signInAnonOnce() {
    if (!fb || !auth) return Promise.reject(new Error('not-ready'));
    if (auth.currentUser) {
      currentUser = auth.currentUser;
      return Promise.resolve(auth.currentUser);
    }
    if (!anonPromise) {
      anonPromise = fb.authMod.signInAnonymously(auth)
        .then(r => {
          currentUser = r.user;
          return r.user;
        })
        .finally(() => {
          anonPromise = null;
        });
    }
    return anonPromise;
  }

  async function ensureUser() {
    await ensureReady();
    if (auth.currentUser) {
      currentUser = auth.currentUser;
      return auth.currentUser;
    }
    if (anonPromise) return anonPromise;
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
      if (auth.currentUser) {
        currentUser = auth.currentUser;
        return auth.currentUser;
      }
    }
    return signInAnonOnce();
  }

  function stopUserSync() {
    if (unsubUserDb) {
      try { unsubUserDb(); } catch (e) {}
      unsubUserDb = null;
    }
    syncedUid = null;
    lastPushedJson = '';
  }

  function mergeFavs(localArr, remoteArr) {
    const out = new Set();
    if (Array.isArray(remoteArr)) remoteArr.forEach(x => { if (typeof x === 'string') out.add(x); });
    if (Array.isArray(localArr)) localArr.forEach(x => { if (typeof x === 'string') out.add(x); });
    return [...out];
  }

  function mergePlayers(localArr, remoteArr) {
    const out = [];
    const seen = new Set();
    const pushList = arr => {
      if (!Array.isArray(arr)) return;
      for (const raw of arr) {
        const name = typeof raw === 'string' ? raw.trim() : '';
        if (name && !seen.has(name) && out.length < 20) {
          seen.add(name);
          out.push(name);
        }
      }
    };
    // Remote first for players, then local extras
    pushList(remoteArr);
    pushList(localArr);
    return out;
  }

  async function startUserSync(user) {
    if (!fb || !db || !user || user.isAnonymous) return;
    if (syncedUid === user.uid) return;
    stopUserSync();
    syncedUid = user.uid;

    const { ref, get, set, onValue } = fb.dbMod;
    const userRef = ref(db, `users/${user.uid}`);
    const store = window.okStore;

    try {
      const snap = await get(userRef);
      const remote = snap.exists() ? (snap.val() || {}) : {};
      const localFavs = store ? store.getFavs() : [];
      const localPlayers = store ? store.getPlayers() : [];

      const mergedFavs = mergeFavs(localFavs, remote.favs);
      const mergedPlayers = mergePlayers(localPlayers, remote.players);

      applyingRemote = true;
      try {
        if (store) {
          store.setFavs(mergedFavs);
          store.setPlayers(mergedPlayers);
        }
      } finally {
        applyingRemote = false;
      }

      const payload = {
        favs: mergedFavs,
        players: mergedPlayers,
        name: user.displayName || remote.name || '',
        updatedAt: Date.now(),
      };
      lastPushedJson = JSON.stringify({ favs: mergedFavs, players: mergedPlayers });
      await set(userRef, payload);

      if (syncedUid !== user.uid) return;
      unsubUserDb = onValue(userRef, liveSnap => {
        if (!liveSnap.exists() || !store) return;
        const val = liveSnap.val() || {};
        const nextFavs = Array.isArray(val.favs) ? val.favs.filter(x => typeof x === 'string') : [];
        const nextPlayers = Array.isArray(val.players) ? val.players.filter(x => typeof x === 'string').slice(0, 20) : [];
        const sig = JSON.stringify({ favs: nextFavs, players: nextPlayers });
        if (sig === lastPushedJson) return;
        lastPushedJson = sig;
        applyingRemote = true;
        try {
          store.setFavs(nextFavs);
          store.setPlayers(nextPlayers);
        } finally {
          applyingRemote = false;
        }
      });
    } catch (e) {
      // Offline or rules not yet deployed; localStorage stays intact.
    }
  }

  function pushLocal() {
    if (applyingRemote || !fb || !db || !currentUser || currentUser.isAnonymous || !window.okStore) return;
    const favs = window.okStore.getFavs();
    const players = window.okStore.getPlayers();
    const sig = JSON.stringify({ favs, players });
    if (sig === lastPushedJson) return;
    lastPushedJson = sig;
    const { ref, update } = fb.dbMod;
    update(ref(db, `users/${currentUser.uid}`), {
      favs,
      players,
      updatedAt: Date.now(),
    }).catch(() => {});
  }

  async function linkOrSignIn(credential) {
    const { linkWithCredential, signInWithCredential } = fb.authMod;
    if (auth.currentUser && auth.currentUser.isAnonymous) {
      try {
        const res = await linkWithCredential(auth.currentUser, credential);
        currentUser = res.user;
        renderUI();
        startUserSync(res.user);
        return res;
      } catch (err) {
        const code = err && err.code;
        if (
          code === 'auth/credential-already-in-use' ||
          code === 'auth/email-already-in-use' ||
          code === 'auth/provider-already-linked'
        ) {
          return await signInWithCredential(auth, credential);
        }
        throw err;
      }
    }
    return await signInWithCredential(auth, credential);
  }

  function formatNativeAuthError(d) {
    const label = d.provider === 'apple' ? 'Apple girişi olmadı' : 'Google girişi olmadı';
    const rawCode = d.code ? String(d.code).trim() : '';
    const errText = String(d.error || '');
    const numMatch = rawCode.match(/^\d+$/) ? rawCode : (errText.match(/(?:code|kod|status|\[)\s*[:=]?\s*(\d+)/i)?.[1] || '');
    if (numMatch) return `${label} (kod ${numMatch})`;
    if (rawCode) return `${label} (${rawCode})`;
    return errText ? `${label} (${errText.slice(0, 60)})` : label;
  }

  async function handleNativeAuth(data) {
    let d = data;
    try { if (typeof d === 'string') d = JSON.parse(d); } catch (e) { return; }
    if (!d) return;
    if (d.error) {
      setBusy(false);
      if (d.error !== 'cancel') toast(formatNativeAuthError(d));
      return;
    }
    try {
      setBusy(true);
      await ensureReady();
      if (d.provider === 'google' && d.idToken) {
        const cred = fb.authMod.GoogleAuthProvider.credential(d.idToken);
        await linkOrSignIn(cred);
        toast('Google ile giriş yapıldı');
      } else if (d.provider === 'apple' && d.idToken) {
        const provider = new fb.authMod.OAuthProvider('apple.com');
        const cred = provider.credential({ idToken: d.idToken, rawNonce: d.rawNonce || undefined });
        await linkOrSignIn(cred);
        toast('Apple ile giriş yapıldı');
      }
    } catch (err) {
      const code = err && err.code ? String(err.code) : '';
      const msg = formatAuthError(err);
      if (msg) toast(code ? `${msg} (${code})` : msg);
    } finally {
      setBusy(false);
      renderUI();
    }
  }

  // Chain window.okNative without clobbering ads or future handlers
  const prevNative = window.okNative;
  window.okNative = (ev, data) => {
    if (prevNative) {
      try { prevNative(ev, data); } catch (e) {}
    }
    if (ev === 'auth') handleNativeAuth(data);
  };

  function wireUI() {
    renderUI();

    const gBtn = $('#accGoogle');
    if (gBtn) {
      gBtn.addEventListener('click', () => {
        if (busy || !hasNativeGoogle()) return;
        setBusy(true);
        try { N.googleSignIn(); }
        catch (e) { setBusy(false); toast('Google girişi başlatılamadı'); }
      });
    }

    const aBtn = $('#accApple');
    if (aBtn) {
      aBtn.addEventListener('click', () => {
        if (busy || !hasNativeApple()) return;
        setBusy(true);
        try { N.appleSignIn(); }
        catch (e) { setBusy(false); toast('Apple girişi başlatılamadı'); }
      });
    }

    const eToggle = $('#accEmailToggle');
    const eForm = $('#accEmailForm');
    if (eToggle && eForm) {
      eToggle.addEventListener('click', () => {
        eForm.hidden = !eForm.hidden;
        if (!eForm.hidden) {
          ensureReady().catch(() => {});
          const em = $('#accEmail');
          if (em) em.focus();
        }
      });
    }

    const getCredInputs = () => ({
      email: ($('#accEmail')?.value || '').trim(),
      pass: $('#accPass')?.value || '',
    });

    const inBtn = $('#accEmailIn');
    if (inBtn) {
      inBtn.addEventListener('click', async () => {
        if (busy) return;
        const { email, pass } = getCredInputs();
        if (!email || !pass) { toast('E-posta ve şifre yaz.'); return; }
        setBusy(true);
        try {
          await ensureReady();
          await fb.authMod.signInWithEmailAndPassword(auth, email, pass);
          if ($('#accPass')) $('#accPass').value = '';
          toast('Giriş yapıldı');
        } catch (err) {
          toast(formatAuthError(err) || 'Giriş yapılamadı.');
        } finally {
          setBusy(false);
          renderUI();
        }
      });
    }

    const upBtn = $('#accEmailUp');
    if (upBtn) {
      upBtn.addEventListener('click', async () => {
        if (busy) return;
        const { email, pass } = getCredInputs();
        if (!email || pass.length < 6) { toast('Geçerli e-posta ve en az 6 karakter şifre yaz.'); return; }
        setBusy(true);
        try {
          await ensureReady();
          if (auth.currentUser && auth.currentUser.isAnonymous) {
            const cred = fb.authMod.EmailAuthProvider.credential(email, pass);
            const res = await fb.authMod.linkWithCredential(auth.currentUser, cred);
            currentUser = res.user;
            startUserSync(res.user);
          } else {
            await fb.authMod.createUserWithEmailAndPassword(auth, email, pass);
          }
          if ($('#accPass')) $('#accPass').value = '';
          toast('Kayıt tamamlandı');
        } catch (err) {
          toast(formatAuthError(err) || 'Kayıt yapılamadı.');
        } finally {
          setBusy(false);
          renderUI();
        }
      });
    }

    const resetBtn = $('#accReset');
    if (resetBtn) {
      resetBtn.addEventListener('click', async () => {
        if (busy) return;
        const { email } = getCredInputs();
        if (!email) { toast('Önce e-posta adresini yaz.'); return; }
        setBusy(true);
        try {
          await ensureReady();
          await fb.authMod.sendPasswordResetEmail(auth, email);
          toast('Şifre sıfırlama bağlantısı gönderildi');
        } catch (err) {
          toast(formatAuthError(err) || 'Bağlantı gönderilemedi.');
        } finally {
          setBusy(false);
        }
      });
    }

    const outBtn = $('#accOut');
    if (outBtn) {
      outBtn.addEventListener('click', async () => {
        if (busy) return;
        setBusy(true);
        try {
          stopUserSync();
          writeAccCache(null);
          if (fb && auth) await fb.authMod.signOut(auth);
          if (N && typeof N.googleSignOut === 'function') {
            try { N.googleSignOut(); } catch (e) {}
          }
          toast('Çıkış yapıldı');
        } catch (err) {
          toast('Çıkış yapılamadı');
        } finally {
          setBusy(false);
          renderUI();
        }
      });
    }
  }

  window.okAccount = {
    onOpen() {
      renderUI();
      ensureReady().catch(() => {});
    },
    ensureReady,
    ensureUser,
    push: pushLocal,
    getUser: () => currentUser,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireUI);
  } else {
    wireUI();
  }
})();
