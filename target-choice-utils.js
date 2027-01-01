/**
 * Sort target-selection options by the current in-game seat order.
 * The acting player stays in their natural seat position.
 */
export function orderTargetOptions(options, players, actorId) {
  const seatById = new Map(players.map((player, index) => [player.id, index + 1]));
  return [...options]
    .map((option) => ({ ...option, seatNumber: seatById.get(option.id) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.seatNumber - b.seatNumber);
}

export function targetChoiceLabel(option, actorId, allOptions = []) {
  // Show the player's actual display name. The immutable ID remains the
  // submitted target value, so names and seat order cannot change targeting.
  const displayName = typeof option.name === 'string' && option.name.trim()
    ? option.name.trim()
    : `Player ${option.seatNumber}`;
  const normalizedName = displayName.normalize('NFKC').toLocaleLowerCase();
  const duplicated = allOptions.some((other) =>
    other.id !== option.id
    && String(other.name ?? '').trim().normalize('NFKC').toLocaleLowerCase() === normalizedName
  );
  const disambiguator = duplicated ? `（席${option.seatNumber}）` : '';
  return `${displayName}${disambiguator}${option.id === actorId ? '(自分)' : ''} を指定`;
}
