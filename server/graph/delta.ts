// The GBrain mirror's page model: a memory as plain nodes/edges with stable ids ('person:<name>', 'place:<id>'), which
// server/graph/gbrain.ts turns into GBrain pages and links. (The screens' graph is server/memory/graph.ts.)
import type { GraphDelta, GraphEdge, GraphNode, GraphNodeLabel, GraphRelType, Memory } from '../../shared/types';
import { placeById } from '../data/places';

export const memoryNodeId = (id: string) => `memory:${id}`;
export const personId = (name: string) => `person:${name}`;
export const edgeId = (type: GraphRelType, src: string, dst: string) => `${type}:${src}->${dst}`;

export function memoryProps(m: Memory): Record<string, unknown> {
  return {
    memoryId: m.id, title: m.title, summary: m.summary, story: m.story, year: m.year ?? null, era: m.era ?? null, season: m.season ?? null,
    visibility: m.visibility, photoUrl: m.photoUrl ?? null, createdAt: m.createdAt,
  };
}

export function memoryToDelta(m: Memory): GraphDelta {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const mid = memoryNodeId(m.id);
  nodes.push({ id: mid, label: 'Memory', name: m.title, props: memoryProps(m) });
  const link = (type: GraphRelType, src: string, dst: string) => edges.push({ id: edgeId(type, src, dst), type, source: src, target: dst });
  for (const p of m.people) {
    const id = personId(p.name);
    nodes.push({ id, label: 'Person', name: p.name, props: { relation: p.relation ?? '' } });
    link('APPEARS_IN', id, mid);
  }
  if (m.place) {
    const gp = placeById(m.placeId);
    const id = `place:${m.placeId || m.place}`;
    nodes.push({ id, label: 'Place', name: m.place, props: { region: gp?.region ?? '', lat: gp?.lat ?? 0, lng: gp?.lng ?? 0 } });
    link('TAKEN_AT', mid, id);
  }
  if (m.year || m.era) {
    const id = `era:${m.year ?? m.era}`;
    nodes.push({ id, label: 'Era', name: m.year ? (/[가-힣]/.test(`${m.title}${m.era ?? ''}`) ? `${m.year}년` : `${m.year}`) : m.era!, props: { year: m.year ?? 0 } });
    link('IN_ERA', mid, id);
  }
  if (m.event) { const id = `event:${m.event}`; nodes.push({ id, label: 'Event', name: m.event }); link('ABOUT', mid, id); }
  for (const e of m.emotions) { const id = `emotion:${e}`; nodes.push({ id, label: 'Emotion', name: e }); link('EVOKES', mid, id); }
  for (const t of m.tags) { const id = `topic:${t}`; nodes.push({ id, label: 'Topic', name: t }); link('MENTIONS', mid, id); }
  return { nodes: dedupe(nodes), edges: dedupe(edges) };
}

function dedupe<T extends { id: string }>(xs: T[]): T[] {
  const seen = new Set<string>();
  return xs.filter(x => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}
