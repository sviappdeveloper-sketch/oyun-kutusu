/* Oyun Kutusu — Online Kızma Birader (2–4 phones) */
(() => {
  if (!window.okOnline || typeof window.okOnline.registerGame !== 'function') return;

  const AUTO_PLAY_MS = 30 * 1000;
  let passTimer = null;
  let autoStepTimer = null;
  let offlineSince = {}; // uid -> ms timestamp
  let lastAnimatedSeq = -1;
  let hostLock = false;

  function clearHostTimers() {
    if (passTimer) { clearTimeout(passTimer); passTimer = null; }
    if (autoStepTimer) { clearTimeout(autoStepTimer); autoStepTimer = null; }
  }

  function makeRoundId() {
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function getRules() {
    return window.okLudoRules || null;
  }

  async function hostPerformRoll(ctx, st, notePrefix) {
    const R = getRules();
    if (!R || hostLock || !ctx.isHost) return;
    const dieVal = 1 + ctx.rnd(6);
    const res = R.applyRoll(st, dieVal);
    if (!res) return;
    hostLock = true;
    clearHostTimers();
    try {
      const nextSeq = (st.seq || 0) + 1;
      const nextMsg = notePrefix ? `${notePrefix}${res.nextState.msg}` : res.nextState.msg;
      const next = {
        ...st,
        ...res.nextState,
        msg: nextMsg,
        seq: nextSeq,
        lastAction: 'roll',
        lastMove: null,
        turnAt: Date.now(),
      };
      await ctx.setState(next);

      if (res.needPass) {
        const expectedRound = st.roundId;
        passTimer = setTimeout(async () => {
          passTimer = null;
          if (!ctx.isHost) return;
          const adv = R.advanceTurn(next);
          if (!adv) return;
          try {
            await ctx.setState({
              ...next,
              ...adv,
              roundId: expectedRound,
              seq: nextSeq + 1,
              lastAction: 'pass',
              lastMove: null,
              turnAt: Date.now(),
            });
          } catch (e) {}
        }, 1100);
      }
      return { next, movableTokens: res.movableTokens, needPass: res.needPass };
    } finally {
      hostLock = false;
    }
  }

  async function hostPerformMove(ctx, st, tokenIdx, notePrefix) {
    const R = getRules();
    if (!R || hostLock || !ctx.isHost) return;
    const res = R.applyMove(st, tokenIdx);
    if (!res) return; // Illegal move rejected by shared rules
    hostLock = true;
    clearHostTimers();
    try {
      const nextSeq = (st.seq || 0) + 1;
      const nextMsg = notePrefix ? `${notePrefix}${res.nextState.msg}` : res.nextState.msg;
      const next = {
        ...st,
        ...res.nextState,
        msg: nextMsg,
        seq: nextSeq,
        lastAction: 'move',
        lastMove: { si: st.turn, t: tokenIdx, captured: res.captured },
        turnAt: Date.now(),
      };
      await ctx.setState(next);
      return { next, captured: res.captured, won: res.won };
    } finally {
      hostLock = false;
    }
  }

  window.okOnline.registerGame('ludo', {
    minPlayers: 2,
    maxPlayers: 4,
    async start(ctx) {
      const R = getRules();
      if (!R) throw new Error('Ludo rules missing');
      clearHostTimers();
      offlineSince = {};
      lastAnimatedSeq = -1;
      const ps = ctx.players.slice(0, 4);
      const seatUids = ps.map(p => p.uid);
      const base = R.createState(ps.map(p => p.name || 'Oyuncu'));
      await ctx.setState({
        type: 'ludo',
        roundId: makeRoundId(),
        ...base,
        seatUids,
        seq: 0,
        lastAction: 'start',
        lastMove: null,
        turnAt: Date.now(),
      });
    },
    onHostInput(ctx, uid, inp) {
      const st = ctx.state;
      if (!st || st.type !== 'ludo' || st.over || !inp) return;
      if (inp.roundId !== st.roundId) return;
      // Strict validation: only the active turn player can act on the current seq
      const activeUid = st.seatUids && st.seatUids[st.turn];
      if (!activeUid || uid !== activeUid) return;
      if (inp.seq !== st.seq) return;

      if (inp.action === 'roll') {
        hostPerformRoll(ctx, st).catch(() => {});
      } else if (inp.action === 'move') {
        hostPerformMove(ctx, st, Number(inp.token)).catch(() => {});
      }
    },
    onHostTick(ctx) {
      const st = ctx.state;
      const R = getRules();
      if (!R || !st || st.type !== 'ludo' || st.over || hostLock) return;
      const activeUid = st.seatUids && st.seatUids[st.turn];
      if (!activeUid) return;

      // Clear timers for non-active players
      Object.keys(offlineSince).forEach(u => {
        if (u !== activeUid) delete offlineSince[u];
      });

      const pEntry = ctx.playerMap && ctx.playerMap[activeUid];
      const online = !!(pEntry && pEntry.online !== false);
      if (online) {
        delete offlineSince[activeUid];
        return;
      }

      if (!offlineSince[activeUid]) {
        offlineSince[activeUid] = Date.now();
        return;
      }

      if (Date.now() - offlineSince[activeUid] < AUTO_PLAY_MS) return;
      // Active player has been offline for >= 30s -> auto-play first legal move
      delete offlineSince[activeUid];

      if (!st.rolled) {
        hostPerformRoll(ctx, st, '(Otomatik) ').then(res => {
          if (!res || res.needPass || !res.movableTokens || !res.movableTokens.length) return;
          autoStepTimer = setTimeout(() => {
            autoStepTimer = null;
            hostPerformMove(ctx, res.next, res.movableTokens[0], '(Otomatik) ').catch(() => {});
          }, 500);
        }).catch(() => {});
      } else {
        const mv = R.movable(st);
        if (mv.length) {
          hostPerformMove(ctx, st, mv[0], '(Otomatik) ').catch(() => {});
        } else {
          const adv = R.advanceTurn(st);
          if (adv) {
            ctx.setState({
              ...st,
              ...adv,
              seq: (st.seq || 0) + 1,
              lastAction: 'pass',
              lastMove: null,
              turnAt: Date.now(),
            }).catch(() => {});
          }
        }
      }
    },
    render(ctx) {
      const R = getRules();
      const st = ctx.state;
      if (!R || !st || st.type !== 'ludo') {
        ctx.container.innerHTML = '<div class="box paper"><h3>Hazırlanıyor…</h3></div>';
        return;
      }

      const activeUid = st.seatUids && st.seatUids[st.turn];
      const isMyTurn = !st.over && activeUid === ctx.myUid;
      const mySeatIdx = (st.seatUids || []).indexOf(ctx.myUid);
      const activeCol = R.COL[st.seats[st.turn]][1];
      const shouldAnimate = st.seq !== lastAnimatedSeq;
      if (shouldAnimate) {
        lastAnimatedSeq = st.seq;
        if (st.lastMove && st.lastMove.captured) {
          try { navigator.vibrate && navigator.vibrate([40, 30, 80]); } catch (e) {}
        }
      }

      const boardSvg = R.renderBoardSvg(st, {
        interactive: isMyTurn,
        attrName: 'data-l-act',
        highlightToken: shouldAnimate ? st.lastMove : null,
      });

      const legend = (st.seats || []).map((seatColIdx, si) => {
        const uid = st.seatUids[si];
        const col = R.COL[seatColIdx];
        const pObj = ctx.playerMap && ctx.playerMap[uid];
        const isOff = pObj && pObj.online === false;
        const activeMark = !st.over && si === st.turn ? ' style="outline:2px solid var(--ink)"' : '';
        return `<span class="oda-badge"${activeMark}><span class="oda-col" style="display:inline-block;vertical-align:middle;margin-right:4px;background:${col[1]}"></span>${ctx.esc(st.names[si])}${si === mySeatIdx ? ' (sen)' : ''}${isOff ? ' · çevrimdışı' : ''}</span>`;
      }).join(' ');

      const myColorNote = mySeatIdx >= 0
        ? `Senin rengin: <b style="color:${R.COL[st.seats[mySeatIdx]][1]}">${R.COL[st.seats[mySeatIdx]][0]}</b>`
        : 'İzliyorsun';

      const turnHint = st.over
        ? ''
        : (isMyTurn
          ? (st.rolled ? 'Oynatmak istediğin piyona dokun!' : 'Senin sıran — zara dokun!')
          : `${ctx.esc(st.names[st.turn])} oynuyor…`);

      const endBtns = st.over
        ? (ctx.isHost
          ? '<div class="picks" style="margin-top:12px;justify-content:center"><button type="button" data-l-act="again" style="--c:#d9a33a">Yeni oyun</button><button type="button" data-l-act="lobby">Lobiye dön</button></div>'
          : '<p class="oda-wait" style="text-align:center">Ev sahibi bekleniyor</p>')
        : (ctx.isHost
          ? '<div class="picks" style="margin-top:10px;justify-content:center"><button type="button" data-l-act="lobby">Lobiye dön</button></div>'
          : '');

      ctx.container.innerHTML = `<div class="box paper">
        <div class="ludo" style="--pc:${activeCol}">
          <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;position:relative">${legend}</div>
          <div class="lmsg">${ctx.esc(st.msg || '')}</div>
          <div class="lbd">${boardSvg}</div>
          <div class="lbar">
            <span style="font-size:19px">${myColorNote}<br><small style="color:var(--soft)">${turnHint}</small></span>
            <button class="dice ${shouldAnimate && st.lastAction === 'roll' ? 'roll' : ''}" type="button" data-l-act="roll" ${!isMyTurn || st.rolled || st.over ? 'disabled' : ''} aria-label="Zar at">${st.die || '🎲'}</button>
          </div>
          ${endBtns}
        </div>
      </div>`;

      ctx.container.onclick = e => {
        const el = e.target.closest('[data-l-act]');
        if (!el) return;
        const act = el.dataset.lAct;
        if (act === 'lobby' && ctx.isHost) {
          clearHostTimers();
          ctx.returnToLobby();
          return;
        }
        if (act === 'again' && ctx.isHost) {
          clearHostTimers();
          ctx.startRound();
          return;
        }
        if (!isMyTurn || st.over) return;
        if (act === 'roll' && !st.rolled) {
          ctx.sendInput({ roundId: st.roundId, seq: st.seq, action: 'roll' });
        } else if (act && act.startsWith('t') && st.rolled) {
          const token = Number(act.slice(1));
          if (Number.isInteger(token) && token >= 0 && token <= 3 && R.canMove(st.P, st.turn, token, st.die)) {
            ctx.sendInput({ roundId: st.roundId, seq: st.seq, action: 'move', token });
          }
        }
      };
    },
  });
})();
