/**
 * Keep only entries from the round that just ended when starting the next round.
 * New-round events are appended after this pruning step by the UI event handler.
 */
export function retainPreviousRoundLogs(items, previousRound) {
  if (!Array.isArray(items)) throw new TypeError('Log entries must be an array.');
  return items.filter((item) => item && item.round === previousRound);
}
