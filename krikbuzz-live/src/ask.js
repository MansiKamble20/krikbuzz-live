'use strict';
const { inningsSummary, overTotals, scoreboard } = require('./cricket');

const REFUSAL = "I can't answer that from this match's data. I can tell you the score, wickets, overs, " +
  'run rate, top scorer, top bowler, boundaries, and the runs in any over bowled so far.';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Answers come only from numbers computed out of stored balls. Anything unrecognised is refused.
function answerQuestion(question, balls) {
  const q = String(question || '').toLowerCase().trim();
  if (!q) return REFUSAL;
  if (/\b(win|wins|winner|predict|prediction|forecast|chances?|will)\b/.test(q)) {
    return "I can't predict results. I can only report what has happened in this match so far.";
  }
  if (!balls.length) return 'No balls have been bowled yet, so there is nothing to report.';

  const inningsNo = balls[balls.length - 1].innings;
  const innings = balls.filter((b) => b.innings === inningsNo);
  const current = scoreboard(innings);
  const overall = inningsSummary(balls);

  if (/top scor|top bat|highest (individual )?score|most runs|scored the most|who scored|best bat/.test(q)) {
    const top = [...overall.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
    return `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls across the match so far.`;
  }
  if (/top bowl|best bowl|most wickets|took the most|leading wicket/.test(q)) {
    const top = [...overall.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
    if (!top || top.wickets === 0) return 'No bowler has taken a wicket yet.';
    return `${top.name} leads the bowling with ${plural(top.wickets, 'wicket')} at an economy of ${top.economy}.`;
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

module.exports = { answerQuestion };
