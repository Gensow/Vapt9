import test from 'node:test';
import assert from 'node:assert/strict';
import { retainPreviousRoundLogs } from './log-utils.js';

test('advancing to round 2 keeps only round 1 logs', () => {
  const logs = [
    { text: 'round 1 start', round: 1 },
    { text: 'round 1 flip', round: 1 },
  ];
  assert.deepEqual(retainPreviousRoundLogs(logs, 1), logs);
});

test('advancing to round 4 removes rounds 1 and 2 and keeps round 3', () => {
  const logs = [
    { text: 'round 3 end', round: 3 },
    { text: 'round 2 flip', round: 2 },
    { text: 'round 1 start', round: 1 },
    { text: 'round 3 start', round: 3 },
  ];
  assert.deepEqual(retainPreviousRoundLogs(logs, 3), [logs[0], logs[3]]);
});

test('does not keep old entries without matching round metadata', () => {
  const logs = [{ text: 'legacy log' }, { text: 'round 3', round: 3 }];
  assert.deepEqual(retainPreviousRoundLogs(logs, 3), [{ text: 'round 3', round: 3 }]);
});
