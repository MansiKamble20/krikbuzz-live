'use strict';
const { inningsSummary, overTotals, scoreboard } = require('./cricket');

const REFUSAL = "I can't answer that from this match's data. I can tell you the score, wickets, overs, " +
  'run rate, top scorer, top bowler, boundaries, who is batting, the last wicket, and the runs in any over bowled so far.';
const PREDICT = /\b(win|wins|winner|predict|prediction|forecast|chances?|will|likely|favourite|favorite)\b/;
// Capitalised words that are not player or team names.
const STOP = new Set(['Who', 'What', 'Which', 'How', 'Many', 'Is', 'Are', 'Was', 'Did', 'Does', 'The', 'Top',
  'Best', 'Last', 'Over', 'Overs', 'Run', 'Runs', 'Rate', 'Score', 'Scored', 'Wicket', 'Wickets', 'Match',
  'Innings', 'Sixes', 'Six', 'Fours', 'Four', 'Boundaries', 'Current', 'Batting', 'Bowling', 'Batters',
  'Bowler', 'Batter', 'Now', 'Win', 'Will', 'Ask', 'Of', 'In', 'So', 'Far', 'Tell', 'Me', 'Give', 'Total',
  'Status', 'And', 'Or', 'At', 'On', 'Yet', 'Get', 'Got', 'Has', 'Have', 'Out', 'Not', 'Demo']);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Answers come only from numbers computed out of stored balls. Unknown names and anything
// unrecognised are refused, so the model never fills a gap with an invented figure.
function answerQuestion(question, balls, { teams = [] } = {}) {
  const raw = String(question || '').trim();
  const q = raw.toLowerCase();
  if (!q) return REFUSAL;
  if (PREDICT.test(q)) return "I can't predict results. I can only report what has happened in this match so far.";
  if (!balls.length) return 'No balls have been bowled yet, so there is nothing to report.';

  const inningsNo = balls[balls.length - 1].innings;
  const innings = balls.filter((b) => b.innings === inningsNo);
  const current = scoreboard(innings);
  const overall = inningsSummary(balls);

  const known = new Set();
  for (const n of [...overall.batters.map((b) => b.name), ...overall.bowlers.map((b) => b.name), ...teams]) {
    for (const w of n.toLowerCase().split(/\s+/)) known.add(w);
  }
  const unknown = (raw.match(/\b[A-Z][A-Za-z'.-]+\b/g) || []).filter((w) => !STOP.has(w) && !known.has(w.toLowerCase()));
  if (unknown.length) return `I have no data for ${unknown[0]} in this match, so I can't answer that.`;

  if (/top scor|top bat|highest (individual )?score|most runs|scored the most|who scored|best bat/.test(q)) {
    const top = [...overall.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    return `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls across the match so far.`;
  }
  if (/top bowl|best bowl|most wickets|took the most|leading wicket/.test(q)) {
    const top = [...overall.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
    if (!top || top.wickets === 0) return 'No bowler has taken a wicket yet.';
    return `${top.name} leads the bowling with ${plural(top.wickets, 'wicket')} at an economy of ${top.economy}.`;
  }

  const bat = overall.batters.find((b) => q.includes(b.name.toLowerCase()));
  if (bat) {
    return `${bat.name} has ${bat.runs} off ${bat.balls} balls in this match, with ${bat.fours} fours and ${bat.sixes} sixes, ${bat.out ? 'and is out' : 'not out'}.`;
  }
  const bowl = overall.bowlers.find((b) => q.includes(b.name.toLowerCase()));
  if (bowl) {
    return `${bowl.name}: ${bowl.overs} overs, ${bowl.runs} runs, ${plural(bowl.wickets, 'wicket')}, economy ${bowl.economy}.`;
  }

  if (/at the crease|who is batting|current batters?|batting now/.test(q)) {
    const atCrease = inningsSummary(innings).batters.filter((b) => !b.out);
    if (!atCrease.length) return 'No batters are at the crease right now.';
    return `At the crease: ${atCrease.map((b) => `${b.name} ${b.runs} (${b.balls})`).join(' and ')}.`;
  }
  if (/who is bowling|current bowler|bowling now/.test(q)) {
    const last = innings[innings.length - 1];
    return `${last.bowler} is bowling in over ${last.over}.`;
  }
  if (/run rate|\brr\b/.test(q)) return `The run rate in innings ${inningsNo} is ${current.runRate} runs per over.`;
  if (/\bsix|maximum/.test(q)) {
    const n = overall.batters.reduce((s, b) => s + b.sixes, 0);
    return `There have been ${n} sixes so far in the match.`;
  }
  if (/four|boundar/.test(q)) {
    const n = overall.batters.reduce((s, b) => s + b.fours, 0);
    return `There have been ${n} fours so far in the match.`;
  }
  if (/last wicket/.test(q)) {
    const w = [...innings].reverse().find((b) => b.wicket);
    return w ? `Last wicket: ${w.batter} ${w.wicketType} off ${w.bowler}, in over ${w.over}.` : 'No wicket has fallen in this innings yet.';
  }

  const byOver = overTotals(innings);
  if (/last over/.test(q)) {
    const done = [...byOver.values()].filter((o) => o.legalBalls === 6).sort((a, b) => b.over - a.over)[0];
    return done ? `Over ${done.over} went for ${done.runs} runs.` : 'No over has been completed in this innings yet.';
  }
  const m = q.match(/\bover (\d+)\b/);
  if (m) {
    const n = Number(m[1]);
    const o = byOver.get(n);
    if (!o) return `Over ${n} has not been bowled in innings ${inningsNo} yet.`;
    return `Over ${n}: ${o.runs} runs${o.legalBalls < 6 ? ' so far, the over is still in progress' : ''}.`;
  }
  if (/\binnings\b/.test(q)) {
    const numbers = [...new Set(balls.map((b) => b.innings))];
    const lines = numbers.map((n) => {
      const s = inningsSummary(balls.filter((b) => b.innings === n));
      return `Innings ${n}: ${s.runs}/${s.wickets} in ${s.overs} overs`;
    });
    return `${lines.join('. ')}.`;
  }
  if (/\bwicket/.test(q)) return `${plural(current.wickets, 'wicket')} down in innings ${inningsNo}.`;
  if (/\b(overs?|bowled)\b/.test(q)) return `${current.overs} overs have been bowled in innings ${inningsNo}.`;
  if (/\b(score|runs|total|status|how many)\b/.test(q)) {
    return `Innings ${inningsNo}: ${current.runs}/${current.wickets} in ${current.overs} overs.`;
  }
  return REFUSAL;
}

module.exports = { answerQuestion, REFUSAL };
