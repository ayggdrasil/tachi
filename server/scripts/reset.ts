// Standalone reset: `npm run reset` wipes the household (Postgres), reseeds and rebuilds the memory brain.
import '../util/env';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMirror } from '../graph/mirror';
import { createMemoryBrain, createMemoryGraph } from '../orchestrator/memoryBrain';
import { openDb } from '../db';
import { ctx } from '../orchestrator/ctx';
import { resetDemo } from '../orchestrator/reset';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = path.join(root, 'data');
Object.assign(ctx, { db: await openDb(dataDir), dataDir, rootDir: root, io: undefined });
ctx.memory = createMemoryBrain(); // the seed rebuilds the brain (the graph is drawn from it)
ctx.graph = createMemoryGraph();
ctx.mirror = createMirror({ memories: () => ctx.db.memories.all(), memoryNode: m => ctx.graph.memoryDelta(m).nodes[0] });
ctx.mirror.start();
const t = Date.now();
const stored = ctx.db.kv.get<'en' | 'ko'>('locale');
const wanted = process.env.TACHI_LOCALE === 'ko' || process.env.TACHI_LOCALE === 'en' ? process.env.TACHI_LOCALE : stored;
await resetDemo(wanted);
await ctx.mirror.flush(); // the GBrain mirror (if on) gets its reset + re-seed before we exit
console.log(`[tachi] reset done in ${Date.now() - t}ms`);
await ctx.db.close(); // flushes every queued write first
process.exit(0);
