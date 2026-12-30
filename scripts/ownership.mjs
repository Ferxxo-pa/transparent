// Shared founder ownership rules for the asset verifier and the staging lifecycle.

export function ownerAgrees({
  dbOwner,
  chainOwner,
  custody,
  escrow,
  openDeposit,
  appliedDeposit,
  depositor,
  settledRecipient,
}) {
  if (dbOwner === 'unclaimed') return chainOwner === custody;
  if ((openDeposit || appliedDeposit) && escrow && chainOwner === escrow) {
    return Boolean(depositor) && dbOwner === depositor && chainOwner === escrow;
  }
  if (settledRecipient) return chainOwner === settledRecipient && dbOwner === settledRecipient;
  if (escrow && dbOwner === escrow) return chainOwner === escrow;
  return Boolean(dbOwner) && chainOwner === dbOwner;
}

export function classifyOwnership({ dbOwner, openDeposit, appliedDeposit, settledRecipient }) {
  if (dbOwner === 'unclaimed') return 'unclaimed';
  if (openDeposit || appliedDeposit) return 'deposited';
  if (settledRecipient) return 'settled';
  return 'held';
}
