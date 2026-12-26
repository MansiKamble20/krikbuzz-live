'use strict';

const enabled = () => Boolean(process.env.GROQ_API_KEY);

async function complete(system, user, maxTokens = 60) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
      temperature: 0.2,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}

// Guardrail: every number in the model's output must also appear in the facts it was given.
function numbersGrounded(text, facts) {
  const allowed = new Set(JSON.stringify(facts).match(/\d+(\.\d+)?/g) || []);
  return (text.match(/\d+(\.\d+)?/g) || []).every((n) => allowed.has(n));
}

async function commentary(ball) {
  if (!enabled()) return null;
  const facts = {
    batter: ball.batter, bowler: ball.bowler, runs: ball.runs, extras: ball.extras,
    extraType: ball.extraType, wicket: ball.wicket, wicketType: ball.wicketType,
    legal: ball.legal, over: ball.over, ballInOver: ball.ballInOver,
  };
  const text = await complete(
    'You are a cricket commentator. Write ONE sentence of at most 20 words describing the delivery. ' +
      'Use only the facts in the JSON. Do not add any number that is not in the JSON.',
    JSON.stringify(facts),
  );
  const clean = text.replace(/^["']|["']$/g, '');
  if (!clean || clean.length > 200 || !numbersGrounded(clean, facts)) return null;
  return clean;
}

// Keyword check first, then an LLM verdict. If the LLM is unavailable, the keyword result stands.
const BLOCKLIST = ['kill yourself', 'idiot', 'moron'];
// Extend this list with your own terms, including Hindi and Marathi.

function keywordBlocked(text) {
  const t = text.toLowerCase();
  return BLOCKLIST.some((w) => t.includes(w));
}

async function moderate(text) {
  if (keywordBlocked(text)) return { blocked: true, source: 'keyword' };
  if (!enabled()) return { blocked: false, source: 'keyword' };
  try {
    const verdict = await complete(
      'You moderate a cricket fan chat. Reply with exactly one word: BLOCK if the message is abusive, ' +
        'hateful, threatening, sexual, or spam; otherwise ALLOW.',
      text,
      3,
    );
    return { blocked: /^BLOCK/i.test(verdict), source: 'llm' };
  } catch {
    return { blocked: false, source: 'keyword' };
  }
}

module.exports = { enabled, commentary, moderate, numbersGrounded };
