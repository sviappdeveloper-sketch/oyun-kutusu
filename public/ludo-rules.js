/* Oyun Kutusu — Shared Pure Kızma Birader (Ludo) Rules & Board Renderer */
(() => {
  const COL = [['Kırmızı', '#b5473b'], ['Mavi', '#3f6e8c'], ['Sarı', '#d9a33a'], ['Mor', '#6b3d6e']];
  const TR = [
    [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [4, 3], [4, 2], [4, 1], [4, 0], [5, 0],
    [6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 4], [8, 4], [9, 4], [10, 4], [10, 5],
    [10, 6], [9, 6], [8, 6], [7, 6], [6, 6], [6, 7], [6, 8], [6, 9], [6, 10], [5, 10],
    [4, 10], [4, 9], [4, 8], [4, 7], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 5],
  ];
  const HM = [
    [[1, 5], [2, 5], [3, 5], [4, 5]],
    [[5, 1], [5, 2], [5, 3], [5, 4]],
    [[9, 5], [8, 5], [7, 5], [6, 5]],
    [[5, 9], [5, 8], [5, 7], [5, 6]],
  ];
  const YD = [
    [[0, 0], [1, 0], [0, 1], [1, 1]],
    [[9, 0], [10, 0], [9, 1], [10, 1]],
    [[9, 9], [10, 9], [9, 10], [10, 10]],
    [[0, 9], [1, 9], [0, 10], [1, 10]],
  ];

  const seatsFor = n => (n === 2 ? [0, 2] : [0, 1, 2, 3].slice(0, Math.max(2, Math.min(4, n))));
  const abs = (seats, si, p) => (seats[si] * 10 + p) % 40;
  const cellOf = (seats, P, si, t) => {
    const p = P[si][t];
    if (p < 0) return YD[seats[si]][t];
    if (p >= 40) return HM[seats[si]][p - 40];
    return TR[abs(seats, si, p)];
  };
  const occ = (P, si, p) => P[si].some(q => q === p);

  function canMove(P, si, t, d) {
    if (!P || !P[si] || t < 0 || t > 3 || !d) return false;
    const p = P[si][t];
    if (p < 0) return d === 6 && !occ(P, si, 0);
    const np = p + d;
    if (np > 43) return false;
    if (np >= 40) {
      for (let q = p + 1; q <= np; q++) {
        if (q >= 40 && occ(P, si, q)) return false;
      }
      return true;
    }
    return !occ(P, si, np);
  }

  function movable(state) {
    if (!state || state.over || !state.rolled) return [];
    return [0, 1, 2, 3].filter(t => canMove(state.P, state.turn, t, state.die));
  }

  function allYard(P, si) {
    return P[si].every(p => p < 0 || (p >= 40 && P[si].filter(q => q > p).length === 43 - p));
  }

  function cloneP(P) {
    return P.map(row => row.slice());
  }

  function createState(namesList) {
    const n = Math.max(2, Math.min(4, namesList.length));
    const seats = seatsFor(n);
    const names = seats.map((s, idx) => namesList[idx] || COL[s][0]);
    return {
      seats,
      names,
      P: seats.map(() => [-1, -1, -1, -1]),
      turn: 0,
      die: 0,
      rolled: false,
      tries: 0,
      over: false,
      winner: -1,
      msg: `${names[0]} başlıyor, zarı at`,
    };
  }

  function advanceTurn(state) {
    if (!state || state.over) return null;
    const nextTurn = (state.turn + 1) % state.seats.length;
    return {
      ...state,
      P: cloneP(state.P),
      rolled: false,
      tries: 0,
      turn: nextTurn,
      die: 0,
      msg: `${state.names[nextTurn]} zar atsın`,
    };
  }

  function applyRoll(state, dieVal) {
    if (!state || state.rolled || state.over) return null;
    if (!Number.isInteger(dieVal) || dieVal < 1 || dieVal > 6) return null;
    const tries = (state.tries || 0) + 1;
    const probe = { ...state, die: dieVal, rolled: true, tries };
    const mv = movable(probe);
    if (!mv.length) {
      if (allYard(state.P, state.turn) && dieVal !== 6 && tries < 3) {
        return {
          nextState: {
            ...state,
            P: cloneP(state.P),
            die: dieVal,
            rolled: false,
            tries,
            msg: `${dieVal} geldi. Çıkmak için 6 lazım, tekrar at (${tries}/3)`,
          },
          needPass: false,
          movableTokens: [],
        };
      }
      return {
        nextState: {
          ...state,
          P: cloneP(state.P),
          die: dieVal,
          rolled: true,
          tries,
          msg: `${dieVal} geldi, oynanacak piyon yok`,
        },
        needPass: true,
        movableTokens: [],
      };
    }
    return {
      nextState: {
        ...state,
        P: cloneP(state.P),
        die: dieVal,
        rolled: true,
        tries,
        msg: `${dieVal} geldi! Oynatmak istediğin piyona dokun`,
      },
      needPass: false,
      movableTokens: mv,
    };
  }

  function applyMove(state, tokenIdx) {
    if (!state || !state.rolled || state.over) return null;
    if (!Number.isInteger(tokenIdx) || tokenIdx < 0 || tokenIdx > 3) return null;
    if (!canMove(state.P, state.turn, tokenIdx, state.die)) return null;

    const P = cloneP(state.P);
    const turn = state.turn;
    const die = state.die;
    const seats = state.seats;
    const nm = state.names;
    const p = P[turn][tokenIdx];
    const np = p < 0 ? 0 : p + die;
    P[turn][tokenIdx] = np;

    let capMsg = '';
    let captured = false;
    if (np < 40) {
      const a = abs(seats, turn, np);
      seats.forEach((s, si) => {
        if (si === turn) return;
        P[si].forEach((q, u) => {
          if (q >= 0 && q < 40 && abs(seats, si, q) === a) {
            P[si][u] = -1;
            capMsg = `${nm[turn]}, ${nm[si]} piyonunu yedi! Kızma birader!`;
            captured = true;
          }
        });
      });
    }

    if (P[turn].every(q => q >= 40)) {
      return {
        nextState: {
          ...state,
          P,
          over: true,
          winner: turn,
          rolled: false,
          msg: `🏆 ${nm[turn]} kazandı!`,
        },
        captured,
        won: true,
      };
    }

    if (die === 6) {
      return {
        nextState: {
          ...state,
          P,
          rolled: false,
          tries: 0,
          msg: (capMsg ? `${capMsg} ` : '') + `6 geldi, ${nm[turn]} tekrar atar`,
        },
        captured,
        won: false,
      };
    }

    const nextTurn = (turn + 1) % seats.length;
    return {
      nextState: {
        ...state,
        P,
        rolled: false,
        tries: 0,
        turn: nextTurn,
        die: 0,
        msg: (capMsg ? `${capMsg} · ` : '') + `Sıra ${nm[nextTurn]}'da`,
      },
      captured,
      won: false,
    };
  }

  function renderBoardSvg(state, opts = {}) {
    const seats = state.seats;
    const P = state.P;
    const turn = state.turn;
    const over = state.over;
    const interactive = opts.interactive !== false;
    const attrName = opts.attrName || 'data-k';
    const mv = interactive && state.rolled && !over ? movable(state) : [];
    const cx = v => v * 36 + 18 + 2;

    const cells =
      TR.map(([x, y], i) => {
        const st = [0, 10, 20, 30].indexOf(i);
        const fill = st >= 0 && seats.includes(st) ? COL[st][1] : '#fbf3df';
        return `<rect x="${x * 36 + 4}" y="${y * 36 + 4}" width="32" height="32" rx="7" fill="${fill}" fill-opacity="${st >= 0 ? 0.55 : 1}" stroke="#2b2420" stroke-width="1.5"/>`;
      }).join('') +
      HM.map((h, s) =>
        h.map(([x, y]) => `<rect x="${x * 36 + 4}" y="${y * 36 + 4}" width="32" height="32" rx="7" fill="${COL[s][1]}" fill-opacity="${seats.includes(s) ? 0.35 : 0.08}" stroke="#2b2420" stroke-width="1.2"/>`).join('')
      ).join('') +
      YD.map((h, s) =>
        h.map(([x, y]) => `<circle cx="${cx(x)}" cy="${cx(y)}" r="14" fill="${COL[s][1]}" fill-opacity="${seats.includes(s) ? 0.22 : 0.06}" stroke="#2b2420" stroke-width="1.2" stroke-dasharray="3 3"/>`).join('')
      ).join('') +
      '<rect x="184" y="184" width="32" height="32" rx="8" fill="#2b2420" fill-opacity=".85"/>';

    const stackN = {};
    const toks = [];
    seats.forEach((s, si) => {
      P[si].forEach((p, t) => {
        const [x, y] = cellOf(seats, P, si, t);
        const key = `${x},${y}`;
        const k = (stackN[key] = (stackN[key] || 0) + 1);
        const off = (k - 1) * 5;
        const can = interactive && si === turn && mv.includes(t) && !over;
        const moved = opts.highlightToken && opts.highlightToken.si === si && opts.highlightToken.t === t;
        toks.push(
          `<g class="tk ${can ? 'can' : ''} ${moved ? 'moved' : ''}" ${attrName}="${can ? 't' + t : 'x'}"><circle class="o" cx="${cx(x) + off}" cy="${cx(y) - off}" r="12" fill="${COL[s][1]}" stroke="#2b2420" stroke-width="2"/><circle cx="${cx(x) + off - 3}" cy="${cx(y) - off - 4}" r="4" fill="#fff" opacity=".55"/></g>`
        );
      });
    });

    return `<svg viewBox="0 0 400 400">${cells}${toks.join('')}</svg>`;
  }

  window.okLudoRules = {
    COL,
    TR,
    HM,
    YD,
    seatsFor,
    abs,
    cellOf,
    occ,
    canMove,
    movable,
    allYard,
    createState,
    advanceTurn,
    applyRoll,
    applyMove,
    renderBoardSvg,
  };
})();
