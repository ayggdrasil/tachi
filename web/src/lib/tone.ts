// Per-person colour (Telegram's name colours): the same person always gets the same tone 1–7, so a senior can tell who
// is talking at a glance. Only the messenger paints with it (CSS under .tm); elsewhere avatars stay achromatic.
const fnv = (s: string): number => {
  let h = 0x811c9dc5;
  for (const c of s) { h ^= c.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0; }
  return h;
};
/** 1–7. The salt is chosen so the demo family (and their group) all get different tones. */
export const toneOf = (id: string | undefined): number => (id ? (fnv(`tm5${id}`) % 7) + 1 : 0);
