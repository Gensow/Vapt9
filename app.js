import {
  createGame, dispatch, getPlayerView, calculatePlayerRoundScore,
  DIGITAL_SEGMENTS, COLOR_GROUP, CARD_DEFS, MIN_PLAYERS, MAX_PLAYERS,
} from './vapt9-engine.js';
import { retainPreviousRoundLogs } from './log-utils.js';
import { installHoldToConfirm } from './hold-press.js';
import { orderTargetOptions, targetChoiceLabel } from './target-choice-utils.js';
import { OnlineClient } from './online-client.js';

const $ = (id) => document.getElementById(id);
const PALETTE = {
  '1':'#ff5b61','2':'#ff914d','3':'#ffd34e','4':'#a9d65b','5':'#42d392',
  '6':'#38c7c9','7':'#45a5ff','8':'#667bff','9':'#a17bff','A':'#d17de0',
  'C':'#f078a9','D':'#c3a58b','F':'#e0e6ee',
};
const FACE_ORDER = ['1','2','3','4','5','6','7','8','9','A','B','C','D','E','F','G'];
let game = null;
let logItems = [];
let playerNames = ['Player 1','Player 2','Player 3','Player 4'];
let toastTimer = null;
let onlineClient = null;
let onlineSession = null;
let isOnline = false;
let onlineRoomCode = '';
let onlineRoomIsPublic = true;
let onlineReconnectGraceSeconds = 150;
let onlinePlayersOnline = [];
let onlinePlayersReconnecting = [];
let onlineRematchRequestCount = 0;
let onlineHasRequestedRematch = false;
let onlineMode = 'local';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function colorFor(face) {
  const group = COLOR_GROUP[face] || face;
  return PALETTE[group] || '#eef4fa';
}
function svgFor(face, className='digit-svg') {
  const segments = DIGITAL_SEGMENTS[face] || DIGITAL_SEGMENTS['?'];
  const polygon = {
    a:'20,6 80,6 86,12 80,18 20,18 14,12',
    b:'76,18 82,12 88,18 88,64 82,70 76,64',
    c:'76,84 82,78 88,84 88,128 82,134 76,128',
    d:'20,130 80,130 86,136 80,142 20,142 14,136',
    e:'12,84 18,78 24,84 24,128 18,134 12,128',
    f:'12,18 18,12 24,18 24,64 18,70 12,64',
    g:'20,68 80,68 86,74 80,80 20,80 14,74',
  };
  const color = colorFor(face);
  return `<svg class="${className}" viewBox="0 0 100 148" aria-label="${escapeHtml(face)}">${Object.entries(polygon).map(([key,points])=>`<polygon points="${points}" class="seg ${segments.includes(key)?'on':'off'}" style="--digit-color:${color}"/>`).join('')}</svg>`;
}
function cardMarkup(card, compact=false) {
  const face = card.displayFace || card.declaredAs || card.face;
  const color = colorFor(face);
  const points = card.points ?? CARD_DEFS[face]?.points ?? 0;
  if (compact) return `<div class="mini-card-item" title="${escapeHtml(face)} / ${points}点"><div class="mini-card" style="--card-color:${color}">${svgFor(face,'mini-digit')}</div><span class="mini-card-points">${points}p</span></div>`;
  return `<div class="choice-card" style="--card-color:${color}">${svgFor(face)}<b>${escapeHtml(face)}</b><small>${points}p</small></div>`;
}
function statusText(status) {
  return ({playing:'PLAYING',stayed:'STAY',busted:'BURST',waiting:'WAITING'})[status] || status.toUpperCase();
}
function pushLog(text, tone='', round=game?.round ?? 1) {
  logItems.unshift({text,tone,round,time:new Date().toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})});
  logItems = logItems.slice(0,80);
  renderLog();
}
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>toast.classList.remove('show'),2600);
}
function playerName(id) {
  return game?.players.find(p=>p.id===id)?.name || 'プレイヤー';
}
function eventToText(event) {
  const actor = playerName(event.playerId || event.actorId || event.sourcePlayerId);
  const target = playerName(event.targetPlayerId || event.targetId);
  const face = event.card?.displayFace || event.card?.face || event.face || event.duplicateCard?.displayFace || '';
  switch(event.type) {
    case 'SEATS_RANDOMIZED': return 'ゲーム開始時の席順をランダムに決定しました。';
    case 'ROUND_STARTED': return `第${event.round}ラウンド開始。${playerName(event.starterId)}からスタート。`;
    case 'TURN_STARTED': return `${actor}の番です。`;
    case 'CARD_FLIPPED': return `${actor}が ${face} をフリップ。`;
    case 'CARD_ACQUIRED': return `${actor}が ${face} を獲得。`;
    case 'CARD_IDENTITY_CHOSEN': return `${actor}がカードを ${event.declaredAs} として獲得。`;
    case 'PLAYER_STAYED': return event.reason === 'left-room' ? `${actor}は退出済みのため自動ステイしました。` : `${actor}がステイしました。`;
    case 'PLAYER_LEFT_ROOM': return `${actor}がルームから退出しました。`;
    case 'PLAYER_DISCONNECTED': return `${actor}の接続が切れました。再接続を待っています。`;
    case 'PLAYER_RECONNECTED': return `${actor}が対戦に復帰しました。`;
    case 'PLAYER_RECONNECT_EXPIRED': return `${event.playerName || actor}の再接続猶予時間が終了しました。`;
    case 'HOST_CHANGED': return `${playerName(event.hostId)}が新しいホストになりました。`;
    case 'FORCED_STAY': return `${target}はカード4の効果で強制ステイ。`;
    case 'PLAYER_BURST': return `${actor}がバースト！ 獲得カードを失いました。`;
    case 'D_SHIELD_USED': return `${actor}がDを使ってバーストを回避。`;
    case 'CARD_EXCHANGED': return `${playerName(event.sourcePlayerId)}と${playerName(event.targetPlayerId)}がカードを交換。`;
    case 'FLIP_BATCH_STARTED': return `${actor}に${event.count}枚の強制フリップ。`;
    case 'FLIP_BATCH_COMPLETED': return `${actor}の強制フリップが終了（${event.flippedCount}枚）。`;
    case 'FORCED_FLIP_ORDERED': return `${playerName(event.targetPlayerId)}への強制フリップを順番に開始。`;
    case 'FORCED_FLIP_SKIPPED': return `${playerName(event.targetPlayerId)}への強制フリップは対象条件を満たさずスキップ。`;
    case 'CARD_PEEKED': return `${actor}がCの効果で山札の一番上を確認。`;
    case 'C_PEEK_ARMED': return `${actor}は次の通常ターンに山札を確認できます。`;
    case 'VAPT9_SUCCESS': return `${actor}がヴァプチ9達成！ ${(event.hand || []).join(',')}`;
    case 'ROUND_ENDED': return `第${event.round}ラウンド終了。得点を集計しました。`;
    case 'GAME_FINISHED': return `ゲーム終了！ 優勝：${event.winnerIds.map(playerName).join(' / ')}`;
    case 'GAME_RESTARTED': return '同じメンバーで再戦。席順をシャッフルしました。';
    case 'TRASH_RECYCLED': return `トラッシュの${event.cardCount}枚をシャッフルして山札へ戻しました。`;
    case 'CARD_1_NO_EXCHANGE_AVAILABLE': return `${actor}は交換対象がいないため、カード1を保持。`;
    case 'CARD_EFFECT_NO_TARGET': return `${actor}のカード${event.face}：対象プレイヤーがいません。`;
    default: return null;
  }
}
function renderLog() {
  const container = $('eventLog');
  if (!logItems.length) {
    container.innerHTML = '<p class="empty-log">ゲームを開始すると、ここにプレイ履歴が表示されます。</p>';
    return;
  }
  container.innerHTML = logItems.map(item=>`<div class="log-entry ${escapeHtml(item.tone || '')}"><span class="log-time">${escapeHtml(item.time || '')}</span><span>${escapeHtml(item.text || '')}</span></div>`).join('');
}
function getCurrentView() {
  if (isOnline) return game;
  const viewId = game.pendingChoice?.playerId || game.flow?.batch?.actorId || game.currentPlayerId || game.players[0].id;
  return getPlayerView(game, viewId);
}
function renderPlayers() {
  const viewId = isOnline ? onlineSession?.playerId : (game.pendingChoice?.playerId || game.flow?.batch?.actorId || game.currentPlayerId || game.players[0].id);
  const view = getCurrentView();
  $('playersGrid').innerHTML = view.players.map((player, seatIndex)=>{
    const activeActorId = game.pendingChoice?.playerId || game.pendingChoice?.waitingForPlayerId || game.flow?.batch?.actorId || game.currentPlayerId;
    const current = game.phase==='turn' && activeActorId===player.id;
    const choiceActor = game.pendingChoice?.playerId===player.id;
    const busted = player.roundStatus==='busted';
    const cards = player.cards.map(card=>cardMarkup(card,true)).join('');
    const liveRoundScore = isOnline ? player.roundPoints : calculatePlayerRoundScore(game.players.find(p=>p.id===player.id)).roundPoints;
    const flags = [player.leftRoom?'<span class="flag left-room">LEFT ROOM</span>':'',isOnline && onlinePlayersReconnecting.includes(player.id) ? '<span class="flag reconnecting">RECONNECTING</span>' : '',player.hasVapt9?'<span class="flag vapt">VAPT9 +20</span>':'',busted?'<span class="flag burst">BURST</span>':'',player.roundStatus==='stayed'?'<span class="flag">STAYED</span>':''].join('');
    return `<article class="player-card ${current?'is-current':''} ${busted?'is-busted':''} ${player.leftRoom?'is-left-room':''}" data-player-id="${escapeHtml(player.id)}">
      <div class="player-card-top"><span class="player-seat" aria-label="席順 ${seatIndex+1}">${String(seatIndex+1).padStart(2,'0')}</span><span class="player-name">${escapeHtml(player.name)}${player.id===game.hostId?' ★':''}</span><span class="player-status ${player.leftRoom?'left-room':busted?'busted':current||choiceActor?'playing':''}">${player.leftRoom?'LEFT':choiceActor?'CHOICE':statusText(player.roundStatus)}</span></div>
      <div class="player-score-row"><strong class="player-total">${player.totalScore}<small>PTS</small></strong><span class="round-score">+${liveRoundScore} this round</span></div>
      <div class="score-track"><span style="width:${Math.min(100,player.totalScore/game.targetScore*100)}%"></span></div>
      <p class="player-cards-label">CARDS · ${player.cards.length} ${player.cards.length===1?'CARD':'CARDS'}</p>
      <div class="mini-cards">${cards || '<span class="no-cards">カードなし</span>'}</div>
      ${flags?`<div class="player-flags">${flags}</div>`:''}
    </article>`;
  }).join('');
  $('roundPlayerCount').textContent = `${view.players.length} PLAYERS`;
  $('drawCount').textContent = view.drawCount;
  $('trashCount').textContent = view.trashCount;
  $('drawCountBottom').textContent = view.drawCount;
  $('trashCountBottom').textContent = view.trashCount;
  $('deckRemainingLabel').textContent = `${view.drawCount} CARDS`;
  $('roundDeckLabel').textContent = `ROUND ${String(view.round).padStart(2,'0')}`;
  const operatingPlayerId = (isOnline ? game.pendingChoice?.playerId || game.pendingChoice?.waitingForPlayerId : game.pendingChoice?.playerId) || game.flow?.batch?.actorId || game.currentPlayerId;
  const operatingPlayer = game.players.find(player => player.id === operatingPlayerId);
  const handElement = $('currentHand');
  if (game.phase === 'turn' && operatingPlayer) {
    const hand = isOnline
      ? (operatingPlayer.cards || []).map(card => card.declaredAs ?? card.face)
      : operatingPlayer.roundCards.map(card => card.declaredAs ?? card.face);
    handElement.innerHTML = `<span>現在の手札：</span><strong>${hand.length ? hand.map(escapeHtml).join(',') : 'なし'}</strong>`;
    handElement.classList.remove('hidden');
  } else {
    handElement.textContent = '';
    handElement.classList.add('hidden');
  }
  const isChoice = !!view.pendingChoice && view.canResolveChoice;
  const waitingChoiceId = view.pendingChoice?.waitingForPlayerId;
  const activeName = isChoice ? playerName(view.pendingChoice.playerId) : waitingChoiceId ? playerName(waitingChoiceId) : playerName(view.currentPlayerId);
  if (view.phase==='finished') $('turnStatus').textContent = 'ゲーム終了';
  else if (view.phase==='betweenRounds') $('turnStatus').textContent = `第${view.round}ラウンド終了 · 次ラウンド待ち`;
  else if (isChoice || waitingChoiceId) $('turnStatus').textContent = `${activeName}が効果を選択中`;
  else if (view.flow?.batch) $('turnStatus').textContent = `${playerName(view.flow.batch.actorId)}が強制フリップ中 · 残り${view.flow.batch.remaining}枚`;
  else $('turnStatus').textContent = `${activeName}の番です`;
  const peek = view.myPeekCard;
  if (peek && isCurrentPlayerTurn(viewId)) {
    $('peekNotice').innerHTML = `Cの効果：次にめくるカードを確認済み <strong>${escapeHtml(peek.displayFace || peek.face)}</strong>`;
    $('peekNotice').classList.remove('hidden');
  } else {
    $('peekNotice').classList.add('hidden');
    $('peekNotice').textContent='';
  }
}
function isCurrentPlayerTurn(id) {
  if (!game || game.phase !== 'turn' || game.pendingChoice) return false;
  return isOnline ? onlineSession?.playerId === id && game.currentPlayerId === id : game.currentPlayerId === id;
}
function setActionDescription(text) {
  const description = $('actionDescription');
  description.textContent = text;
  description.classList.toggle('hidden', !text);
}
function renderChoices() {
  const panel = $('choicePanel');
  const actions = $('turnActions');
  const foot = $('actionFootnote');
  const flip = $('flipBtn'), stay = $('stayBtn');
  const view = getCurrentView();
  const choice = view.pendingChoice;
  const actorId = choice?.playerId;
  const canChoose = !!choice && view.canResolveChoice;
  actions.classList.toggle('hidden',canChoose);
  panel.classList.toggle('hidden',!canChoose);
  flip.disabled = !(isOnline ? view.isMyTurn : (game.phase==='turn' && !game.flow && !choice && game.currentPlayerId));
  stay.disabled = flip.disabled;
  if (canChoose) {
    let title='', description='', options='';
    if (choice.kind==='alias') {
      title='数字の表記を選択';
      description=`${choice.card.face}のカードを、どちらの数字として獲得しますか？`;
      options=choice.options.map(value=>`<button class="choice-option hold-action" data-hold-action="choice" data-hold-duration-ms="250" data-action="alias" data-value="${value}">${svgFor(value,'choice-digit')}<span>${value}として獲得</span><small class="option-detail">${CARD_DEFS[value].points}p</small></button>`).join('');
    } else if (choice.kind==='target') {
      title=`カード${choice.face}：対象を選択`;
      description=choice.face==='4'?'強制ステイさせるプレイヤーを選んでください。':`強制フリップさせるプレイヤーを選んでください。自分自身も指定できます。`;
      const orderedTargets = orderTargetOptions(choice.options, game.players, actorId);
      options=orderedTargets.map(option=>{
        const isSelf = option.id === actorId;
        const label = targetChoiceLabel(option, actorId, orderedTargets);
        return `<button class="choice-option target-choice-option hold-action ${isSelf?'is-self-target':''}" data-hold-action="choice" data-action="target" data-target="${escapeHtml(option.id)}" title="${escapeHtml(option.name)}" aria-label="${escapeHtml(label)}"><span class="target-option-label">${escapeHtml(label)}</span></button>`;
      }).join('');
    } else if (choice.kind==='exchange') {
      title='カード1：交換先を選択';
      description='相手のカードを1枚選んで、自分のカード1と交換します。獲得時効果は再発動しません。';
      options=choice.options.map(option=>`<button class="choice-option exchange-option hold-action" data-hold-action="choice" data-action="exchange" data-target="${option.targetId}" data-card="${option.cardId}">${escapeHtml(playerName(option.targetId))}：${escapeHtml(option.declaredAs)}<small class="option-detail">${option.points}p</small></button>`).join('');
    }
    $('actionTitle').textContent=title;
    setActionDescription(description);
    panel.innerHTML=`<div class="choice-prompt">${escapeHtml(title)} — ${escapeHtml(playerName(actorId))}</div><div class="choice-options">${options}</div>`;
    foot.textContent='選択が完了すると、ゲーム処理が自動的に再開します。';
  } else {
    panel.innerHTML='';
    const current = game.players.find(p=>p.id===game.currentPlayerId);
    if (game.phase==='betweenRounds') {
      $('actionTitle').textContent='ラウンド終了';
      setActionDescription('結果を確認してください。ホストが次のラウンドを開始できます。');
      foot.textContent='カードはトラッシュに送られ、次のラウンドに進みます。';
    } else if (game.phase==='finished') {
      $('actionTitle').textContent='ゲーム終了';
      setActionDescription('優勝者が決まりました。同じメンバーで再戦できます。');
      foot.textContent='お疲れさまでした。';
    } else if (view.pendingChoice?.waitingForPlayerId) {
      $('actionTitle').textContent=`${playerName(view.pendingChoice.waitingForPlayerId)}が効果を選択中`;
      setActionDescription('対象プレイヤーの選択を待っています。');
      foot.textContent='選択が完了すると、ゲーム処理が自動的に再開します。';
    } else if (game.flow?.batch) {
      $('actionTitle').textContent='強制フリップを処理中';
      setActionDescription(`${playerName(game.flow.batch.actorId)}が残り${game.flow.batch.remaining}枚をめくります。`);
      foot.textContent='カードの効果は指定枚数をめくり終えてから順番に処理されます。';
    } else if (current?.roundStatus==='playing' && game.currentPlayerId) {
      $('actionTitle').textContent=`${current.name}の番です`;
      setActionDescription('');
      foot.textContent='重複した数字を引くとバースト。ただしDを持っていれば1回回避できます。';
    } else {
      $('actionTitle').textContent='順番を待っています';
      setActionDescription('次のプレイヤーの操作を待っています。');
      foot.textContent=isOnline?'他のプレイヤーの操作を待っています。':'プレイヤーが同じ画面を共有して遊ぶローカル版です。';
    }
  }
}
function renderRoundResults() {
  const panel=$('roundResultPanel');
  if (!game.roundResults) {panel.classList.add('hidden');panel.innerHTML='';return;}
  const results=game.roundResults.results;
  const finished=game.phase==='finished';
  const winners=game.winnerIds.map(playerName).join(' / ');
  panel.classList.remove('hidden');
  const isHost = !isOnline || onlineSession?.playerId === game.hostId;
  const rematchCountMarkup = isOnline ? `<span class="rematch-request-count" aria-live="polite">再戦希望 ${onlineRematchRequestCount}人</span>` : '';
  panel.innerHTML=`${finished?`<div class="winner-banner">🏆 WINNER · ${escapeHtml(winners)}</div>`:''}
    <h2>第${game.roundResults.round}ラウンド結果</h2>
    <table class="result-table"><thead><tr><th>PLAYER</th><th>今回の得点</th><th>累計</th><th>状態</th></tr></thead><tbody>${results.map(r=>`<tr><td>${escapeHtml(r.name)}</td><td>${r.roundPoints}</td><td>${r.totalScore}</td><td>${r.leftRoom?'退出済み':r.busted?'BURST':r.roundStatus==='stayed'?'STAY':'PLAY'}</td></tr>`).join('')}</tbody></table>
    ${finished?(isHost?`<div class="next-round-row rematch-actions"><button id="rematchBtn" class="next-round-button hold-action" data-hold-action="rematch" data-hold-duration-ms="400" type="button">同じメンバーで再戦 →</button>${rematchCountMarkup}</div><p class="setup-note rematch-note">メンバーとルームはそのまま、席順を再シャッフルして席順1から新しいゲームを始めます。</p>`:`<div class="next-round-row rematch-actions"><button id="rematchRequestBtn" class="outline-button rematch-request-button ${onlineHasRequestedRematch?'is-requested':''}" type="button" aria-pressed="${onlineHasRequestedRematch?'true':'false'}">${onlineHasRequestedRematch?'再戦希望を取り消す':'再戦希望'}</button><span class="rematch-request-count" aria-live="polite">再戦希望 ${onlineRematchRequestCount}人</span></div><p class="setup-note rematch-note">再戦を希望するとホストに人数が通知されます。再戦を始めるかはホストが決定します。</p>`):isHost?`<div class="next-round-row"><button id="nextRoundBtn" class="next-round-button hold-action" data-hold-action="next-round" data-hold-duration-ms="250" type="button">次のラウンドへ →</button></div>`:`<p class="setup-note">ホストが次のラウンドを開始するまでお待ちください。</p>`}`;
}
function nextRound() {
  if (!game || game.phase !== 'betweenRounds') return;
  if (!isOnline) {
    // Keep only the immediately preceding round in the local history.
    const previousRound = game.round;
    logItems = retainPreviousRoundLogs(logItems, previousRound);
    renderLog();
  }
  runAction(game.hostId, { type: 'NEXT_ROUND' });
}
function rematchGame() {
  if (!game || game.phase !== 'finished') return;
  if (isOnline && onlineSession?.playerId !== game.hostId) {
    showToast('再戦を開始できるのはホストだけです。');
    return;
  }
  runAction(game.hostId, { type: 'RESTART_GAME' });
}

function requestRematch() {
  if (!game || game.phase !== 'finished' || !isOnline) return;
  if (onlineSession?.playerId === game.hostId) return;
  if (onlineClient?.sendRematchRequest()) {
    setOnlineConnectionStatus(onlineHasRequestedRematch ? '再戦希望を取り消しています…' : '再戦希望を送信しています…');
  }
}

function render() {
  if (!game) return;
  if (isOnline && game.phase === 'lobby') {
    $('lobbyScreen').classList.remove('hidden');
    $('localLobbyPanel').classList.add('hidden');
    $('onlineLobbyPanel').classList.remove('hidden');
    $('modeTabs').classList.add('hidden');
    $('gameScreen').classList.add('hidden');
    $('restartBtn').classList.add('hidden');
    $('onlineGameLeaveBtn').classList.add('hidden');
    renderOnlineRoomLobby();
    return;
  }
  $('gameScreen').classList.toggle('has-active-turn', game.phase === 'turn');
  $('lobbyScreen').classList.add('hidden');
  $('gameScreen').classList.remove('hidden');
  $('restartBtn').classList.toggle('hidden', isOnline);
  $('onlineGameLeaveBtn').classList.toggle('hidden', !isOnline || game.phase === 'lobby');
  $('onlineGameLeaveBtn').textContent = onlineSession?.playerId === game.hostId ? 'ルームを閉じる' : 'ルームを退出';
  renderPlayers();
  renderChoices();
  renderRoundResults();
}
function updateLogFromEvents(events) {
  for (const event of events) {
    const text=eventToText(event);
    if(text) pushLog(text,event.type==='PLAYER_BURST'?'bad':event.type==='VAPT9_SUCCESS'||event.type==='GAME_FINISHED'?'good':'',Number.isInteger(event.round)?event.round:(game?.round??1));
  }
}
function runAction(playerId, action) {
  if (isOnline) {
    if (!onlineClient?.sendAction(action)) return;
    setOnlineConnectionStatus('操作をサーバーへ送信しました。');
    return;
  }
  try {
    if (action.type === 'RESTART_GAME') {
      logItems=[];
      renderLog();
    }
    const result=dispatch(game,playerId,action);
    game=result.state;
    updateLogFromEvents(result.events);
    render();
  } catch(error) {
    showToast(error.message || '操作を実行できませんでした。');
    console.error(error);
  }
}
function buildInputs() {
  $('playerInputs').innerHTML=playerNames.map((name,index)=>`<div class="player-input-row"><span class="player-number">${String(index+1).padStart(2,'0')}</span><input maxlength="24" aria-label="プレイヤー${index+1}の名前" data-player-index="${index}" value="${escapeHtml(name)}"><button class="remove-player" type="button" data-remove="${index}" aria-label="プレイヤーを削除" ${playerNames.length<=2?'disabled':''}>×</button></div>`).join('');
  $('playerCount').textContent=`${playerNames.length} / ${MAX_PLAYERS}`;
  $('addPlayerBtn').disabled=playerNames.length>=MAX_PLAYERS;
  $('startGameBtn').disabled=playerNames.length<MIN_PLAYERS;
}
function startGame() {
  const inputs=[...$('playerInputs').querySelectorAll('input')];
  playerNames=inputs.map((input,index)=>input.value.trim()||`Player ${index+1}`);
  if(playerNames.length<MIN_PLAYERS||playerNames.length>MAX_PLAYERS){showToast(`プレイヤーは${MIN_PLAYERS}～${MAX_PLAYERS}人で設定してください。`);return;}
  const players=playerNames.map((name,index)=>({id:`p${index+1}`,name}));
  try {
    game=createGame({players,hostId:players[0].id,autoStart:false,seed:`vapt9-${Date.now()}-${Math.random()}`});
    logItems=[];
    const result=dispatch(game,players[0].id,{type:'START_GAME'});
    game=result.state;
    updateLogFromEvents(result.events);
    render();
  } catch(error) {
    showToast(error.message||'ゲームを開始できませんでした。');
  }
}
function returnToLobby() {
  if(game && game.phase==='turn' && !confirm('現在のゲームを終了して、設定画面に戻りますか？'))return;
  game=null;logItems=[];
  $('gameScreen').classList.add('hidden');$('lobbyScreen').classList.remove('hidden');$('restartBtn').classList.add('hidden');
  buildInputs();renderLog();
}

function setLobbyMode(mode) {
  if (onlineSession) {
    showToast('先にオンラインルームを退出してください。');
    return;
  }
  onlineMode = mode;
  $('localModeBtn').classList.toggle('is-active', mode === 'local');
  $('onlineModeBtn').classList.toggle('is-active', mode === 'online');
  $('localModeBtn').setAttribute('aria-selected', String(mode === 'local'));
  $('onlineModeBtn').setAttribute('aria-selected', String(mode === 'online'));
  $('localLobbyPanel').classList.toggle('hidden', mode !== 'local');
  $('onlineLobbyPanel').classList.toggle('hidden', mode !== 'online');
  $('onlineEntryPanel').classList.remove('hidden');
  $('onlineRoomPanel').classList.add('hidden');
  $('modeTabs').classList.remove('hidden');
  const configured = ensureOnlineClient().configured;
  $('onlineConfigNote').textContent = configured
    ? 'ルームを作成するか、参加コードで参加、またはランダム参加を選んでください。'
    : 'オンラインサーバーのURLを online-config.js に設定すると利用できます。';
}

function setOnlineConnectionStatus(text) {
  const status = $('onlineConnectionStatus');
  const roomStatus = $('onlineRoomStatus');
  if (status) status.textContent = text;
  if (roomStatus) roomStatus.textContent = text;
}

function ensureOnlineClient() {
  if (!onlineClient) {
    onlineClient = new OnlineClient({
      apiBase: window.VAPT9_ONLINE_CONFIG?.apiBase,
      onState: handleOnlineState,
      onStatus: (status) => {
        const labels = {
          connecting: 'サーバーに接続しています…',
          connected: 'オンライン接続中',
          reconnecting: '接続が切れました。自動再接続しています…',
          disconnected: '未接続',
        };
        setOnlineConnectionStatus(labels[status] || status);
      },
      onError: (message) => showToast(message),
      onRoomClosed: (message) => handleOnlineRoomClosed(message),
    });
  }
  return onlineClient;
}

function handleOnlineState(message) {
  isOnline = true;
  onlineSession = onlineClient?.session || onlineSession;
  onlineRoomCode = message.roomCode || onlineSession?.roomCode || onlineRoomCode;
  onlineRoomIsPublic = message.isPublic !== false;
  onlineReconnectGraceSeconds = Number.isInteger(message.reconnectGraceSeconds) ? message.reconnectGraceSeconds : 150;
  onlinePlayersOnline = message.onlinePlayerIds || [];
  onlinePlayersReconnecting = message.reconnectingPlayerIds || [];
  onlineRematchRequestCount = Number.isInteger(message.rematchRequestCount) ? message.rematchRequestCount : 0;
  onlineHasRequestedRematch = message.hasRequestedRematch === true;
  game = message.view;
  const events = Array.isArray(message.events) ? message.events : [];
  logItems = events.map((event) => {
    const text = eventToText(event);
    if (!text) return null;
    const time = event.timestamp
      ? new Date(event.timestamp).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })
      : '';
    return {
      text,
      time,
      round: event.round ?? game.round,
      tone: event.type === 'PLAYER_BURST' ? 'bad' : event.type === 'VAPT9_SUCCESS' || event.type === 'GAME_FINISHED' ? 'good' : '',
    };
  }).filter(Boolean).reverse().slice(0, 120);
  renderLog();
  render();
}

function renderOnlineRoomLobby() {
  $('onlineEntryPanel').classList.add('hidden');
  $('onlineRoomPanel').classList.remove('hidden');
  $('onlineRoomCodeDisplay').textContent = onlineRoomCode || '------';
  const visibility = $('onlineRoomVisibility');
  visibility.textContent = onlineRoomIsPublic ? '公開ルーム' : '非公開ルーム';
  visibility.classList.toggle('is-private', !onlineRoomIsPublic);
  $('onlineRoomCount').textContent = `${game.players.length} / ${MAX_PLAYERS}`;
  const isHost = onlineSession?.playerId === game.hostId;
  $('leaveOnlineRoomBtn').textContent = isHost ? 'ルームを閉じる' : 'ルームを退出';
  $('onlineRoomPlayers').innerHTML = game.players.map((player, index) => {
    const connected = onlinePlayersOnline.includes(player.id);
    const reconnecting = onlinePlayersReconnecting.includes(player.id);
    const you = player.id === onlineSession?.playerId;
    const presenceText = connected ? '接続中' : reconnecting ? '再接続待ち' : '未接続';
    return `<div class="online-room-player"><span class="player-number">${String(index + 1).padStart(2, '0')}</span><strong>${escapeHtml(player.name)}</strong>${player.id === game.hostId ? '<span class="room-host-tag">HOST</span>' : ''}${you ? '<span class="room-you-tag">YOU</span>' : ''}<span class="room-presence ${connected ? 'is-online' : reconnecting ? 'is-reconnecting' : ''}">${presenceText}</span></div>`;
  }).join('');
  $('onlineStartBtn').classList.toggle('hidden', !isHost);
  $('onlineStartBtn').disabled = !isHost || game.players.length < MIN_PLAYERS;
  $('onlineRoomNote').textContent = !onlineRoomIsPublic
    ? `非公開ルームです。ランダム参加の対象外です。再接続猶予は${onlineReconnectGraceSeconds}秒です。参加者には参加コードを共有してください。`
    : isHost
      ? (game.players.length < MIN_PLAYERS ? `あと1人以上参加するとゲームを開始できます。再接続猶予は${onlineReconnectGraceSeconds}秒です。` : `参加者が揃ったらゲームを開始してください。再接続猶予は${onlineReconnectGraceSeconds}秒です。`)
      : `ホストがゲームを開始するまでお待ちください。再接続猶予は${onlineReconnectGraceSeconds}秒です。`;
}

async function createOnlineRoom() {
  const client = ensureOnlineClient();
  if (!client.configured) {
    showToast('オンラインサーバーのURLが未設定です。online-config.js を設定してください。');
    return;
  }
  const name = $('onlineCreateName').value.trim() || 'Player 1';
  $('createRoomBtn').disabled = true;
  setOnlineConnectionStatus('ルームを作成しています…');
  try {
    const isPublic = !$('onlinePrivateRoom').checked;
    const reconnectGraceSeconds = Number($('onlineReconnectGraceSeconds').value) || 150;
    const result = await client.createRoom(name, { isPublic, reconnectGraceSeconds });
    onlineRoomIsPublic = result.isPublic !== false;
    onlineReconnectGraceSeconds = Number.isInteger(result.reconnectGraceSeconds) ? result.reconnectGraceSeconds : 150;
    onlineSession = client.session;
    onlineRoomCode = result.roomCode;
    isOnline = true;
    onlineMode = 'online';
    $('modeTabs').classList.add('hidden');
    $('localLobbyPanel').classList.add('hidden');
    $('onlineLobbyPanel').classList.remove('hidden');
    $('onlineEntryPanel').classList.add('hidden');
    $('onlineRoomPanel').classList.remove('hidden');
    setOnlineConnectionStatus('ルームを作成しました。接続しています…');
  } catch (error) {
    showToast(error.message || 'ルームを作成できませんでした。');
    setOnlineConnectionStatus('ルーム作成に失敗しました。');
  } finally {
    $('createRoomBtn').disabled = false;
  }
}

async function joinOnlineRoom() {
  const client = ensureOnlineClient();
  if (!client.configured) {
    showToast('オンラインサーバーのURLが未設定です。online-config.js を設定してください。');
    return;
  }
  const code = $('onlineRoomCode').value.trim().toUpperCase();
  const name = $('onlineJoinName').value.trim() || 'Player';
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
    showToast('参加コードは6文字で入力してください。');
    return;
  }
  $('joinRoomBtn').disabled = true;
  setOnlineConnectionStatus('ルームに参加しています…');
  try {
    const result = await client.joinRoom(code, name);
    onlineSession = client.session;
    onlineRoomCode = result.roomCode;
    isOnline = true;
    onlineMode = 'online';
    $('modeTabs').classList.add('hidden');
    $('localLobbyPanel').classList.add('hidden');
    $('onlineLobbyPanel').classList.remove('hidden');
    $('onlineEntryPanel').classList.add('hidden');
    $('onlineRoomPanel').classList.remove('hidden');
    setOnlineConnectionStatus('参加しました。接続しています…');
  } catch (error) {
    showToast(error.message || 'ルームに参加できませんでした。');
    setOnlineConnectionStatus('ルーム参加に失敗しました。');
  } finally {
    $('joinRoomBtn').disabled = false;
  }
}

async function joinRandomOnlineRoom() {
  const client = ensureOnlineClient();
  if (!client.configured) {
    showToast('オンラインサーバーのURLが未設定です。online-config.js を設定してください。');
    return;
  }
  const name = $('onlineJoinName').value.trim() || 'Player';
  const button = $('randomJoinRoomBtn');
  button.disabled = true;
  button.textContent = '参加可能なルームを探しています…';
  setOnlineConnectionStatus('参加人数が少ない公開ルームを探しています…');
  try {
    const result = await client.joinRandomRoom(name);
    onlineSession = client.session;
    onlineRoomCode = result.roomCode;
    isOnline = true;
    onlineMode = 'online';
    $('modeTabs').classList.add('hidden');
    $('localLobbyPanel').classList.add('hidden');
    $('onlineLobbyPanel').classList.remove('hidden');
    $('onlineEntryPanel').classList.add('hidden');
    $('onlineRoomPanel').classList.remove('hidden');
    setOnlineConnectionStatus('ルームに参加しました。接続しています…');
  } catch (error) {
    showToast(error.message || 'ランダム参加に失敗しました。');
    setOnlineConnectionStatus('ランダム参加に失敗しました。');
  } finally {
    button.disabled = false;
    button.innerHTML = 'ランダムなルームに参加 <span>→</span>';
  }
}

function handleOnlineRoomClosed(message = 'オンラインルームが終了しました。') {
  onlineSession = null;
  onlineRoomCode = '';
  onlineRoomIsPublic = true;
  onlineReconnectGraceSeconds = 150;
  onlinePlayersOnline = [];
  onlinePlayersReconnecting = [];
  onlineRematchRequestCount = 0;
  onlineHasRequestedRematch = false;
  isOnline = false;
  game = null;
  logItems = [];
  $('lobbyScreen').classList.remove('hidden');
  $('gameScreen').classList.add('hidden');
  $('restartBtn').classList.add('hidden');
  $('onlineGameLeaveBtn').classList.add('hidden');
  setLobbyMode('online');
  showToast(message);
}

async function leaveOnlineRoom() {
  if (!onlineClient || !onlineSession) return;
  const isHost = onlineSession.playerId === game?.hostId;
  const isActiveGame = game && game.phase !== 'lobby' && game.phase !== 'finished';
  const message = isHost
    ? 'ルームを解散します。ゲーム中の場合、全員が切断され、対局データも終了します。よろしいですか？'
    : isActiveGame
      ? 'ルームから退出します。現在の番が通常操作前ならその場で自動STAYし、それ以外は次に番が来たときに自動STAYします。次のラウンド以降も最初の番で自動STAYし、カード7・Fの対象から外れます。退出しますか？'
      : 'このルームから退出しますか？';
  if (!confirm(message)) return;
  const leaveButtons = [$('leaveOnlineRoomBtn'), $('onlineGameLeaveBtn')];
  leaveButtons.forEach((button) => { if (button) button.disabled = true; });
  try {
    await onlineClient.leaveRoom();
    game = null;
    isOnline = false;
    onlineSession = null;
    onlineRoomCode = '';
    onlinePlayersOnline = [];
    onlinePlayersReconnecting = [];
    onlineRematchRequestCount = 0;
    onlineHasRequestedRematch = false;
    logItems = [];
    setLobbyMode('online');
    $('lobbyScreen').classList.remove('hidden');
    $('gameScreen').classList.add('hidden');
    $('restartBtn').classList.add('hidden');
    $('onlineGameLeaveBtn').classList.add('hidden');
    renderLog();
  } catch (error) {
    showToast(error.message || 'ルームから退出できませんでした。');
  } finally {
    leaveButtons.forEach((button) => { if (button) button.disabled = false; });
  }
}

function copyOnlineRoomCode() {
  if (!onlineRoomCode) return;
  if (!navigator.clipboard?.writeText) { showToast(`参加コード：${onlineRoomCode}`); return; }
  navigator.clipboard.writeText(onlineRoomCode)
    .then(() => showToast('参加コードをコピーしました。'))
    .catch(() => showToast(`参加コード：${onlineRoomCode}`));
}

function executeHoldAction(button) {
  const action = button.dataset.holdAction;
  if (action === 'start-game') return startGame();
  if (action === 'online-start' && isOnline && onlineSession) return runAction(onlineSession.playerId, { type: 'START_GAME' });
  if (action === 'flip') {
    if (game?.currentPlayerId) runAction(game.currentPlayerId, { type: 'FLIP' });
    return;
  }
  if (action === 'stay') {
    if (game?.currentPlayerId) runAction(game.currentPlayerId, { type: 'STAY' });
    return;
  }
  if (action === 'next-round') return nextRound();
  if (action === 'rematch') return rematchGame();
  if (action === 'choice' && game?.pendingChoice) {
    const actor = game.pendingChoice.playerId;
    if (button.dataset.action === 'alias') runAction(actor, { type: 'CHOOSE_ALIAS', value: button.dataset.value });
    if (button.dataset.action === 'target') runAction(actor, { type: 'CHOOSE_TARGET', targetId: button.dataset.target });
    if (button.dataset.action === 'exchange') runAction(actor, { type: 'CHOOSE_EXCHANGE', targetId: button.dataset.target, cardId: button.dataset.card });
  }
}

installHoldToConfirm({ root: document, onConfirm: executeHoldAction, durationMs: 400 });
$('roundResultPanel').addEventListener('click', (event) => {
  if (event.target.closest('#rematchRequestBtn')) requestRematch();
});
$('restartBtn').addEventListener('click', returnToLobby);

$('addPlayerBtn').addEventListener('click',()=>{if(playerNames.length<MAX_PLAYERS){playerNames.push(`Player ${playerNames.length+1}`);buildInputs();}});
$('playerInputs').addEventListener('input',(event)=>{const index=Number(event.target.dataset.playerIndex);if(Number.isInteger(index))playerNames[index]=event.target.value;});
$('playerInputs').addEventListener('click',(event)=>{const button=event.target.closest('[data-remove]');if(!button)return;const index=Number(button.dataset.remove);if(playerNames.length>MIN_PLAYERS){playerNames.splice(index,1);buildInputs();}});
const rulesDialog = $('rulesDialog');
const closeRules = () => { if (rulesDialog.open) rulesDialog.close(); };
$('rulesBtn').addEventListener('click', () => rulesDialog.showModal());
$('closeRulesBtn').addEventListener('click', closeRules);
$('rulesDoneBtn').addEventListener('click', closeRules);
rulesDialog.addEventListener('click', (event) => {
  if (event.target === rulesDialog) closeRules();
});
$('clearLogBtn').addEventListener('click',()=>{logItems=[];renderLog();});
$('localModeBtn').addEventListener('click', () => setLobbyMode('local'));
$('onlineModeBtn').addEventListener('click', () => setLobbyMode('online'));
$('createRoomBtn').addEventListener('click', createOnlineRoom);
$('joinRoomBtn').addEventListener('click', joinOnlineRoom);
$('randomJoinRoomBtn').addEventListener('click', joinRandomOnlineRoom);
$('onlineRoomCode').addEventListener('input', (event) => { event.target.value = event.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '').slice(0, 6); });
$('copyRoomCodeBtn').addEventListener('click', copyOnlineRoomCode);
$('leaveOnlineRoomBtn').addEventListener('click', leaveOnlineRoom);
$('onlineGameLeaveBtn').addEventListener('click', leaveOnlineRoom);
buildInputs();renderLog();
setLobbyMode('online');
const savedOnlineSession = OnlineClient.readSavedSession();
if (savedOnlineSession) {
  onlineSession = savedOnlineSession;
  onlineRoomCode = savedOnlineSession.roomCode;
  isOnline = true;
  onlineMode = 'online';
  $('modeTabs').classList.add('hidden');
  $('localLobbyPanel').classList.add('hidden');
  $('onlineLobbyPanel').classList.remove('hidden');
  $('onlineEntryPanel').classList.add('hidden');
  $('onlineRoomPanel').classList.remove('hidden');
  ensureOnlineClient().restoreSession().catch((error) => showToast(error.message || '前回のルームに再接続できませんでした。'));
}
