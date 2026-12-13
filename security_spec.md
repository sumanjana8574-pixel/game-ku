# WobbleSquad Firestore Security Specification

## 1. Data Invariants
1. **Owner-Isolated Cloud Saves (`/users/{userId}`)**: A player's private cloud save (coins, gems, inventory, analytics, daily quests) may only be read or written by that authenticated, email-verified user (`request.auth.uid == userId`), with immutable `uid` and `createdAt`.
2. **PII-Free Public Profiles (`/publicProfiles/{userId}`)**: Public profiles contain zero PII and can be read by signed-in players, but created/updated strictly by the matching `userId`.
3. **Community Levels (`/levels/{levelId}`)**: Levels must have bounded object arrays (`<= 80`), valid spawn/goal coordinates, and immutable `authorId`/`createdAt`. Non-authors can only view published levels and increment `plays` or `likes` by at most `+1` per write.
4. **Marketplace Terminal Locking (`/marketListings/{listingId}`)**: Active listings may only transition once from `active` to `sold` (by a non-seller buyer whose `buyerId == request.auth.uid`) or `cancelled` (by the seller). Terminal states (`sold`, `cancelled`) cannot be mutated.
5. **Tournament Score Integrity (`/tournamentEntries/{entryId}`)**: Players can only submit or improve their own score (`userId == request.auth.uid`).
6. **Support Ticket Isolation (`/supportTickets/{ticketId}`)**: Support tickets can only be read and created by their owner (`userId == request.auth.uid`) and never read by other players.

## 2. The Dirty Dozen Adversarial Payloads
1. **Unauthenticated Cloud Save Read**: Unauthenticated read on `/users/alice`. -> `PERMISSION_DENIED`
2. **Cross-User Cloud Save Read**: Bob reading `/users/alice`. -> `PERMISSION_DENIED`
3. **Shadow Ghost Field on User Save**: Alice creating `/users/alice` with extra `isAdmin: true`. -> `PERMISSION_DENIED`
4. **Unverified Email Write**: User with `email_verified: false` writing `/levels/lvl1`. -> `PERMISSION_DENIED`
5. **Identity Spoofing on Custom Level**: Bob creating `/levels/lvl2` with `authorId: "alice"`. -> `PERMISSION_DENIED`
6. **ID Poisoning Attack**: Creating `/levels/` with a 300-character ID or invalid characters (`../bad`). -> `PERMISSION_DENIED`
7. **Array Exhaustion on Custom Level**: Creating `/levels/lvl3` with 150 objects (> 80 cap). -> `PERMISSION_DENIED`
8. **Fake Timestamp Injection**: Creating `/levels/lvl4` with backdated `createdAt`. -> `PERMISSION_DENIED`
9. **Marketplace Self-Buy / Terminal Bypass**: Seller trying to buy own listing, or mutating a `sold` listing back to `active`. -> `PERMISSION_DENIED`
10. **Marketplace Price Tampering by Buyer**: Buyer attempting to alter `priceCoins` while marking listing `sold`. -> `PERMISSION_DENIED`
11. **Support Ticket Enumeration**: Bob listing or reading Alice's `/supportTickets`. -> `PERMISSION_DENIED`
12. **Blanket List Scraping on Private Saves**: Bob calling `list` on `/users`. -> `PERMISSION_DENIED`
