// BB AI backend: Cloudflare Worker that keeps your Gemini API key off the phone.
// Deploy:  npx wrangler deploy worker.js --name bb-ai
// Secrets: npx wrangler secret put GEMINI_API_KEY      (required)
//          npx wrangler secret put APP_TOKEN           (recommended; paste the same value in BB > Profile)
// Optional vars: GEMINI_MODEL (default below; check Google's current model list), ALLOWED_ORIGIN (your BB URL)
// NOTE: written against Google's documented generateContent REST API; not tested against a live key here.

const FOOD_SCHEMA = `{"name":string,"grams":number,"kcal":number,"protein":number,"carbs":number,"fat":number,"fibre":number,"sugar":number,"sodium_mg":number,"micronutrients":[{"name":string,"amount":number,"unit":string}],"confidence":"low"|"medium"|"high","assumptions":string,"questions":[string]}`;

export default {
  async fetch(req, env) {
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Headers': 'content-type,authorization',
      'Access-Control-Allow-Methods': 'POST,OPTIONS',
    };
    const out = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return out({ error: 'POST only' }, 405);
    if (env.APP_TOKEN && req.headers.get('authorization') !== 'Bearer ' + env.APP_TOKEN) return out({ error: 'Unauthorized' }, 401);

    let body;
    try { body = await req.json(); } catch { return out({ error: 'Bad JSON' }, 400); }

    let prompt;
    if (body.mode === 'food') {
      const q = String(body.query || '').slice(0, 200), d = String(body.details || '').slice(0, 400);
      if (!q) return out({ error: 'Missing query' }, 400);
      prompt = `You estimate nutrition for foods, especially Indian and South Indian dishes.
Food: ${q}
Extra details from the user: ${d || 'none'}
Estimate ONE typical portion. "grams" is the edible weight of that portion. Use plausible values; never claim they are verified.
If the preparation or portion is too ambiguous, still give your best estimate, set confidence "low", and list up to 3 short clarifying questions in "questions".
Reply with JSON only, matching exactly: ${FOOD_SCHEMA}`;
    } else if (body.mode === 'report') {
      prompt = `Write a short, kind weekly fitness summary (max 180 words) for the user, using ONLY these recorded numbers. If a value is null, say it was not recorded. Do not invent data, give medical diagnoses, or shame the user.
Numbers: ${JSON.stringify(body.stats || {}).slice(0, 1500)}
Reply with JSON only: {"text": string}`;
    } else return out({ error: 'Unknown mode' }, 400);

    const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
    });
    if (!r.ok) return out({ error: 'Gemini error ' + r.status }, 502);
    const data = await r.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    try { return out(JSON.parse(text)); } catch { return out({ error: 'Unparseable model reply' }, 502); }
  },
};
