import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const app = readFileSync(new URL("./app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

test("rules button is in the header before reset and is available before game start", () => {
  const rules = html.indexOf('id="rulesBtn"');
  const reset = html.indexOf('id="restartBtn"');
  assert.ok(rules >= 0);
  assert.ok(reset > rules);
  assert.match(html, /id="lobbyScreen"/);
  assert.match(html, /id="gameScreen"/);
  assert.doesNotMatch(html.slice(0, html.indexOf('<main')), /rulesBtn[^>]*hidden/);
});

test("rules dialog contains game flow, card effects, scoring, and glossary", () => {
  assert.match(html, /id="rulesDialog"/);
  assert.match(html, /ゲームの準備/);
  assert.match(html, /ラウンドの進め方/);
  assert.match(html, /カードの効果/);
  assert.match(html, /得点と勝利条件/);
  assert.match(html, /用語/);
  assert.match(html, /Dと重複カード/);
  assert.match(html, /対象プレイヤーの席順が小さい方から順に処理/);
});

test("rules dialog can be opened and closed from its controls and backdrop", () => {
  assert.match(app, /rulesDialog\.showModal\(\)/);
  assert.match(app, /closeRulesBtn/);
  assert.match(app, /rulesDoneBtn/);
  assert.match(app, /event\.target === rulesDialog/);
});

test("the old generic action hint is removed and current hand is rendered", () => {
  assert.doesNotMatch(app, /もう1枚めくって得点を伸ばすか/);
  assert.match(html, /id="currentHand"/);
  assert.match(app, /現在の手札：/);
  assert.match(app, /roundCards\.map\(card => card\.declaredAs \?\? card\.face\)/);
});

test("current hand styling remains readable on narrow screens", () => {
  assert.match(css, /\.current-hand/);
  assert.match(css, /@media\(max-width:700px\)/);
});


test('lobby hero copy matches the user-provided index reference', () => {
  assert.match(html, /<h1>ギリギリを、<span>見極めろ。<\/span><\/h1>/);
  assert.match(html, /1枚ずつめくり、数字を集める。重複すればバースト。<br>250点を超えて、勝利を掴め。/);
});


test('lobby UI advertises 2–12 playable players and 3–8 recommended players', () => {
  assert.match(html, /4 \/ 12/);
  assert.match(html, /2～12人でプレイできます。推奨人数は3～8人です。/);
  assert.match(app, /playerNames\.length<MAX_PLAYERS/);
  assert.match(app, /playerNames\.length>MAX_PLAYERS/);
});

test('player cards show randomized seat numbers in current engine order', () => {
  assert.match(app, /view\.players\.map\(\(player, seatIndex\)=>/);
  assert.match(app, /class="player-seat"/);
  assert.match(app, /SEATS_RANDOMIZED/);
});

test('mobile player board stays in two columns and keeps a compact horizontal card rail', () => {
  assert.match(css, /\.players-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.mini-cards\{[^}]*flex-wrap:nowrap/s);
  assert.match(css, /\.has-active-turn \.action-panel/);
  assert.match(css, /grid-template-areas:[^;]*players[^;]*play/s);
});


test('document and header identify the current online build and expose local/online modes', () => {
  assert.match(html, /<title>Vapt9 — Online Play v0\.14\.0<\/title>/);
  assert.match(html, /ONLINE PLAY <b>v0\.14\.0<\/b>/);
  assert.match(html, /id=\"localModeBtn\"/);
  assert.match(html, /id=\"onlineModeBtn\"/);
  assert.match(html, /id=\"onlineRoomCode\"/);
  assert.match(html, /src=\"online-config.js\"/);
});


test('target options are ordered by seat but labelled with actual names and submitted by ID', () => {
  assert.match(app, /orderTargetOptions\(choice\.options, game\.players, actorId\)/);
  assert.match(app, /targetChoiceLabel\(option, actorId, orderedTargets\)/);
  assert.match(app, /data-target=\"\$\{escapeHtml\(option\.id\)\}\"/);
  assert.match(app, /targetId: button\.dataset\.target/);
  assert.match(app, /target-option-label/);
  assert.match(app, /is-self-target/);
});

test('neon-mint is applied to yellow long-hold decision buttons only', () => {
  assert.match(css, /--action-mint:#02e8d0/i);
  assert.match(css, /\.primary-button\.hold-action/);
  assert.match(css, /\.flip-button\.hold-action/);
  assert.match(css, /\.next-round-button\.hold-action/);
  assert.match(css, /--hold-indicator:var\(--accent\)/);
});


test('Vapt9 success log shows the completed hand instead of a +20 score message', () => {
  assert.match(app, /case 'VAPT9_SUCCESS': return `\$\{actor\}がヴァプチ9達成！ \$\{\(event\.hand \|\| \[\]\)\.join\(','\)\}`/);
  assert.doesNotMatch(app, /ヴァプチ9達成！ \+20点/);
});


test('rules popup explains sequential effect resolution and ascending-seat child resolution', () => {
  assert.match(html, /それぞれ対象の選択と効果の適用を完了してから次の効果へ進みます/);
  assert.match(html, /対象プレイヤーの席順が小さい方から順に処理します/);
});


test('card 1 help only explains exchange eligibility and effect reactivation', () => {
  const cardOne = html.match(/<div><b>1<\/b><p>([\s\S]*?)<\/p><\/div>/)?.[1] ?? '';
  assert.ok(cardOne.includes('獲得時効果は再発動しません'));
  assert.doesNotMatch(cardOne, /数字表記|表示は変更/);
});

test('online game screen provides a room exit/close control after the game ends', () => {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  assert.match(html, /id="onlineGameLeaveBtn"/);
  assert.match(app, /game\.phase !== 'finished'/);
  assert.match(app, /onlineSession\?\.playerId === game\.hostId \? 'ルームを閉じる' : 'ルームを退出'/);
  assert.match(app, /handleOnlineRoomClosed/);
});

test('online non-host clients wait instead of receiving the host-only next-round action', () => {
  const app = readFileSync(new URL('./app.js', import.meta.url), 'utf8');
  assert.match(app, /const canStartNextRound = !isOnline \|\| onlineSession\?\.playerId === game\.hostId/);
});
