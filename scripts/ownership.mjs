// Shared founder ownership rules for the asset verifier and the staging lifecycle.

export function ownerAgrees({
  dbOwner,
  chainOwner,
  custody,
  escrow,
  openDeposit,
  settledRecipient,
}) {
  if (dbOwner === 'unclaimed') return chainOwner === custody;
  if (openDeposit && escrow && chainOwner === escrow) return true;
  if (settledRecipient) return chainOwner === settledRecipient && dbOwner === settledRecipient;
  if (escrow && dbOwner === escrow) return chainOwner === escrow;
  return Boolean(dbOwner) && chainOwner === dbOwner;
}

export function classifyOwnership({ dbOwner, openDeposit, settledRecipient }) {
  if (dbOwner === 'unclaimed') return 'unclaimed';
  if (openDeposit) return 'deposited';
  if (settledRecipient) return 'settled';
  return 'held';
}
