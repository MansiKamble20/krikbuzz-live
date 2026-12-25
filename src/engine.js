'use strict';
const { scoreboard, highlights, templateCommentary, bucketOf, scoreFor } = require('./cricket');

// The single path every ball takes, whether it comes from the simulator or an admin.
function createEngine({ store, hub, llm }) {
  function settleOver(matchId, innings, over) {
    const runs = store.overBalls(matchId, innings, over).reduce((n, b) => n + b.total, 0);
    const bucket = bucketOf(runs);
    const settled = store.settlePredictions(matchId, innings, over, (predicted) => scoreFor(predicted, bucket));
    hub.broadcast(matchId, { type: 'scored', matchId, innings, over, runs, bucket, settled });
  }

  function recordBall(matchId, input) {
    // 1. Store the ball with a template commentary, so it never waits on the LLM.
    const commentary = templateCommentary({ ...input, total: input.runs + input.extras });
    const ball = store.insertBall(matchId, { ...input, commentary });
    hub.broadcast(matchId, ball);

    // 2. Fresh scoreboard.
    const board = scoreboard(store.inningsBalls(matchId, ball.innings));
    hub.broadcast(matchId, { ...board, type: 'scoreboard', matchId });

    // 3. Settle predictions when a legal ball closes an over.
    if (ball.legal && ball.ballInOver === 6) settleOver(matchId, ball.innings, ball.over);

    // 4. Innings summary.
    if (board.complete) {
      hub.broadcast(matchId, {
        type: 'innings_end', matchId, innings: ball.innings,
        runs: board.runs, wickets: board.wickets, overs: board.overs,
        highlights: highlights(board),
      });
    }

    // 5. LLM commentary upgrades the line in the background. It is never awaited.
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
