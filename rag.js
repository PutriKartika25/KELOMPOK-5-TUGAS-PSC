// Modul RAG: chunking, embedding lokal, hybrid search (vektor + BM25), RRF.
import fs from 'node:fs';
import path from 'node:path';

export const DOCS_DIR = path.resolve('data/docs');
export const INDEX_FILE = path.resolve('data/index.json');
const EMBED_MODEL = process.env.EMBED_MODEL || 'Xenova/multilingual-e5-small';

// ---------- Embedding lokal (tanpa API key) ----------
let extractorPromise;
async function getExtractor() {
  if (!extractorPromise) {
    extractorPromise = import('@huggingface/transformers').then(({ pipeline }) =>
      pipeline('feature-extraction', EMBED_MODEL, { dtype: 'q8' }) // q8: ~120 MB, hemat disk
    );
  }
  return extractorPromise;
}

// type: 'query' | 'passage' (format wajib untuk model e5)
export async function embed(text, type = 'passage') {
  const extractor = await getExtractor();
  const out = await extractor(`${type}: ${text}`, { pooling: 'mean', normalize: true });
  return Array.from(out.data);
}

// ---------- Chunking berbasis struktur (heading "##") ----------
export function chunkMarkdown(text, source, maxChars = 900) {
  const lines = text.split(/\r?\n/);
  const title = (lines.find(l => l.startsWith('# ')) || '').replace(/^#\s*/, '');
  const sections = [];
  let current = { heading: '', body: [] };
  for (const line of lines) {
    if (line.startsWith('## ')) {
      sections.push(current);
      current = { heading: line.replace(/^##\s*/, ''), body: [] };
    } else if (!line.startsWith('# ')) {
      current.body.push(line);
    }
  }
  sections.push(current);

  const chunks = [];
  for (const s of sections) {
    const body = s.body.join('\n').trim();
    if (!body) continue;
    const prefix = `${title} - ${s.heading}`.replace(/ - $/, '');
    // pecah section panjang per paragraf
    let buf = '';
    for (const para of body.split(/\n\s*\n/)) {
      if (buf && (buf + para).length > maxChars) {
        chunks.push({ source, heading: s.heading, text: `${prefix}\n${buf.trim()}` });
        buf = '';
      }
      buf += para + '\n\n';
    }
    if (buf.trim()) chunks.push({ source, heading: s.heading, text: `${prefix}\n${buf.trim()}` });
  }
  return chunks;
}

// ---------- BM25 sederhana ----------
const tokenize = t => (t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

function bm25Scores(query, chunks, k1 = 1.5, b = 0.75) {
  const docs = chunks.map(c => tokenize(c.text));
  const avgLen = docs.reduce((a, d) => a + d.length, 0) / (docs.length || 1);
  const df = new Map();
  docs.forEach(d => new Set(d).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
  const qTokens = [...new Set(tokenize(query))];
  return docs.map(d => {
    const tf = new Map();
    d.forEach(w => tf.set(w, (tf.get(w) || 0) + 1));
    let score = 0;
    for (const w of qTokens) {
      const f = tf.get(w);
      if (!f) continue;
      const idf = Math.log(1 + (docs.length - df.get(w) + 0.5) / (df.get(w) + 0.5));
      score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.length) / avgLen));
    }
    return score;
  });
}

const cosine = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0); // vektor sudah ternormalisasi

// ---------- Index ----------
let indexCache;
export function loadIndex() {
  if (indexCache) return indexCache;
  if (!fs.existsSync(INDEX_FILE)) return null;
  indexCache = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
  return indexCache;
}

export async function buildIndex() {
  const files = fs.readdirSync(DOCS_DIR).filter(f => f.endsWith('.md') || f.endsWith('.txt'));
  const chunks = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(DOCS_DIR, f), 'utf8');
    chunks.push(...chunkMarkdown(text, f));
  }
  for (let i = 0; i < chunks.length; i++) {
    chunks[i].id = i;
    chunks[i].vector = await embed(chunks[i].text, 'passage');
    process.stdout.write(`\rEmbedding ${i + 1}/${chunks.length}`);
  }
  console.log();
  fs.writeFileSync(INDEX_FILE, JSON.stringify({ model: EMBED_MODEL, chunks }));
  indexCache = undefined;
  return chunks.length;
}

// ---------- Retrieval: hybrid (vektor + BM25) digabung dengan RRF ----------
export async function retrieve(query, { topK = 4, pool = 10 } = {}) {
  const index = loadIndex();
  if (!index) throw new Error('Index belum dibuat. Jalankan: npm run ingest');
  const { chunks } = index;

  const qVec = await embed(query, 'query');
  const vecScores = chunks.map(c => cosine(qVec, c.vector));
  const kwScores = bm25Scores(query, chunks);

  const rank = scores =>
    scores.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]).slice(0, pool).map(([, i]) => i);
  const rrf = new Map();
  for (const list of [rank(vecScores), rank(kwScores)]) {
    list.forEach((i, r) => rrf.set(i, (rrf.get(i) || 0) + 1 / (60 + r + 1)));
  }
  return [...rrf.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topK)
    .map(([i, score]) => ({
      source: chunks[i].source,
      heading: chunks[i].heading,
      text: chunks[i].text,
      score,
      vectorScore: vecScores[i]
    }));
}

