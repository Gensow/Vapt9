import test from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_DURATION_MS, hasHeldLongEnough, getButtonHoldDuration } from './hold-press.js';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const helper = readFileSync(new URL('./hold-press.js', import.meta.url), 'utf8');

test('default hold duration is 400ms and buttons can override it individually', () => {
  assert.equal(HOLD_DURATION_MS, 400);
  assert.equal(hasHeldLongEnough(100, 499), false);
  assert.equal(hasHeldLongEnough(100, 500), true);
  assert.equal(getButtonHoldDuration({ dataset: {} }), 400);
  assert.equal(getButtonHoldDuration({ dataset: { holdDurationMs: '250' } }), 250);
  assert.equal(getButtonHoldDuration({ dataset: { holdDurationMs: '700' } }), 700);
  assert.match(app, /durationMs: 400/);
});

test('start, next-round and alias choices use 250ms while STAY uses 700ms', () => {
  assert.match(html, /data-hold-action="start-game" data-hold-duration-ms="250"/);
  assert.match(html, /data-hold-action="stay" data-hold-duration-ms="700"/);
  assert.match(app, /data-hold-action="next-round" data-hold-duration-ms="250"/);
  assert.match(app, /data-hold-action="choice" data-hold-duration-ms="250" data-action="alias"/);
  assert.match(helper, /getButtonHoldDuration\(button, durationMs\)/);
  assert.match(helper, /state\.durationMs/);
});

test('hold duration rejects invalid timestamps', () => {
  assert.equal(hasHeldLongEnough(Number.NaN, 800), false);
  assert.equal(hasHeldLongEnough(100, Number.POSITIVE_INFINITY), false);
});

test('game-changing fixed buttons except reset require hold actions', () => {
  for (const action of ['start-game', 'flip', 'stay']) {
    assert.match(html, new RegExp(`data-hold-action="${action}"`));
  }
});

test('dynamic card choices and next-round button require hold actions', () => {
  assert.match(app, /data-hold-action="choice"/);
  assert.match(app, /data-hold-action="next-round"/);
});

test('pointer and keyboard releases cancel or confirm the press', () => {
  assert.match(helper, /pointerdown/);
  assert.match(helper, /pointerup/);
  assert.match(helper, /pointermove/);
  assert.match(helper, /pointercancel/);
  assert.match(helper, /keydown/);
  assert.match(helper, /keyup/);
  assert.match(helper, /hasHeldLongEnough/);
});

test('hold progress is the only visual cue and no duration text is displayed', () => {
  assert.match(css, /--hold-progress/);
  assert.match(css, /\.hold-action\.is-holding::after/);
  assert.doesNotMatch(html, /0\.7秒|長押し/);
  assert.doesNotMatch(app, /0\.7秒|長押し/);
  assert.doesNotMatch(css, /hold-hint/);
});

test('reset remains a normal click and retains the confirmation dialog', () => {
  assert.match(html, /id="restartBtn" class="ghost-button hidden"/);
  assert.doesNotMatch(html.match(/<button id="restartBtn"[^>]*>/)?.[0] ?? '', /data-hold-action|hold-action/);
  assert.match(app, /restartBtn'\)\.addEventListener\('click', returnToLobby\)/);
  assert.match(app, /confirm\('現在のゲームを終了して、設定画面に戻りますか？'\)/);
});

test('non-decision controls remain ordinary click controls', () => {
  assert.doesNotMatch(html, /id="rulesBtn"[^>]*data-hold-action/);
  assert.doesNotMatch(html, /id="clearLogBtn"[^>]*data-hold-action/);
  assert.match(app, /rulesBtn'\)\.addEventListener\('click'/);
  assert.match(app, /clearLogBtn'\)\.addEventListener\('click'/);
});


function makeHarness() {
  const listeners = new Map();
  const root = {
    visibilityState: 'visible',
    defaultView: { addEventListener() {}, removeEventListener() {} },
    addEventListener(type, callback) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(callback);
    },
    emit(type, event) {
      for (const callback of listeners.get(type) ?? []) callback(event);
    },
  };
  const classes = new Set();
  const styles = new Map();
  const button = {
    disabled: false,
    dataset: { holdAction: 'flip' },
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
      contains: (name) => classes.has(name),
    },
    style: {
      setProperty: (name, value) => styles.set(name, value),
      removeProperty: (name) => styles.delete(name),
      getPropertyValue: (name) => styles.get(name) ?? '',
    },
    getAttribute: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 50 }),
    closest: (selector) => selector === '[data-hold-action]' ? button : null,
    focus: () => {},
    setPointerCapture: () => {},
  };
  return { root, button };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pointerEvent = (pointerId, x = 50, y = 25) => ({
  target: null, pointerId, pointerType: 'touch', button: 0, clientX: x, clientY: y,
  preventDefault() {},
});

test('pointer press released before the threshold does not confirm', async () => {
  const { root, button } = makeHarness();
  let count = 0;
  const dispose = (await import('./hold-press.js')).installHoldToConfirm({ root, onConfirm: () => count++, durationMs: 40 });
  const down = pointerEvent(1); down.target = button;
  root.emit('pointerdown', down);
  await wait(12);
  root.emit('pointerup', pointerEvent(1));
  await wait(45);
  assert.equal(count, 0);
  assert.equal(button.classList.contains('is-holding'), false);
  dispose();
});

test('holding continuously through the threshold confirms exactly once', async () => {
  const { root, button } = makeHarness();
  let count = 0;
  const { installHoldToConfirm } = await import('./hold-press.js');
  const dispose = installHoldToConfirm({ root, onConfirm: () => count++, durationMs: 25 });
  const down = pointerEvent(2); down.target = button;
  root.emit('pointerdown', down);
  await wait(40);
  root.emit('pointerup', pointerEvent(2));
  assert.equal(count, 1);
  dispose();
});

test('moving outside the button cancels the hold', async () => {
  const { root, button } = makeHarness();
  let count = 0;
  const { installHoldToConfirm } = await import('./hold-press.js');
  const dispose = installHoldToConfirm({ root, onConfirm: () => count++, durationMs: 25 });
  const down = pointerEvent(3); down.target = button;
  root.emit('pointerdown', down);
  root.emit('pointermove', pointerEvent(3, 140, 25));
  await wait(35);
  assert.equal(count, 0);
  assert.equal(button.classList.contains('is-holding'), false);
  dispose();
});
