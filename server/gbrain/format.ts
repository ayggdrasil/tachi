// The GBrain format, as Tachi writes it (export bundle and the one-way sync): one markdown page per slug — frontmatter,
// executive summary, compiled truth, the `---` line, then the append-only timeline (server/memory/render.ts) — plus
// typed links between pages. Link types are the ones GBrain's default pack (gbrain-base-v2) declares; the Tachi
// relation travels in the link's context, so nothing is lost.
import { slugSegment } from '../memory/slug';

/** A page as one audience may see it: GBrain markdown and its typed outgoing links (slugs without any prefix). */
export interface GbrainPage {
  slug: string;
  type: string;            // the brain page type ('person', 'memory', …)
  title: string;
  content: string;
  links: { to: string; type: string; context: string }[];
}

/**
 * Memory-brain link type → a declared GBrain link type. Her husband/wife is a partner; other family and friends relate_to
 * her; a person attends the memory they appear in; a memory discusses its event; a merge supersedes.
 */
export function brainLinkType(type: string, context = ''): string {
  switch (type) {
    case 'appears_in': return 'attended';
    case 'family_of': return /^(남편|아내|husband|wife)$/i.test(context.trim()) ? 'partner_of' : 'relates_to';
    case 'knows': return 'relates_to';
    case 'about': return 'discusses';
    case 'supersedes': return 'supersedes';
    case 'redirects_to': return 'redirects_to';
    default: return 'mentions';
  }
}

/** Every link type brainLinkType can return (the test checks each is declared by GBrain). */
export const GBRAIN_LINK_TYPES = ['attended', 'partner_of', 'relates_to', 'discusses', 'supersedes', 'redirects_to', 'mentions'] as const;

/** A folder prefix as GBrain stores it ('Tachi/Mom' → 'tachi/mom'); '' for none. */
export function cleanPrefix(prefix: string | undefined): string {
  return (prefix ?? '').split('/').filter(Boolean).map(slugSegment).join('/');
}

/** `<prefix>/<slug>` with every segment in GBrain's slug form (GBrain lowercases slugs itself). */
export function fullSlug(prefix: string, slug: string): string {
  const s = slug.split('/').filter(Boolean).map(slugSegment).join('/');
  return prefix ? `${prefix}/${s}` : s;
}
