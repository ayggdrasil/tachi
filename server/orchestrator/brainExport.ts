// "내려받기": the memory brain as a GBrain-format bundle for the person asking (server/gbrain/export.ts). Her and the
// Director get everything; a family member gets the family projection; anyone else nothing. The socket call builds the
// bundle and hands back a one-time link (unguessable, two minutes, single use) so the browser downloads it as a file.
// The audit log records who exported which scope and how much — never the content.
import { nanoid } from 'nanoid';
import type { ID } from '../../shared/types';
import { gbrainBundle } from '../gbrain/export';
import { ctx } from './ctx';
import { now, seesAll, senior, viewerIsKin } from './core';
import { getLocale } from './locale';

const TTL_MS = 120_000;
const ready = new Map<string, { zip: Buffer; name: string; expires: number }>();

export interface ExportTicket { url: string; name: string; scope: 'all' | 'family'; pages: number; links: number; bytes: number }

export async function prepareBrainExport(viewerId: ID): Promise<ExportTicket | null> {
  const level = seesAll(viewerId) ? 'all' : viewerIsKin(viewerId) ? 'kin' : null;
  if (!level) return null;
  const pages = await ctx.memory.gbrainPagesAs(level);
  const scope = level === 'all' ? 'all' : 'family';
  const b = gbrainBundle(pages, { scope, seniorName: senior().name, locale: getLocale(), at: now() });
  for (const [k, v] of ready) if (v.expires < Date.now()) ready.delete(k);
  const token = nanoid(32);
  ready.set(token, { zip: b.zip, name: b.name, expires: Date.now() + TTL_MS });
  ctx.db.audit.add({ actor: viewerId, action: 'brain.export', target: scope, counts: { pages: b.pages, links: b.links, bytes: b.zip.length } });
  return { url: `/api/brain/export/${token}`, name: b.name, scope, pages: b.pages, links: b.links, bytes: b.zip.length };
}

/** The bundle behind a one-time link (and the link is spent). */
export function takeBrainExport(token: string): { zip: Buffer; name: string } | null {
  const v = ready.get(token);
  ready.delete(token);
  return v && v.expires >= Date.now() ? v : null;
}
