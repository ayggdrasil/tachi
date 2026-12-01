// Standalone reset: `npm run reset` wipes the household (Postgres) + the graph and reseeds.
import '../util/env';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGraphStore } from '../graph/index';
import { openDb } from '../db';
import { ctx } from '../orchestrator/ctx';
import { resetDemo } from '../orchestrator/reset';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = path.join(root, 'data');
Object.assign(ctx, { db: await openDb(dataDir), graph: createGraphStore({ dataDir }), dataDir, rootDir: root, io: undefined });
await ctx.graph.init();
const t = Date.now();
const stored = ctx.db.kv.get<'en' | 'ko'>('locale');
const wanted = process.env.TACHI_LOCALE === 'ko' || process.env.TACHI_LOCALE === 'en' ? process.env.TACHI_LOCALE : stored;
await resetDemo(wanted);
await ctx.graph.flushMirror(); // the GBrain mirror (if on) gets its reset + re-seed before we exit
console.log(`[tachi] reset done in ${Date.now() - t}ms`);
await ctx.db.close(); // flushes every queued write first
process.exit(0);
