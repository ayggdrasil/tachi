// Demo reset: wipe the household's records (the brain and graph follow), reseed, keep persona claims.
import { seed } from '../db/seed';
import { ctx } from './ctx';
import { runWithGen, syncClock } from './core';
import { applyLocale, getLocale } from './locale';
import type { Locale } from '../../shared/types';

export async function resetDemo(locale?: Locale): Promise<void> {
  if (ctx.resetting) return;
  ctx.resetting = true;
  ctx.gen++; // every in-flight flow of the old generation is now stale: its writes and emits are dropped
  ctx.queues.clear();
  const gen = ctx.gen;
  const target = locale ?? getLocale();
  try {
    await runWithGen(gen, async () => {
      syncClock(0);
      ctx.db.wipe();
      applyLocale(target);
      await seed(target);
      // personas still held by connected devices stay claimed
      for (const [userId, socks] of ctx.claims) {
        if (!socks.size) continue;
        const u = ctx.db.users.get(userId);
        if (u) ctx.db.users.put({ ...u, isBot: false });
      }
    });
  } finally {
    ctx.resetting = false;
  }
  ctx.embeddings?.backfill(); // the new seed's memories and pages
  ctx.sync?.reconcile();      // the family's GBrain: the new projection, and nothing of the old one
  ctx.io?.emit('reset');
}
