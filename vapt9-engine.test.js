import test from "node:test";
import assert from "node:assert/strict";
import {
  CARD_DEFS,
  COLOR_GROUP,
  DIGITAL_SEGMENTS,
  addLobbyPlayer,
  assertInvariants,
  calculatePlayerRoundScore,
  createDeck,
  createGame,
  dispatch,
  getLegalActions,
  getPlayerView,
  MAX_PLAYERS,
  MIN_PLAYERS,
} from "./vapt9-engine.js";
import { orderTargetOptions, targetChoiceLabel } from "./target-choice-utils.js";

function makeGame(playerCount = 2, seed = "test") {
  const players = Array.from({ length: playerCount }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Player ${i + 1}`,
  }));
  return createGame({ players, seed, firstPlayerId: "p1", randomizeSeatsOnStart: false });
}

function pullFace(state, face) {
  const index = state.drawPile.findIndex((card) => card.face === face);
  assert.notEqual(index, -1, `Missing card face ${face}`);
  return state.drawPile.splice(index, 1)[0];
}

function giveCard(state, playerId, face, declaredAs = face) {
  const player = state.players.find((item) => item.id === playerId);
  const card = pullFace(state, face);
  player.roundCards.push({ ...card, declaredAs });
  return card;
}

function arrangeTop(state, faces) {
  const cards = faces.map((face) => pullFace(state, face));
  state.drawPile = [...cards, ...state.drawPile];
}

function act(state, playerId, action) {
  return dispatch(state, playerId, action);
}

test("deck contains 136 cards and card counts match their printed points", () => {
  const deck = createDeck();
  assert.equal(deck.length, 136);
  for (const [face, def] of Object.entries(CARD_DEFS)) {
    assert.equal(deck.filter((card) => card.face === face).length, def.count);
    assert.equal(def.points, def.count);
  }
});

test("digital segment patterns and paired color groups match the supplied design", () => {
  assert.deepEqual(DIGITAL_SEGMENTS, {
    "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
    "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg",
    "9": "abcdfg", A: "abcefg", B: "cdefg", C: "deg", D: "bcdeg",
    E: "adefg", F: "aefg", G: "acdef",
  });
  assert.equal(COLOR_GROUP["3"], COLOR_GROUP.E);
  assert.equal(COLOR_GROUP["6"], COLOR_GROUP.B);
  assert.equal(COLOR_GROUP["9"], COLOR_GROUP.G);
});

test("lobby can be filled and started by the host", () => {
  let game = createGame({
    players: [{ id: "host", name: "Host" }],
    hostId: "host",
    autoStart: false,
    seed: 123,
  });
  game = addLobbyPlayer(game, { id: "guest", name: "Guest" });
  const result = act(game, "host", { type: "START_GAME", firstPlayerId: "guest" });
  assert.equal(result.state.phase, "turn");
  assert.equal(result.state.currentPlayerId, "guest");
  assert.equal(result.state.round, 1);
  assertInvariants(result.state);
});

test("a physical E card declared as 3 scores 3 while retaining its printed value", () => {
  const game = makeGame(2, "alias");
  arrangeTop(game, ["E"]);
  let result = act(game, "p1", { type: "FLIP" });
  assert.equal(result.state.pendingChoice.kind, "alias");
  assert.deepEqual(getLegalActions(result.state, "p1"), [
    { type: "CHOOSE_ALIAS", value: "3" },
    { type: "CHOOSE_ALIAS", value: "E" },
  ]);
  result = act(result.state, "p1", { type: "CHOOSE_ALIAS", value: "3" });
  const shown = getPlayerView(result.state, "p1").players[0].cards[0];
  assert.equal(shown.face, "E");
  assert.equal(shown.displayFace, "3");
  assert.equal(shown.points, 3);
  assert.equal(shown.printedPoints, 14);
  assert.equal(calculatePlayerRoundScore(result.state.players[0]).basePoints, 3);
  assert.equal(shown.segments, DIGITAL_SEGMENTS["3"]);
  assert.equal(shown.colorGroup, COLOR_GROUP.E);
});

test("a physical 3 card declared as E scores 14", () => {
  const game = makeGame(2, "alias-reverse-score");
  arrangeTop(game, ["3"]);
  let result = act(game, "p1", { type: "FLIP" });
  assert.equal(result.state.pendingChoice.kind, "alias");
  result = act(result.state, "p1", { type: "CHOOSE_ALIAS", value: "E" });
  const shown = getPlayerView(result.state, "p1").players[0].cards[0];
  assert.equal(shown.face, "3");
  assert.equal(shown.displayFace, "E");
  assert.equal(shown.points, 14);
  assert.equal(shown.printedPoints, 3);
  assert.equal(calculatePlayerRoundScore(result.state.players[0]).basePoints, 14);
});

test("Vapt9 success event includes the completed hand in numeric score order", () => {
  const game = makeGame(2, "vapt9-completion-hand");
  for (const face of ["3", "4", "5", "6", "7", "D", "E", "F"]) {
    giveCard(game, "p1", face, face);
  }
  arrangeTop(game, ["G"]);

  let result = act(game, "p1", { type: "FLIP" });
  assert.equal(result.state.pendingChoice?.kind, "alias");
  result = act(result.state, "p1", { type: "CHOOSE_ALIAS", value: "G" });
  const success = result.events.find((event) => event.type === "VAPT9_SUCCESS");
  assert.ok(success);
  assert.deepEqual(success.hand, ["3", "4", "5", "6", "7", "D", "E", "F", "G"]);
  assert.equal(success.bonus, 20);
  assert.equal(result.state.phase, "betweenRounds");
});

test("card 7 completes three forced flips even when D shields the first duplicate", () => {
  const game = makeGame(2, "seven-d");
  giveCard(game, "p1", "3", "3");
  giveCard(game, "p1", "E", "E");
  giveCard(game, "p1", "D", "D");
  arrangeTop(game, ["7", "3", "8", "9"]);

  let result = act(game, "p1", { type: "FLIP" });
  let state = result.state;
  assert.equal(state.pendingChoice.kind, "target");
  assert.equal(state.pendingChoice.face, "7");

  result = act(state, "p1", { type: "CHOOSE_TARGET", targetId: "p1" });
  state = result.state;
  const forcedFlipEvents = [...result.events];
  // The third forced card is a 9/G card and requires the player to choose
  // which identity to claim. Resolve it after verifying all three were shown.
  const forcedFlips = forcedFlipEvents.filter((event) =>
    event.type === "CARD_FLIPPED" && event.batchKind === "card-7"
  );
  assert.equal(forcedFlips.length, 3);
  assert.equal(state.pendingChoice.kind, "alias");
  result = act(state, "p1", { type: "CHOOSE_ALIAS", value: "9" });
  state = result.state;
  assert.equal(state.players[0].roundCards.some((card) => card.face === "D"), false);
  assert.equal(state.players[0].roundCards.some((card) => card.face === "8"), true);
  assert.equal(state.players[0].roundCards.some((card) => card.face === "9"), true);
  assert.equal(state.trash.filter((card) => card.face === "D").length, 1);
  assert.equal(state.trash.filter((card) => card.face === "3").length, 1);
  assert.equal(state.currentPlayerId, "p2");
  assertInvariants(state);
});


test("D acquired during a 7 batch can shield a later duplicate in that same batch", () => {
  const game = makeGame(2, "seven-acquire-d");
  giveCard(game, "p1", "3", "3");
  giveCard(game, "p1", "E", "E");
  arrangeTop(game, ["7", "D", "3", "8"]);

  let result = act(game, "p1", { type: "FLIP" });
  result = act(result.state, "p1", { type: "CHOOSE_TARGET", targetId: "p1" });
  const forcedFlips = result.events.filter((event) =>
    event.type === "CARD_FLIPPED" && event.batchKind === "card-7"
  );
  assert.equal(forcedFlips.length, 3);
  assert.equal(result.state.players[0].roundStatus, "playing");
  assert.equal(result.state.players[0].roundCards.some((card) => card.face === "D"), false);
  assert.equal(result.state.players[0].roundCards.some((card) => card.face === "8"), true);
  assert.equal(result.state.trash.some((card) => card.face === "D"), true);
  assert.equal(result.state.trash.filter((card) => card.face === "3").length, 1);
  assertInvariants(result.state);
});

test("a player who bursts during a 7 batch stops the remaining forced flips", () => {
  const game = makeGame(2, "seven-burst");
  giveCard(game, "p1", "3", "3");
  giveCard(game, "p1", "E", "E");
  arrangeTop(game, ["7", "3", "8", "9"]);

  let result = act(game, "p1", { type: "FLIP" });
  let state = result.state;
  result = act(state, "p1", { type: "CHOOSE_TARGET", targetId: "p1" });
  state = result.state;

  const forcedFlips = result.events.filter((event) =>
    event.type === "CARD_FLIPPED" && event.batchKind === "card-7"
  );
  assert.equal(forcedFlips.length, 1);
  assert.equal(state.players[0].roundStatus, "busted");
  assert.equal(state.drawPile[0].face, "8");
  assert.equal(state.currentPlayerId, "p2");
  assertInvariants(state);
});

test("card 1 can exchange with a player who has already stayed", () => {
  const game = makeGame(2, "one-stayed-target");
  giveCard(game, "p2", "G", "G");
  game.players[1].roundStatus = "stayed";
  arrangeTop(game, ["1"]);

  let result = act(game, "p1", { type: "FLIP" });
  let state = result.state;
  assert.equal(state.pendingChoice.kind, "exchange");
  assert.equal(state.pendingChoice.options[0].targetId, "p2");
  result = act(state, "p1", {
    type: "CHOOSE_EXCHANGE",
    targetId: "p2",
    cardId: state.pendingChoice.options[0].cardId,
  });
  state = result.state;
  assert.equal(state.players[0].roundCards[0].face, "G");
  assert.equal(state.players[1].roundCards[0].face, "1");
  assertInvariants(state);
});

test("card effects revealed by a 7 batch wait until the batch has finished", () => {
  const game = makeGame(2, "deferred-effects");
  arrangeTop(game, ["7", "4", "7", "5", "2", "8", "9"]);

  let result = act(game, "p1", { type: "FLIP" });
  let state = result.state;
  assert.equal(state.pendingChoice.kind, "target");
  assert.equal(state.pendingChoice.face, "7");

  result = act(state, "p1", { type: "CHOOSE_TARGET", targetId: "p2" });
  state = result.state;
  const forcedFlips = result.events.filter((event) =>
    event.type === "CARD_FLIPPED" && event.batchKind === "card-7"
  );
  assert.equal(forcedFlips.length, 3);
  // The first queued effect (the 4) is now asking for a target. This prompt
  // appears only after all three cards (4, 7, 5) have been flipped.
  assert.equal(state.pendingChoice.kind, "target");
  assert.equal(state.pendingChoice.face, "4");
  assert.equal(state.pendingChoice.playerId, "p2");
  assert.equal(state.drawPile[0].face, "2");
});

test("a player's 4, 7 and F effects are selected and applied one at a time in acquisition order", () => {
  const game = makeGame(4, "sequential-4-7-f-effects");
  // P1 reveals 7 and targets P2. P2's forced batch reveals 4, 7, F.
  // P2's 4 targets P4; its 7 targets P3; its F targets P1.
  arrangeTop(game, ["7", "4", "7", "F", "2", "5", "8", "2"]);

  let result = act(game, "p1", { type: "FLIP" });
  assert.equal(result.state.pendingChoice.face, "7");
  result = act(result.state, "p1", { type: "CHOOSE_TARGET", targetId: "p2" });
  let state = result.state;

  assert.equal(state.pendingChoice.kind, "target");
  assert.equal(state.pendingChoice.playerId, "p2");
  assert.equal(state.pendingChoice.face, "4");

  result = act(state, "p2", { type: "CHOOSE_TARGET", targetId: "p4" });
  state = result.state;
  assert.equal(state.players.find((player) => player.id === "p4").roundStatus, "stayed", "4 is applied before asking for the 7 target");
  assert.equal(state.pendingChoice.face, "7");
  assert.equal(state.pendingChoice.playerId, "p2");

  result = act(state, "p2", { type: "CHOOSE_TARGET", targetId: "p3" });
  state = result.state;
  const p3BatchFlips = result.events.filter((event) => event.type === "CARD_FLIPPED" && event.batchKind === "card-7");
  assert.equal(p3BatchFlips.length, 3, "the 7 forced batch is executed immediately after choosing its target");
  assert.equal(state.pendingChoice.face, "F", "F is not offered until the 7 effect has been applied");
  assert.equal(state.pendingChoice.playerId, "p2");

  result = act(state, "p2", { type: "CHOOSE_TARGET", targetId: "p1" });
  state = result.state;
  const p1BatchFlips = result.events.filter((event) => event.type === "CARD_FLIPPED" && event.batchKind === "card-F");
  assert.equal(p1BatchFlips.length, 1, "the F forced flip is also applied immediately");
  assert.equal(state.pendingChoice, null);
  assert.equal(state.phase, "turn");
  assertInvariants(state);
});

test("effects gained by different forced-flip targets resolve by ascending seat, not target-selection order", () => {
  const game = makeGame(4, "forced-target-effects-seat-priority");
  // Seat order is P1, P2, P3, P4. P1 sends a 7 to P3. P3 then
  // chooses P4 for its 7 first, and P2 for its F second. Both targets
  // acquire a 4, so P2's card effect must be processed before P4's.
  arrangeTop(game, ["7", "7", "F", "2", "4", "5", "8", "4"]);

  let result = act(game, "p1", { type: "FLIP" });
  result = act(result.state, "p1", { type: "CHOOSE_TARGET", targetId: "p3" });
  let state = result.state;
  assert.equal(state.pendingChoice.playerId, "p3");
  assert.equal(state.pendingChoice.face, "7");

  result = act(state, "p3", { type: "CHOOSE_TARGET", targetId: "p4" });
  state = result.state;
  assert.equal(result.events.filter((event) => event.type === "CARD_FLIPPED" && event.batchKind === "card-7").length, 3);
  assert.equal(state.pendingChoice.playerId, "p3");
  assert.equal(state.pendingChoice.face, "F");

  result = act(state, "p3", { type: "CHOOSE_TARGET", targetId: "p2" });
  state = result.state;
  assert.equal(result.events.filter((event) => event.type === "CARD_FLIPPED" && event.batchKind === "card-F").length, 1);
  assert.equal(state.pendingChoice.kind, "target");
  assert.equal(state.pendingChoice.playerId, "p2", "seat 2 is resolved before seat 4 although it was selected second");
  assert.equal(state.pendingChoice.face, "4");

  result = act(state, "p2", { type: "CHOOSE_TARGET", targetId: "p1" });
  state = result.state;
  assert.equal(state.pendingChoice.kind, "target");
  assert.equal(state.pendingChoice.playerId, "p4", "seat 4's 4 effect is next");
  assert.equal(state.pendingChoice.face, "4");
  assertInvariants(state);
});

test("card 1 transfers the existing declared identity and score without retriggering effects", () => {
  const game = makeGame(2, "one-exchange");
  giveCard(game, "p1", "2", "2");
  giveCard(game, "p2", "E", "3");
  arrangeTop(game, ["1"]);

  let result = act(game, "p1", { type: "FLIP" });
  let state = result.state;
  assert.equal(state.pendingChoice.kind, "exchange");
  assert.equal(state.pendingChoice.options.length, 1);
  assert.equal(state.pendingChoice.options[0].targetId, "p2");
  assert.equal(state.pendingChoice.options[0].face, "E");
  assert.equal(state.pendingChoice.options[0].declaredAs, "3");
  assert.equal(state.pendingChoice.options[0].points, 3);

  result = act(state, "p1", {
    type: "CHOOSE_EXCHANGE",
    targetId: "p2",
    cardId: state.pendingChoice.options[0].cardId,
  });
  state = result.state;

  assert.deepEqual(state.players[0].roundCards.map((card) => card.face).sort(), ["2", "E"]);
  assert.deepEqual(state.players[1].roundCards.map((card) => card.face), ["1"]);
  const received = state.players[0].roundCards.find((card) => card.face === "E");
  assert.equal(received.declaredAs, "3");
  const exchangeEvent = result.events.find((event) => event.type === "CARD_EXCHANGED");
  assert.equal(exchangeEvent.receivedAcquisitionEffectTriggered, false);
  assert.equal(calculatePlayerRoundScore(state.players[0]).basePoints, 5);
  assert.equal(calculatePlayerRoundScore(state.players[0]).roundPoints, 10);
  assert.equal(calculatePlayerRoundScore(state.players[1]).roundPoints, 1);
  assertInvariants(state);
});

test("2 doubles base card points but does not double 5/8/A additive points", () => {
  const player = {
    id: "p1",
    roundStatus: "playing",
    hasVapt9: false,
    roundCards: [
      { id: "2-01", face: "2", points: 2, declaredAs: "2" },
      { id: "5-01", face: "5", points: 5, declaredAs: "5" },
      { id: "8-01", face: "8", points: 8, declaredAs: "8" },
      { id: "A-01", face: "A", points: 10, declaredAs: "A" },
    ],
  };
  const score = calculatePlayerRoundScore(player);
  assert.equal(score.basePoints, 25);
  assert.equal(score.multiplier, 2);
  assert.equal(score.additiveBonusPerCard, 6);
  assert.equal(score.additiveBonusTotal, 24);
  assert.equal(score.roundPoints, 74);
});

test("C peek is cleared at round end and never carries into a later round", () => {
  const game = makeGame(2, "c-round-expiry");
  game.players[0].peekNext = true;
  game.currentPlayerId = "p2";
  game.players[0].roundStatus = "stayed";
  const result = act(game, "p2", { type: "STAY" });
  assert.equal(result.state.phase, "betweenRounds");
  assert.equal(result.state.players[0].peekNext, false);
  const next = act(result.state, "p1", { type: "NEXT_ROUND" });
  assert.equal(next.state.players[0].peekNext, false);
  assert.equal(getPlayerView(next.state, "p1").myPeekAvailableNextTurn, false);
});

test("C privately reveals the next card at the owner's next turn", () => {
  const game = makeGame(2, "peek");
  arrangeTop(game, ["C", "8"]);
  let result = act(game, "p1", { type: "FLIP" });
  let state = result.state;
  assert.equal(state.currentPlayerId, "p2");

  result = act(state, "p2", { type: "STAY" });
  state = result.state;
  assert.equal(state.currentPlayerId, "p1");
  const ownView = getPlayerView(state, "p1");
  const otherView = getPlayerView(state, "p2");
  assert.equal(ownView.myPeekCard.face, "8");
  assert.equal(otherView.myPeekCard, null);
});

test("round end awards Vapt9 bonus and the next round starts with the last flipper", () => {
  const game = makeGame(2, "round-transition");
  const p1 = game.players[0];
  p1.roundCards = [
    { ...pullFace(game, "1"), declaredAs: "1" },
    { ...pullFace(game, "2"), declaredAs: "2" },
    { ...pullFace(game, "3"), declaredAs: "3" },
    { ...pullFace(game, "4"), declaredAs: "4" },
    { ...pullFace(game, "5"), declaredAs: "5" },
    { ...pullFace(game, "6"), declaredAs: "6" },
    { ...pullFace(game, "7"), declaredAs: "7" },
    { ...pullFace(game, "8"), declaredAs: "8" },
    { ...pullFace(game, "9"), declaredAs: "9" },
  ];
  // Make the game finish the round through the explicit success condition.
  p1.hasVapt9 = true;
  game.lastFlipperId = "p2";
  game.roundEndRequested = { reason: "vapt9", playerId: "p1" };
  game.flow = null;
  const result = act(game, "p1", { type: "STAY" });
  let state = result.state;
  assert.equal(state.phase, "betweenRounds");
  assert.equal(state.roundResults.results.find((row) => row.playerId === "p1").vapt9Bonus, 20);

  const next = act(state, "p1", { type: "NEXT_ROUND" });
  state = next.state;
  assert.equal(state.round, 2);
  assert.equal(state.currentPlayerId, "p2");
  assertInvariants(state);
});


test("game start supports 12 players and rejects more than 12", () => {
  const players = Array.from({ length: MAX_PLAYERS }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Player ${index + 1}`,
  }));
  const lobby = createGame({ players, hostId: "p1", autoStart: false, seed: "twelve-players" });
  assert.equal(lobby.players.length, 12);
  const started = act(lobby, "p1", { type: "START_GAME" }).state;
  assert.equal(started.players.length, MAX_PLAYERS);
  assert.equal(started.phase, "turn");
  assertInvariants(started);
  assert.throws(() => createGame({
    players: [...players, { id: "p13", name: "Player 13" }],
    hostId: "p1",
    autoStart: false,
  }), (error) => error.code === "TOO_MANY_PLAYERS");
});

test("seat order is shuffled at game start and remains stable in later rounds", () => {
  const players = Array.from({ length: 8 }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Player ${index + 1}`,
  }));
  const lobby = createGame({ players, hostId: "p1", autoStart: false, seed: "seat-shuffle-check" });
  const originalOrder = lobby.players.map((player) => player.id);
  const started = act(lobby, "p1", { type: "START_GAME" }).state;
  const shuffledOrder = started.players.map((player) => player.id);
  assert.notDeepEqual(shuffledOrder, originalOrder);
  assert.deepEqual([...shuffledOrder].sort(), [...originalOrder].sort());
  assert.equal(started.hostId, "p1", "host identity must not change when seats are shuffled");
  assert.equal(started.seatsRandomized, true);

  const betweenRounds = structuredClone(started);
  betweenRounds.phase = "betweenRounds";
  betweenRounds.status = "playing";
  betweenRounds.lastFlipperId = started.players[3].id;
  const next = act(betweenRounds, "p1", { type: "NEXT_ROUND" }).state;
  assert.deepEqual(next.players.map((player) => player.id), shuffledOrder);
  assert.equal(next.currentPlayerId, started.players[3].id);
});

test("minimum supported player count remains two and recommended range begins at three", () => {
  assert.equal(MIN_PLAYERS, 2);
  assert.equal(MAX_PLAYERS, 12);
});


test("lobby cannot add a thirteenth player", () => {
  const players = Array.from({ length: MAX_PLAYERS }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Player ${index + 1}`,
  }));
  const lobby = createGame({ players, hostId: "p1", autoStart: false, seed: "lobby-cap" });
  assert.throws(
    () => addLobbyPlayer(lobby, { id: "p13", name: "Player 13" }),
    (error) => error.code === "ROOM_FULL",
  );
});


test("card 4 target selection follows the chosen player's immutable ID after seat randomization", () => {
  // The current seat order is intentionally different from registration order:
  // seat 1=Player 1, seat 2=Player 4, seat 3=Player 2, seat 4=Player 3.
  const players = [
    { id: "p1", name: "Player 1" },
    { id: "p4", name: "Player 4" },
    { id: "p2", name: "Player 2" },
    { id: "p3", name: "Player 3" },
  ];
  const game = createGame({
    players,
    hostId: "p1",
    seed: "target-player-id-regression",
    firstPlayerId: "p2",
    autoStart: true,
    randomizeSeatsOnStart: false,
  });
  const p4 = game.players.find((player) => player.id === "p4");
  p4.roundStatus = "stayed";
  arrangeTop(game, ["4"]);

  let result = act(game, "p2", { type: "FLIP" });
  assert.equal(result.state.pendingChoice.kind, "target");
  assert.equal(result.state.pendingChoice.playerId, "p2");
  assert.deepEqual(
    result.state.pendingChoice.options.map((option) => option.id).sort(),
    ["p1", "p3"],
  );
  const visibleOptions = orderTargetOptions(
    result.state.pendingChoice.options,
    result.state.players,
    "p2",
  );
  assert.deepEqual(
    visibleOptions.map((option) => targetChoiceLabel(option, "p2", visibleOptions)),
    ["Player 1 を指定", "Player 3 を指定"],
  );

  // Selecting the visible name Player 3 must submit p3, not its seat index.
  result = act(result.state, "p2", { type: "CHOOSE_TARGET", targetId: "p3" });
  assert.equal(result.state.players.find((player) => player.id === "p3").roundStatus, "stayed");
  assert.equal(result.state.players.find((player) => player.id === "p1").roundStatus, "playing");
  assert.equal(result.state.players.find((player) => player.id === "p4").roundStatus, "stayed");
  assertInvariants(result.state);
});

test("online player view updates provisional round points from current cards before round end", () => {
  const game = makeGame(2, "live-round-score-view");
  const player = game.players.find((item) => item.id === "p1");
  player.roundCards = [
    { ...pullFace(game, "2"), declaredAs: "2" },
    { ...pullFace(game, "5"), declaredAs: "5" },
    { ...pullFace(game, "8"), declaredAs: "8" },
    { ...pullFace(game, "A"), declaredAs: "A" },
    { ...pullFace(game, "E"), declaredAs: "3" },
  ];

  // 2 doubles base points (28 -> 56); 5/8/A add 6 points per card (30).
  // The stored score remains uncommitted until round end, but the player view
  // must already show the live provisional total.
  assert.equal(player.roundPoints, 0);
  const viewerState = getPlayerView(game, "p2");
  assert.equal(viewerState.players.find((item) => item.id === "p1").roundPoints, 86);
  assert.equal(player.roundPoints, 0, "provisional display must not mutate the authoritative stored score");
});

test("live player view includes Vapt9 bonus and keeps busted players at zero", () => {
  const game = makeGame(2, "live-round-score-special-status");
  const achiever = game.players.find((item) => item.id === "p1");
  achiever.roundCards = [
    { ...pullFace(game, "1"), declaredAs: "1" },
    { ...pullFace(game, "2"), declaredAs: "2" },
    { ...pullFace(game, "4"), declaredAs: "4" },
  ];
  achiever.hasVapt9 = true;

  const busted = game.players.find((item) => item.id === "p2");
  busted.roundCards = [{ ...pullFace(game, "G"), declaredAs: "G" }];
  busted.roundStatus = "busted";

  const viewerState = getPlayerView(game, "p2");
  assert.equal(viewerState.players.find((item) => item.id === "p1").roundPoints, 34);
  assert.equal(viewerState.players.find((item) => item.id === "p2").roundPoints, 0);
});

test("round results keep the committed score after cards move to the trash", () => {
  const game = makeGame(2, "live-score-finalized-view");
  const player = game.players.find((item) => item.id === "p1");
  player.roundCards = [{ ...pullFace(game, "8"), declaredAs: "8" }];
  player.roundPoints = 8;
  player.totalScore = 8;
  player.roundStatus = "stayed";
  game.players.find((item) => item.id === "p2").roundStatus = "stayed";
  game.phase = "betweenRounds";
  game.status = "playing";
  game.roundResults = { round: 1, results: [{ playerId: "p1", roundPoints: 8 }] };
  player.roundCards = [];

  const viewerState = getPlayerView(game, "p2");
  assert.equal(viewerState.players.find((item) => item.id === "p1").roundPoints, 8);
});

