import './util/env';
import { nanoid } from 'nanoid';
import { createApp, lanUrls } from './orchestrator/app';
import { st } from './i18n';

// no key configured → mint one for this process so LAN visitors cannot take the Director seat
if (!process.env.TACHI_DIRECTOR_KEY) process.env.TACHI_DIRECTOR_KEY = nanoid(6);
const DIRECTOR_KEY = process.env.TACHI_DIRECTOR_KEY;
const PORT = Number(process.env.PORT || 4100);

const { listen, close, ctx, book } = await createApp({ dataDir: process.env.TACHI_DATA_DIR || undefined,  port: PORT });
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
   ${st('boot.graph')}  ${st('boot.graph.brain')}${ctx.sync ? ' · GBrain sync → ' + ctx.sync.prefix + '/' : ''}
   Memory Book  http://localhost:${PORT}/book   ·   Ops  http://localhost:${PORT}/ops?key=${book.opsKey}
`);

// Node's built-in fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY=1 (npm start / dev set it): say so instead of failing quietly
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== '1') {
  console.warn('[tachi:warn] HTTPS_PROXY is set but this process was started without NODE_USE_ENV_PROXY=1: LLM requests bypass the proxy. Use `npm start` / `npm run demo`.');
}

// shutdown: stop taking traffic, then make every queued write durable before exiting (a second signal exits at once)
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) process.exit(1);
    stopping = true;
    const pending = ctx.db.writeStats().pending;
    if (pending) console.log(`[tachi] saving ${pending} pending writes…`);
    const force = setTimeout(() => { console.warn('[tachi:warn] shutdown timed out; exiting'); process.exit(1); }, 15_000);
    force.unref();
    close().then(() => process.exit(0), e => { console.warn('[tachi:warn] shutdown error', e); process.exit(1); });
  });
}
process.on('unhandledRejection', e => console.warn('[tachi:warn] unhandledRejection', e));
