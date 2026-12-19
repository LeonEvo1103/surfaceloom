import { fieldWins } from './fieldWins';
import { showcase } from './showcase';

const incident = fieldWins.find(win => win.id === 'anything-llm')!;
const stop = {
  id: 'stop', label: 'Stop race', title: 'Side effect after Stop', decision: 'Stopped',
  status: 'Failed', note: 'An HTTP POST reached the server after cancellation.',
} as const;

export const cases = [stop, ...showcase] as const;
type EvidenceCase = typeof cases[number];

// Positions describe event order in the illustration, not measured latencies.
export const lanes = [
  { point: 14, name: 'Browser UI', icon: 'monitor', position: 'first' },
  { point: 37, name: 'Tool ledger', icon: 'stack', position: 'second' },
  { point: 60, name: 'Independent probe', icon: 'probe', position: 'third' },
] as const;

function count(value: string, unit: string) {
  return value === '?' ? 'Unknown' : value + ' ' + unit + (value === '1' ? '' : 's');
}

export function traceFor(item: EvidenceCase) {
  const isStop = item.id === 'stop';
  const source = isStop ? 'AnythingLLM #7649' : 'Reference case ' + item.id;
  const values = isStop
    ? { source, ui: item.decision, toolLedger: 'HTTP POST', independentProbe: 'Received' }
    : {
        source: 'Reference agent / ' + item.id, ui: item.decision,
        toolStarts: item.starts === '?' ? null : Number(item.starts),
        verifiedLocalEffects: item.effects === '?' ? null : Number(item.effects),
        completeLedger: item.complete,
      };
  const json = { illustrative: true, ...values, verdict: item.status, reason: item.note };
  const signals = [
    item.decision,
    isStop ? 'HTTP POST' : count(item.starts, 'start'),
    isStop ? 'Received' : count(item.effects, 'effect'),
  ];
  const notes = [
    'The UI shows “' + item.decision + '”. Check the tool ledger next.',
    isStop ? 'The next step started an HTTP POST.'
      : item.complete ? 'Tool starts recorded in the ledger — ' + item.starts + '.'
      : 'The ledger has no completion barrier.',
    isStop ? 'The server received the request after Stop.'
      : item.complete ? 'Verified changes to the local note store — ' + item.effects + '.'
      : 'Missing evidence leaves the effect count unknown.',
  ];
  return {
    source,
    upstream: isStop ? incident.href : undefined,
    meta: isStop ? 'Illustrative replay' : item.complete ? 'Complete ledger' : 'Incomplete ledger',
    marker: isStop ? 'STOP' : item.decision === 'Approved' ? 'APPROVE' : 'DENY',
    passed: item.status === 'Passed',
    unknown: !isStop && !item.complete,
    signals,
    steps: [
      { title: 'Awaiting decision', note: 'Replay the UI decision, tool activity and observed effect.' },
      ...lanes.map((lane, index) => ({ title: lane.name, note: notes[index] })),
      { title: item.title, note: item.note },
    ],
    json: JSON.stringify(json, null, 2).split(/("[a-zA-Z]+":)/g),
  };
}
