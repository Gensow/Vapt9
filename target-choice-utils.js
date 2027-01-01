/**
 * Sort target-selection options by current seat order, placing the acting
 * player last. Seats are based on the randomized in-game player array.
 */
export function orderTargetOptions(options, players, actorId) {
  const seatById = new Map(players.map((player, index) => [player.id, index + 1]));
  return [...options]
    .map((option) => ({ ...option, seatNumber: seatById.get(option.id) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => {
      const aIsSelf = a.id === actorId;
      const bIsSelf = b.id === actorId;
      if (aIsSelf !== bIsSelf) return aIsSelf ? 1 : -1;
      return a.seatNumber - b.seatNumber;
    });
}

export function targetChoiceLabel(option, actorId) {
  if (!Number.isInteger(option.seatNumber) || option.seatNumber < 1) {
    throw new TypeError(`Missing seat number for target: ${option.id}`);
  }
  return `Player ${option.seatNumber}${option.id === actorId ? '(自分)' : ''} を指定`;
}
