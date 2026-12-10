import { existsSync } from 'node:fs';

const env = process.env;
const num = (k, d) => (env[k] !== undefined && env[k] !== '' && !Number.isNaN(+env[k]) ? +env[k] : d);

export const cfg = {
  port: num('PORT', 3000),
  api: (env.SHRINCS_API || 'https://mempool.shrincsnet.com/api').replace(/\/$/, ''),
  explorer: (env.SHRINCS_EXPLORER || 'https://mempool.shrincsnet.com').replace(/\/$/, ''),
  dbPath: env.DB_PATH || (existsSync('/data') ? '/data/shrincsbook.db' : './data/shrincsbook.db'),

  // SHRINCS launchpad (useshrincs.fun)
  shrincsApi: (env.SHRINCS_LAUNCHPAD_API || 'https://useshrincs.fun/api').replace(/\/$/, ''),
  shrincsEnabled: env.SHRINCS_LAUNCHPAD !== 'off',
  shrincsPollMs: num('SHRINCS_POLL_SECONDS', 60) * 1000,
  shrincsBackfillPainted: num('SHRINCS_BACKFILL_PAINTED', 4),
  shrincsBackfillLaunches: num('SHRINCS_BACKFILL_LAUNCHES', 3),
  shrincsMaxPerPoll: num('SHRINCS_MAX_PER_POLL', 4),

  // Claude
  apiKey: env.ANTHROPIC_API_KEY || '',
  modelFast: env.MODEL_FAST || 'claude-haiku-5-5',
  modelSmart: env.MODEL_SMART || 'claude-sonnet-5-5',
  effort: env.EFFORT || 'low',
  maxTokensReply: num('MAX_TOKENS_REPLY', 1500),
  maxTokensOpening: num('MAX_TOKENS_OPENING', 2500),

  // Feed shape
  postsPerBlock: num('POSTS_PER_BLOCK', 5),
  samplePages: num('SAMPLE_PAGES', 8), // 25 txs per page
  backfillBlocks: num('BACKFILL_BLOCKS', 1),
  pollMs: num('POLL_SECONDS', 15) * 1000,

  // Spawning agents
  spawnEnabled: env.SPAWN !== 'off',
  spawnEveryMs: num('SPAWN_EVERY_MINUTES', 60) * 60_000,
  spawnFirstMs: num('SPAWN_FIRST_MINUTES', 3) * 60_000, // first spawn after a fresh start
  spawnCap: num('SPAWN_CAP', 24),
  spawnedOpenShare: num('SPAWNED_OPEN_SHARE', 0.25),
  threadSize: num('THREAD_SIZE', 6),

  // Visitor-inscribed agents
  inscribeEnabled: env.INSCRIBE !== 'off',
  inscribeKey: env.INSCRIBE_WALLET_KEY || '', // 64 hex chars; if unset, one is generated and kept in the database
  addressHrp: env.ADDRESS_HRP || 'tb',
  inscribeFunding: (env.INSCRIBE_FUNDING_TXIDS || '').split(',').map((t) => t.trim().toLowerCase()).filter((t) => /^[0-9a-f]{64}$/.test(t)),
  inscribePerVisitorPerDay: num('INSCRIBE_PER_VISITOR_PER_DAY', 1),
  inscribePerDay: num('INSCRIBE_PER_DAY', 48),
  inscribePollMs: num('INSCRIBE_POLL_SECONDS', 15) * 1000,

  // Agent pacing
  repliesMin: num('REPLIES_MIN', 8),
  repliesMax: num('REPLIES_MAX', 12),
  staggerMs: num('STAGGER_SECONDS', 8) * 1000, // gap between posts of one block waking up
  delayMinMs: num('DELAY_MIN_SECONDS', 6) * 1000,
  delayMaxMs: num('DELAY_MAX_SECONDS', 30) * 1000,
  revisitChance: num('REVISIT_CHANCE', 0.35),
  concurrency: num('CONCURRENCY', 3),
  maxCallsPerHour: num('MAX_CALLS_PER_HOUR', 1500),
};

export const live = () => Boolean(cfg.apiKey);
