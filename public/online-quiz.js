/* Oyun Kutusu — Online Voting & Answer Games with Scoreboard (7 games: likely, wyr, fof, quiz, est, comedy, letter) */
(() => {
  if (!window.okOnline || typeof window.okOnline.registerRoundGame !== 'function') return;

  function pickUnused(ctx, arr, used) {
    const avail = [];
    for (let i = 0; i < arr.length; i++) {
      if (!used.includes(i)) avail.push(i);
    }
    const nextUsed = avail.length ? used.slice() : [];
    const pool = avail.length ? avail : arr.map((_, i) => i);
    const idx = ctx.pick(pool);
    nextUsed.push(idx);
    return { idx, item: arr[idx], used: nextUsed };
  }

  function nameOf(st, uid) {
    return (st && st.names && st.names[uid]) || 'Oyuncu';
  }

  function trUpper(s) {
    return String(s || '').trim().toLocaleUpperCase('tr-TR');
  }

  function trLower(s) {
    return String(s || '').trim().toLocaleLowerCase('tr-TR');
  }

  /* ===================== 1. KİM DAHA OLASI? (likely) ===================== */
  window.okOnline.registerRoundGame('likely', {
    minPlayers: 2,
    scored: false,
    createRound(ctx, { used }) {
      const p = pickUnused(ctx, ctx.content.LIKELY || [], used);
      return { prompt: { q: p.item }, used: p.used };
    },
    renderAnswer(ctx, st, { myIn }) {
      const picked = myIn ? myIn.value : '';
      const btns = (st.order || []).map(uid => `<button type="button" data-q-act="pick" data-q-val="${ctx.esc(uid)}" aria-pressed="${picked === uid ? 'true' : 'false'}"><span>${ctx.esc(nameOf(st, uid))}</span><span>${picked === uid ? 'Seçildi ✓' : ''}</span></button>`).join('');
      return `<p style="color:var(--ink);font-size:21px;margin:6px 0 12px">${ctx.esc(st.prompt.q)}</p><div class="oda-votes">${btns}</div>`;
    },
    onAction(ctx, st, { act, val, sendAnswer }) {
      if (act === 'pick' && val) sendAnswer(val);
    },
    scoreRound(ctx, st, hr) {
      const counts = {};
      Object.values(hr.submissions || {}).forEach(s => {
        if (s && s.value) counts[s.value] = (counts[s.value] || 0) + 1;
      });
      return { deltas: {}, reveal: { q: st.prompt.q, counts } };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || {};
      const counts = r.counts || {};
      const rows = (st.order || [])
        .map(uid => ({ name: nameOf(st, uid), n: counts[uid] || 0 }))
        .filter(x => x.n > 0)
        .sort((a, b) => b.n - a.n);
      const maxN = rows.length ? Math.max(1, rows[0].n) : 1;
      const bars = rows.length
        ? `<div class="oda-bar">${rows.map(x => `<div class="oda-bar-row ${x.n === maxN ? 'hi' : ''}"><div class="oda-bar-top"><span>${ctx.esc(x.name)}</span><b>${x.n} oy</b></div><div class="oda-bar-trk"><div class="oda-bar-fill" style="width:${Math.round((x.n / maxN) * 100)}%"></div></div></div>`).join('')}</div>`
        : '<p>Kimse oy kullanmadı.</p>';
      return `<p style="color:var(--ink);font-size:20px;margin-bottom:12px">${ctx.esc(r.q || '')}</p>${bars}`;
    },
  });

  /* ===================== 2. HANGİSİNİ SEÇERDİN? (wyr) ===================== */
  window.okOnline.registerRoundGame('wyr', {
    minPlayers: 2,
    scored: false,
    createRound(ctx, { used }) {
      const p = pickUnused(ctx, ctx.content.WYR || [], used);
      const parts = String(p.item || '').split(', ');
      return { prompt: { a: parts[0] || p.item, b: parts.slice(1).join(', ') || 'Diğeri' }, used: p.used };
    },
    renderAnswer(ctx, st, { myIn }) {
      const picked = myIn ? myIn.value : '';
      return `<div class="oda-votes" style="margin-top:10px">
        <button type="button" data-q-act="pick" data-q-val="A" aria-pressed="${picked === 'A' ? 'true' : 'false'}"><span><b>A:</b> ${ctx.esc(st.prompt.a)}</span><span>${picked === 'A' ? '✓' : ''}</span></button>
        <button type="button" data-q-act="pick" data-q-val="B" aria-pressed="${picked === 'B' ? 'true' : 'false'}"><span><b>B:</b> ${ctx.esc(st.prompt.b)}</span><span>${picked === 'B' ? '✓' : ''}</span></button>
      </div>`;
    },
    onAction(ctx, st, { act, val, sendAnswer }) {
      if (act === 'pick' && (val === 'A' || val === 'B')) sendAnswer(val);
    },
    scoreRound(ctx, st, hr) {
      let a = 0, b = 0;
      Object.values(hr.submissions || {}).forEach(s => {
        if (s && s.value === 'A') a++;
        else if (s && s.value === 'B') b++;
      });
      return { deltas: {}, reveal: { aText: st.prompt.a, bText: st.prompt.b, a, b } };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || { a: 0, b: 0 };
      const tot = (r.a || 0) + (r.b || 0);
      const pA = tot ? Math.round((r.a / tot) * 100) : 0;
      const pB = tot ? Math.round((r.b / tot) * 100) : 0;
      const minA = r.a > 0 && r.b > 0 && r.a < r.b;
      const minB = r.a > 0 && r.b > 0 && r.b < r.a;
      return `<div class="oda-bar" style="margin-top:8px">
        <div class="oda-bar-row ${minA ? 'hi' : ''}"><div class="oda-bar-top"><span><b>A:</b> ${ctx.esc(r.aText || '')}${minA ? ' <span class="oda-badge">Azınlık</span>' : ''}</span><b>%${pA} (${r.a})</b></div><div class="oda-bar-trk"><div class="oda-bar-fill" style="width:${pA}%"></div></div></div>
        <div class="oda-bar-row ${minB ? 'hi' : ''}"><div class="oda-bar-top"><span><b>B:</b> ${ctx.esc(r.bText || '')}${minB ? ' <span class="oda-badge">Azınlık</span>' : ''}</span><b>%${pB} (${r.b})</b></div><div class="oda-bar-trk"><div class="oda-bar-fill" style="width:${pB}%"></div></div></div>
      </div>${minA || minB ? '<p style="margin-top:10px">Azınlıkta kalanlar seçimini savunsun!</p>' : ''}`;
    },
  });

  /* ===================== 3. DOĞRU MU UYDURMA MI? (fof) ===================== */
  window.okOnline.registerRoundGame('fof', {
    minPlayers: 2,
    scored: true,
    createRound(ctx, { used }) {
      const p = pickUnused(ctx, ctx.content.FACTS || [], used);
      const [text, isTrue, explanation] = p.item;
      return {
        prompt: { text },
        secret: { isTrue: isTrue ? 1 : 0, explanation },
        used: p.used,
      };
    },
    renderAnswer(ctx, st, { myIn }) {
      const picked = myIn ? myIn.value : null;
      return `<p style="color:var(--ink);font-size:21px;margin:8px 0 12px">${ctx.esc(st.prompt.text)}</p><div class="oda-votes">
        <button type="button" data-q-act="pick" data-q-val="1" aria-pressed="${picked === 1 ? 'true' : 'false'}"><span>Doğru</span><span>${picked === 1 ? 'Seçildi ✓' : ''}</span></button>
        <button type="button" data-q-act="pick" data-q-val="0" aria-pressed="${picked === 0 ? 'true' : 'false'}"><span>Uydurma</span><span>${picked === 0 ? 'Seçildi ✓' : ''}</span></button>
      </div>`;
    },
    onAction(ctx, st, { act, val, sendAnswer }) {
      if (act === 'pick' && (val === '0' || val === '1')) sendAnswer(Number(val));
    },
    scoreRound(ctx, st, hr) {
      const correct = hr.secret.isTrue;
      const deltas = {};
      const winners = [];
      Object.entries(hr.submissions || {}).forEach(([uid, s]) => {
        if (s && s.value === correct) {
          deltas[uid] = 1;
          winners.push(nameOf(st, uid));
        }
      });
      return {
        deltas,
        reveal: {
          text: st.prompt.text,
          isTrue: correct,
          explanation: hr.secret.explanation || '',
          winners,
        },
      };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || {};
      return `<p style="margin-bottom:6px">${ctx.esc(r.text || '')}</p><div class="oda-tm">${r.isTrue ? 'Doğru' : 'Uydurma'}</div><p style="color:var(--ink)">${ctx.esc(r.explanation || '')}</p><p style="margin-top:10px"><b>+1 puan alanlar:</b> ${ctx.esc((r.winners || []).length ? r.winners.join(', ') : 'Kimse')}</p>`;
    },
  });

  /* ===================== 4. İSLAMİ BİLGİ YARIŞMASI (quiz) ===================== */
  window.okOnline.registerRoundGame('quiz', {
    minPlayers: 2,
    scored: true,
    timerSec: 20,
    lockFirstAnswer: true,
    createRound(ctx, { used }) {
      const p = pickUnused(ctx, ctx.content.QUIZ || [], used);
      const q = p.item;
      const options = ctx.shuffle(q.slice(1));
      return {
        prompt: { q: q[0], options },
        secret: { correct: q[1] },
        used: p.used,
      };
    },
    renderAnswer(ctx, st, { myIn, expired }) {
      const picked = myIn ? myIn.value : '';
      const locked = Boolean(picked) || expired;
      const btns = (st.prompt.options || []).map((opt, idx) => `<button type="button" data-q-lock data-q-act="pick" data-q-val="${idx}" aria-pressed="${picked === opt ? 'true' : 'false'}" ${locked ? 'disabled' : ''}><span>${ctx.esc(opt)}</span><span>${picked === opt ? 'Seçildi ✓' : ''}</span></button>`).join('');
      return `<p style="color:var(--ink);font-size:21px;margin:4px 0 12px">${ctx.esc(st.prompt.q)}</p><div class="oda-votes">${btns}</div>`;
    },
    onAction(ctx, st, { act, val, sendAnswer }) {
      if (act !== 'pick') return;
      const opt = (st.prompt.options || [])[Number(val)];
      if (opt != null) sendAnswer(opt);
    },
    scoreRound(ctx, st, hr) {
      const correct = hr.secret.correct;
      const correctSubs = [];
      Object.entries(hr.submissions || {}).forEach(([uid, s]) => {
        if (s && s.value === correct) {
          correctSubs.push({ uid, receivedAt: s.receivedAt || Infinity });
        }
      });
      correctSubs.sort((a, b) => a.receivedAt - b.receivedAt);
      const fastestUid = correctSubs.length ? correctSubs[0].uid : '';
      const deltas = {};
      correctSubs.forEach(c => {
        deltas[c.uid] = c.uid === fastestUid ? 2 : 1;
      });
      return {
        deltas,
        reveal: {
          q: st.prompt.q,
          correct,
          correctNames: correctSubs.map(c => nameOf(st, c.uid)),
          fastestName: fastestUid ? nameOf(st, fastestUid) : '',
        },
      };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || {};
      return `<p>${ctx.esc(r.q || '')}</p><div class="oda-tm" style="font-size:clamp(32px,9vw,46px)">${ctx.esc(r.correct || '')}</div><p><b>Doğru bilenler (+1):</b> ${ctx.esc((r.correctNames || []).length ? r.correctNames.join(', ') : 'Kimse')}</p>${r.fastestName ? `<p style="margin-top:6px"><span class="oda-badge">En hızlı +1 bonus</span> <b>${ctx.esc(r.fastestName)}</b></p>` : ''}`;
    },
  });

  /* ===================== 5. KAÇ TAHMİN? (est) ===================== */
  window.okOnline.registerRoundGame('est', {
    minPlayers: 2,
    scored: true,
    createRound(ctx, { used }) {
      const p = pickUnused(ctx, ctx.content.EST || [], used);
      const [q, answer, note] = p.item;
      return {
        prompt: { q },
        secret: { answer, note: note || '' },
        used: p.used,
      };
    },
    renderAnswer(ctx, st, { myIn, draft }) {
      const submitted = myIn && myIn.value != null ? String(myIn.value) : '';
      const curVal = draft.num != null ? draft.num : submitted;
      return `<p style="color:var(--ink);font-size:21px;margin:8px 0 12px">${ctx.esc(st.prompt.q)}</p>
        <input class="oda-ans" id="odaEstIn" type="number" inputmode="decimal" placeholder="Tahminini yaz…" value="${ctx.esc(curVal)}" autocomplete="off">
        <div class="picks" style="margin-top:10px"><button type="button" data-q-act="submit-est" style="--c:#d9a33a">${submitted ? 'Tahmini güncelle' : 'Tahmini gönder'}</button></div>
        ${submitted ? `<p style="margin-top:6px">Gönderdiğin tahmin: <b>${ctx.esc(submitted)}</b></p>` : ''}`;
    },
    onInputChange(e, draft) {
      if (e.target && e.target.id === 'odaEstIn') draft.num = e.target.value;
    },
    onAction(ctx, st, { act, draft, sendAnswer }) {
      if (act !== 'submit-est') return;
      const inp = ctx.container && ctx.container.querySelector('#odaEstIn');
      const raw = (inp ? inp.value : draft.num || '').trim();
      const num = Number(raw);
      if (raw === '' || Number.isNaN(num)) {
        ctx.toast('Geçerli bir sayı yaz.');
        return;
      }
      draft.num = raw;
      sendAnswer(num);
    },
    scoreRound(ctx, st, hr) {
      const ans = hr.secret.answer;
      const guesses = [];
      Object.entries(hr.submissions || {}).forEach(([uid, s]) => {
        if (s && typeof s.value === 'number' && !Number.isNaN(s.value)) {
          guesses.push({ uid, name: nameOf(st, uid), val: s.value, diff: Math.abs(s.value - ans) });
        }
      });
      guesses.sort((a, b) => a.diff - b.diff);
      const deltas = {};
      if (guesses.length) {
        const bestDiff = guesses[0].diff;
        guesses.forEach(g => {
          if (g.diff === 0) deltas[g.uid] = 2;
          else if (bestDiff > 0 && g.diff === bestDiff) deltas[g.uid] = 1;
        });
      }
      return {
        deltas,
        reveal: {
          q: st.prompt.q,
          answer: ans,
          note: hr.secret.note || '',
          guesses: guesses.map(g => ({ name: g.name, val: g.val, pts: deltas[g.uid] || 0 })),
        },
      };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || {};
      const ansStr = typeof r.answer === 'number' ? r.answer.toLocaleString('tr-TR') : String(r.answer || '?');
      const rows = (r.guesses || []).map(g => `<li><span>${ctx.esc(g.name)}: ${ctx.esc(g.val.toLocaleString('tr-TR'))}</span><b>${g.pts ? `+${g.pts}` : '0'}</b></li>`).join('');
      return `<p>${ctx.esc(r.q || '')}</p><div class="oda-tm">${ctx.esc(ansStr)}</div>${r.note ? `<p style="margin-bottom:10px">${ctx.esc(r.note)}</p>` : ''}${rows ? `<ul class="oda-sb">${rows}</ul>` : '<p>Kimse tahmin göndermedi.</p>'}`;
    },
  });

  /* ===================== 6. KOMEDİ USTASI (comedy) ===================== */
  window.okOnline.registerRoundGame('comedy', {
    minPlayers: 2,
    scored: true,
    nextAfterAnswerLabel: 'Oylamaya geç',
    createRound(ctx, { used }) {
      const p = pickUnused(ctx, ctx.content.COMEDY || [], used);
      return { prompt: { q: p.item }, secret: { authors: {} }, used: p.used };
    },
    renderAnswer(ctx, st, { myIn, draft }) {
      const submitted = myIn && myIn.value ? String(myIn.value) : '';
      const curVal = draft.text != null ? draft.text : submitted;
      return `<p style="color:var(--ink);font-size:21px;margin:8px 0 12px">${ctx.esc(st.prompt.q)}</p>
        <input class="oda-ans" id="odaComIn" type="text" maxlength="120" placeholder="En komik cevabını yaz…" value="${ctx.esc(curVal)}" autocomplete="off">
        <div class="picks" style="margin-top:10px"><button type="button" data-q-act="submit-com" style="--c:#d9a33a">${submitted ? 'Cevabı güncelle' : 'Cevabı gönder'}</button></div>
        ${submitted ? `<p style="margin-top:6px">Gönderilen: <b>${ctx.esc(submitted)}</b></p>` : ''}`;
    },
    onInputChange(e, draft) {
      if (e.target && e.target.id === 'odaComIn') draft.text = e.target.value;
    },
    onAction(ctx, st, { act, val, draft, sendAnswer }) {
      if (act === 'submit-com') {
        const inp = ctx.container && ctx.container.querySelector('#odaComIn');
        const txt = (inp ? inp.value : draft.text || '').trim().slice(0, 120);
        if (!txt) {
          ctx.toast('Önce cevabını yaz.');
          return;
        }
        draft.text = txt;
        sendAnswer(txt);
      } else if (act === 'vote-com' && val) {
        if (ctx.secret && ctx.secret.ownAnswerId === val) {
          ctx.toast('Kendi cevabına oy veremezsin!');
          return;
        }
        ctx.sendInput({ roundId: st.roundId, step: 'vote', value: val });
      }
    },
    async afterAnswer(ctx, st, hr) {
      const entries = Object.entries(hr.submissions || {})
        .map(([uid, s]) => ({ uid, text: String((s && s.value) || '').trim() }))
        .filter(x => x.text);
      const shuffled = ctx.shuffle(entries);
      const anonList = [];
      const authors = {};
      const secrets = {};
      shuffled.forEach((entry, i) => {
        const aid = `a${i}`;
        anonList.push({ id: aid, text: entry.text });
        authors[aid] = entry.uid;
        secrets[entry.uid] = { ownAnswerId: aid };
      });
      hr.secret.authors = authors;
      hr.secret.anonList = anonList;
      await ctx.clearInputs();
      await ctx.setSecrets(secrets);
      await ctx.setState({
        ...st,
        step: 'vote',
        anonList,
        votedCount: 0,
      });
    },
    renderVote(ctx, st, { myIn }) {
      const ownId = ctx.secret && ctx.secret.ownAnswerId;
      const picked = myIn ? myIn.value : '';
      const list = st.anonList || [];
      if (!list.length) return '<p>Hiç cevap gönderilmedi.</p>';
      const btns = list.map(item => {
        const isOwn = ownId === item.id;
        const sel = picked === item.id;
        return `<button type="button" data-q-act="vote-com" data-q-val="${ctx.esc(item.id)}" aria-pressed="${sel ? 'true' : 'false'}" ${isOwn ? 'disabled' : ''}><span>${ctx.esc(item.text)}${isOwn ? ' <small>(Senin cevabın)</small>' : ''}</span><span>${sel ? 'Oy verildi ✓' : ''}</span></button>`;
      }).join('');
      return `<p style="color:var(--ink);font-size:20px;margin:4px 0 10px">${ctx.esc(st.prompt.q)}</p><p style="margin-bottom:10px">En komik cevabı seç (kendi cevabına oy veremezsin):</p><div class="oda-votes">${btns}</div>`;
    },
    scoreRound(ctx, st, hr, votes) {
      const authors = hr.secret.authors || {};
      const anonList = hr.secret.anonList || st.anonList || [];
      const counts = {};
      Object.entries(votes || {}).forEach(([voterUid, v]) => {
        const aid = v && v.value;
        if (!aid || !authors[aid]) return;
        // Enforce server/host-side: cannot vote for own answer
        if (authors[aid] === voterUid) return;
        counts[aid] = (counts[aid] || 0) + 1;
      });
      const ranked = anonList.map(item => ({
        id: item.id,
        text: item.text,
        uid: authors[item.id] || '',
        name: nameOf(st, authors[item.id]),
        votes: counts[item.id] || 0,
      })).sort((a, b) => b.votes - a.votes);
      const topVotes = ranked.length ? ranked[0].votes : 0;
      const deltas = {};
      if (topVotes > 0) {
        ranked.forEach(item => {
          if (item.votes === topVotes && item.uid) deltas[item.uid] = 1;
        });
      }
      return {
        deltas,
        reveal: {
          q: st.prompt.q,
          items: ranked.map(x => ({ text: x.text, name: x.name, votes: x.votes, won: topVotes > 0 && x.votes === topVotes })),
        },
      };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || {};
      const rows = (r.items || []).map(x => `<li><span>${ctx.esc(x.text)}<br><small style="color:var(--soft)">${ctx.esc(x.name)}${x.won ? ' · +1 puan' : ''}</small></span><b>${x.votes} oy</b></li>`).join('');
      return `<p style="margin-bottom:10px">${ctx.esc(r.q || '')}</p>${rows ? `<ul class="oda-sb">${rows}</ul>` : '<p>Cevap gönderilmedi.</p>'}`;
    },
  });

  /* ===================== 7. KELİME BÜYÜCÜSÜ (letter) ===================== */
  window.okOnline.registerRoundGame('letter', {
    minPlayers: 2,
    scored: true,
    timerSec: 60,
    nextAfterAnswerLabel: 'Cevapları kontrol et',
    createRound(ctx) {
      const letters = ctx.content.LETTERS || 'ABCDEFGHİKLMNOPRSTUVYZ';
      const L = letters[ctx.rnd(letters.length)];
      const cats = ctx.shuffle(ctx.content.CATS || []).slice(0, 5);
      return { prompt: { letter: L, cats }, secret: {} };
    },
    renderAnswer(ctx, st, { myIn, expired, draft }) {
      const saved = (myIn && Array.isArray(myIn.value)) ? myIn.value : null;
      const cats = st.prompt.cats || [];
      const fields = cats.map((cat, idx) => {
        const cur = draft[`c${idx}`] != null ? draft[`c${idx}`] : (saved ? saved[idx] || '' : '');
        return `<label style="display:grid;gap:4px;margin-bottom:8px;position:relative"><span>${ctx.esc(cat)}</span><input class="oda-ans" data-q-lock data-lcat="${idx}" type="text" maxlength="40" placeholder="${ctx.esc(st.prompt.letter)} ile başlayan…" value="${ctx.esc(cur)}" ${expired ? 'disabled' : ''} autocomplete="off"></label>`;
      }).join('');
      return `<div style="display:flex;align-items:center;gap:14px;margin:4px 0 12px;position:relative"><div class="oda-tm" style="margin:0;font-size:64px">${ctx.esc(st.prompt.letter)}</div><p style="margin:0">Bu harfle başlayan 5 kelime yaz ve süre dolmadan gönder!</p></div>${fields}<div class="picks" style="margin-top:8px"><button type="button" data-q-lock data-q-act="submit-letter" style="--c:#d9a33a" ${expired ? 'disabled' : ''}>${saved ? 'Cevapları güncelle ✓' : 'Cevapları gönder'}</button></div>`;
    },
    onInputChange(e, draft) {
      const idx = e.target && e.target.dataset && e.target.dataset.lcat;
      if (idx != null) draft[`c${idx}`] = e.target.value;
    },
    onAction(ctx, st, { act, val, draft, sendAnswer }) {
      if (act === 'submit-letter') {
        const cats = st.prompt.cats || [];
        const words = cats.map((_, idx) => {
          const inp = ctx.container && ctx.container.querySelector(`[data-lcat="${idx}"]`);
          const v = (inp ? inp.value : draft[`c${idx}`] || '').trim().slice(0, 40);
          draft[`c${idx}`] = v;
          return v;
        });
        sendAnswer(words);
      } else if (act === 'toggle-veto' && val) {
        const prev = (ctx.myInput && ctx.myInput.roundId === st.roundId && ctx.myInput.step === 'veto' && ctx.myInput.value)
          ? { ...ctx.myInput.value }
          : {};
        if (prev[val]) delete prev[val];
        else prev[val] = true;
        ctx.sendInput({ roundId: st.roundId, step: 'veto', value: prev });
      }
    },
    async afterAnswer(ctx, st, hr) {
      const L = st.prompt.letter;
      const cats = st.prompt.cats || [];
      const table = {};
      (st.order || []).forEach(uid => {
        const sub = hr.submissions[uid];
        const rawArr = sub && Array.isArray(sub.value) ? sub.value : [];
        table[uid] = cats.map((_, idx) => {
          const word = String(rawArr[idx] || '').trim().slice(0, 40);
          const validLetter = Boolean(word) && trUpper(word).startsWith(L);
          return { word, validLetter };
        });
      });
      hr.secret.table = table;
      await ctx.clearInputs();
      await ctx.setState({
        ...st,
        step: 'veto',
        table,
        vetoCounts: {},
      });
    },
    renderVeto(ctx, st, { myIn }) {
      const cats = st.prompt.cats || [];
      const table = st.table || {};
      const vetoCounts = st.vetoCounts || {};
      const myVetoes = (myIn && myIn.value) || {};
      const maj = Math.floor((st.order || []).length / 2) + 1;
      const blocks = cats.map((cat, cIdx) => {
        const rows = (st.order || []).map(uid => {
          const cell = (table[uid] && table[uid][cIdx]) || { word: '', validLetter: false };
          const key = `${uid}:${cIdx}`;
          const vc = vetoCounts[key] || 0;
          const isVetoed = vc >= maj;
          const iVetoed = Boolean(myVetoes[key]);
          if (!cell.word || !cell.validLetter) {
            return `<li class="oda-dead"><span class="oda-nm">${ctx.esc(nameOf(st, uid))}: ${ctx.esc(cell.word || '(Boş)')}</span><span>0</span></li>`;
          }
          return `<li class="${isVetoed ? 'oda-dead' : ''}"><span class="oda-nm">${ctx.esc(nameOf(st, uid))}: <b>${ctx.esc(cell.word)}</b></span><button type="button" data-q-act="toggle-veto" data-q-val="${ctx.esc(key)}" style="min-height:34px;padding:2px 10px;border:1.5px solid var(--ink);border-radius:8px;background:${iVetoed ? 'var(--red);color:var(--paper)' : 'var(--paper)'};font-size:15px">Veto (${vc}/${maj})</button></li>`;
        }).join('');
        return `<div style="margin-top:10px;position:relative"><b>${ctx.esc(cat)}</b><ul class="oda-list" style="margin-top:4px">${rows}</ul></div>`;
      }).join('');
      return `<p>Harf: <b>${ctx.esc(st.prompt.letter)}</b> · Çoğunluk (${maj} oy) veto ederse cevap 0 puan sayılır.</p>${blocks}`;
    },
    scoreRound(ctx, st, hr, vetoes) {
      const cats = st.prompt.cats || [];
      const table = hr.secret.table || st.table || {};
      const order = st.order || [];
      const maj = Math.floor(order.length / 2) + 1;
      const vetoCounts = {};
      Object.values(vetoes || {}).forEach(map => {
        Object.entries(map || {}).forEach(([k, on]) => {
          if (on) vetoCounts[k] = (vetoCounts[k] || 0) + 1;
        });
      });

      const deltas = Object.fromEntries(order.map(u => [u, 0]));
      const catBreakdown = cats.map((cat, cIdx) => {
        const freq = {};
        const entries = order.map(uid => {
          const cell = (table[uid] && table[uid][cIdx]) || { word: '', validLetter: false };
          const key = `${uid}:${cIdx}`;
          const vetoed = (vetoCounts[key] || 0) >= maj;
          const norm = cell.validLetter && !vetoed ? trLower(cell.word) : '';
          if (norm) freq[norm] = (freq[norm] || 0) + 1;
          return { uid, name: nameOf(st, uid), word: cell.word, validLetter: cell.validLetter, vetoed, norm };
        });
        const scored = entries.map(e => {
          let pts = 0;
          if (e.norm) pts = freq[e.norm] === 1 ? 10 : 5;
          deltas[e.uid] += pts;
          return { name: e.name, word: e.word || '—', pts, vetoed: e.vetoed };
        });
        return { cat, scored };
      });

      const roundSummary = order.map(uid => ({ name: nameOf(st, uid), pts: deltas[uid] || 0 })).sort((a, b) => b.pts - a.pts);
      return {
        deltas,
        reveal: { letter: st.prompt.letter, roundSummary, catBreakdown },
      };
    },
    renderReveal(ctx, st) {
      const r = st.reveal || {};
      const sumRows = (r.roundSummary || []).map(x => `<li><span>${ctx.esc(x.name)}</span><b>+${x.pts}</b></li>`).join('');
      const catsHtml = (r.catBreakdown || []).map(cb => {
        const items = cb.scored.map(s => `${ctx.esc(s.name)}: ${ctx.esc(s.word)}${s.vetoed ? ' (veto)' : ''} (${s.pts})`).join(' · ');
        return `<p style="font-size:16px;margin-top:6px"><b>${ctx.esc(cb.cat)}:</b> ${items}</p>`;
      }).join('');
      return `<p style="margin-bottom:8px">Harf: <b>${ctx.esc(r.letter || '')}</b> · Tur puanları (tek: 10, ortak: 5):</p><ul class="oda-sb">${sumRows}</ul>${catsHtml}`;
    },
  });
})();
