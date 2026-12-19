export interface FieldWin {
  id: string;
  project: string;
  stars: string;
  badge: string;
  tone: 'merged' | 'fixed';
  ref: string;
  href: string;
  title: string;
  summary: string;
  alsoMerged?: readonly { ref: string; href: string }[];
}

export const fieldWins: readonly FieldWin[] = [
  {
    id: 'orca',
    project: 'Orca',
    stars: '194k+ ★',
    badge: '3 PRs MERGED',
    tone: 'merged',
    ref: 'stablyai/orca#73588',
    href: 'https://github.com/stablyai/orca/pull/73588',
    title: 'Cancelled bot run still posted to Slack; SSH retries fired past deadline',
    summary:
      'Cancelling a dispatched bot automation recorded runCancelled while its watcher still delivered results to Slack (#73588). Also fixed post-deadline SSH precheck retries (#73593) and lost Stop markers on ACP disconnect (#73595).',
    alsoMerged: [
      { ref: '#73593', href: 'https://github.com/stablyai/orca/pull/73593' },
      { ref: '#73595', href: 'https://github.com/stablyai/orca/pull/73595' },
    ],
  },
  {
    id: 'anything-llm',
    project: 'AnythingLLM',
    stars: '69k+ ★',
    badge: 'PR MERGED',
    tone: 'merged',
    ref: 'Mintplex-Labs/anything-llm#7649',
    href: 'https://github.com/Mintplex-Labs/anything-llm/pull/7649',
    title: 'Stop clicked in UI — next HTTP step still fired',
    summary:
      'After aborting an active agent flow, the UI reported cancellation while subsequent HTTP POST steps still launched in the background. Caught with an out-of-band HTTP ledger and fixed upstream.',
    alsoMerged: [
      { ref: '#7650 (non-streaming directOutput)', href: 'https://github.com/Mintplex-Labs/anything-llm/pull/7650' },
    ],
  },
  {
    id: 'cherry-studio',
    project: 'Cherry Studio',
    stars: '54k+ ★',
    badge: 'PR MERGED',
    tone: 'merged',
    ref: 'CherryHQ/cherry-studio#27485',
    href: 'https://github.com/CherryHQ/cherry-studio/pull/27485',
    title: 'Stale async upload read overwrote closed editor state',
    summary:
      'Closing or replacing an image upload left an in-flight read callback unguarded, allowing late async completion to mutate UI state after the user moved on.',
  },
  {
    id: 'mastra',
    project: 'Mastra',
    stars: '30k+ ★',
    badge: 'FIXED UPSTREAM',
    tone: 'fixed',
    ref: 'mastra-ai/mastra#33180',
    href: 'https://github.com/mastra-ai/mastra/issues/33180',
    title: 'Canceled workflow still retried steps & fired side effects',
    summary:
      'A canceled workflow run reported status "canceled" to callers while the retry loop kept re-running failed steps and executing downstream side effects. Reproduced with SurfaceLoom and closed as completed upstream.',
  },
];

export const releaseHighlights = [
  { icon: 'shield', label: 'Verdict Ledger', detail: 'Blocks swallowed assertions, ignored failed observations, and return false' },
  { icon: 'radio', label: 'createHttpLedger()', detail: 'Independent out-of-band HTTP side-effect ledger for browser & agent runs' },
  { icon: 'terminal', label: 'surfaceloom-mcp CLI', detail: 'Built-in doctor & verify commands with createV3Service' },
  { icon: 'spark', label: '5 Official Agent Skills', detail: 'audit (zero-dep) · author · adapter · verify · review' },
] as const;
