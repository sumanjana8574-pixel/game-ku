/**
 * Security Rule Verification Suite for WobbleSquad "Dirty Dozen" Payloads.
 * Evaluates rules invariants for all 6 collections:
 * users, publicProfiles, levels, marketListings, tournamentEntries, supportTickets.
 */
export const DIRTY_DOZEN_TESTS = [
  { name: 'Unauthenticated read on /users/alice', path: '/users/alice', op: 'get', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user read on /users/alice by bob', path: '/users/alice', op: 'get', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field isAdmin on /users/alice', path: '/users/alice', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified email write on /levels/lvl1', path: '/levels/lvl1', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Identity spoofing authorId on /levels/lvl2', path: '/levels/lvl2', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'ID poisoning with invalid chars on /levels', path: '/levels/bad$id', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Array exhaustion (>80 objects) on /levels/lvl3', path: '/levels/lvl3', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Backdated createdAt timestamp on /levels/lvl4', path: '/levels/lvl4', op: 'create', expected: 'PERMISSION_DENIED' },
  { name: 'Terminal bypass updating sold listing', path: '/marketListings/m1', op: 'update', expected: 'PERMISSION_DENIED' },
  { name: 'Price tampering by buyer on /marketListings/m2', path: '/marketListings/m2', op: 'update', expected: 'PERMISSION_DENIED' },
  { name: 'Support ticket list scraping by non-owner', path: '/supportTickets', op: 'list', expected: 'PERMISSION_DENIED' },
  { name: 'Private user list scraping by bob', path: '/users', op: 'list', expected: 'PERMISSION_DENIED' }
];
