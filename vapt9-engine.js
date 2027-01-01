/**
 * Vapt9 game engine
 * Dependency-free ES module. Designed to run in a browser or on a Node.js server.
 *
 * Important design split:
 * - `face` identifies the physical card and its acquisition effect.
 * - `declaredAs` is the acquired number identity: it controls duplicates,
 *   7-segment display, color, and round-end card points.
 * - `points` remains the printed value of the physical card in the hidden state.
 * - `colorGroup` is presentation metadata and never affects game rules.
 */

export const ENGINE_VERSION = "0.9.0";
export const TARGET_SCORE = 251;
export const MIN_PLAYERS = 2;
export const RECOMMENDED_MIN_PLAYERS = 3;
export const MAX_PLAYERS = 12;
export const VAPT9_BONUS = 20;

// The segment patterns are exactly the patterns supplied for Vapt9.
export const DIGITAL_SEGMENTS = Object.freeze({
  "1": "bc",
  "2": "abdeg",
  "3": "abcdg",
  "4": "bcfg",
  "5": "acdfg",
  "6": "acdefg",
  "7": "abc",
  "8": "abcdefg",
  "9": "abcdfg",
  A: "abcefg",
  B: "cdefg",
  C: "deg",
  D: "bcdeg",
  E: "adefg",
  F: "aefg",
  G: "acdef",
});

// Same-color pairs: 3/E, 6/B and 9/G.
export const COLOR_GROUP = Object.freeze({
  "1": "1", "2": "2", "3": "3", "4": "4", "5": "5",
  "6": "6", "7": "7", "8": "8", "9": "9", A: "A",
  B: "6", C: "C", D: "D", E: "3", F: "F", G: "9",
});

const ALIASES = Object.freeze({
  "3": ["3", "E"], E: ["3", "E"],
  "6": ["6", "B"], B: ["6", "B"],
  "9": ["9", "G"], G: ["9", "G"],
});

const RAW_CARDS = [
  ["1", 1, 1, "exchange"],
  ["2", 2, 2, "double-base-points"],
  ["3", 3, 3, "alias-3-e"],
  ["4", 4, 4, "force-stay"],
  ["5", 5, 5, "plus-3-per-card"],
  ["6", 6, 6, "alias-6-b"],
  ["7", 7, 7, "force-flip-3"],
  ["8", 8, 8, "plus-2-per-card"],
  ["9", 9, 9, "alias-9-g"],
  ["A", 10, 10, "plus-1-per-card"],
  ["B", 11, 11, "alias-6-b"],
  ["C", 12, 12, "peek-next-turn"],
  ["D", 13, 13, "burst-shield"],
  ["E", 14, 14, "alias-3-e"],
  ["F", 15, 15, "force-flip-1"],
  ["G", 16, 16, "alias-9-g"],
];

export const CARD_DEFS = Object.freeze(Object.fromEntries(
  RAW_CARDS.map(([face, points, count, effect]) => [face, Object.freeze({
    face,
    points,
    count,
    effect,
    aliases: ALIASES[face] ?? [face],
    segments: DIGITAL_SEGMENTS[face],
    colorGroup: COLOR_GROUP[face],
  })])
));

export class Vapt9Error extends Error {
  constructor(code, message) {
    super(message);
    this.name = "Vapt9Error";
    this.code = code;
  }
}

function fail(code, message) {
  throw new Vapt9Error(code, message);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function hashSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (Math.floor(seed) >>> 0) || 0x6d2b79f5;
  }
  const text = String(seed ?? "vapt9-default-seed");
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 0x6d2b79f5;
}

function random01(state) {
  // xorshift32: deterministic and adequate for shuffling a casual game deck.
  let x = state.rngState >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  state.rngState = x >>> 0;
  return state.rngState / 0x100000000;
}

function shuffleInPlace(state, array) {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random01(state) * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function randomizeSeats(state, ctx) {
  if (state.seatsRandomized) return;
  if (!state.randomizeSeatsOnStart) {
    state.seatsRandomized = true;
    return;
  }
  const originalOrder = state.players.map((player) => player.id);
  shuffleInPlace(state, state.players);
  // Avoid the rare identity permutation so a started game always visibly
  // differs from the order entered in the lobby.
  if (state.players.length > 1 && state.players.every((player, index) => player.id === originalOrder[index])) {
    [state.players[0], state.players[1]] = [state.players[1], state.players[0]];
  }
  state.seatsRandomized = true;
  emit(ctx, "SEATS_RANDOMIZED", { playerIds: state.players.map((player) => player.id) });
}

export function createDeck() {
  const deck = [];
  for (const [face, points, count] of RAW_CARDS) {
    for (let copy = 1; copy <= count; copy += 1) {
      deck.push({
        id: `${face}-${String(copy).padStart(2, "0")}`,
        face,
        points,
      });
    }
  }
  return deck;
}

function getPlayer(state, playerId) {
  const player = state.players.find((item) => item.id === playerId);
  if (!player) fail("PLAYER_NOT_FOUND", `Player not found: ${playerId}`);
  return player;
}

function getCardOwner(state, cardId) {
  return state.players.find((player) => player.roundCards.some((card) => card.id === cardId));
}

function playerHasCardId(player, cardId) {
  return player.roundCards.some((card) => card.id === cardId);
}

function emit(ctx, type, data = {}) {
  ctx.events.push({ type, round: ctx.state.round, ...data });
}

function activePlayers(state) {
  return state.players.filter((player) => player.roundStatus === "playing");
}

function playerIsActive(state, playerId) {
  return getPlayer(state, playerId).roundStatus === "playing";
}

function distinctDeclaredNumbers(player) {
  return new Set(player.roundCards.map((card) => card.declaredAs));
}

function checkVapt9(state, playerId, ctx) {
  const player = getPlayer(state, playerId);
  if (player.roundStatus === "busted" || player.hasVapt9) return false;
  if (distinctDeclaredNumbers(player).size >= 9) {
    player.hasVapt9 = true;
    state.roundEndRequested = { reason: "vapt9", playerId };
    const hand = player.roundCards
      .map((card) => card.declaredAs ?? card.face)
      .sort((a, b) => CARD_DEFS[a].points - CARD_DEFS[b].points);
    emit(ctx, "VAPT9_SUCCESS", { playerId, bonus: VAPT9_BONUS, hand });
    return true;
  }
  return false;
}

function ensureDeck(state, ctx) {
  if (state.drawPile.length > 0) return true;
  if (state.trash.length === 0) return false;
  state.drawPile = state.trash.splice(0);
  shuffleInPlace(state, state.drawPile);
  emit(ctx, "TRASH_RECYCLED", { cardCount: state.drawPile.length });
  return state.drawPile.length > 0;
}

function cardWithDisplay(card) {
  const displayFace = card.declaredAs ?? card.face;
  const displayDefinition = CARD_DEFS[displayFace] ?? CARD_DEFS[card.face];
  return {
    ...card,
    // The physical card remains identifiable by `face`, but the chosen
    // declaration determines its displayed and scored number.
    declaredAs: displayFace,
    displayFace,
    printedPoints: card.points,
    points: displayDefinition.points,
    segments: displayDefinition.segments,
    colorGroup: displayDefinition.colorGroup,
  };
}

function sendToTrash(state, cards) {
  if (cards.length) state.trash.push(...cards);
}

function takeDShield(player) {
  const index = player.roundCards.findIndex((card) => card.face === "D");
  if (index < 0) return null;
  return player.roundCards.splice(index, 1)[0];
}

function burstPlayer(state, player, duplicateCard, ctx, reason = "duplicate") {
  const lostCards = player.roundCards.splice(0);
  sendToTrash(state, [...lostCards, duplicateCard]);
  player.roundStatus = "busted";
  player.hasVapt9 = false;
  player.peekedCardId = null;
  emit(ctx, "PLAYER_BURST", {
    playerId: player.id,
    duplicateCard: cardWithDisplay({ ...duplicateCard, declaredAs: duplicateCard.face }),
    discardedCardCount: lostCards.length + 1,
    reason,
  });
}

function getAvailableAliases(player, card) {
  const choices = CARD_DEFS[card.face].aliases;
  const held = distinctDeclaredNumbers(player);
  return choices.filter((choice) => !held.has(choice));
}

function addAcquiredCard(state, playerId, card, declaredAs, ctx) {
  const player = getPlayer(state, playerId);
  const held = distinctDeclaredNumbers(player);
  if (held.has(declaredAs)) {
    const shield = takeDShield(player);
    if (shield) {
      sendToTrash(state, [shield, card]);
      emit(ctx, "D_SHIELD_USED", {
        playerId,
        shieldCardId: shield.id,
        duplicateCard: cardWithDisplay({ ...card, declaredAs }),
      });
      return { result: "shielded" };
    }
    burstPlayer(state, player, card, ctx);
    return { result: "busted" };
  }

  const acquired = { ...card, declaredAs };
  player.roundCards.push(acquired);
  emit(ctx, "CARD_ACQUIRED", {
    playerId,
    card: cardWithDisplay(acquired),
    trigger: CARD_DEFS[card.face].effect,
  });
  checkVapt9(state, playerId, ctx);
  return { result: "acquired", card: acquired };
}

function queueCardEffect(queue, playerId, card) {
  const triggerFaces = new Set(["1", "4", "7", "C", "F"]);
  if (triggerFaces.has(card.face)) {
    queue.push({ playerId, cardId: card.id, face: card.face });
  }
}

function findExchangeOptions(state, ownerId) {
  const owner = getPlayer(state, ownerId);
  const ownerNumbers = distinctDeclaredNumbers(owner);
  const options = [];
  for (const target of state.players) {
    if (target.id === ownerId || target.roundStatus === "busted") continue;
    for (const card of target.roundCards) {
      // The player receiving the other card may not receive a duplicate number.
      if (!ownerNumbers.has(card.declaredAs)) {
        options.push({
          targetId: target.id,
          cardId: card.id,
          face: card.face,
          declaredAs: card.declaredAs,
          points: CARD_DEFS[card.declaredAs ?? card.face].points,
        });
      }
    }
  }
  return options;
}

function getEffectTargets(state, ownerId, face) {
  return state.players
    .filter((player) => player.roundStatus === "playing")
    .filter((player) => !(["7", "F"].includes(face) && player.leftRoom === true))
    .filter((player) => face !== "4" || player.id !== ownerId)
    .map((player) => ({ id: player.id, name: player.name }))
    .sort((a, b) => turnDistanceFrom(state, ownerId, a.id) - turnDistanceFrom(state, ownerId, b.id));
}

function beginBatch(state, actorId, count, kind, ctx) {
  state.flow.batch = {
    actorId,
    total: count,
    remaining: count,
    kind,
    revealedEffects: [],
    revealedCount: 0,
  };
  emit(ctx, "FLIP_BATCH_STARTED", {
    actorId,
    count,
    kind,
    causedByPlayerId: state.flow.turnOwnerId,
  });
  continueBatch(state, ctx);
}

function completeBatch(state, ctx) {
  const batch = state.flow?.batch;
  if (!batch) return;
  const effects = batch.revealedEffects;
  state.flow.batch = null;
  emit(ctx, "FLIP_BATCH_COMPLETED", {
    actorId: batch.actorId,
    requestedCount: batch.total,
    flippedCount: batch.revealedCount,
    kind: batch.kind,
  });

  // A completed batch becomes an ordered effect group. If this batch was
  // caused by an effect being resolved, attach it to that active group as a
  // child. The parent must finish its own revealed effects first; afterward,
  // child groups are resolved by seat number (lowest seat first).
  if (effects.length > 0) {
    const group = {
      actorId: batch.actorId,
      effects,
      nextEffectIndex: 0,
      childGroups: [],
      sequence: state.flow.nextEffectGroupSequence++,
      batchKind: batch.kind,
    };
    if (state.flow.activeEffectGroup) {
      state.flow.activeEffectGroup.childGroups.push(group);
    } else {
      state.flow.effectGroups.push(group);
    }
    emit(ctx, "EFFECT_GROUP_QUEUED", {
      actorId: batch.actorId,
      effectCount: effects.length,
      batchKind: batch.kind,
      parentActorId: state.flow.activeEffectGroup?.actorId ?? null,
    });
  }
  processEffectQueue(state, ctx);
}

function continueBatch(state, ctx) {
  const batch = state.flow?.batch;
  if (!batch) return;

  while (batch.remaining > 0) {
    const player = getPlayer(state, batch.actorId);
    if (player.roundStatus !== "playing") {
      batch.remaining = 0;
      break;
    }
    if (!ensureDeck(state, ctx)) {
      emit(ctx, "NO_CARD_AVAILABLE", { playerId: player.id });
      batch.remaining = 0;
      break;
    }

    const card = state.drawPile.shift();
    batch.remaining -= 1;
    batch.revealedCount += 1;
    state.lastFlipperId = player.id;
    emit(ctx, "CARD_FLIPPED", {
      playerId: player.id,
      card: cardWithDisplay({ ...card, declaredAs: card.face }),
      batchKind: batch.kind,
      remainingInBatch: batch.remaining,
    });

    const options = getAvailableAliases(player, card);
    if (options.length === 0) {
      const result = addAcquiredCard(state, player.id, card, CARD_DEFS[card.face].aliases[0], ctx);
      if (result.result === "busted") {
        batch.remaining = 0;
        break;
      }
      if (result.result === "shielded") {
        // D consumes one shield and the duplicate card. A 7-batch continues
        // until its requested count; a normal one-card turn naturally ends.
        continue;
      }
      queueCardEffect(batch.revealedEffects, player.id, result.card);
    } else if (options.length === 1) {
      const result = addAcquiredCard(state, player.id, card, options[0], ctx);
      if (result.result === "busted") {
        batch.remaining = 0;
        break;
      }
      if (result.result === "acquired") queueCardEffect(batch.revealedEffects, player.id, result.card);
    } else {
      state.pendingChoice = {
        kind: "alias",
        playerId: player.id,
        card,
        options,
      };
      emit(ctx, "CHOICE_REQUIRED", {
        kind: "alias",
        playerId: player.id,
        options,
        card: cardWithDisplay(card),
      });
      return;
    }

    if (state.roundEndRequested) {
      batch.remaining = 0;
      break;
    }
  }

  if (state.flow?.batch && state.flow.batch.remaining <= 0) {
    completeBatch(state, ctx);
  }
}

function completeTurn(state, ctx) {
  if (state.roundEndRequested) {
    finishRound(state, ctx, state.roundEndRequested.reason);
    return;
  }
  state.flow = null;
  state.pendingChoice = null;

  if (activePlayers(state).length === 0) {
    finishRound(state, ctx, "all-players-finished");
    return;
  }

  const currentIndex = state.players.findIndex((player) => player.id === state.currentPlayerId);
  for (let step = 1; step <= state.players.length; step += 1) {
    const candidate = state.players[(currentIndex + step + state.players.length) % state.players.length];
    if (candidate.roundStatus !== "playing") continue;
    state.currentPlayerId = candidate.id;
    state.phase = "turn";
    if (candidate.leftRoom === true) {
      candidate.roundStatus = "stayed";
      candidate.peekedCardId = null;
      emit(ctx, "PLAYER_STAYED", { playerId: candidate.id, forced: true, reason: "left-room" });
      if (activePlayers(state).length === 0) {
        finishRound(state, ctx, "all-players-finished");
        return;
      }
      continue;
    }
    preparePeek(state, candidate, ctx);
    emit(ctx, "TURN_STARTED", { playerId: candidate.id });
    return;
  }
  finishRound(state, ctx, "all-players-finished");
}

function preparePeek(state, player, ctx) {
  player.peekedCardId = null;
  if (!player.peekNext) return;
  player.peekNext = false;
  if (!ensureDeck(state, ctx)) {
    emit(ctx, "PEEK_UNAVAILABLE", { playerId: player.id });
    return;
  }
  player.peekedCardId = state.drawPile[0].id;
  emit(ctx, "CARD_PEEKED", { playerId: player.id });
}

function turnDistanceFrom(state, sourcePlayerId, targetPlayerId) {
  const sourceIndex = state.players.findIndex((player) => player.id === sourcePlayerId);
  const targetIndex = state.players.findIndex((player) => player.id === targetPlayerId);
  if (sourceIndex < 0 || targetIndex < 0) return Number.MAX_SAFE_INTEGER;
  const distance = (targetIndex - sourceIndex + state.players.length) % state.players.length;
  // A self-target is considered after the other seats when sorting clockwise.
  return distance === 0 ? state.players.length : distance;
}

function processEffectQueue(state, ctx) {
  if (!state.flow || state.pendingChoice || state.flow.batch) return;
  if (state.roundEndRequested) {
    // Vapt9 ends the round immediately; no queued effect may start further play.
    state.flow.effectGroups = [];
    state.flow.activeEffectGroup = null;
    completeTurn(state, ctx);
    return;
  }

  while (state.flow && !state.pendingChoice && !state.flow.batch) {
    if (!state.flow.activeEffectGroup) {
      state.flow.activeEffectGroup = state.flow.effectGroups.shift() ?? null;
    }

    const group = state.flow.activeEffectGroup;
    if (!group) {
      completeTurn(state, ctx);
      return;
    }

    // Resolve this player's acquired-card effects strictly in acquisition
    // order. A 7/F target is selected and its forced flip is executed now;
    // only after that batch completes does this group advance to its next
    // acquired card (for example 4 -> 7 -> F).
    if (group.nextEffectIndex < group.effects.length) {
      const effect = group.effects[group.nextEffectIndex++];
      const owner = getPlayer(state, effect.playerId);

      if (!playerHasCardId(owner, effect.cardId)) {
        emit(ctx, "ACQUISITION_EFFECT_SKIPPED", {
          playerId: owner.id,
          cardId: effect.cardId,
          face: effect.face,
        });
        continue;
      }

      if (effect.face === "C") {
        owner.peekNext = true;
        emit(ctx, "C_PEEK_ARMED", { playerId: owner.id, cardId: effect.cardId });
        continue;
      }

      if (effect.face === "1") {
        const options = findExchangeOptions(state, owner.id);
        if (options.length === 0) {
          emit(ctx, "CARD_1_NO_EXCHANGE_AVAILABLE", { playerId: owner.id });
          continue;
        }
        state.pendingChoice = {
          kind: "exchange",
          playerId: owner.id,
          sourceCardId: effect.cardId,
          options,
        };
        emit(ctx, "CHOICE_REQUIRED", {
          kind: "exchange",
          playerId: owner.id,
          options,
        });
        return;
      }

      if (effect.face === "4" || effect.face === "7" || effect.face === "F") {
        const options = getEffectTargets(state, owner.id, effect.face);
        if (options.length === 0) {
          emit(ctx, "CARD_EFFECT_NO_TARGET", {
            playerId: owner.id,
            face: effect.face,
          });
          continue;
        }
        state.pendingChoice = {
          kind: "target",
          playerId: owner.id,
          sourceCardId: effect.cardId,
          face: effect.face,
          options,
        };
        emit(ctx, "CHOICE_REQUIRED", {
          kind: "target",
          playerId: owner.id,
          face: effect.face,
          options,
        });
        return;
      }
      continue;
    }

    // All effects from this batch have been resolved. Effects acquired by
    // players forced to flip are now processed. When multiple players were
    // forced by this group, resolve their groups by seat number ascending,
    // independent of the order in which the actor selected those targets.
    const childGroups = group.childGroups ?? [];
    if (childGroups.length > 0) {
      const seatIndex = (playerId) => {
        const index = state.players.findIndex((player) => player.id === playerId);
        return index < 0 ? Number.MAX_SAFE_INTEGER : index;
      };
      childGroups.sort((a, b) =>
        seatIndex(a.actorId) - seatIndex(b.actorId) || a.sequence - b.sequence
      );
      state.flow.effectGroups.unshift(...childGroups);
      group.childGroups = [];
    }

    state.flow.activeEffectGroup = null;
  }
}

function resolveAlias(state, playerId, value, ctx) {
  const pending = state.pendingChoice;
  if (!pending || pending.kind !== "alias") fail("NO_ALIAS_CHOICE", "There is no card identity choice to resolve.");
  if (pending.playerId !== playerId) fail("NOT_YOUR_CHOICE", "This card identity choice belongs to another player.");
  if (!pending.options.includes(value)) fail("INVALID_ALIAS", `Choose one of: ${pending.options.join(", ")}`);

  state.pendingChoice = null;
  const player = getPlayer(state, playerId);
  const batch = state.flow?.batch;
  if (!batch || batch.actorId !== playerId) fail("INVALID_FLOW", "The pending card is not part of the active flip batch.");

  const result = addAcquiredCard(state, playerId, pending.card, value, ctx);
  if (result.result === "acquired") queueCardEffect(batch.revealedEffects, playerId, result.card);
  if (result.result === "busted") batch.remaining = 0;
  if (state.roundEndRequested) batch.remaining = 0;
  emit(ctx, "CARD_IDENTITY_CHOSEN", {
    playerId,
    cardId: pending.card.id,
    declaredAs: value,
    result: result.result,
  });
  continueBatch(state, ctx);
}

function resolveTarget(state, playerId, targetId, ctx) {
  const pending = state.pendingChoice;
  if (!pending || pending.kind !== "target") fail("NO_TARGET_CHOICE", "There is no target choice to resolve.");
  if (pending.playerId !== playerId) fail("NOT_YOUR_CHOICE", "This target choice belongs to another player.");
  if (!pending.options.some((option) => option.id === targetId)) fail("INVALID_TARGET", "That player is not a valid target.");
  state.pendingChoice = null;

  if (pending.face === "4") {
    const target = getPlayer(state, targetId);
    target.roundStatus = "stayed";
    target.peekedCardId = null;
    emit(ctx, "FORCED_STAY", {
      sourcePlayerId: playerId,
      targetPlayerId: targetId,
      sourceCardId: pending.sourceCardId,
    });
    processEffectQueue(state, ctx);
    return;
  }

  const count = pending.face === "7" ? 3 : 1;
  if (!state.flow?.activeEffectGroup) {
    fail("INVALID_EFFECT_GROUP", "The forced-flip effect has no active effect group.");
  }
  emit(ctx, "FORCED_FLIP_ORDERED", {
    sourcePlayerId: playerId,
    sourceCardId: pending.sourceCardId,
    face: pending.face,
    targetPlayerId: targetId,
    count,
    seatIndex: state.players.findIndex((player) => player.id === targetId),
  });
  // Apply this selected 7/F immediately. The current actor's next acquired
  // effect is not offered until this forced batch has fully completed.
  beginBatch(
    state,
    targetId,
    count,
    pending.face === "7" ? "card-7" : "card-F",
    ctx,
  );
}

function resolveExchange(state, playerId, targetId, cardId, ctx) {
  const pending = state.pendingChoice;
  if (!pending || pending.kind !== "exchange") fail("NO_EXCHANGE_CHOICE", "There is no card exchange to resolve.");
  if (pending.playerId !== playerId) fail("NOT_YOUR_CHOICE", "This card exchange belongs to another player.");
  const option = pending.options.find((item) => item.targetId === targetId && item.cardId === cardId);
  if (!option) fail("INVALID_EXCHANGE", "That card cannot be exchanged.");

  const owner = getPlayer(state, playerId);
  const target = getPlayer(state, targetId);
  const ownIndex = owner.roundCards.findIndex((card) => card.id === pending.sourceCardId);
  const targetIndex = target.roundCards.findIndex((card) => card.id === cardId);
  if (ownIndex < 0 || targetIndex < 0) fail("EXCHANGE_CARD_MISSING", "One of the cards is no longer available.");

  const [oneCard] = owner.roundCards.splice(ownIndex, 1);
  const [targetCard] = target.roundCards.splice(targetIndex, 1);
  owner.roundCards.push(targetCard);
  target.roundCards.push(oneCard);
  state.pendingChoice = null;

  emit(ctx, "CARD_EXCHANGED", {
    sourcePlayerId: playerId,
    targetPlayerId: targetId,
    sourceCard: cardWithDisplay({ ...oneCard, declaredAs: oneCard.face }),
    receivedCard: cardWithDisplay(targetCard),
    receivedAcquisitionEffectTriggered: false,
  });
  // Deliberately do not queue an acquisition effect for the transferred card.
  // Round-end scoring effects are computed from current ownership.
  processEffectQueue(state, ctx);
}

export function calculatePlayerRoundScore(player) {
  if (player.roundStatus === "busted") {
    return {
      playerId: player.id,
      basePoints: 0,
      multiplier: 1,
      additiveBonusPerCard: 0,
      additiveBonusTotal: 0,
      vapt9Bonus: 0,
      roundPoints: 0,
      busted: true,
    };
  }
  const cards = player.roundCards;
  // Score by the identity selected when the card was acquired, not by the
  // physical print on the card. A card acquired as E is worth 14; as 3, 3.
  const basePoints = cards.reduce(
    (sum, card) => sum + CARD_DEFS[card.declaredAs ?? card.face].points,
    0,
  );
  const hasTwo = cards.some((card) => card.face === "2");
  const multiplier = hasTwo ? 2 : 1;
  const plusThreeCount = cards.filter((card) => card.face === "5").length;
  const plusTwoCount = cards.filter((card) => card.face === "8").length;
  const plusOneCount = cards.filter((card) => card.face === "A").length;
  const additiveBonusPerCard = (plusThreeCount * 3) + (plusTwoCount * 2) + plusOneCount;
  const additiveBonusTotal = cards.length * additiveBonusPerCard;
  const vapt9Bonus = player.hasVapt9 ? VAPT9_BONUS : 0;
  const roundPoints = (basePoints * multiplier) + additiveBonusTotal + vapt9Bonus;
  return {
    playerId: player.id,
    basePoints,
    multiplier,
    additiveBonusPerCard,
    additiveBonusTotal,
    vapt9Bonus,
    roundPoints,
    busted: false,
  };
}

function finishRound(state, ctx, reason) {
  if (state.phase === "betweenRounds" || state.status === "finished") return;
  const results = state.players.map((player) => {
    const calculation = calculatePlayerRoundScore(player);
    player.roundPoints = calculation.roundPoints;
    player.totalScore += calculation.roundPoints;
    return {
      ...calculation,
      name: player.name,
      totalScore: player.totalScore,
      roundStatus: player.roundStatus,
      leftRoom: player.leftRoom === true,
      cards: player.roundCards.map(cardWithDisplay),
    };
  });

  const allCurrentCards = state.players.flatMap((player) => {
    const cards = player.roundCards.splice(0);
    player.peekedCardId = null;
    player.peekNext = false; // C's peek effect expires with its round.
    return cards;
  });
  sendToTrash(state, allCurrentCards);

  state.roundResults = {
    round: state.round,
    reason,
    vapt9PlayerId: reason === "vapt9" ? state.roundEndRequested?.playerId ?? null : null,
    results,
  };
  state.roundEndRequested = null;
  state.currentPlayerId = null;
  state.flow = null;
  state.pendingChoice = null;
  emit(ctx, "ROUND_ENDED", { reason, results: clone(results) });

  const highest = Math.max(...state.players.map((player) => player.totalScore));
  if (highest >= state.targetScore) {
    state.status = "finished";
    state.phase = "finished";
    state.winnerIds = state.players
      .filter((player) => player.totalScore === highest)
      .map((player) => player.id);
    emit(ctx, "GAME_FINISHED", {
      winnerIds: [...state.winnerIds],
      winningScore: highest,
      tied: state.winnerIds.length > 1,
    });
  } else {
    state.status = "playing";
    state.phase = "betweenRounds";
  }
}

function beginRound(state, ctx, starterId = null) {
  if (state.status === "finished") fail("GAME_FINISHED", "This game has already finished.");
  if (state.drawPile.length === 0 && state.trash.length > 0) ensureDeck(state, ctx);
  state.status = "playing";
  state.round += 1;
  state.phase = "turn";
  state.roundEndRequested = null;
  state.roundResults = null;
  state.flow = null;
  state.pendingChoice = null;
  for (const player of state.players) {
    player.roundCards = [];
    player.roundStatus = "playing";
    player.roundPoints = 0;
    player.hasVapt9 = false;
    player.peekedCardId = null;
    player.peekNext = false; // C never carries over to another round.
  }
  const first = starterId ?? state.lastFlipperId ?? state.players[0].id;
  if (!state.players.some((player) => player.id === first)) fail("INVALID_STARTER", "The starting player is not in this game.");
  state.currentPlayerId = first;
  state.starterId = first;
  emit(ctx, "ROUND_STARTED", { round: state.round, starterId: first });
  const starter = getPlayer(state, first);
  if (starter.leftRoom === true) {
    starter.roundStatus = "stayed";
    starter.peekedCardId = null;
    emit(ctx, "PLAYER_STAYED", { playerId: starter.id, forced: true, reason: "left-room" });
    if (activePlayers(state).length === 0) finishRound(state, ctx, "all-players-finished");
    else completeTurn(state, ctx);
  } else {
    preparePeek(state, starter, ctx);
  }
}

function assertHost(state, playerId) {
  if (state.hostId !== playerId) fail("HOST_ONLY", "Only the room host can perform this action.");
}

export function createGame({
  players,
  hostId = players?.[0]?.id,
  seed = Date.now(),
  autoStart = true,
  targetScore = TARGET_SCORE,
  randomizeSeatsOnStart = true,
} = {}) {
  if (!Array.isArray(players) || players.length === 0) fail("INVALID_PLAYERS", "At least one player is required.");
  if (players.length > MAX_PLAYERS) fail("TOO_MANY_PLAYERS", `Vapt9 supports up to ${MAX_PLAYERS} players.`);
  const ids = new Set();
  const normalizedPlayers = players.map((player, index) => {
    if (!player || typeof player.id !== "string" || !player.id.trim()) {
      fail("INVALID_PLAYER_ID", `Player ${index + 1} needs a non-empty string id.`);
    }
    if (ids.has(player.id)) fail("DUPLICATE_PLAYER_ID", `Duplicate player id: ${player.id}`);
    ids.add(player.id);
    return {
      id: player.id,
      name: String(player.name ?? `Player ${index + 1}`).slice(0, 24),
      totalScore: 0,
      roundPoints: 0,
      roundCards: [],
      roundStatus: "waiting",
      hasVapt9: false,
      peekNext: false,
      peekedCardId: null,
      leftRoom: false,
    };
  });
  if (!ids.has(hostId)) fail("INVALID_HOST", "The host must be one of the players.");
  if (!Number.isInteger(targetScore) || targetScore < 1) fail("INVALID_TARGET_SCORE", "targetScore must be a positive integer.");

  const state = {
    schemaVersion: 1,
    engineVersion: ENGINE_VERSION,
    status: autoStart ? "playing" : "lobby",
    phase: autoStart ? "turn" : "lobby",
    hostId,
    players: normalizedPlayers,
    randomizeSeatsOnStart: Boolean(randomizeSeatsOnStart),
    seatsRandomized: false,
    drawPile: [],
    trash: [],
    round: 0,
    targetScore,
    starterId: null,
    currentPlayerId: null,
    lastFlipperId: null,
    flow: null,
    pendingChoice: null,
    roundEndRequested: null,
    roundResults: null,
    winnerIds: [],
    rngState: hashSeed(seed),
  };
  state.drawPile = shuffleInPlace(state, createDeck());

  if (autoStart) {
    if (players.length < MIN_PLAYERS) fail("NOT_ENOUGH_PLAYERS", `At least ${MIN_PLAYERS} players are required to start.`);
    const ctx = { state, events: [] };
    randomizeSeats(state, ctx);
    // After the seat shuffle, the player in seat 1 always starts.
    beginRound(state, ctx, state.players[0].id);
  }
  return state;
}

export function addLobbyPlayer(stateInput, player) {
  const state = clone(stateInput);
  if (state.phase !== "lobby") fail("LOBBY_CLOSED", "Players can only join before the game starts.");
  if (state.players.length >= MAX_PLAYERS) fail("ROOM_FULL", `A Vapt9 room can contain up to ${MAX_PLAYERS} players.`);
  if (!player || typeof player.id !== "string" || !player.id.trim()) fail("INVALID_PLAYER_ID", "A player needs a non-empty string id.");
  if (state.players.some((item) => item.id === player.id)) fail("DUPLICATE_PLAYER_ID", `Player already joined: ${player.id}`);
  state.players.push({
    id: player.id,
    name: String(player.name ?? `Player ${state.players.length + 1}`).slice(0, 24),
    totalScore: 0,
    roundPoints: 0,
    roundCards: [],
    roundStatus: "waiting",
    hasVapt9: false,
    peekNext: false,
    peekedCardId: null,
    leftRoom: false,
  });
  return state;
}

export function removeLobbyPlayer(stateInput, playerId) {
  const state = clone(stateInput);
  if (state.phase !== "lobby") fail("LOBBY_CLOSED", "Players can only leave before the game starts.");
  if (playerId === state.hostId) fail("HOST_CANNOT_LEAVE", "The host cannot be removed from the lobby by this operation.");
  const index = state.players.findIndex((player) => player.id === playerId);
  if (index < 0) fail("PLAYER_NOT_FOUND", `Player not found: ${playerId}`);
  state.players.splice(index, 1);
  return state;
}

function markPlayerLeft(state, playerId, ctx) {
  const player = getPlayer(state, playerId);
  if (player.leftRoom === true) return;
  player.leftRoom = true;
  player.peekedCardId = null;
  emit(ctx, "PLAYER_LEFT_ROOM", { playerId });

  // A pending 7/F choice must not retain a player who has left the room.
  const pending = state.pendingChoice;
  if (pending?.kind === "target" && ["7", "F"].includes(pending.face)) {
    pending.options = pending.options.filter((option) => option.id !== playerId);
    if (pending.options.length === 0) {
      state.pendingChoice = null;
      emit(ctx, "CARD_EFFECT_NO_TARGET", { playerId: pending.playerId, face: pending.face });
      processEffectQueue(state, ctx);
    }
  }

  // A leaving player may own a choice that would otherwise freeze the room.
  // Resolve only this already-started choice sequence with its first legal
  // option; no background bot or additional network loop is required.
  for (let guard = 0; guard < 200 && state.pendingChoice?.playerId === playerId; guard += 1) {
    const choice = state.pendingChoice;
    if (choice.kind === "alias" && choice.options.length) {
      resolveAlias(state, playerId, choice.options[0], ctx);
    } else if (choice.kind === "target" && choice.options.length) {
      resolveTarget(state, playerId, choice.options[0].id, ctx);
    } else if (choice.kind === "exchange" && choice.options.length) {
      const option = choice.options[0];
      resolveExchange(state, playerId, option.targetId, option.cardId, ctx);
    } else {
      state.pendingChoice = null;
      processEffectQueue(state, ctx);
    }
  }

  // If the departing player is currently at a normal decision point, treat
  // the already-arrived turn as their automatic STAY. If a resolution is in
  // progress, completeTurn() will auto-STAY them when their next turn arrives.
  if (state.phase === "turn" && state.currentPlayerId === playerId
      && !state.flow && !state.pendingChoice && player.roundStatus === "playing") {
    player.roundStatus = "stayed";
    emit(ctx, "PLAYER_STAYED", { playerId, forced: true, reason: "left-room" });
    completeTurn(state, ctx);
  }
}

export function dispatch(stateInput, playerId, action) {
  const state = clone(stateInput);
  const ctx = { state, events: [] };
  if (!action || typeof action.type !== "string") fail("INVALID_ACTION", "An action type is required.");
  const actor = getPlayer(state, playerId);
  if (actor.leftRoom === true && action.type !== "LEAVE_GAME") {
    fail("PLAYER_LEFT_ROOM", "You have left this room and can no longer control the game.");
  }

  switch (action.type) {
    case "LEAVE_GAME": {
      if (state.phase === "lobby" || state.phase === "finished") {
        fail("LEAVE_GAME_NOT_ACTIVE", "The game is not in an active round.");
      }
      markPlayerLeft(state, playerId, ctx);
      break;
    }
    case "START_GAME": {
      assertHost(state, playerId);
      if (state.phase !== "lobby") fail("NOT_IN_LOBBY", "The game is not waiting in a lobby.");
      if (state.players.length < MIN_PLAYERS) fail("NOT_ENOUGH_PLAYERS", `At least ${MIN_PLAYERS} players are required to start.`);
      randomizeSeats(state, ctx);
      // Seat order is randomized first; seat 1 is always the first starter.
      beginRound(state, ctx, state.players[0].id);
      break;
    }
    case "RESTART_GAME": {
      assertHost(state, playerId);
      if (state.phase !== "finished" || state.status !== "finished") {
        fail("GAME_NOT_FINISHED", "A rematch can only start after the game has finished.");
      }
      // Keep the room roster and stable player IDs, but reset all match state.
      state.players = state.players.map((player) => ({
        id: player.id,
        name: player.name,
        totalScore: 0,
        roundPoints: 0,
        roundCards: [],
        roundStatus: "waiting",
        hasVapt9: false,
        peekNext: false,
        peekedCardId: null,
        leftRoom: player.leftRoom === true,
      }));
      state.status = "playing";
      state.phase = "lobby";
      state.drawPile = [];
      state.trash = [];
      state.round = 0;
      state.starterId = null;
      state.currentPlayerId = null;
      state.lastFlipperId = null;
      state.flow = null;
      state.pendingChoice = null;
      state.roundEndRequested = null;
      state.roundResults = null;
      state.winnerIds = [];
      state.randomizeSeatsOnStart = true;
      state.seatsRandomized = false;
      emit(ctx, "GAME_RESTARTED");
      randomizeSeats(state, ctx);
      state.drawPile = shuffleInPlace(state, createDeck());
      // New matches always begin with the player now occupying seat 1.
      beginRound(state, ctx, state.players[0].id);
      break;
    }
    case "NEXT_ROUND": {
      assertHost(state, playerId);
      if (state.phase !== "betweenRounds") fail("ROUND_NOT_FINISHED", "The current round has not finished.");
      beginRound(state, ctx, state.lastFlipperId ?? state.players[0].id);
      break;
    }
    case "FLIP": {
      if (state.phase !== "turn" || state.flow || state.pendingChoice) fail("NOT_READY", "The game is currently resolving another action.");
      if (state.currentPlayerId !== playerId) fail("NOT_YOUR_TURN", "It is not your turn.");
      const player = getPlayer(state, playerId);
      if (player.roundStatus !== "playing") fail("PLAYER_NOT_ACTIVE", "You cannot flip after staying or bursting.");
      player.peekedCardId = null;
      state.flow = {
        turnOwnerId: playerId,
        effectGroups: [],
        activeEffectGroup: null,
        batch: null,
        nextEffectGroupSequence: 0,
      };
      beginBatch(state, playerId, 1, "normal", ctx);
      if (state.pendingChoice?.kind === "alias" && action.as) {
        resolveAlias(state, playerId, action.as, ctx);
      }
      break;
    }
    case "STAY": {
      if (state.phase !== "turn" || state.flow || state.pendingChoice) fail("NOT_READY", "The game is currently resolving another action.");
      if (state.currentPlayerId !== playerId) fail("NOT_YOUR_TURN", "It is not your turn.");
      const player = getPlayer(state, playerId);
      if (player.roundStatus !== "playing") fail("PLAYER_NOT_ACTIVE", "You have already left the round.");
      player.roundStatus = "stayed";
      player.peekedCardId = null;
      emit(ctx, "PLAYER_STAYED", { playerId, forced: false });
      completeTurn(state, ctx);
      break;
    }
    case "CHOOSE_ALIAS":
      resolveAlias(state, playerId, action.value, ctx);
      break;
    case "CHOOSE_TARGET":
      resolveTarget(state, playerId, action.targetId, ctx);
      break;
    case "CHOOSE_EXCHANGE":
      resolveExchange(state, playerId, action.targetId, action.cardId, ctx);
      break;
    default:
      fail("UNKNOWN_ACTION", `Unknown action type: ${action.type}`);
  }

  assertInvariants(state);
  return { state, events: ctx.events };
}

export function getLegalActions(state, playerId) {
  const player = getPlayer(state, playerId);
  if (player.leftRoom === true) return [];
  if (state.pendingChoice) {
    if (state.pendingChoice.playerId !== playerId) return [];
    const pending = state.pendingChoice;
    if (pending.kind === "alias") {
      return pending.options.map((value) => ({ type: "CHOOSE_ALIAS", value }));
    }
    if (pending.kind === "target") {
      return pending.options.map((option) => ({ type: "CHOOSE_TARGET", targetId: option.id }));
    }
    if (pending.kind === "exchange") {
      return pending.options.map((option) => ({
        type: "CHOOSE_EXCHANGE",
        targetId: option.targetId,
        cardId: option.cardId,
      }));
    }
    return [];
  }
  if (state.phase === "lobby" && state.hostId === playerId && state.players.length >= MIN_PLAYERS) {
    return [{ type: "START_GAME" }];
  }
  if (state.phase === "betweenRounds" && state.hostId === playerId) {
    return [{ type: "NEXT_ROUND" }];
  }
  if (state.phase === "finished" && state.status === "finished" && state.hostId === playerId) {
    return [{ type: "RESTART_GAME" }];
  }
  if (state.phase === "turn" && state.currentPlayerId === playerId && player.roundStatus === "playing" && !state.flow) {
    return [{ type: "FLIP" }, { type: "STAY" }];
  }
  return [];
}

function countEffectGroupEffects(group) {
  if (!group) return 0;
  const remaining = Math.max(0, group.effects.length - group.nextEffectIndex);
  return remaining + (group.childGroups ?? []).reduce((sum, child) => sum + countEffectGroupEffects(child), 0);
}

function countQueuedEffects(flow) {
  return countEffectGroupEffects(flow.activeEffectGroup)
    + (flow.effectGroups ?? []).reduce((sum, group) => sum + countEffectGroupEffects(group), 0);
}

export function getPlayerView(state, viewerId) {
  const viewer = getPlayer(state, viewerId);
  const isChoiceOwner = state.pendingChoice?.playerId === viewerId;
  const pendingChoice = state.pendingChoice
    ? (isChoiceOwner
      ? clone(state.pendingChoice)
      : { kind: state.pendingChoice.kind, waitingForPlayerId: state.pendingChoice.playerId })
    : null;
  const peeked = viewer.peekedCardId
    ? state.drawPile.find((card) => card.id === viewer.peekedCardId)
    : null;

  return {
    engineVersion: state.engineVersion,
    status: state.status,
    phase: state.phase,
    round: state.round,
    targetScore: state.targetScore,
    hostId: state.hostId,
    currentPlayerId: state.currentPlayerId,
    starterId: state.starterId,
    lastFlipperId: state.lastFlipperId,
    drawCount: state.drawPile.length,
    trashCount: state.trash.length,
    players: state.players.map((player) => ({
      id: player.id,
      name: player.name,
      totalScore: player.totalScore,
      // Publish the live provisional score during a round. The stored
      // roundPoints value is committed at round end, so it remains authoritative
      // for the results screen after cards have moved to the trash.
      roundPoints: state.roundResults
        ? player.roundPoints
        : calculatePlayerRoundScore(player).roundPoints,
      roundStatus: player.roundStatus,
      leftRoom: player.leftRoom === true,
      hasVapt9: player.hasVapt9,
      cards: player.roundCards.map(cardWithDisplay),
    })),
    isMyTurn: state.currentPlayerId === viewerId && state.phase === "turn" && !state.flow && !state.pendingChoice,
    canResolveChoice: state.pendingChoice?.playerId === viewerId,
    myPeekCard: peeked ? cardWithDisplay({ ...peeked, declaredAs: peeked.face }) : null,
    myPeekAvailableNextTurn: viewer.peekNext,
    pendingChoice,
    flow: state.flow ? {
      turnOwnerId: state.flow.turnOwnerId,
      batch: state.flow.batch ? {
        actorId: state.flow.batch.actorId,
        total: state.flow.batch.total,
        remaining: state.flow.batch.remaining,
        kind: state.flow.batch.kind,
      } : null,
      effectsRemaining: countQueuedEffects(state.flow),
    } : null,
    roundResults: clone(state.roundResults),
    winnerIds: [...state.winnerIds],
  };
}

export function assertInvariants(state) {
  const ids = [];
  for (const card of state.drawPile) ids.push(card.id);
  for (const card of state.trash) ids.push(card.id);
  for (const player of state.players) {
    for (const card of player.roundCards) ids.push(card.id);
  }
  if (state.pendingChoice?.card) ids.push(state.pendingChoice.card.id);

  const unique = new Set(ids);
  if (unique.size !== ids.length) fail("INVARIANT_DUPLICATE_CARD", "A physical card exists in more than one place.");
  if (ids.length !== 136) fail("INVARIANT_CARD_COUNT", `Expected 136 physical cards, found ${ids.length}.`);
  if (!state.players.some((player) => player.id === state.hostId)) fail("INVARIANT_HOST", "The host is not in the player list.");
  if (state.status === "playing" && state.phase === "turn" && !state.currentPlayerId) {
    fail("INVARIANT_CURRENT_PLAYER", "A running turn phase must have a current player.");
  }
  if (state.pendingChoice && !state.players.some((player) => player.id === state.pendingChoice.playerId)) {
    fail("INVARIANT_PENDING_PLAYER", "A pending choice refers to an unknown player.");
  }
  return true;
}

export function getPublicCardDefinition(face) {
  const definition = CARD_DEFS[String(face).toUpperCase()];
  if (!definition) fail("UNKNOWN_CARD", `Unknown card face: ${face}`);
  return { ...definition, aliases: [...definition.aliases] };
}
