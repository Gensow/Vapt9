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

export function targetChoiceLabel(option, actorId, allOptions = []) {
  // Always identify targets by their actual display name. The immutable
  // player ID remains the value submitted to the engine (data-target).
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
