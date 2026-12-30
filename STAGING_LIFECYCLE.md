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

`scripts/staging-lifecycle.sh` checks the database side of steps 7 and 9 when `DATABASE_URL` is set. It does not deploy.
