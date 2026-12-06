// Teacher: AI summary of the signed-in user's last 30 days.
// Runs as a Supabase Edge Function so the Anthropic API key never reaches the browser.
// Reads data with the caller's own JWT, so Row Level Security still applies.
import { createClient } from 'npm:@supabase/supabase-js@2';

const DAYS = 30;
const MODEL = 'claude-sonnet-5-5';
const MIN_GAP_MS = 60 * 60 * 1000; // one new summary per hour per user
const MAX_CHARS = 60000;           // cap on how much text is sent to the model

const AREAS: Record<string, string> = {
  'health': 'Health', 'career': 'Career', 'investments': 'Investments',
  'mental-health': 'Mental health', 'emotional-support': 'Emotional support',
  'family': 'Family', 'spirituality': 'Spirituality',
};

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SYSTEM = `You are Teacher, a direct, honest personal coach inside a private journaling app.
You will receive one person's own notes from the last ${DAYS} days: life-area journal entries, daily journal entries, tasks (done or not) and hours logged by category.
Write a summary of what they have been doing lately, addressed to them as "you".

Format (Markdown, under 350 words):
## Overview
2-3 sentences on the big picture.
## By area
One short bullet per life area or activity that actually appears in the notes. Skip anything with no data.
## Patterns
What is consistent, what keeps getting postponed, unfinished tasks, where the hours really go.
## Next two weeks
Exactly 3 concrete, specific suggestions.

Rules: use only what is in the notes and never invent events. Mention dates where useful. Be direct and plain, no flattery, no filler.
Do not diagnose anything. If the notes suggest serious distress or that they may not be safe, say kindly that they should talk to someone they trust or a professional, and mention Samaritans (116 123, free, 24/7 in the UK).`;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const auth = req.headers.get('Authorization');
  if (!auth) return json({ error: 'Not signed in' }, 401);
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) return json({ error: 'Server is missing ANTHROPIC_API_KEY' }, 500);

  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? req.headers.get('apikey') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, anon, { global: { headers: { Authorization: auth } } });
  const { data: { user } } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
  if (!user) return json({ error: 'Not signed in' }, 401);

  const last = await sb.from('summaries').select('created_at').order('created_at', { ascending: false }).limit(1);
  if (last.data?.[0] && Date.now() - new Date(last.data[0].created_at).getTime() < MIN_GAP_MS) {
    return json({ error: 'You can make one new summary per hour.' }, 429);
  }

  const since = new Date(Date.now() - DAYS * 864e5);
  const sinceDay = since.toISOString().slice(0, 10);
  const [areas, journal, tasks, hours] = await Promise.all([
    sb.from('area_entries').select('area,body,created_at').gte('created_at', since.toISOString()).order('created_at'),
    sb.from('journal_entries').select('day,body').gte('day', sinceDay).order('day'),
    sb.from('tasks').select('day,title,done').gte('day', sinceDay).order('day'),
    sb.from('time_logs').select('day,category,hours').gte('day', sinceDay).order('day'),
  ]);
  for (const r of [areas, journal, tasks, hours]) if (r.error) return json({ error: r.error.message }, 500);

  const parts: string[] = [];
  if (areas.data!.length) parts.push('# Life-area entries\n' + areas.data!.map(r =>
    `[${r.created_at.slice(0, 10)}] ${AREAS[r.area] ?? r.area}: ${r.body}`).join('\n'));
  const j = journal.data!.filter(r => r.body?.trim());
  if (j.length) parts.push('# Daily journal\n' + j.map(r => `[${r.day}] ${r.body}`).join('\n'));
  if (tasks.data!.length) parts.push('# Tasks\n' + tasks.data!.map(r =>
    `[${r.day}] ${r.done ? 'DONE' : 'NOT DONE'}: ${r.title.replace(/^\[P1\]\s?/, '(major) ').replace(/^\[P[23]\]\s?/, '')}`).join('\n'));
  if (hours.data!.length) {
    const byCat: Record<string, number> = {};
    hours.data!.forEach(r => byCat[r.category] = (byCat[r.category] ?? 0) + Number(r.hours));
    parts.push('# Hours logged (total by category)\n' + Object.entries(byCat).map(([c, h]) => `${c}: ${h}h`).join('\n'));
  }
  if (!parts.length) return json({ error: `Nothing written in the last ${DAYS} days yet. Write a few entries first.` }, 400);

  const name = user.user_metadata?.name ? `The person's name is ${user.user_metadata.name}.\n` : '';
  const notes = parts.join('\n\n').slice(-MAX_CHARS);

  const ai = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1200, system: SYSTEM,
      messages: [{ role: 'user', content: `${name}Today is ${new Date().toISOString().slice(0, 10)}.\n\n${notes}` }],
    }),
  });
  if (!ai.ok) { console.error(await ai.text()); return json({ error: `AI request failed (${ai.status})` }, 502); }
  const out = await ai.json();
  const content = (out.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('\n').trim();
  if (!content) return json({ error: 'AI returned an empty summary' }, 502);

  const saved = await sb.from('summaries').insert({ period_days: DAYS, content, model: MODEL }).select('content,created_at').single();
  if (saved.error) return json({ error: saved.error.message }, 500);
  return json(saved.data);
});
