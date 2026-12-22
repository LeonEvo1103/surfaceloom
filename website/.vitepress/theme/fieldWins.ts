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
    stars: '197k+ ★',
    badge: '10 CONSISTENCY PRs',
    tone: 'merged',
    ref: 'stablyai/orca#74774',
    href: 'https://github.com/stablyai/orca/pull/74774',
    title: 'Outcome truth, cancellation, cleanup failures & cross-layer state sync',
    summary:
      '10 execution-consistency PRs merged in stablyai/orca (part of 31 total landed fixes as a Top-30 all-time contributor): failed Claude/Codex turns reported as completed (#74774), cancelled bot result delivery (#73588), post-deadline SSH retries (#73593), ACP disconnect Stop markers (#73595), VM destroy cleanup failures (#74049), pending MCP teardown (#74089, #74091), queued bot runs (#74015), and main-to-renderer layout/resume sync (#74976, #76376).',
    alsoMerged: [
      { ref: '#73588', href: 'https://github.com/stablyai/orca/pull/73588' },
      { ref: '#73593', href: 'https://github.com/stablyai/orca/pull/73593' },
      { ref: '#74049', href: 'https://github.com/stablyai/orca/pull/74049' },
      { ref: '#74976', href: 'https://github.com/stablyai/orca/pull/74976' },
      { ref: '#76376', href: 'https://github.com/stablyai/orca/pull/76376' },
    ],
  },
  {
    id: 'lobehub',
    project: 'LobeHub',
    stars: '86k+ ★',
    badge: 'PR MERGED',
    tone: 'merged',
    ref: 'lobehub/lobehub#25391',
    href: 'https://github.com/lobehub/lobehub/pull/25391',
    title: 'Duplicate tool approvals & Stop ignored before persistence',
    summary:
      'Prevented concurrent tool approval triggers from duplicating execution and ensured Stop cancels the active agent run before persisting stale state.',
  },
  {
    id: 'anything-llm',
    project: 'AnythingLLM',
    stars: '69k+ ★',
    badge: '2 PRs MERGED',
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
    badge: '4 FIXED UPSTREAM',
    tone: 'fixed',
    ref: 'mastra-ai/mastra#33180',
    href: 'https://github.com/mastra-ai/mastra/issues/33180',
    title: 'Canceled workflow still retried steps & abort closed stream before side effects settled',
    summary:
      'Four runtime & cancellation bugs reproduced with SurfaceLoom and fixed upstream by maintainers: canceled workflow step retries (#33354), stuck approval error state (#33216), stale thread-switch responses (#34011), and premature cancel idle hiding in-flight side effects (#34022).',
    alsoMerged: [
      { ref: '#33216', href: 'https://github.com/mastra-ai/mastra/pull/33216' },
      { ref: '#34011', href: 'https://github.com/mastra-ai/mastra/pull/34011' },
      { ref: '#34022', href: 'https://github.com/mastra-ai/mastra/pull/34022' },
    ],
  },
];

export const releaseHighlights = [
  { icon: 'shield', label: 'Verdict Ledger', detail: 'Blocks swallowed assertions, ignored failed observations, and return false' },
  { icon: 'radio', label: 'createHttpLedger()', detail: 'Independent out-of-band HTTP side-effect ledger for browser & agent runs' },
  { icon: 'terminal', label: 'surfaceloom-mcp CLI', detail: 'Built-in doctor & verify commands with createV3Service' },
  { icon: 'spark', label: '5 Official Agent Skills', detail: 'audit (zero-dep) · author · adapter · verify · review' },
] as const;
