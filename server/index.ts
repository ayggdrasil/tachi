import './util/env';
import { nanoid } from 'nanoid';
import { createApp, lanUrls } from './orchestrator/app';
import { st } from './i18n';

// no key configured → mint one for this process so LAN visitors cannot take the Director seat
if (!process.env.TACHI_DIRECTOR_KEY) process.env.TACHI_DIRECTOR_KEY = nanoid(6);
const DIRECTOR_KEY = process.env.TACHI_DIRECTOR_KEY;
const PORT = Number(process.env.PORT || 4100);

const { listen, ctx, book } = await createApp({ dataDir: process.env.TACHI_DATA_DIR || undefined,  port: PORT });
await listen(PORT);

const urls = lanUrls(PORT);
const model = ctx.brain.getModelState();
const active = model.options.find(o => o.key === model.active);
console.log(`
  ┌─────────────────────────────────────────────┐
  │  ${st('boot.title')}
  └─────────────────────────────────────────────┘
   ${st('boot.local')}  http://localhost:${PORT}
${urls.map(u => `   ${st('boot.lan')}  ${u}`).join('\n') || `   ${st('boot.noNet')}`}
   ${st('boot.director')}  http://localhost:${PORT}/demo?key=${DIRECTOR_KEY}
   ${st('boot.model')}  ${active?.label ?? model.active}${active?.provider === 'mock' ? ` ${st('boot.offline')}\n             ${st('boot.connect', { url: `http://localhost:${PORT}` })}` : ''}
   ${st('boot.graph')}  ${ctx.graph.engine === 'kuzu' ? st('boot.graph.kuzu') : st('boot.graph.mem')}
   Memory Book  http://localhost:${PORT}/book   ·   Ops  http://localhost:${PORT}/ops?key=${book.opsKey}
`);

// Node's built-in fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY=1 (npm start / dev set it): say so instead of failing quietly
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== '1') {
  console.warn('[tachi:warn] HTTPS_PROXY is set but this process was started without NODE_USE_ENV_PROXY=1: LLM requests bypass the proxy. Use `npm start` / `npm run demo`.');
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => process.exit(0));
process.on('unhandledRejection', e => console.warn('[tachi:warn] unhandledRejection', e));
