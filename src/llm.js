'use strict';

// Moderation terms are matched after normalisation, so spacing, case, repeated letters and common
// leet substitutions do not hide them. Extend this list with your own terms, including Hindi and Marathi.
const BLOCKED_TERMS = ['kill yourself', 'idiot', 'moron', 'bastard', 'bhenchod', 'madarchod', 'chutiya'];
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

// Words that begin with a capital letter in ordinary commentary and are not names.
const COMMON = new Set(['Out', 'Wide', 'Dot', 'No', 'Over', 'Innings', 'Ball', 'The', 'Good', 'Great',
  'Huge', 'Brilliant', 'Tight', 'Fine', 'Quick', 'Clean', 'Big', 'Runs', 'Sixes', 'Fours', 'Also']);

function normalize(text) {
  let t = String(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  t = t.replace(/[013457@$!]/g, (c) => LEET[c]);
  t = t.replace(/[^\p{L}\p{M}]/gu, ''); // letters and combining marks; Devanagari and Marathi text is kept
  t = t.replace(/(\p{L})\1+/gu, '$1');   // "iiidioooot" -> "idiot"
  return t;
}

const BLOCKED = BLOCKED_TERMS.map(normalize);
const keywordBlocked = (text) => {
  const n = normalize(text);
  return BLOCKED.some((term) => n.includes(term));
};

// Every number in model output must appear in the facts it was given.
function numbersGrounded(text, facts) {
  const allowed = new Set(JSON.stringify(facts).match(/\d+(\.\d+)?/g) || []);
  return (text.match(/\d+(\.\d+)?/g) || []).every((n) => allowed.has(n));
}

// Every capitalised word in model output that is not ordinary commentary vocabulary must be a
// name or label that appears in the facts.
function namesGrounded(text, facts) {
  const haystack = JSON.stringify(facts).toLowerCase();
  const words = text.match(/\b[A-Z][a-z]{2,}\b/g) || [];
  return words.every((w) => COMMON.has(w) || haystack.includes(w.toLowerCase()));
}

function createLlm({
  apiKey = process.env.GROQ_API_KEY || '',
  model = process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
  fetchImpl = globalThis.fetch,
} = {}) {
  const enabled = () => Boolean(apiKey);

  async function complete(system, user, maxTokens = 60) {
    const res = await fetchImpl('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const data = await res.json();
    return String(data.choices?.[0]?.message?.content || '').trim();
  }

  // One line of commentary from one ball's fields. Rejected unless it is grounded.
  async function commentary(ball) {
    if (!enabled()) return null;
    const facts = {
      batter: ball.batter, bowler: ball.bowler, runs: ball.runs, extras: ball.extras,
      extraType: ball.extraType, wicket: ball.wicket, wicketType: ball.wicketType,
      legal: ball.legal, over: ball.over, ballInOver: ball.ballInOver,
    };
    const text = await complete(
      'You are a cricket commentator. Write ONE short sentence of at most 20 words describing the delivery. ' +
        'Use only the names and numbers that appear in the JSON.',
      JSON.stringify(facts),
    );
    const clean = text.replace(/^["']|["']$/g, '').trim();
    if (!clean || clean.length > 200 || clean.split(/\s+/).length > 25) return null;
    if (!numbersGrounded(clean, facts) || !namesGrounded(clean, facts)) return null;
    return clean;
  }

  // Rewrites the deterministic highlights as an AI summary. Returns null unless every line is grounded.
  async function highlights(facts) {
    if (!enabled()) return null;
    const out = await complete(
      'You write cricket innings summaries. Rewrite each string in the JSON "lines" as a crisp sentence of at ' +
        'most 25 words, using only numbers and names present in the JSON. Reply with a JSON array of strings only.',
      JSON.stringify(facts),
      300,
    );
    let arr;
    try { arr = JSON.parse(out); } catch { return null; }
    if (!Array.isArray(arr) || arr.length !== facts.lines.length) return null;
    const ok = arr.every((s) => typeof s === 'string' && s.length <= 200
      && numbersGrounded(s, facts) && namesGrounded(s, facts));
    return ok ? arr.slice(0, 3) : null;
  }

  // Keyword check first, then an LLM verdict. If the LLM is unavailable, the keyword result stands.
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

  return { enabled, complete, commentary, highlights, moderate };
}

module.exports = { createLlm, normalize, keywordBlocked, numbersGrounded, namesGrounded };
