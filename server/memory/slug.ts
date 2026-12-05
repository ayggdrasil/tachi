// Page slugs: one segment per folder level, the same rules GBrain uses (letters/numbers in any script, then . _ -,
// lowercased), so a page keeps its slug when the brain is exported or synced to a family's own GBrain.

/** One slug segment ('박영수', 'busan-haeundae', 'mem-abc12xyz'). */
export function slugSegment(s: string): string {
  const seg = s.normalize('NFC').toLowerCase().trim()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/-{2,}/g, '-')
    .replace(/^[^\p{L}\p{N}]+/u, '').replace(/[-._]+$/, '');
  return seg ? seg.slice(0, 80) : `x${fnv(s)}`;
}

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (const ch of s) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
