// Standalone reset: `npm run reset` wipes the household (Postgres), reseeds and rebuilds the memory brain.
import '../util/env';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFamilySync, createMemoryBrain, createMemoryGraph } from '../orchestrator/memoryBrain';
import { openDb } from '../db';
import { ctx } from '../orchestrator/ctx';
import { resetDemo } from '../orchestrator/reset';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = path.join(root, 'data');
Object.assign(ctx, { db: await openDb(dataDir), dataDir, rootDir: root, io: undefined });
ctx.memory = createMemoryBrain(); // the seed rebuilds the brain (the graph is drawn from it)
ctx.graph = createMemoryGraph();
ctx.sync = createFamilySync(); // the family's GBrain (if configured) follows the new projection
const t = Date.now();
const stored = ctx.db.kv.get<'en' | 'ko'>('locale');
const wanted = process.env.TACHI_LOCALE === 'ko' || process.env.TACHI_LOCALE === 'en' ? process.env.TACHI_LOCALE : stored;
await resetDemo(wanted);
await ctx.sync?.flush(); // the family's GBrain (if on) gets the new projection before we exit
console.log(`[tachi] reset done in ${Date.now() - t}ms`);
await ctx.db.close(); // flushes every queued write first
process.exit(0);
