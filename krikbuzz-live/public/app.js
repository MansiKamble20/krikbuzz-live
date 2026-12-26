(() => {
  'use strict';
  const MATCH = 'demo';
  const $ = (id) => document.getElementById(id);
  const state = {
    token: localStorage.getItem('kb_token'),
    user: null,
    mode: 'login',
    lastSeq: 0,
    seenSeq: new Set(),
    seenChat: new Set(),
    retry: 0,
    lastOver: null,
    openPrediction: null,
  };

  function alertMsg(msg) {
    const a = $('alerts');
    a.textContent = msg;
    a.hidden = false;
    clearTimeout(alertMsg.timer);
    alertMsg.timer = setTimeout(() => { a.hidden = true; }, 5000);
  }

  function setConn(text, live) {
    const p = $('conn');
    p.textContent = text;
    p.classList.toggle('live', !!live);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (state.token) headers.authorization = `Bearer ${state.token}`;
    let res;
    try {
      res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch {
      throw new Error('Network error. Check your connection.');
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && state.token) {
      state.token = null;
      state.user = null;
      localStorage.removeItem('kb_token');
      renderUser();
    }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---- session ----
  function renderUser() {
    const u = state.user;
    $('auth').hidden = !!u;
    $('userbar').hidden = !u;
    $('admin').hidden = !(u && u.role === 'admin');
    $('who').textContent = u ? `${u.name}${u.role === 'admin' ? ' · admin' : ''}` : '';
  }

  function setSession(token, user) {
    state.token = token;
    state.user = user;
    if (token) localStorage.setItem('kb_token', token);
    else localStorage.removeItem('kb_token');
    renderUser();
    loadPredictions();
    loadLeaderboard();
  }

  $('auth-toggle').addEventListener('click', () => {
    state.mode = state.mode === 'login' ? 'signup' : 'login';
    const signup = state.mode === 'signup';
    $('name-row').hidden = !signup;
    $('name').required = signup;
    $('auth-submit').textContent = signup ? 'Create account' : 'Log in';
    $('auth-toggle').textContent = signup ? 'I already have an account' : 'Create an account instead';
    $('auth-h').textContent = signup ? 'Create your fan account' : 'Log in to predict and chat';
  });

  $('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('email').value.trim();
    const password = $('password').value;
    const name = $('name').value.trim();
    const signup = state.mode === 'signup';
    try {
      const data = await api(signup ? '/api/auth/signup' : '/api/auth/login', {
        method: 'POST',
        body: signup ? { email, password, name } : { email, password },
      });
      $('password').value = '';
      setSession(data.token, data.user);
    } catch (err) {
      alertMsg(err.message);
    }
  });

  $('logout').addEventListener('click', () => setSession(null, null));

  // ---- scoreboard ----
  const cell = (text, num) => {
    const td = document.createElement('td');
    td.textContent = text;
    if (num) td.className = 'num';
    return td;
  };

  function fillRows(tbody, rows, cols) {
    tbody.replaceChildren(...rows.map((r) => {
      const [a, b] = cols(r);
      const tr = document.createElement('tr');
      tr.append(cell(a), cell(b, true));
      return tr;
    }));
  }

  function renderBoard(b) {
    $('innings-label').textContent = `Innings ${b.innings} · ${b.complete ? 'complete' : 'live'}`;
    $('runs').textContent = `${b.runs}/${b.wickets}`;
    $('overs').textContent = `${b.overs} overs`;
    $('rr').textContent = b.runRate.toFixed(2);
    $('thisover').textContent = String(b.thisOverRuns);
    fillRows($('bat'), b.batters, (x) => [x.name + (x.out ? '' : ' *'), `${x.runs} (${x.balls})`]);
    fillRows($('bowl'), b.bowlers, (x) => [x.name, `${x.overs}-${x.runs}-${x.wickets}`]);
    if (state.lastOver !== b.currentOver) {
      state.lastOver = b.currentOver;
      loadPredictions();
    }
  }

  async function loadBoard() {
    try {
      const { scoreboard } = await api(`/api/matches/${MATCH}/scoreboard`);
      if (scoreboard) renderBoard(scoreboard);
      else $('innings-label').textContent = 'No balls yet. The innings starts shortly.';
    } catch (err) {
      alertMsg(err.message);
    }
  }

  function showInningsEnd(m) {
    const box = $('highlights');
    const h = document.createElement('h3');
    h.textContent = `Innings ${m.innings} summary: ${m.runs}/${m.wickets} in ${m.overs} overs`;
    const ul = document.createElement('ul');
    for (const line of m.highlights) {
      const li = document.createElement('li');
      li.textContent = line;
      ul.append(li);
    }
    box.replaceChildren(h, ul);
    box.hidden = false;
  }

  // ---- ball feed ----
  const resultText = (m) => {
    if (m.wicket) return 'W';
    if (m.extraType === 'wide') return 'Wd';
    if (m.extraType === 'noball') return 'Nb';
    return String(m.runs);
  };

  function addBall(m) {
    if (state.seenSeq.has(m.seq)) return;
    state.seenSeq.add(m.seq);
    state.lastSeq = Math.max(state.lastSeq, m.seq);

    const li = document.createElement('li');
    li.dataset.seq = String(m.seq);
    li.className = m.wicket ? 'wkt' : m.runs === 6 ? 'six' : m.runs === 4 ? 'four' : '';
    const label = document.createElement('span');
    label.textContent = `${m.over}.${m.ballInOver}`;
    const res = document.createElement('strong');
    res.className = 'res';
    res.textContent = resultText(m);
    const text = document.createElement('span');
    text.className = 'commentary';
    text.textContent = m.commentary || '';
    li.append(label, res, text);

    const feed = $('feed');
    feed.prepend(li);
    while (feed.children.length > 60) feed.lastElementChild.remove();
  }

  function setCommentary(seq, text) {
    const node = $('feed').querySelector(`li[data-seq="${Number(seq)}"] .commentary`);
    if (node) node.textContent = text;
  }

  // ---- predictions ----
  async function loadPredictions() {
    const status = $('pred-status');
    const form = $('pred-form');
    if (!state.user) {
      status.textContent = 'Log in to predict the next over.';
      form.hidden = true;
      return;
    }
    form.hidden = false;
    try {
      const { open, mine } = await api(`/api/matches/${MATCH}/predictions/open`);
      state.openPrediction = open;
      status.textContent = mine
        ? `Your pick for over ${open.over}: ${mine.bucket} runs. Locked in.`
        : `Predicting over ${open.over} of innings ${open.innings}. Locks when the over starts.`;
      for (const r of form.querySelectorAll('input[name=bucket]')) r.disabled = !!mine;
      $('pred-submit').disabled = !!mine;
    } catch (err) {
      status.textContent = err.message;
    }
  }

  $('pred-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = document.querySelector('input[name=bucket]:checked');
    if (!picked) return alertMsg('Pick a run range first.');
    const open = state.openPrediction;
    if (!open) return alertMsg('Prediction window is still loading.');
    try {
      await api(`/api/matches/${MATCH}/predictions`, {
        method: 'POST',
        body: { innings: open.innings, over: open.over, bucket: picked.value },
      });
    } catch (err) {
      alertMsg(err.message);
    }
    loadPredictions();
  });

  // ---- leaderboard ----
  async function loadLeaderboard() {
    const ol = $('lb');
    try {
      const { leaderboard } = await api(`/api/matches/${MATCH}/leaderboard`);
      ol.replaceChildren();
      if (!leaderboard.length) {
        const li = document.createElement('li');
        li.textContent = 'No scored predictions yet. Scores appear after each over.';
        ol.append(li);
        return;
      }
      for (const row of leaderboard) {
        const li = document.createElement('li');
        li.textContent = `${row.name}: ${row.points} pts (${row.exact} exact)`;
        ol.append(li);
      }
    } catch (err) {
      alertMsg(err.message);
    }
  }

  // ---- chat ----
  function addChat(m) {
    if (state.seenChat.has(m.id)) return;
    state.seenChat.add(m.id);
    const li = document.createElement('li');
    const who = document.createElement('strong');
    who.textContent = `${m.name}: `;
    li.append(who, document.createTextNode(m.text));
    const list = $('chat');
    list.append(li);
    list.scrollTop = list.scrollHeight;
  }

  async function loadChat() {
    try {
      const { messages } = await api(`/api/matches/${MATCH}/chat?limit=50`);
      $('chat').replaceChildren();
      if (!messages.length) {
        const li = document.createElement('li');
        li.textContent = 'No messages yet. Say hello.';
        $('chat').append(li);
      }
      messages.forEach(addChat);
    } catch (err) {
      alertMsg(err.message);
    }
  }

  $('chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('chat-text');
    const text = input.value.trim();
    $('chat-err').textContent = '';
    if (!text) return;
    if (!state.token) {
      $('chat-err').textContent = 'Log in to chat.';
      return;
    }
    try {
      const { message } = await api(`/api/matches/${MATCH}/chat`, { method: 'POST', body: { text } });
      input.value = '';
      addChat(message);
    } catch (err) {
      $('chat-err').textContent = err.status === 429 ? 'Easy there: 5 messages per 10 seconds.' : err.message;
    }
  });

  // ---- ask the match ----
  $('ask-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const question = $('question').value.trim();
    if (!question) return;
    $('answer').textContent = 'Thinking…';
    try {
      const { answer } = await api(`/api/matches/${MATCH}/ask`, { method: 'POST', body: { question } });
      $('answer').textContent = answer;
    } catch (err) {
      $('answer').textContent = err.message;
    }
  });

  $('sim').addEventListener('click', async () => {
    try {
      await api(`/api/matches/${MATCH}/simulate`, { method: 'POST', body: { balls: 10 } });
    } catch (err) {
      alertMsg(err.message);
    }
  });

  // ---- live socket: resumes from lastSeq and backs off on failure ----
  function route(m) {
    switch (m.type) {
      case 'ball': addBall(m); break;
      case 'commentary': setCommentary(m.seq, m.commentary); break;
      case 'scoreboard': renderBoard(m); break;
      case 'innings_end': showInningsEnd(m); break;
      case 'scored': loadLeaderboard(); loadPredictions(); break;
      case 'chat': addChat(m); break;
      default: break;
    }
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=${MATCH}&since=${state.lastSeq}`);
    setConn('connecting…');
    ws.onopen = () => { state.retry = 0; setConn('live', true); };
    ws.onmessage = (ev) => {
      try { route(JSON.parse(ev.data)); } catch (err) { console.error(err); }
    };
    ws.onclose = () => {
      setConn('reconnecting…');
      const wait = Math.min(15000, 500 * 2 ** state.retry) + Math.random() * 300;
      state.retry++;
      setTimeout(connect, wait);
    };
  }

  // ---- boot ----
  (async function init() {
    renderUser();
    if (state.token) {
      try {
        const { user } = await api('/api/auth/me');
        state.user = user;
      } catch {
        state.token = null;
        localStorage.removeItem('kb_token');
      }
    }
    renderUser();
    loadBoard();
    loadChat();
    loadPredictions();
    loadLeaderboard();
    connect();
  })();
})();
