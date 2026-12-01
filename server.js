import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import Groq from 'groq-sdk';
import cors from 'cors';
import { retrieve, loadIndex, DOCS_DIR } from './rag.js';
import { SYSTEM_PROMPT } from './prompt.js';

dotenv.config();

const app = express();
const port = Number(process.env.PORT) || 3003;
const model = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
const tokenLimit = Number(process.env.TOKEN_LIMIT) || 10000;

app.use(cors());
app.use(express.json());
// Hanya file frontend yang disajikan (bukan .env, server.js, atau data/)
app.get('/', (req, res) => res.sendFile('index.html', { root: '.' }));
app.get('/script.js', (req, res) => res.sendFile('script.js', { root: '.' }));
app.get('/style.css', (req, res) => res.sendFile('style.css', { root: '.' }));
app.get('/laporan', (req, res) => res.download('LAPORAN-RAG.docx'));

if (!process.env.GROQ_API_KEY) {
  console.error('GROQ_API_KEY belum diisi di file .env.');
  process.exit(1);
}

const groq = new Groq({
  apiKey: process.env.GROQ_API_KEY
});

let globalUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  totalRequests: 0,
  tokenLimit,
  model
};

app.post('/api/chat', async (req, res) => {
  try {
    const message = typeof req.body?.message === 'string'
      ? req.body.message.trim()
      : '';

    if (!message) {
      return res.status(400).json({ error: "Pesan (message) tidak boleh kosong." });
    }

    // RAG: ambil konteks relevan dari basis data internal
    const contexts = await retrieve(message, { topK: 4 });
    const contextText = contexts
      .map((c, i) => `[${i + 1}] (sumber: ${c.source})\n${c.text}`)
      .join('\n\n');

    const chatCompletion = await groq.chat.completions.create({
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `KONTEKS:\n${contextText}\n\nPERTANYAAN: ${message}` }
      ],
      model,
      temperature: 0.1,
    });

    const rawReply = chatCompletion.choices?.[0]?.message?.content;

    if (typeof rawReply !== 'string' || !rawReply.trim()) {
      throw new Error("Groq API tidak mengembalikan teks jawaban.");
    }

    const isRefusal = /tidak ditemukan/i.test(rawReply);
    const used = isRefusal ? [] : contexts.slice(0, 2); // hanya chunk teratas yang paling relevan
    const sources = [...new Set(used.map(c => c.source))];
    const replyText = sources.length
      ? `${rawReply.trim()}\n\nSumber: ${sources.join(', ')}`
      : rawReply.trim();

    const usageData = chatCompletion.usage || {};
    const promptTokens = usageData.prompt_tokens || 0;
    const completionTokens = usageData.completion_tokens || 0;
    const totalTokens = usageData.total_tokens || (promptTokens + completionTokens);

    globalUsage.inputTokens += promptTokens;
    globalUsage.outputTokens += completionTokens;
    globalUsage.totalTokens = globalUsage.inputTokens + globalUsage.outputTokens;
    globalUsage.totalRequests += 1;

    return res.json({
      reply: replyText,
      answer: rawReply.trim(),
      sources: used.map(c => ({ source: c.source, heading: c.heading, text: c.text })),
      retrievedChunks: contexts.map(c => ({
        source: c.source,
        heading: c.heading,
        text: c.text,
        score: c.score,
        vectorScore: c.vectorScore
      })),
      model,
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens
      }
    });

  } catch (error) {
    console.error("=== DETAIL ERROR ===", error);
    return res.status(502).json({
      error: "Gagal memproses permintaan.",
      detail: error.message
    });
  }
});

app.get('/api/usage', (req, res) => {
  res.json(globalUsage);
});

// Data untuk panel "Analisis RAG": hasil evaluasi + info index
app.get('/api/eval', (req, res) => {
  const readJson = (file, fallback) => {
    try {
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
    } catch {
      return fallback;
    }
  };
  const index = loadIndex();
  res.json({
    results: readJson('data/eval-results.json', []),
    baseline: readJson('data/eval-results-baseline.json', []),
    retrieval: readJson('data/eval-retrieval.json', null),
    index: index
      ? {
          chunkCount: index.chunks.length,
          docCount: new Set(index.chunks.map(c => c.source)).size,
          embedModel: index.model
        }
      : null
  });
});

app.get('/api/docs/:name', (req, res) => {
  const safeName = path.basename(String(req.params.name || ''));
  if (!safeName.endsWith('.md') && !safeName.endsWith('.txt')) {
    return res.status(400).json({ error: 'Format dokumen tidak valid.' });
  }
  const filePath = path.join(DOCS_DIR, safeName);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Dokumen tidak ditemukan.' });
  }
  const content = fs.readFileSync(filePath, 'utf8');
  res.json({ name: safeName, content });
});

app.listen(port, () => {
  console.log(`Backend aktif: http://localhost:${port}`);
  console.log(`Model: ${model}`);
  console.log(`API Key terbaca: ${!!process.env.GROQ_API_KEY}`);
  console.log(`Index RAG: ${loadIndex() ? 'siap' : 'BELUM ADA, jalankan npm run ingest'}`);
});
