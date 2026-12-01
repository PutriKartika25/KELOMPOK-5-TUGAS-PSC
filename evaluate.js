// Evaluasi retrieval terhadap golden dataset: Hit@k, Recall@k, MRR.
// Jalankan: npm run ingest lalu npm run eval
import fs from 'node:fs';
import { retrieve } from './rag.js';

const K = Number(process.env.EVAL_K) || 4;
const golden = JSON.parse(fs.readFileSync('data/golden-dataset.json', 'utf8'));
const answerable = golden.filter(g => g.source.endsWith('.md'));

let hits = 0;
let rrSum = 0;
const misses = [];

for (const g of answerable) {
  const results = await retrieve(g.question, { topK: K });
  const rank = results.findIndex(r => r.source === g.source);
  if (rank >= 0) {
    hits++;
    rrSum += 1 / (rank + 1);
  } else {
    misses.push({ question: g.question, expected: g.source, got: results.map(r => r.source) });
  }
}

console.log(`Pertanyaan teruji : ${answerable.length}`);
console.log(`Hit rate @${K}     : ${(hits / answerable.length * 100).toFixed(1)}%`);
console.log(`MRR @${K}          : ${(rrSum / answerable.length).toFixed(3)}`);
if (misses.length) {
  console.log('\nGagal:');
  misses.forEach(m => console.log('-', m.question, '| harusnya:', m.expected, '| dapat:', m.got.join(', ')));
}

// Simpan agar bisa ditampilkan di website (panel Analisis RAG)
fs.writeFileSync('data/eval-retrieval.json', JSON.stringify({
  k: K,
  total: answerable.length,
  hits,
  hitRate: hits / answerable.length,
  mrr: rrSum / answerable.length,
  misses,
  updatedAt: new Date().toISOString()
}, null, 2));
console.log('\nHasil disimpan di data/eval-retrieval.json');

