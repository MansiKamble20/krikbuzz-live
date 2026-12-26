'use strict';

// Pure functions. Every number the app shows or answers with is computed here from stored rows.
const BUCKETS = ['0-5', '6-10', '11+'];

function bucketOf(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

// 10 for the exact bucket, 3 for an adjacent bucket, 0 otherwise.
function scoreFor(predicted, actual) {
  if (predicted === actual) return 10;
  if (Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual)) === 1) return 3;
  return 0;
}

const round2 = (n) => Math.round(n * 100) / 100;
const oversText = (legal) => `${Math.floor(legal / 6)}.${legal % 6}`;

// Works on any ordered list of balls: one innings or the whole match.
function inningsSummary(balls) {
  let runs = 0;
  let wickets = 0;
  let legal = 0;
  const batters = new Map();
  const bowlers = new Map();

  for (const b of balls) {
    runs += b.total;
    if (b.legal) legal++;
    if (b.wicket) wickets++;

    let bat = batters.get(b.batter);
    if (!bat) batters.set(b.batter, (bat = { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0, out: false }));
    if (b.legal) bat.balls++;
    bat.runs += b.runs;
    if (b.runs === 4) bat.fours++;
    if (b.runs === 6) bat.sixes++;
    if (b.wicket) bat.out = true;

    let bowl = bowlers.get(b.bowler);
    if (!bowl) bowlers.set(b.bowler, (bowl = { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0 }));
    if (b.legal) bowl.legalBalls++;
    bowl.runs += b.total;
    if (b.wicket) bowl.wickets++;
  }

  return {
    runs,
    wickets,
    legalBalls: legal,
    overs: oversText(legal),
    runRate: legal ? round2(runs / (legal / 6)) : 0,
    complete: legal >= 120 || wickets >= 10,
    batters: [...batters.values()].map((b) => ({
      ...b,
      strikeRate: b.balls ? round2((b.runs * 100) / b.balls) : 0,
    })),
    bowlers: [...bowlers.values()].map((b) => ({
      ...b,
      overs: oversText(b.legalBalls),
      economy: b.legalBalls ? round2(b.runs / (b.legalBalls / 6)) : 0,
    })),
  };
}

function overTotals(balls) {
  const map = new Map();
  for (const b of balls) {
    let o = map.get(b.over);
    if (!o) map.set(b.over, (o = { over: b.over, runs: 0, legalBalls: 0 }));
    o.runs += b.total;
    if (b.legal) o.legalBalls++;
  }
  return map;
}

// Scoreboard for the innings of the given balls.
function scoreboard(inningsBalls) {
  if (!inningsBalls.length) return null;
  const last = inningsBalls[inningsBalls.length - 1];
  const thisOver = overTotals(inningsBalls).get(last.over);
  return {
    innings: last.innings,
    currentOver: last.over,
    thisOverRuns: thisOver.runs,
    ...inningsSummary(inningsBalls),
  };
}

// Three deterministic highlights, computed from the innings summary.
function highlights(summary) {
  const out = [];
  const top = [...summary.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  if (top) out.push(`${top.name} top-scored with ${top.runs} off ${top.balls} balls.`);
  const bowler = [...summary.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
  if (bowler && bowler.wickets > 0) {
    out.push(`${bowler.name} led the attack with ${bowler.wickets} wicket${bowler.wickets === 1 ? '' : 's'} at an economy of ${bowler.economy}.`);
  }
  const fours = summary.batters.reduce((n, b) => n + b.fours, 0);
  const sixes = summary.batters.reduce((n, b) => n + b.sixes, 0);
  out.push(`${fours} fours and ${sixes} sixes in the innings.`);
  return out.slice(0, 3);
}

// Commentary fallback. It uses only the ball's own fields, so it never invents anything.
function templateCommentary(b) {
  if (b.wicket) return `Out! ${b.bowler} gets ${b.batter}, ${b.wicketType}.`;
  if (b.extraType === 'wide') return `Wide from ${b.bowler}, one extra.`;
  if (b.extraType === 'noball') return `No ball from ${b.bowler}, one extra.`;
  if (b.runs === 6) return `SIX! ${b.batter} clears the rope off ${b.bowler}.`;
  if (b.runs === 4) return `FOUR! ${b.batter} finds the gap off ${b.bowler}.`;
  if (b.runs === 0) return `Dot ball. ${b.bowler} keeps it tight to ${b.batter}.`;
  return `${b.runs} run${b.runs === 1 ? '' : 's'} for ${b.batter} off ${b.bowler}.`;
}

module.exports = {
  BUCKETS, bucketOf, scoreFor, oversText, inningsSummary, overTotals,
  scoreboard, highlights, templateCommentary,
};
