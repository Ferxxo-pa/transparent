# Staging release gate

Devnet only. Do not run this against production.

## Physical devices

- [ ] Three phones tap the same table out of order. Each tap reserves its SUN counter immediately, and a slow login still seats the player.
- [ ] Two guests scan the QR at the same time. Both join requests are stored, and only the signed-in host can approve them.
- [ ] The host can open Classic, Exposer, Storyteller, Liar, and Free for all from a card room.

## Play

- [ ] Two players offer at the same moment. Both offers land, and a closed pot rejects a late offer.
- [ ] Collect and Pass each settle token balances once.
- [ ] A Degen player who cannot afford Pass can still pass.
- [ ] Reverse, Double It, and Crack each play from the chosen serial.
- [ ] A table with fewer than 3 players cannot play a circulating card.

## Chain and recovery

- [ ] Play and pass signs a real devnet Core transfer of that asset into escrow.
- [ ] A failed confirmation does not record the play.
- [ ] A confirmed deposit that fails afterward can be retried and returns the same accepted play.
- [ ] Settlement with every browser closed still finishes, including after a host disconnect.
- [ ] A partial multi-transfer failure retries only the unfinished transfer, to the original recipient, and does not increment history twice.

## Rematch and inventory

- [ ] Play again keeps the room, players, and settings, and starts a new match.
- [ ] A card that moved in the previous match can circulate again, and the old draw is not reused.
- [ ] One Reverse asset completes 3 games and 3 owners, including one host disconnect, with history intact.
- [ ] `node scripts/verify-founder-assets.mjs` reports 75 unique assets, 25 of each kind, and zero duplicates.
- [ ] A fresh Postgres applies every migration in order.
