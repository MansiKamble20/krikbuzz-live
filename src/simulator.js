'use strict';

const BATTERS = ['Arjun Mehta', 'Kabir Rao', 'Vihaan Joshi', 'Ishan Kulkarni', 'Rohan Desai',
  'Aditya Nair', 'Sahil Verma', 'Dev Pillai', 'Yash Kapoor', 'Nikhil Shetty', 'Tanmay Bhide'];
const BOWLERS = ['Pranav Iyer', 'Ravi Chandran', 'Harsh Patil', 'Manav Sethi', 'Tarun Gowda'];
const WICKET_TYPES = ['bowled', 'caught', 'lbw', 'stumped'];
const OUTCOMES = [
  { weight: 35, kind: 'run', runs: 0 },
  { weight: 25, kind: 'run', runs: 1 },
  { weight: 8, kind: 'run', runs: 2 },
  { weight: 1, kind: 'run', runs: 3 },
  { weight: 12, kind: 'run', runs: 4 },
  { weight: 6, kind: 'run', runs: 6 },
  { weight: 3, kind: 'wide' },
  { weight: 2, kind: 'noball' },
  { weight: 5, kind: 'wicket' },
];
const LEGAL_BALLS = 120;
const WICKETS = 10;

function pickOutcome(rng) {
  const total = OUTCOMES.reduce((n, o) => n + o.weight, 0);
  let r = rng() * total;
  for (const o of OUTCOMES) {
    r -= o.weight;
    if (r < 0) return o;
  }
  return OUTCOMES[0];
}

// Drives the always-live "demo" match. It produces one delivery per interval and loops forever,
// starting a new innings whenever one ends (10 wickets or 120 legal balls).
class Simulator {
  constructor({ engine, store, matchId = 'demo', rng = Math.random, intervalMs = 3000 }) {
    this.engine = engine;
    this.store = store;
    this.matchId = matchId;
    this.rng = rng;
    this.intervalMs = intervalMs;
    this.state = null;
    this.timer = null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try { this.step(); } catch (err) { console.error('[simulator]', err); }
    }, this.intervalMs);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  play(count) {
    let ball = null;
    for (let i = 0; i < count; i++) ball = this.step();
    return ball;
  }

  newInnings(innings) {
    return { innings, over: 1, legal: 0, legalInOver: 0, wickets: 0, striker: 0, nonStriker: 1, nextBatter: 2 };
  }

  step() {
    if (!this.state) this.state = this.newInnings(this.store.maxInnings(this.matchId) + 1);
    const s = this.state;
    const o = pickOutcome(this.rng);
    const legal = o.kind !== 'wide' && o.kind !== 'noball';
    if (legal) { s.legal++; s.legalInOver++; }

    const input = {
      innings: s.innings,
      over: s.over,
      ballInOver: s.legalInOver,
      legal,
      batter: BATTERS[s.striker],
      bowler: BOWLERS[(s.over - 1) % BOWLERS.length],
      runs: 0,
      extras: 0,
      extraType: null,
      wicket: false,
      wicketType: null,
    };

    if (o.kind === 'run') {
      input.runs = o.runs;
      if (o.runs % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    } else if (!legal) {
      input.extras = 1;
      input.extraType = o.kind;
    } else {
      input.wicket = true;
      input.wicketType = WICKET_TYPES[Math.floor(this.rng() * WICKET_TYPES.length)];
    }

    const ball = this.engine.recordBall(this.matchId, input);

    if (input.wicket) {
      s.wickets++;
      s.striker = Math.min(s.nextBatter++, BATTERS.length - 1);
    }
    if (legal && s.legalInOver === 6) {
      s.over++;
      s.legalInOver = 0;
      [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    }
    if (s.wickets >= WICKETS || s.legal >= LEGAL_BALLS) {
      this.state = this.newInnings(s.innings + 1);
    }
    return ball;
  }
}

module.exports = { Simulator, BATTERS, BOWLERS };
