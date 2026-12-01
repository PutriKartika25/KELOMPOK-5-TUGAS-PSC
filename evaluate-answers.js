// Evaluasi end-to-end: jawaban RAG dinilai dengan LLM-as-a-judge (Groq).
// Metrik: correctness, faithfulness, penolakan benar (refusal accuracy), latensi.
// Jalankan: npm run eval:answers
import fs from 'node:fs';
import dotenv from 'dotenv';
import Groq from 'groq-sdk';
import { retrieve } from './rag.js';
import { SYSTEM_PROMPT } from './prompt.js';

dotenv.config();
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const model = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
const judgeModel = process.env.GROQ_JUDGE_MODEL || model;
const K = Number(process.env.EVAL_K) || 4;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function chat(m, messages, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await groq.chat.completions.create({ model: m, messages, temperature: 0 });
      return r.choices?.[0]?.message?.content?.trim() || '';
    } catch (e) {
      if (e.status === 429 && i < tries - 1) await sleep(8000 * (i + 1)); // rate limit: tunggu
      else throw e;
    }
  }
}

async function judge(question, reference, context, answer, shouldRefuse) {
  const prompt = shouldRefuse
    ? `Pertanyaan ini TIDAK ada jawabannya di dokumen. Sistem seharusnya menolak menjawab (menyatakan informasi tidak ditemukan).
Pertanyaan: ${question}
Jawaban sistem: ${answer}
Balas HANYA JSON: {"refused": true/false, "reason": "singkat"} (refused=true jika sistem menolak/menyatakan tidak tahu, false jika mengarang jawaban).`
    : `Nilai jawaban sistem RAG.
Pertanyaan: ${question}
Jawaban referensi: ${reference}
Konteks yang diberikan ke sistem:
${context}
Jawaban sistem: ${answer}

Nilai: 
- correctness: 1 jika jawaban sistem sesuai makna jawaban referensi, selain itu 0.
- faithfulness: 1 jika semua klaim di jawaban didukung konteks (tidak mengarang), selain itu 0.
Balas HANYA JSON: {"correctness": 0/1, "faithfulness": 0/1, "reason": "singkat"}`;
  const out = await chat(judgeModel, [{ role: 'user', content: prompt }]);
  const match = out.match(/\{[\s\S]*\}/);
  try { return JSON.parse(match[0]); } catch { return { error: out.slice(0, 200) }; }
}

const golden = JSON.parse(fs.readFileSync('data/golden-dataset.json', 'utf8'));
const results = [];

for (const g of golden) {
  const shouldRefuse = g.source === 'none';
  const t0 = Date.now();
  const contexts = await retrieve(g.question, { topK: K });
  const context = contexts.map((c, i) => `[${i + 1}] (sumber: ${c.source})\n${c.text}`).join('\n\n');
  const answer = await chat(model, [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `KONTEKS:\n${context}\n\nPERTANYAAN: ${g.question}` }
  ]);
  const latency = Date.now() - t0;
  const verdict = await judge(g.question, g.answer, context, answer, shouldRefuse);
  results.push({ question: g.question, shouldRefuse, answer, latency, verdict });
  console.log(`${results.length}/${golden.length} ${shouldRefuse ? '[refuse]' : '        '} ${g.question}`);
  await sleep(1500);
}

const ans = results.filter(r => !r.shouldRefuse && !r.verdict.error);
const ref = results.filter(r => r.shouldRefuse && !r.verdict.error);
const pct = (n, d) => (d ? (n / d * 100).toFixed(1) + '%' : 'n/a');
const lat = results.map(r => r.latency).sort((a, b) => a - b);

console.log('\n===== HASIL =====');
console.log(`Correctness   : ${pct(ans.filter(r => r.verdict.correctness === 1).length, ans.length)} (${ans.length} pertanyaan)`);
console.log(`Faithfulness  : ${pct(ans.filter(r => r.verdict.faithfulness === 1).length, ans.length)}`);
console.log(`Refusal acc.  : ${pct(ref.filter(r => r.verdict.refused === true).length, ref.length)} (${ref.length} pertanyaan)`);
console.log(`Latensi p50   : ${lat[Math.floor(lat.length * 0.5)]} ms, p95: ${lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))]} ms`);
const judgeErrors = results.length - ans.length - ref.length;
if (judgeErrors) console.log(`(${judgeErrors} penilaian judge gagal di-parse)`);

console.log('\nJawaban bermasalah:');
results
  .filter(r => (r.shouldRefuse ? r.verdict.refused !== true : r.verdict.correctness !== 1 || r.verdict.faithfulness !== 1))
  .forEach(r => console.log('-', r.question, '\n   jawab:', r.answer.slice(0, 160), '\n   judge:', JSON.stringify(r.verdict)));

fs.writeFileSync('data/eval-results.json', JSON.stringify(results, null, 2));
console.log('\nDetail disimpan di data/eval-results.json');

