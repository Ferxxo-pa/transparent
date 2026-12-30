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
  if (openDeposit) {
    return Boolean(escrow) && Boolean(depositor) && dbOwner === depositor && chainOwner === escrow;
  }
  if (settledRecipient) return chainOwner === settledRecipient && dbOwner === settledRecipient;
  if (appliedDeposit) {
    return Boolean(escrow) && Boolean(depositor) && dbOwner === depositor && chainOwner === escrow;
  }
  if (escrow && dbOwner === escrow) return chainOwner === escrow;
  return Boolean(dbOwner) && chainOwner === dbOwner;
}

export function receiptsForMatch(receipts, cardId, matchId) {
  const rows = (receipts ?? []).filter((receipt) => receipt.card_id === cardId && receipt.match_id === matchId);
  const open = rows.filter((receipt) => !receipt.reconciled && ['broadcast', 'confirmed', 'return_pending'].includes(String(receipt.deposit_state)));
  const applied = rows.filter((receipt) => receipt.accepted && String(receipt.deposit_state) === 'applied');
  return {
    open: open.length === 1 ? open[0] : null,
    applied: applied.length === 1 ? applied[0] : null,
    ambiguous: open.length > 1 || applied.length > 1,
  };
}

export function drawForMatch(draws, cardId, matchId, recipient) {
  const rows = (draws ?? []).filter((draw) => draw.card_id === cardId && draw.match_id === matchId && draw.transfer_status === 'transferred' && draw.transfer_sig && draw.transfer_confirmed_at && (!recipient || draw.recipient === recipient));
  return rows.length === 1 ? rows[0] : null;
}

export function classifyOwnership({ dbOwner, openDeposit, appliedDeposit, settledRecipient }) {
  if (dbOwner === 'unclaimed') return 'unclaimed';
  if (openDeposit) return 'deposited';
  if (settledRecipient) return 'settled';
  if (appliedDeposit) return 'deposited';
  return 'held';
}
