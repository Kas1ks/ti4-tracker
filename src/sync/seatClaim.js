/**
 * True when this seat still has an active claim on the server.
 * After host kick / leave the seat drops out of claimedSeats — any local
 * PLAYER session for that seat must die (no ghost "I'm still sitting" UI).
 */
export function isSeatClaimed(seatPlayerId, claimedSeats) {
  if (seatPlayerId == null || seatPlayerId === '') return false;
  const id = String(seatPlayerId);
  return (claimedSeats || []).some((seat) => String(seat) === id);
}

/**
 * Seat still needs a code to move devices (occupied or secured).
 * Free seats after kick must not be silent-grabbed via a stale seatSecret.
 */
export function isSeatHeld(seatPlayerId, claimedSeats, securedSeats) {
  return isSeatClaimed(seatPlayerId, claimedSeats)
    || isSeatClaimed(seatPlayerId, securedSeats);
}
