'use strict';
const { scoreboard, highlights, templateCommentary, bucketOf, scoreFor } = require('./cricket');

// The single path every ball takes, whether it comes from the simulator or an admin.
// Nothing here waits on the LLM or on push delivery, so the live feed never blocks.
function createEngine({ store, hub, llm, notifier = null }) {
  const log = (...args) => console.error('[engine]', ...args);

  function settleOver(matchId, innings, over) {
    const runs = store.overBalls(matchId, innings, over).reduce((n, b) => n + b.total, 0);
    const bucket = bucketOf(runs);
    const settled = store.settlePredictions(matchId, innings, over, (predicted) => scoreFor(predicted, bucket));
    hub.broadcast(matchId, { type: 'scored', matchId, innings, over, runs, bucket, settled });
  }

  function recordBall(matchId, input) {
    const commentary = templateCommentary({ ...input, total: input.runs + input.extras });
    const ball = store.insertBall(matchId, { ...input, commentary });
    hub.broadcast(matchId, ball);

    const board = scoreboard(store.inningsBalls(matchId, ball.innings));
    hub.broadcast(matchId, { ...board, type: 'scoreboard', matchId });

    if (ball.legal && ball.ballInOver === 6) settleOver(matchId, ball.innings, ball.over);

    if (ball.wicket && notifier) {
      Promise.resolve()
        .then(() => notifier.wicket(matchId, {
          innings: ball.innings, batter: ball.batter, bowler: ball.bowler, wicketType: ball.wicketType,
          wickets: board.wickets, score: `${board.runs}/${board.wickets}`, overs: board.overs,
        }))
        .catch((err) => log('wicket notification failed', err.message));
    }

    if (board.complete) {
      const lines = highlights(board);
      hub.broadcast(matchId, {
        type: 'innings_end', matchId, innings: ball.innings,
        runs: board.runs, wickets: board.wickets, overs: board.overs, highlights: lines,
      });
      if (llm.enabled()) {
        llm.highlights({ innings: ball.innings, runs: board.runs, wickets: board.wickets, overs: board.overs, lines })
          .then((ai) => ai && hub.broadcast(matchId, { type: 'innings_summary', matchId, innings: ball.innings, highlights: ai }))
          .catch(() => {});
      }
    }

    if (llm.enabled()) {
      llm.commentary(ball)
        .then((text) => {
          if (!text) return;
          store.setCommentary(matchId, ball.seq, text);
          hub.broadcast(matchId, { type: 'commentary', matchId, seq: ball.seq, commentary: text });
        })
        .catch(() => {});
    }
    return ball;
  }

  return { recordBall };
}

module.exports = { createEngine };
