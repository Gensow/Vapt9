import test from 'node:test';
import assert from 'node:assert/strict';
import { orderTargetOptions, targetChoiceLabel } from './target-choice-utils.js';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

const players = [
  { id: 'pA', name: 'Player 1' },
  { id: 'pB', name: 'Player 4' },
  { id: 'pC', name: 'Player 2' },
  { id: 'pD', name: 'Player 3' },
  { id: 'pE', name: 'Player 5' },
];

test('target options are ordered strictly by seat number, including self in natural position', () => {
  const options = ['pD', 'pE', 'pA', 'pC', 'pB'].map((id) => ({
    id, name: players.find((player) => player.id === id).name,
  }));
  const ordered = orderTargetOptions(options, players, 'pC');
  assert.deepEqual(ordered.map((option) => option.id), ['pA', 'pB', 'pC', 'pD', 'pE']);
  assert.deepEqual(ordered.map((option) => option.seatNumber), [1, 2, 3, 4, 5]);
});

test('self remains first when seated first', () => {
  const ordered = orderTargetOptions(players.map((player) => ({ ...player })), players, 'pA');
  assert.deepEqual(ordered.map((option) => option.id), ['pA', 'pB', 'pC', 'pD', 'pE']);
});

test('self remains in the middle when seated in the middle', () => {
  const ordered = orderTargetOptions(players.map((player) => ({ ...player })).reverse(), players, 'pC');
  assert.deepEqual(ordered.map((option) => option.id), ['pA', 'pB', 'pC', 'pD', 'pE']);
});

test('target labels use actual player names and append self marker only to self', () => {
  const options = [
    { id: 'pA', name: 'Player 1', seatNumber: 1 },
    { id: 'pC', name: 'Player 2', seatNumber: 3 },
  ];
  assert.equal(targetChoiceLabel(options[0], 'pC', options), 'Player 1 を指定');
  assert.equal(targetChoiceLabel(options[1], 'pC', options), 'Player 2(自分) を指定');
});

test('target labels support custom names and preserve the self marker', () => {
  const options = [
    { id: 'alice-id', name: 'Alice', seatNumber: 1 },
    { id: 'host-id', name: 'Host', seatNumber: 3 },
  ];
  assert.equal(targetChoiceLabel(options[0], 'host-id', options), 'Alice を指定');
  assert.equal(targetChoiceLabel(options[1], 'host-id', options), 'Host(自分) を指定');
});

test('duplicate display names are disambiguated by seat while retaining natural order', () => {
  const options = [
    { id: 'a', name: 'Alex', seatNumber: 4 },
    { id: 'b', name: 'Alex', seatNumber: 1 },
  ];
  const ordered = orderTargetOptions(options, [{ id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'a' }], 'a');
  assert.deepEqual(ordered.map((option) => option.id), ['b', 'a']);
  assert.equal(targetChoiceLabel(ordered[0], 'a', ordered), 'Alex（席1） を指定');
  assert.equal(targetChoiceLabel(ordered[1], 'a', ordered), 'Alex（席4）(自分) を指定');
});

test('target choices display names but submit immutable player IDs', () => {
  assert.match(app, /orderTargetOptions\(choice\.options, game\.players, actorId\)/);
  assert.match(app, /targetChoiceLabel\(option, actorId, orderedTargets\)/);
  assert.match(app, /data-target="\$\{escapeHtml\(option\.id\)\}"/);
  assert.match(app, /targetId: button\.dataset\.target/);
  assert.match(app, /is-self-target/);
});

test('self target label uses neon mint and remains mint on hover/focus', () => {
  assert.match(css, /\.choice-option\.target-choice-option\.is-self-target\{[\s\S]*?color:#02e8d0/i);
  assert.match(css, /\.choice-option\.target-choice-option\.is-self-target \.target-option-label\{color:#02e8d0\}/i);
  assert.match(css, /\.choice-option\.target-choice-option\.is-self-target:hover,[\s\S]*?color:#02e8d0/i);
  const selfRule = css.match(/\.choice-option\.target-choice-option\.is-self-target\{([^}]+)\}/)?.[1] ?? '';
  assert.doesNotMatch(selfRule, /var\(--accent\)/);
});

test('card 1 exchange UI omits redundant alias-display note', () => {
  assert.doesNotMatch(app, /表記は変更されません/);
  assert.doesNotMatch(html, /獲得時の数字表記も変わりません/);
  assert.match(app, /<small class="option-detail">\$\{option\.points\}p<\/small>/);
});

test('page identifies Online Play v0.15.0 and exposes online/local modes', () => {
  assert.match(html, /Online Play v0\.15\.0/);
  assert.match(html, /id="onlineModeBtn"/);
  assert.match(html, /id="localModeBtn"/);
});
