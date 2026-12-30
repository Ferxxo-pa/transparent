# Staging lifecycle test

Do not run this against production. It needs an isolated devnet project, three phones, and one real founder box.

1. Three phones join one table through NFC and QR.
2. A founder power-up moves from custody to the claimant, and the hand shows it only after the chain owner matches.
3. That player deposits the NFT once.
4. An interrupted confirmation resumes from the server receipt without a second signature.
5. Every browser closes.
6. Hosted cron settles the match.
7. The draw has one recipient and one history row.
8. The recipient plays the same NFT in the next match.
9. All 75 founder IDs reconcile against the box manifest.

`scripts/staging-lifecycle.sh` gates steps 7 through 9. It requires `DATABASE_URL`, `MATCH_ID`, `CARD_ID`, `SENDER`, `RECIPIENT`, `NEXT_MATCH_ID`, `SOLANA_RPC`, and the founder verifier environment. It exits nonzero unless that card has exactly one transfer and one history row for the match, database ownership equals chain ownership, the recipient replays the card in the next match, and all 75 founder assets pass the verifier. It does not deploy.
