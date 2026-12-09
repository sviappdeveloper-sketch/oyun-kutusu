/* Oyun Kutusu — Online Hidden-Role Games (8 games: imp, timp, spy, fake, fstory, scale, kill, wolf) */
(() => {
  if (!window.okOnline || typeof window.okOnline.registerGame !== 'function') return;

  const MAX_ROLE_ROUNDS = 5;
  const hostDeals = new Map(); // roundId -> secret deal kept only in host memory until reveal
  let openRoundId = '';
  let cardOpen = false;
  let hostBusy = false;

  function makeRoundId() {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function formatTimer(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function nameOf(state, uid) {
    return (state && state.names && state.names[uid]) || 'Oyuncu';
  }

  function syncCardToggle(roundId) {
    if (openRoundId !== roundId) {
      openRoundId = roundId;
      cardOpen = false;
    }
  }

  function renderSecretBox(ctx, extraHtml) {
    const sec = ctx.secret;
    if (!sec) {
      return '<div class="box paper"><h3>Gizli Kartın</h3><p>Kartın hazırlanıyor…</p></div>';
    }
    const open = cardOpen;
    const inner = open
      ? `<div class="oda-sub">${ctx.esc(sec.sub || '')}</div><div class="oda-big">${ctx.esc(sec.title || '')}</div>${sec.desc ? `<div class="oda-desc">${ctx.esc(sec.desc)}</div>` : ''}${extraHtml || ''}<div class="oda-desc" style="margin-top:10px;opacity:.75">Gizlemek için tekrar dokun</div>`
      : `<div class="oda-big" style="color:var(--ink)">Gizli Kart</div><div class="oda-desc">Rolünü görmek için dokun. Başkaları bakmasın!</div>`;
    return `<div class="box paper"><h3>Senin Kartın</h3><button type="button" class="oda-secret ${open ? 'open' : ''}" data-r-act="toggle-card" aria-pressed="${open ? 'true' : 'false'}">${inner}</button></div>`;
  }

  function renderVoteBars(ctx, state, counts) {
    const entries = (state.order || [])
      .map(uid => ({ uid, name: nameOf(state, uid), n: counts[uid] || 0 }))
      .filter(x => x.n > 0)
      .sort((a, b) => b.n - a.n);
    if (!entries.length) return '<p>Kimse oy kullanmadı.</p>';
    const maxN = Math.max(1, entries[0].n);
    return `<div class="oda-bar">${entries.map(e => {
      const pct = Math.round((e.n / maxN) * 100);
      const hi = e.n === maxN ? 'hi' : '';
      return `<div class="oda-bar-row ${hi}"><div class="oda-bar-top"><span>${ctx.esc(e.name)}</span><b>${e.n} oy</b></div><div class="oda-bar-trk"><div class="oda-bar-fill" style="width:${pct}%"></div></div></div>`;
    }).join('')}</div>`;
  }

  function countValidVotes(ctx, state, stepName, filterUids) {
    const allowed = new Set(filterUids || state.order || []);
    const counts = {};
    let voted = 0;
    for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
      if (!allowed.has(uid) || !inp || inp.roundId !== state.roundId || inp.step !== stepName) continue;
      if (state.night && inp.night !== state.night) continue;
      if (!inp.target) continue;
      voted++;
      counts[inp.target] = (counts[inp.target] || 0) + 1;
    }
    return { counts, voted, total: allowed.size };
  }

  function bindRoleClicks(ctx, handlers) {
    const root = ctx.container;
    if (!root) return;
    root.onclick = async e => {
      const btn = e.target.closest('[data-r-act]');
      if (!btn || btn.disabled) return;
      const act = btn.dataset.rAct;
      const val = btn.dataset.rVal || '';
      if (act === 'toggle-card') {
        cardOpen = !cardOpen;
        handlers.rerender();
        return;
      }
      if (act === 'again' && ctx.isHost) {
        const cur = (ctx.state && ctx.state.roundNum) || 1;
        const maxR = (ctx.state && ctx.state.maxRounds) || MAX_ROLE_ROUNDS;
        if (cur >= maxR) {
          await ctx.patchState({ step: 'final' });
          return;
        }
        ctx.startRound({ roundNum: cur + 1 });
        return;
      }
      if (act === 'to-final' && ctx.isHost) {
        await ctx.patchState({ step: 'final' });
        return;
      }
      if (act === 'finish-early' && ctx.isHost) {
        const ok = typeof ctx.confirm === 'function'
          ? await ctx.confirm({
            title: 'Oyunu bitir',
            message: 'Oyunu şimdi bitirmek istiyor musun?',
            yesLabel: 'Evet',
            noLabel: 'Hayır',
          })
          : true;
        if (ok) await ctx.patchState({ step: 'final' });
        return;
      }
      if (act === 'pick-game' && ctx.isHost) {
        if (typeof ctx.chooseAnotherGame === 'function') await ctx.chooseAnotherGame();
        else await ctx.returnToLobby();
        return;
      }
      if (act === 'replay-game' && ctx.isHost) {
        ctx.startRound({ roundNum: 1 });
        return;
      }
      if (act === 'lobby' && ctx.isHost) {
        ctx.returnToLobby();
        return;
      }
      if (handlers[act]) handlers[act](val, btn);
    };
  }

  function footerButtons(ctx, showAgain) {
    if (!ctx.isHost) return '<p class="oda-wait">Ev sahibi bekleniyor…</p>';
    const st = ctx.state || {};
    const cur = st.roundNum || 1;
    const maxR = st.maxRounds || MAX_ROLE_ROUNDS;
    if (showAgain && cur >= maxR) {
      return '<div class="picks" style="margin-top:12px"><button type="button" data-r-act="to-final" style="--c:#d9a33a">Final sonucunu gör</button></div>';
    }
    return `<div class="picks" style="margin-top:12px">${showAgain ? '<button type="button" data-r-act="again" style="--c:#d9a33a">Yeni tur</button>' : ''}<button type="button" data-r-act="finish-early">Oyunu bitir</button><button type="button" data-r-act="lobby">Lobiye dön</button></div>`;
  }

  function renderRoleFinal(ctx, title, st) {
    const cur = (st && st.roundNum) || 1;
    const maxR = (st && st.maxRounds) || MAX_ROLE_ROUNDS;
    const nav = ctx.isHost
      ? '<div class="picks" style="margin-top:14px"><button type="button" data-r-act="pick-game" style="--c:#d9a33a">Başka oyun seç</button><button type="button" data-r-act="replay-game">Aynı oyunu tekrar oyna</button></div>'
      : '<p class="oda-wait">Ev sahibi yeni oyun seçiyor…</p>';
    return `<div class="box paper"><p style="margin-bottom:4px">Oyun Bitti · ${cur} / ${maxR} Tur</p><h3>${ctx.esc(title)}</h3><p style="margin:10px 0;color:var(--ink)">Oyun tamamlandı! Aynı odada yeni bir oyun seçebilir ya da tekrar oynayabilirsin.</p>${nav}</div>`;
  }

  /* ===================== 1–5. COMMON HIDDEN-ROLE GAMES (imp, spy, fake, fstory, scale) ===================== */
  function createSimpleRoleGame(gameId, opts) {
    async function start(ctx, startOpts) {
      const ps = ctx.players;
      const order = ps.map(p => p.uid);
      const names = Object.fromEntries(ps.map(p => [p.uid, p.name || 'Oyuncu']));
      const roundId = makeRoundId();
      const roundNum = (startOpts && startOpts.roundNum) ? startOpts.roundNum : 1;
      const dealt = opts.deal(ctx, order, names);
      hostDeals.set(roundId, dealt.hostData);
      await ctx.setSecrets(dealt.secrets);
      await ctx.setState({
        type: gameId,
        roundId,
        roundNum,
        maxRounds: MAX_ROLE_ROUNDS,
        step: 'cards',
        order,
        names,
        starterUid: ctx.pick(order),
        ...(dealt.publicInit || {}),
      });
    }

    async function revealResult(ctx) {
      if (!ctx.isHost || hostBusy || !ctx.state) return;
      hostBusy = true;
      try {
        const st = ctx.state;
        const hd = hostDeals.get(st.roundId) || {};
        const { counts } = opts.noVote ? { counts: {} } : countValidVotes(ctx, st, 'vote');
        const res = opts.buildResult(st, hd, counts);
        await ctx.setState({ ...st, step: 'result', result: res });
      } finally {
        hostBusy = false;
      }
    }

    function render(ctx) {
      const st = ctx.state;
      if (!st || st.type !== gameId) {
        ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3><p>Oyun başlatılıyor.</p></div>';
        return;
      }
      syncCardToggle(st.roundId);
      const title = ctx.game ? ctx.game.t : gameId;
      const roundTag = `<p style="margin-bottom:4px">Tur ${st.roundNum || 1} / ${st.maxRounds || MAX_ROLE_ROUNDS}</p>`;
      let html = '';

      if (st.step !== 'result' && st.step !== 'final') {
        html += renderSecretBox(ctx);
      }

      if (st.step === 'final') {
        html += renderRoleFinal(ctx, title, st);
      } else if (st.step === 'cards') {
        const readySet = new Set();
        for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
          if (inp && inp.roundId === st.roundId && inp.step === 'cards' && inp.ready) readySet.add(uid);
        }
        const myReady = !!(ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'cards' && ctx.myInput.ready);
        html += `<div class="box paper">${roundTag}<h3>${ctx.esc(title)}</h3><p>Kartına dokunup gizli rolünü gör, sonra gizle.</p><div class="picks" style="margin-top:12px"><button type="button" data-r-act="ready" ${myReady ? 'disabled' : ''}>${myReady ? 'Hazırsın ✓' : 'Rolümü gördüm'}</button>${ctx.isHost ? `<button type="button" data-r-act="to-discuss" style="--c:#d9a33a">${opts.discussBtn || 'Tartışmaya geç'} (${readySet.size}/${st.order.length})</button>` : ''}</div>${!ctx.isHost ? '<p class="oda-wait">Ev sahibinin devam etmesi bekleniyor…</p>' : ''}</div>`;
      } else if (st.step === 'discuss') {
        let mid = opts.renderDiscuss(ctx, st);
        const hostActs = [];
        if (gameId === 'spy' && !st.timerEnd) {
          hostActs.push('<button type="button" data-r-act="start-timer">8:00 süreyi başlat</button>');
        }
        if (gameId === 'fake' && !st.realQuestion) {
          hostActs.push('<button type="button" data-r-act="show-real-q">Gerçek soruyu göster</button>');
        }
        if (opts.noVote) {
          hostActs.push('<button type="button" data-r-act="reveal" style="--c:#d9a33a">Sonucu göster</button>');
        } else {
          hostActs.push('<button type="button" data-r-act="to-vote" style="--c:#d9a33a">Oylamaya geç</button>');
        }
        html += `<div class="box paper">${roundTag}<h3>${ctx.esc(title)} · Tartışma</h3>${mid}${ctx.isHost ? `<div class="picks" style="margin-top:12px">${hostActs.join('')}</div>` : '<p class="oda-wait">Ev sahibi oylamaya geçince telefonunda oy vereceksin.</p>'}</div>`;
      } else if (st.step === 'vote') {
        const myVote = (ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'vote') ? ctx.myInput.target : '';
        const { voted, total } = countValidVotes(ctx, st, 'vote');
        const btns = (st.order || []).map(uid => {
          const sel = myVote === uid;
          return `<button type="button" data-r-act="vote" data-r-val="${ctx.esc(uid)}" aria-pressed="${sel ? 'true' : 'false'}"><span>${ctx.esc(nameOf(st, uid))}</span><span>${sel ? 'Seçildi ✓' : ''}</span></button>`;
        }).join('');
        html += `<div class="box paper">${roundTag}<h3>Oylama</h3><p>${ctx.esc(opts.votePrompt || 'Şüphelendiğin kişiyi seç:')}</p><div class="oda-votes" style="margin-top:10px">${btns}</div>${ctx.isHost ? `<p style="margin-top:10px">Oy verenler: <b>${voted}/${total}</b></p><div class="picks" style="margin-top:10px"><button type="button" data-r-act="reveal" style="--c:#d9a33a">Sonucu açıkla</button></div>` : `<p class="oda-wait">${myVote ? 'Oyun kaydedildi; ev sahibi bekleniyor…' : 'Bir oyuncu seç.'}</p>`}</div>`;
      } else if (st.step === 'result') {
        html += `<div class="box paper">${roundTag}<h3>${ctx.esc(title)} · Sonuç</h3>${opts.renderResult(ctx, st)}${!opts.noVote && st.result && st.result.counts ? `<h3 style="margin-top:16px;font-size:26px">Oylar</h3>${renderVoteBars(ctx, st, st.result.counts)}` : ''}${footerButtons(ctx, true)}</div>`;
      }

      ctx.container.innerHTML = html;
      bindRoleClicks(ctx, {
        rerender: () => render(ctx),
        ready: () => ctx.sendInput({ roundId: st.roundId, step: 'cards', ready: true }),
        'to-discuss': async () => {
          if (!ctx.isHost) return;
          await ctx.clearInputs();
          await ctx.patchState({ step: 'discuss' });
        },
        'start-timer': async () => {
          if (!ctx.isHost) return;
          await ctx.patchState({ timerEnd: Date.now() + 480 * 1000 });
        },
        'show-real-q': async () => {
          if (!ctx.isHost) return;
          const hd = hostDeals.get(st.roundId);
          if (hd && hd.realQ) await ctx.patchState({ realQuestion: hd.realQ });
        },
        'to-vote': async () => {
          if (!ctx.isHost) return;
          await ctx.clearInputs();
          await ctx.patchState({ step: 'vote' });
        },
        vote: uid => {
          if (!uid) return;
          ctx.sendInput({ roundId: st.roundId, step: 'vote', target: uid });
        },
        reveal: () => revealResult(ctx),
      });
    }

    function onTick(ctx) {
      const st = ctx.state;
      if (gameId === 'spy' && st && st.step === 'discuss' && st.timerEnd) {
        const el = ctx.container && ctx.container.querySelector('#odaSpyTm');
        if (el) {
          const left = (st.timerEnd - Date.now()) / 1000;
          el.textContent = left > 0 ? formatTimer(left) : 'Süre doldu!';
        }
      }
    }

    return { minPlayers: opts.minPlayers || 3, start, render, onTick };
  }

  // 1. Sahtekar (imp)
  window.okOnline.registerGame('imp', createSimpleRoleGame('imp', {
    minPlayers: 3,
    votePrompt: 'Sahtekarı oyla:',
    deal(ctx, order) {
      const IMP = ctx.content.IMP || {};
      const cat = ctx.pick(Object.keys(IMP));
      const word = ctx.pick(IMP[cat]);
      const k = order.length >= 7 ? 2 : 1;
      const bad = ctx.shuffle(order).slice(0, k);
      const secrets = {};
      order.forEach(uid => {
        if (bad.includes(uid)) {
          secrets[uid] = { title: 'Sahtekar', sub: `Kategori: ${cat}`, desc: 'Gizli kelimeyi bilmiyorsun, ipuçlarından çözmeye çalış!' };
        } else {
          secrets[uid] = { title: word, sub: `Kategori: ${cat}`, desc: 'Tek kelimelik ipucu ver; ne çok açık ne çok kapalı olsun.' };
        }
      });
      return { secrets, hostData: { cat, word, bad }, publicInit: { category: cat } };
    },
    renderDiscuss(ctx, st) {
      return `<p>Kategori: <b>${ctx.esc(st.category || '')}</b></p><p style="margin-top:8px">İlk başlayan: <b>${ctx.esc(nameOf(st, st.starterUid))}</b>. Sırayla kelimeyle ilgili tek kelimelik ipucu verin (2 tur).</p>`;
    },
    buildResult(st, hd, counts) {
      return {
        word: hd.word || '?',
        cat: hd.cat || st.category || '',
        badNames: (hd.bad || []).map(u => nameOf(st, u)),
        counts,
      };
    },
    renderResult(ctx, st) {
      const r = st.result || {};
      return `<p>Gizli kelime (${ctx.esc(r.cat || '')}):</p><div class="oda-tm">${ctx.esc(r.word || '?')}</div><p>Sahtekar: <b>${ctx.esc((r.badNames || []).join(', ') || '—')}</b></p>`;
    },
  }));

  // 2. Casus (spy)
  window.okOnline.registerGame('spy', createSimpleRoleGame('spy', {
    minPlayers: 3,
    votePrompt: 'Casusu oyla:',
    deal(ctx, order) {
      const L = ctx.pick(ctx.content.SPY || []);
      const spyUid = ctx.pick(order);
      const roles = ctx.shuffle(L.slice(1));
      const secrets = {};
      let j = 0;
      order.forEach(uid => {
        if (uid === spyUid) {
          secrets[uid] = { title: 'Casus', sub: 'Mekânı bulmaya çalış', desc: 'Sorulardan ve cevaplardan mekânı tahmin et!' };
        } else {
          secrets[uid] = { title: L[0], sub: `Rolün: ${roles[j++ % roles.length]}`, desc: 'Mekânı belli etmeden soru sor ve casusu bul.' };
        }
      });
      return { secrets, hostData: { loc: L[0], spyUid }, publicInit: { timerEnd: null } };
    },
    renderDiscuss(ctx, st) {
      const left = st.timerEnd ? (st.timerEnd - Date.now()) / 1000 : 480;
      const tText = st.timerEnd ? (left > 0 ? formatTimer(left) : 'Süre doldu!') : '8:00';
      return `<div class="oda-tm" id="odaSpyTm">${ctx.esc(tText)}</div><p>İlk soruyu <b>${ctx.esc(nameOf(st, st.starterUid))}</b> sorsun. Sırayla mekânla ilgili sorular sorun.</p>`;
    },
    buildResult(st, hd, counts) {
      return { loc: hd.loc || '?', spyName: nameOf(st, hd.spyUid), counts };
    },
    renderResult(ctx, st) {
      const r = st.result || {};
      return `<p>Mekân:</p><div class="oda-tm">${ctx.esc(r.loc || '?')}</div><p>Casus: <b>${ctx.esc(r.spyName || '—')}</b></p>`;
    },
  }));

  // 3. Taklitçi (fake)
  window.okOnline.registerGame('fake', createSimpleRoleGame('fake', {
    minPlayers: 3,
    votePrompt: 'Taklitçiyi oyla:',
    deal(ctx, order) {
      const [realQ, fakeQ] = ctx.pick(ctx.content.FAKE || []);
      const fakerUid = ctx.pick(order);
      const secrets = {};
      order.forEach(uid => {
        secrets[uid] = {
          title: uid === fakerUid ? fakeQ : realQ,
          sub: 'Senin sorun',
          desc: 'Cevabını aklında tut, 3’e kadar sayılınca aynı anda söyle!',
        };
      });
      return { secrets, hostData: { realQ, fakeQ, fakerUid }, publicInit: { realQuestion: '' } };
    },
    renderDiscuss(ctx, st) {
      const rq = st.realQuestion
        ? `<p style="margin-top:10px;color:var(--ink)"><b>Gerçek soru:</b> ${ctx.esc(st.realQuestion)}</p>`
        : '<p>3… 2… 1… Herkes cevabını aynı anda söylesin! Sonra ev sahibi gerçek soruyu açsın.</p>';
      return rq;
    },
    buildResult(st, hd, counts) {
      return { fakerName: nameOf(st, hd.fakerUid), realQ: hd.realQ || '', fakeQ: hd.fakeQ || '', counts };
    },
    renderResult(ctx, st) {
      const r = st.result || {};
      return `<p>Taklitçi:</p><div class="oda-tm">${ctx.esc(r.fakerName || '?')}</div><p>Gerçek soru: <b>${ctx.esc(r.realQ || '')}</b></p><p style="margin-top:6px">Taklitçinin sorusu: <b>${ctx.esc(r.fakeQ || '')}</b></p>`;
    },
  }));

  // 4. Uydurma Hikâye (fstory)
  window.okOnline.registerGame('fstory', createSimpleRoleGame('fstory', {
    minPlayers: 3,
    votePrompt: 'Uydurmacıyı oyla:',
    deal(ctx, order) {
      const topic = ctx.pick(ctx.content.STORYT || []);
      const liarUid = ctx.pick(order);
      const secrets = {};
      order.forEach(uid => {
        if (uid === liarUid) {
          secrets[uid] = { title: 'Uydur', sub: `Konu: ${topic}`, desc: 'Baştan sona uydurma bir hikâye anlat.' };
        } else {
          secrets[uid] = { title: 'Gerçek', sub: `Konu: ${topic}`, desc: 'Bu konuda gerçek bir anını anlat.' };
        }
      });
      return { secrets, hostData: { topic, liarUid }, publicInit: { topic } };
    },
    renderDiscuss(ctx, st) {
      return `<p>Konu: <b>${ctx.esc(st.topic || '')}</b></p><p style="margin-top:8px">İlk anlatan: <b>${ctx.esc(nameOf(st, st.starterUid))}</b>. Herkes 1 dakikalık hikâyesini anlatsın.</p>`;
    },
    buildResult(st, hd, counts) {
      return { liarName: nameOf(st, hd.liarUid), topic: hd.topic || st.topic || '', counts };
    },
    renderResult(ctx, st) {
      const r = st.result || {};
      return `<p>Uydurmacı:</p><div class="oda-tm">${ctx.esc(r.liarName || '?')}</div><p>Konu: ${ctx.esc(r.topic || '')}</p>`;
    },
  }));

  // 5. 1’den 10’a (scale)
  window.okOnline.registerGame('scale', createSimpleRoleGame('scale', {
    minPlayers: 3,
    noVote: true,
    discussBtn: 'Sıralamaya geç',
    deal(ctx, order) {
      const theme = ctx.pick(ctx.content.SCALE || []);
      const pool = ctx.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const nums = {};
      const secrets = {};
      order.forEach((uid, i) => {
        const n = i < pool.length ? pool[i] : 1 + ctx.rnd(10);
        nums[uid] = n;
        secrets[uid] = { title: String(n), sub: theme, desc: 'Sayıyı söyleme; sayına uygun bir örnek ver.' };
      });
      return { secrets, hostData: { theme, nums }, publicInit: { theme } };
    },
    renderDiscuss(ctx, st) {
      return `<p>Tema: <b>${ctx.esc(st.theme || '')}</b></p><p style="margin-top:8px">Herkes örneğini söylesin, sonra grup olarak küçükten büyüğe sıraya dizilin.</p>`;
    },
    buildResult(st, hd) {
      const sorted = (st.order || [])
        .map(uid => ({ uid, name: nameOf(st, uid), num: (hd.nums && hd.nums[uid]) || 0 }))
        .sort((a, b) => a.num - b.num);
      return { theme: hd.theme || st.theme || '', sorted };
    },
    renderResult(ctx, st) {
      const r = st.result || {};
      const rows = (r.sorted || []).map(x => `<li><span>${ctx.esc(x.name)}</span><b>${x.num}</b></li>`).join('');
      return `<p style="margin-bottom:10px">${ctx.esc(r.theme || '')}</p><ul class="oda-sb">${rows}</ul>`;
    },
  }));

  /* ===================== 6. ZAMAN SAHTEKARI (timp) ===================== */
  window.okOnline.registerGame('timp', {
    minPlayers: 3,
    async start(ctx, startOpts) {
      const ps = ctx.players;
      const order = ps.map(p => p.uid);
      const names = Object.fromEntries(ps.map(p => [p.uid, p.name || 'Oyuncu']));
      const roundId = makeRoundId();
      const roundNum = (startOpts && startOpts.roundNum) ? startOpts.roundNum : 1;
      const targetSec = 10 + ctx.rnd(21);
      const badUid = ctx.pick(order);
      const secrets = {};
      order.forEach(uid => {
        if (uid === badUid) {
          secrets[uid] = { title: 'Sahtekar', sub: 'Gizli süreyi bilmiyorsun', desc: 'Diğerlerini izle ve doğru anda "Süre doldu"ya bas!' };
        } else {
          secrets[uid] = { title: `${targetSec} sn`, sub: 'Gizli süre', desc: 'Sayaç başlayınca içinden say ve süren dolunca bas.' };
        }
      });
      hostDeals.set(roundId, { targetSec, badUid, recorded: {} });
      await ctx.setSecrets(secrets);
      await ctx.setState({
        type: 'timp',
        roundId,
        roundNum,
        maxRounds: MAX_ROLE_ROUNDS,
        step: 'cards',
        order,
        names,
        startedAt: 0,
        stoppedUids: {},
      });
    },
    onHostInput(ctx, uid, inp) {
      const st = ctx.state;
      if (!st || st.type !== 'timp' || st.step !== 'count') return;
      if (!inp || inp.roundId !== st.roundId || inp.step !== 'count' || typeof inp.elapsedMs !== 'number') return;
      const hd = hostDeals.get(st.roundId);
      if (!hd) return;
      if (hd.recorded[uid] != null) return;
      const clamped = Math.max(0, Math.min(180000, Math.round(inp.elapsedMs)));
      hd.recorded[uid] = clamped;
      const stoppedUids = { ...(st.stoppedUids || {}), [uid]: true };
      ctx.patchState({ stoppedUids }).catch(() => {});
    },
    render(ctx) {
      const st = ctx.state;
      if (!st || st.type !== 'timp') {
        ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3></div>';
        return;
      }
      syncCardToggle(st.roundId);
      const roundTag = `<p style="margin-bottom:4px">Tur ${st.roundNum || 1} / ${st.maxRounds || MAX_ROLE_ROUNDS}</p>`;
      let html = '';
      if (st.step !== 'result' && st.step !== 'final') html += renderSecretBox(ctx);

      if (st.step === 'final') {
        html += renderRoleFinal(ctx, 'Zaman Sahtekarı', st);
      } else if (st.step === 'cards') {
        html += `<div class="box paper">${roundTag}<h3>Zaman Sahtekarı</h3><p>Herkes gizli kartına baksın. Ev sahibi başlattığında herkes içinden sayıp "Süre doldu"ya basacak.</p>${ctx.isHost ? '<div class="picks" style="margin-top:12px"><button type="button" data-r-act="begin-count" style="--c:#d9a33a">Sayımı başlat</button></div>' : '<p class="oda-wait">Ev sahibinin sayımı başlatması bekleniyor…</p>'}</div>`;
      } else if (st.step === 'count') {
        const myStopped = !!(ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'count');
        const doneCount = Object.keys(st.stoppedUids || {}).length;
        html += `<div class="box paper"><h3>Sayılıyor…</h3><p>İçinden say! Sürenin dolduğunu düşündüğün anda bas.</p><div class="picks" style="margin-top:14px"><button type="button" data-r-act="stop-time" style="--c:#b5473b;width:100%;font-size:24px" ${myStopped ? 'disabled' : ''}>${myStopped ? 'Süre doldu bastın ✓' : 'Süre doldu!'}</button></div><p style="margin-top:10px">Basanlar: <b>${doneCount} / ${st.order.length}</b></p>${ctx.isHost ? '<div class="picks" style="margin-top:10px"><button type="button" data-r-act="finish-count" style="--c:#d9a33a">Süreleri göster ve oyla</button></div>' : '<p class="oda-wait">Herkes basınca süreler açılacak.</p>'}</div>`;
      } else if (st.step === 'vote') {
        const times = st.times || {};
        const timeRows = (st.order || []).map(uid => {
          const ms = times[uid];
          const label = typeof ms === 'number' ? `${(ms / 1000).toFixed(1)} sn` : 'Basmadı';
          return `<li><span>${ctx.esc(nameOf(st, uid))}</span><b>${ctx.esc(label)}</b></li>`;
        }).join('');
        const myVote = (ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'vote') ? ctx.myInput.target : '';
        const { voted, total } = countValidVotes(ctx, st, 'vote');
        const voteBtns = (st.order || []).map(uid => {
          const sel = myVote === uid;
          return `<button type="button" data-r-act="vote" data-r-val="${ctx.esc(uid)}" aria-pressed="${sel ? 'true' : 'false'}"><span>${ctx.esc(nameOf(st, uid))}</span><span>${sel ? 'Seçildi ✓' : ''}</span></button>`;
        }).join('');
        html += `<div class="box paper"><h3>Kaydedilen Süreler</h3><ul class="oda-sb">${timeRows}</ul></div>`;
        html += `<div class="box paper"><h3>Sahtekarı Oyla</h3><div class="oda-votes">${voteBtns}</div>${ctx.isHost ? `<p style="margin-top:10px">Oy verenler: <b>${voted}/${total}</b></p><div class="picks" style="margin-top:10px"><button type="button" data-r-act="reveal" style="--c:#d9a33a">Sonucu açıkla</button></div>` : `<p class="oda-wait">${myVote ? 'Oyun kaydedildi; ev sahibi bekleniyor…' : 'Sahtekarı seç.'}</p>`}</div>`;
      } else if (st.step === 'result') {
        const r = st.result || {};
        const times = st.times || {};
        const rows = (st.order || []).map(uid => {
          const ms = times[uid];
          const label = typeof ms === 'number' ? `${(ms / 1000).toFixed(1)} sn` : 'Basmadı';
          const tag = uid === r.badUid ? ' <span class="oda-badge">Sahtekar</span>' : '';
          return `<li><span>${ctx.esc(nameOf(st, uid))}${tag}</span><b>${ctx.esc(label)}</b></li>`;
        }).join('');
        html += `<div class="box paper"><h3>Zaman Sahtekarı · Sonuç</h3><p>Gizli süre:</p><div class="oda-tm">${ctx.esc(String(r.targetSec || '?'))} sn</div><p style="margin-bottom:10px">Sahtekar: <b>${ctx.esc(r.badName || '—')}</b></p><ul class="oda-sb">${rows}</ul><h3 style="margin-top:16px;font-size:26px">Oylar</h3>${renderVoteBars(ctx, st, r.counts || {})}${footerButtons(ctx, true)}</div>`;
      }

      ctx.container.innerHTML = html;
      bindRoleClicks(ctx, {
        rerender: () => this.render(ctx),
        'begin-count': async () => {
          if (!ctx.isHost) return;
          await ctx.clearInputs();
          await ctx.patchState({ step: 'count', startedAt: Date.now(), stoppedUids: {} });
        },
        'stop-time': () => {
          const elapsedMs = Math.max(0, Date.now() - (st.startedAt || Date.now()));
          ctx.sendInput({ roundId: st.roundId, step: 'count', elapsedMs });
        },
        'finish-count': async () => {
          if (!ctx.isHost) return;
          const hd = hostDeals.get(st.roundId) || { recorded: {} };
          // Also pick up any inputs not yet copied
          for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
            if (inp && inp.roundId === st.roundId && inp.step === 'count' && typeof inp.elapsedMs === 'number' && hd.recorded[uid] == null) {
              hd.recorded[uid] = Math.max(0, Math.min(180000, Math.round(inp.elapsedMs)));
            }
          }
          await ctx.clearInputs();
          await ctx.patchState({ step: 'vote', times: { ...hd.recorded } });
        },
        vote: uid => {
          if (uid) ctx.sendInput({ roundId: st.roundId, step: 'vote', target: uid });
        },
        reveal: async () => {
          if (!ctx.isHost) return;
          const hd = hostDeals.get(st.roundId) || {};
          const { counts } = countValidVotes(ctx, st, 'vote');
          await ctx.setState({
            ...st,
            step: 'result',
            result: {
              targetSec: hd.targetSec || '?',
              badUid: hd.badUid || '',
              badName: nameOf(st, hd.badUid),
              counts,
            },
          });
        },
      });
    },
  });

  /* ===================== 7. GÖZ KIRPAN HIRSIZ (kill) ===================== */
  window.okOnline.registerGame('kill', {
    minPlayers: 4,
    async start(ctx, startOpts) {
      const ps = ctx.players;
      const order = ps.map(p => p.uid);
      const names = Object.fromEntries(ps.map(p => [p.uid, p.name || 'Oyuncu']));
      const roundId = makeRoundId();
      const roundNum = (startOpts && startOpts.roundNum) ? startOpts.roundNum : 1;
      const sh = ctx.shuffle(order);
      const thiefUid = sh[0];
      const watchUid = sh[1];
      const secrets = {};
      order.forEach(uid => {
        if (uid === thiefUid) {
          secrets[uid] = { role: 'Hırsız', title: 'Hırsız', sub: 'Göz kırparak cüzdan çal', desc: 'Fark ettirmeden birine göz kırp, bekçiye yakalanma!' };
        } else if (uid === watchUid) {
          secrets[uid] = { role: 'Bekçi', title: 'Bekçi', sub: 'Kendini tanıt ve hırsızı yakala', desc: 'İki tahmin hakkın var. Herkesi dikkatle izle.' };
        } else {
          secrets[uid] = { role: 'Vatandaş', title: 'Vatandaş', sub: 'Hırsız sana göz kırparsa…', desc: '5 saniye bekle ve telefonunda "Cüzdanım!" düğmesine bas.' };
        }
      });
      hostDeals.set(roundId, { thiefUid, watchUid });
      await ctx.setSecrets(secrets);
      await ctx.setState({
        type: 'kill',
        roundId,
        roundNum,
        maxRounds: MAX_ROLE_ROUNDS,
        step: 'play',
        order,
        names,
        eliminated: {},
      });
    },
    onHostInput(ctx, uid, inp) {
      const st = ctx.state;
      if (!st || st.type !== 'kill' || st.step !== 'play') return;
      if (!inp || inp.roundId !== st.roundId || inp.step !== 'play' || !inp.eliminated) return;
      if (st.eliminated && st.eliminated[uid]) return;
      const eliminated = { ...(st.eliminated || {}), [uid]: Date.now() };
      ctx.patchState({ eliminated }).catch(() => {});
    },
    render(ctx) {
      const st = ctx.state;
      if (!st || st.type !== 'kill') {
        ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3></div>';
        return;
      }
      syncCardToggle(st.roundId);
      const elim = st.eliminated || {};
      const roundTag = `<p style="margin-bottom:4px">Tur ${st.roundNum || 1} / ${st.maxRounds || MAX_ROLE_ROUNDS}</p>`;
      let html = '';

      if (st.step === 'final') {
        html += renderRoleFinal(ctx, 'Göz Kırpan Hırsız', st);
      } else if (st.step === 'play') {
        html += renderSecretBox(ctx);
        const myOut = !!elim[ctx.myUid];
        const rows = (st.order || []).map(uid => {
          const out = !!elim[uid];
          return `<li class="${out ? 'oda-dead' : ''}"><span class="oda-nm">${ctx.esc(nameOf(st, uid))}</span><span>${out ? 'Cüzdanım!' : 'Oyunda'}</span></li>`;
        }).join('');
        html += `<div class="box paper">${roundTag}<h3>Göz Kırpan Hırsız</h3><p>Bekçi kendini tanıtsın. Hırsız sana göz kırptıysa 5 saniye bekleyip düğmeye bas:</p><div class="picks" style="margin:12px 0"><button type="button" data-r-act="wallet" style="--c:#b5473b;width:100%" ${myOut ? 'disabled' : ''}>${myOut ? 'Cüzdanın çalındı (Elendin)' : 'Cüzdanım! (Elendim)'}</button></div><ul class="oda-list">${rows}</ul>${ctx.isHost ? '<div class="picks" style="margin-top:12px"><button type="button" data-r-act="reveal" style="--c:#d9a33a">Hırsızı açıkla</button></div>' : '<p class="oda-wait">Bekçi hırsızı bulunca ev sahibi sonucu açar.</p>'}</div>`;
      } else {
        const r = st.result || {};
        const elimNames = (st.order || []).filter(u => elim[u]).map(u => nameOf(st, u));
        html += `<div class="box paper">${roundTag}<h3>Göz Kırpan Hırsız · Sonuç</h3><p>Hırsız:</p><div class="oda-tm">${ctx.esc(r.thiefName || '?')}</div><p>Bekçi: <b>${ctx.esc(r.watchName || '—')}</b></p><p style="margin-top:6px">Cüzdanı çalınanlar: ${ctx.esc(elimNames.length ? elimNames.join(', ') : 'Kimse')}</p>${footerButtons(ctx, true)}</div>`;
      }

      ctx.container.innerHTML = html;
      bindRoleClicks(ctx, {
        rerender: () => this.render(ctx),
        wallet: () => {
          ctx.sendInput({ roundId: st.roundId, step: 'play', eliminated: true });
        },
        reveal: async () => {
          if (!ctx.isHost) return;
          const hd = hostDeals.get(st.roundId) || {};
          await ctx.setState({
            ...st,
            step: 'result',
            result: {
              thiefName: nameOf(st, hd.thiefUid),
              watchName: nameOf(st, hd.watchUid),
            },
          });
        },
      });
    },
  });

  /* ===================== 8. KURT VE ÇOBAN (wolf) ===================== */
  window.okOnline.registerGame('wolf', {
    minPlayers: 5,
    async start(ctx, startOpts) {
      const ps = ctx.players;
      const order = ps.map(p => p.uid);
      const names = Object.fromEntries(ps.map(p => [p.uid, p.name || 'Oyuncu']));
      const roundId = makeRoundId();
      const roundNum = (startOpts && startOpts.roundNum) ? startOpts.roundNum : 1;
      const n = order.length;
      const wolfCount = Math.max(1, Math.round(n / 4));
      const pool = ctx.shuffle([
        ...Array(wolfCount).fill('Kurt'),
        'Çoban',
        'Bekçi',
        ...Array(Math.max(0, n - wolfCount - 2)).fill('Köylü'),
      ]);
      const roleMap = {};
      order.forEach((uid, i) => { roleMap[uid] = pool[i]; });
      const wolfUids = order.filter(u => roleMap[u] === 'Kurt');
      const shepherdUid = order.find(u => roleMap[u] === 'Çoban') || '';
      const watchmanUid = order.find(u => roleMap[u] === 'Bekçi') || '';

      const secrets = {};
      order.forEach(uid => {
        const r = roleMap[uid];
        if (r === 'Kurt') {
          const others = wolfUids.filter(u => u !== uid).map(u => names[u]);
          secrets[uid] = {
            role: 'Kurt',
            title: 'Kurt',
            sub: 'Geceleri sürüden birini seç',
            desc: others.length ? `Diğer kurtlar: ${others.join(', ')}` : 'Tek kurtsun, dikkatli ol!',
          };
        } else if (r === 'Çoban') {
          secrets[uid] = { role: 'Çoban', title: 'Çoban', sub: 'Her gece birini koru', desc: 'Kendini de koruyabilirsin.' };
        } else if (r === 'Bekçi') {
          secrets[uid] = { role: 'Bekçi', title: 'Bekçi', sub: 'Her gece birini kontrol et', desc: 'Seçtiğin kişinin kurt olup olmadığını telefonunda göreceksin.' };
        } else {
          secrets[uid] = { role: 'Köylü', title: 'Köylü', sub: 'Kurtları bul ve oyla', desc: 'Gündüz tartışıp kurtları yakala.' };
        }
      });

      const alive = Object.fromEntries(order.map(u => [u, true]));
      hostDeals.set(roundId, { roleMap, wolfUids, shepherdUid, watchmanUid, nightChoices: {} });
      await ctx.setSecrets(secrets);
      await ctx.setState({
        type: 'wolf',
        roundId,
        roundNum,
        maxRounds: MAX_ROLE_ROUNDS,
        step: 'cards',
        night: 0,
        order,
        names,
        alive,
        log: '',
      });
    },
    onHostInput(ctx, uid, inp) {
      const st = ctx.state;
      if (!st || st.type !== 'wolf' || !inp || inp.roundId !== st.roundId) return;
      const hd = hostDeals.get(st.roundId);
      if (!hd || !st.alive || !st.alive[uid]) return;
      const nKey = String(st.night || 0);
      if (!hd.nightChoices[nKey]) hd.nightChoices[nKey] = { wolf: {}, shepherd: '', watchman: '', watchChecked: false };
      const nc = hd.nightChoices[nKey];

      if (st.step === 'night_wolf' && inp.step === 'night_wolf' && inp.night === st.night && hd.roleMap[uid] === 'Kurt' && inp.target && st.alive[inp.target]) {
        nc.wolf[uid] = inp.target;
      } else if (st.step === 'night_shepherd' && inp.step === 'night_shepherd' && inp.night === st.night && hd.roleMap[uid] === 'Çoban' && inp.target && st.alive[inp.target]) {
        nc.shepherd = inp.target;
      } else if (st.step === 'night_watchman' && inp.step === 'night_watchman' && inp.night === st.night && hd.roleMap[uid] === 'Bekçi' && inp.target && st.alive[inp.target] && !nc.watchChecked) {
        nc.watchman = inp.target;
        nc.watchChecked = true;
        const isWolf = hd.roleMap[inp.target] === 'Kurt';
        ctx.setSecretFor(uid, {
          role: 'Bekçi',
          title: 'Bekçi',
          sub: 'Her gece birini kontrol et',
          desc: 'Seçtiğin kişinin kurt olup olmadığını telefonunda göreceksin.',
          lastCheck: { night: st.night, name: nameOf(st, inp.target), isWolf },
        }).catch(() => {});
      }
    },
    render(ctx) {
      const st = ctx.state;
      if (!st || st.type !== 'wolf') {
        ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3></div>';
        return;
      }
      syncCardToggle(st.roundId);
      const aliveUids = (st.order || []).filter(u => st.alive && st.alive[u]);
      const myAlive = !!(st.alive && st.alive[ctx.myUid]);
      const myRole = ctx.secret && ctx.secret.role;
      const hd = ctx.isHost ? hostDeals.get(st.roundId) : null;
      const nc = hd && hd.nightChoices && hd.nightChoices[String(st.night || 0)];

      let html = '';
      if (st.step !== 'result' && st.step !== 'final') {
        const extraCheck = (myRole === 'Bekçi' && ctx.secret && ctx.secret.lastCheck)
          ? `<div class="oda-desc" style="margin-top:8px;color:var(--ink)"><b>Gece ${ctx.secret.lastCheck.night} kontrolü:</b> ${ctx.esc(ctx.secret.lastCheck.name)} — <b>${ctx.secret.lastCheck.isWolf ? 'KURT!' : 'Kurt değil'}</b></div>`
          : '';
        html += renderSecretBox(ctx, extraCheck);
      }

      if (st.step === 'final') {
        html += renderRoleFinal(ctx, 'Kurt ve Çoban', st);
      } else if (st.step === 'cards') {
        html += `<div class="box paper"><p style="margin-bottom:4px">Tur ${st.roundNum || 1} / ${st.maxRounds || MAX_ROLE_ROUNDS}</p><h3>Kurt ve Çoban</h3><p>Herkes gizli rolünü görsün. Kurtlar birbirini kartında görür. Hazır olunca gece başlar.</p>${ctx.isHost ? '<div class="picks" style="margin-top:12px"><button type="button" data-r-act="start-night" style="--c:#d9a33a">1. Geceyi başlat</button></div>' : '<p class="oda-wait">Ev sahibinin geceyi başlatması bekleniyor…</p>'}</div>`;
      } else if (st.step === 'night_wolf') {
        const myPick = (ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'night_wolf' && ctx.myInput.night === st.night) ? ctx.myInput.target : '';
        let body = `<p>Gece ${st.night}: Herkes beklesin; kurtlar sürüden bir hedef seçiyor…</p>`;
        if (myAlive && myRole === 'Kurt') {
          const targets = aliveUids.filter(u => u !== ctx.myUid);
          body += `<p style="margin-top:8px;color:var(--red)"><b>Kurt seçimi:</b> Bir hedef seç:</p><div class="oda-votes" style="margin-top:8px">${targets.map(u => `<button type="button" data-r-act="pick-wolf" data-r-val="${ctx.esc(u)}" aria-pressed="${myPick === u ? 'true' : 'false'}"><span>${ctx.esc(nameOf(st, u))}</span><span>${myPick === u ? 'Seçildi ✓' : ''}</span></button>`).join('')}</div>`;
        }
        const aliveWolves = hd ? hd.wolfUids.filter(u => st.alive && st.alive[u]).length : 0;
        const doneWolves = nc ? Object.keys(nc.wolf || {}).length : 0;
        html += `<div class="box paper"><h3>Gece ${st.night} · Kurtlar</h3>${body}${ctx.isHost ? `<p style="margin-top:10px">Kurt seçimi: <b>${doneWolves}/${aliveWolves}</b></p><div class="picks" style="margin-top:10px"><button type="button" data-r-act="to-shepherd" style="--c:#d9a33a">Çobana geç</button></div>` : ''}</div>`;
      } else if (st.step === 'night_shepherd') {
        const myPick = (ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'night_shepherd' && ctx.myInput.night === st.night) ? ctx.myInput.target : '';
        let body = `<p>Gece ${st.night}: Çoban uyanıyor ve birini koruyor…</p>`;
        if (myAlive && myRole === 'Çoban') {
          body += `<p style="margin-top:8px;color:var(--ink)"><b>Çoban seçimi:</b> Kimi korumak istersin?</p><div class="oda-votes" style="margin-top:8px">${aliveUids.map(u => `<button type="button" data-r-act="pick-shepherd" data-r-val="${ctx.esc(u)}" aria-pressed="${myPick === u ? 'true' : 'false'}"><span>${ctx.esc(nameOf(st, u))}${u === ctx.myUid ? ' (sen)' : ''}</span><span>${myPick === u ? 'Korunuyor ✓' : ''}</span></button>`).join('')}</div>`;
        }
        const status = (hd && hd.shepherdUid && st.alive && st.alive[hd.shepherdUid])
          ? (nc && nc.shepherd ? 'Seçim tamam ✓' : 'Seçim bekleniyor…')
          : 'Hazır';
        html += `<div class="box paper"><h3>Gece ${st.night} · Çoban</h3>${body}${ctx.isHost ? `<p style="margin-top:10px">Çoban: <b>${status}</b></p><div class="picks" style="margin-top:10px"><button type="button" data-r-act="to-watchman" style="--c:#d9a33a">Bekçiye geç</button></div>` : ''}</div>`;
      } else if (st.step === 'night_watchman') {
        const myCheck = ctx.secret && ctx.secret.lastCheck && ctx.secret.lastCheck.night === st.night ? ctx.secret.lastCheck : null;
        let body = `<p>Gece ${st.night}: Bekçi uyanıyor ve birini kontrol ediyor…</p>`;
        if (myAlive && myRole === 'Bekçi') {
          if (myCheck) {
            body += `<p style="margin-top:10px;color:var(--ink)"><b>Kontrol sonucu:</b> ${ctx.esc(myCheck.name)} — <b>${myCheck.isWolf ? 'KURT!' : 'Kurt değil'}</b></p>`;
          } else {
            const targets = aliveUids.filter(u => u !== ctx.myUid);
            body += `<p style="margin-top:8px;color:var(--ink)"><b>Bekçi seçimi:</b> Kimi kontrol edeceksin?</p><div class="oda-votes" style="margin-top:8px">${targets.map(u => `<button type="button" data-r-act="pick-watchman" data-r-val="${ctx.esc(u)}"><span>${ctx.esc(nameOf(st, u))}</span><span>Kontrol et</span></button>`).join('')}</div>`;
          }
        }
        const status = (hd && hd.watchmanUid && st.alive && st.alive[hd.watchmanUid])
          ? (nc && nc.watchChecked ? 'Kontrol tamam ✓' : 'Seçim bekleniyor…')
          : 'Hazır';
        html += `<div class="box paper"><h3>Gece ${st.night} · Bekçi</h3>${body}${ctx.isHost ? `<p style="margin-top:10px">Bekçi: <b>${status}</b></p><div class="picks" style="margin-top:10px"><button type="button" data-r-act="resolve-night" style="--c:#d9a33a">Sabahı aç</button></div>` : ''}</div>`;
      } else if (st.step === 'day_result') {
        const rows = (st.order || []).map(u => `<li class="${st.alive && st.alive[u] ? '' : 'oda-dead'}"><span class="oda-nm">${ctx.esc(nameOf(st, u))}</span><span>${st.alive && st.alive[u] ? 'Hayatta' : 'Elendi'}</span></li>`).join('');
        html += `<div class="box paper"><h3>Sabah ${st.night}</h3><p style="color:var(--ink);font-size:20px;margin-bottom:10px">${ctx.esc(st.log || '')}</p><ul class="oda-list">${rows}</ul>${ctx.isHost ? '<div class="picks" style="margin-top:12px"><button type="button" data-r-act="to-day-vote" style="--c:#d9a33a">Köy oylamasına geç</button><button type="button" data-r-act="force-end">Oyunu bitir</button></div>' : '<p class="oda-wait">Köy tartışıyor; ev sahibi oylamayı başlatacak.</p>'}</div>`;
      } else if (st.step === 'day_vote') {
        const myVote = (ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'day_vote' && ctx.myInput.night === st.night) ? ctx.myInput.target : '';
        const { voted, total } = countValidVotes(ctx, st, 'day_vote', aliveUids);
        let voteArea = '';
        if (myAlive) {
          const btns = aliveUids.map(u => `<button type="button" data-r-act="day-vote" data-r-val="${ctx.esc(u)}" aria-pressed="${myVote === u ? 'true' : 'false'}"><span>${ctx.esc(nameOf(st, u))}</span><span>${myVote === u ? 'Seçildi ✓' : ''}</span></button>`).join('') +
            `<button type="button" data-r-act="day-vote" data-r-val="skip" aria-pressed="${myVote === 'skip' ? 'true' : 'false'}"><span>Kimseyi çıkarma (Pas)</span><span>${myVote === 'skip' ? 'Seçildi ✓' : ''}</span></button>`;
          voteArea = `<div class="oda-votes" style="margin-top:10px">${btns}</div>`;
        } else {
          voteArea = '<p class="oda-wait">Elendin — oylamayı izliyorsun.</p>';
        }
        html += `<div class="box paper"><h3>Gündüz Oylaması</h3><p>Kurt olduğundan şüphelendiğin kişiyi seç:</p>${voteArea}${ctx.isHost ? `<p style="margin-top:10px">Oy verenler: <b>${voted}/${total}</b></p><div class="picks" style="margin-top:10px"><button type="button" data-r-act="finish-vote" style="--c:#d9a33a">Oylamayı bitir</button></div>` : ''}</div>`;
      } else if (st.step === 'vote_result') {
        html += `<div class="box paper"><h3>Oylama Sonucu</h3><p style="color:var(--ink);font-size:20px;margin-bottom:10px">${ctx.esc(st.log || '')}</p>${st.lastVotes ? renderVoteBars(ctx, st, st.lastVotes) : ''}${ctx.isHost ? `<div class="picks" style="margin-top:12px"><button type="button" data-r-act="start-night" style="--c:#d9a33a">${(st.night || 0) + 1}. Geceye geç</button><button type="button" data-r-act="force-end">Oyunu bitir</button></div>` : '<p class="oda-wait">Ev sahibi yeni geceyi başlatacak…</p>'}</div>`;
      } else if (st.step === 'result') {
        const r = st.result || {};
        const rows = (st.order || []).map(u => `<li><span>${ctx.esc(nameOf(st, u))}${st.alive && !st.alive[u] ? ' (Elendi)' : ''}</span><b>${ctx.esc((r.roles && r.roles[u]) || '?')}</b></li>`).join('');
        html += `<div class="box paper"><h3>Kurt ve Çoban · Sonuç</h3><div class="oda-tm">${ctx.esc(r.winner || 'Oyun Bitti')}</div>${r.summary ? `<p style="margin-bottom:10px">${ctx.esc(r.summary)}</p>` : ''}<ul class="oda-sb">${rows}</ul>${footerButtons(ctx, true)}</div>`;
      }

      ctx.container.innerHTML = html;

      const checkWinner = (aliveMap, deal) => {
        const aliveList = (st.order || []).filter(u => aliveMap[u]);
        const wolvesAlive = aliveList.filter(u => deal.roleMap[u] === 'Kurt').length;
        const othersAlive = aliveList.length - wolvesAlive;
        if (wolvesAlive === 0) return 'Köylüler kazandı!';
        if (wolvesAlive >= othersAlive) return 'Kurtlar kazandı!';
        return '';
      };

      bindRoleClicks(ctx, {
        rerender: () => this.render(ctx),
        'start-night': async () => {
          if (!ctx.isHost) return;
          await ctx.clearInputs();
          await ctx.patchState({ step: 'night_wolf', night: (st.night || 0) + 1, log: '' });
        },
        'pick-wolf': uid => {
          if (uid) ctx.sendInput({ roundId: st.roundId, step: 'night_wolf', night: st.night, target: uid });
        },
        'to-shepherd': async () => {
          if (!ctx.isHost) return;
          // Capture any wolf inputs directly before switching
          const deal = hostDeals.get(st.roundId);
          if (deal) {
            const nKey = String(st.night || 0);
            if (!deal.nightChoices[nKey]) deal.nightChoices[nKey] = { wolf: {}, shepherd: '', watchman: '', watchChecked: false };
            for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
              if (inp && inp.roundId === st.roundId && inp.step === 'night_wolf' && inp.night === st.night && deal.roleMap[uid] === 'Kurt' && inp.target) {
                deal.nightChoices[nKey].wolf[uid] = inp.target;
              }
            }
          }
          await ctx.patchState({ step: 'night_shepherd' });
        },
        'pick-shepherd': uid => {
          if (uid) ctx.sendInput({ roundId: st.roundId, step: 'night_shepherd', night: st.night, target: uid });
        },
        'to-watchman': async () => {
          if (!ctx.isHost) return;
          const deal = hostDeals.get(st.roundId);
          if (deal) {
            const nKey = String(st.night || 0);
            if (!deal.nightChoices[nKey]) deal.nightChoices[nKey] = { wolf: {}, shepherd: '', watchman: '', watchChecked: false };
            for (const [uid, inp] of Object.entries(ctx.inputs || {})) {
              if (inp && inp.roundId === st.roundId && inp.step === 'night_shepherd' && inp.night === st.night && deal.roleMap[uid] === 'Çoban' && inp.target) {
                deal.nightChoices[nKey].shepherd = inp.target;
              }
            }
          }
          await ctx.patchState({ step: 'night_watchman' });
        },
        'pick-watchman': uid => {
          if (uid) ctx.sendInput({ roundId: st.roundId, step: 'night_watchman', night: st.night, target: uid });
        },
        'resolve-night': async () => {
          if (!ctx.isHost) return;
          const deal = hostDeals.get(st.roundId);
          if (!deal) return;
          const nKey = String(st.night || 0);
          const choices = deal.nightChoices[nKey] || { wolf: {}, shepherd: '' };
          const tally = {};
          Object.values(choices.wolf || {}).forEach(t => { if (t) tally[t] = (tally[t] || 0) + 1; });
          const sorted = Object.entries(tally).sort((a, b) => b[1] - a[1]);
          const victim = sorted.length ? sorted[0][0] : '';
          const nextAlive = { ...(st.alive || {}) };
          let log = 'Gece sakin geçti, kimse sürüden gitmedi.';
          if (victim && victim === choices.shepherd) {
            log = 'Gece kimse sürüden gitmedi! Çoban korudu.';
          } else if (victim && nextAlive[victim]) {
            nextAlive[victim] = false;
            log = `Gece ${nameOf(st, victim)} sürüden gitti.`;
          }
          const winner = checkWinner(nextAlive, deal);
          await ctx.clearInputs();
          if (winner) {
            await ctx.setState({
              ...st,
              alive: nextAlive,
              step: 'result',
              result: { winner, summary: log, roles: { ...deal.roleMap } },
            });
          } else {
            await ctx.patchState({ alive: nextAlive, step: 'day_result', log });
          }
        },
        'to-day-vote': async () => {
          if (!ctx.isHost) return;
          await ctx.clearInputs();
          await ctx.patchState({ step: 'day_vote' });
        },
        'day-vote': uid => {
          if (uid) ctx.sendInput({ roundId: st.roundId, step: 'day_vote', night: st.night, target: uid });
        },
        'finish-vote': async () => {
          if (!ctx.isHost) return;
          const deal = hostDeals.get(st.roundId);
          if (!deal) return;
          const { counts } = countValidVotes(ctx, st, 'day_vote', aliveUids);
          const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
          const top = ranked[0];
          const second = ranked[1];
          const nextAlive = { ...(st.alive || {}) };
          let log = 'Oylamada kimse çıkarılmadı.';
          if (top && top[0] !== 'skip' && (!second || top[1] > second[1])) {
            nextAlive[top[0]] = false;
            log = `Köy oylamasıyla ${nameOf(st, top[0])} oyundan çıkarıldı.`;
          }
          const winner = checkWinner(nextAlive, deal) || ((st.night || 0) >= MAX_ROLE_ROUNDS ? '5. gece sonunda berabere!' : '');
          await ctx.clearInputs();
          if (winner) {
            await ctx.setState({
              ...st,
              alive: nextAlive,
              step: 'result',
              result: { winner, summary: log, roles: { ...deal.roleMap } },
            });
          } else {
            await ctx.patchState({ alive: nextAlive, step: 'vote_result', log, lastVotes: counts });
          }
        },
        'force-end': async () => {
          if (!ctx.isHost) return;
          const ok = typeof ctx.confirm === 'function'
            ? await ctx.confirm({
              title: 'Oyunu bitir',
              message: 'Oyunu şimdi bitirmek istiyor musun?',
              yesLabel: 'Evet',
              noLabel: 'Hayır',
            })
            : true;
          if (!ok) return;
          const deal = hostDeals.get(st.roundId);
          await ctx.setState({
            ...st,
            step: 'result',
            result: { winner: 'Tur sonlandırıldı', summary: '', roles: deal ? { ...deal.roleMap } : {} },
          });
        },
      });
    },
  });
})();
