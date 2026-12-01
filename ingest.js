import { buildIndex } from './rag.js';

const n = await buildIndex();
console.log(`Selesai. ${n} chunk disimpan ke data/index.json`);

