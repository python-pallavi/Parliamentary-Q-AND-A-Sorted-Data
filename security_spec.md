# Security Specification — Parliamentary Data Research Assistant

## 1. Data Invariants
1. Every document in `savedStories/{storyId}` and `researchSnapshots/{snapshotId}` belongs to a single verified journalist (`userId == request.auth.uid`).
2. `userId`, `questionKey`, `house`, `createdAt` are immutable after creation.
3. No unauthenticated or cross-user read, list, update, or delete is permitted.
4. Every string field enforces strict `.size()` bounds synchronized with `firebase-blueprint.json`; every list field enforces `.size() <= MAX` and first-element type checks.
5. `createdAt` and `updatedAt` must match `request.time` on creation and update.
6. Document IDs must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.

## 2. Adversarial "Dirty Dozen" Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated create** on `savedStories/doc1` (missing `request.auth`).
2. **Identity spoofing** on `savedStories/doc1` (`userId: "victim-uid"` != `request.auth.uid`).
3. **Unverified email write** (`email_verified: false`).
4. **Shadow field injection** on create (`isAdmin: true` extra field).
5. **Cross-user get** (`attacker` reading `victim`'s `savedStories` doc).
6. **Unbounded list query** (querying `savedStories` without `where('userId', '==', uid)`).
7. **Owner reassignment on update** (`userId` changed from owner to another UID).
8. **Invalid `storyStatus` enum** (`storyStatus: "published_admin"`).
9. **Oversized `personalNotes` string** (length > 8000 bytes).
10. **Oversized `tags` array** (`tags.size() > 8`).
11. **Client-forged timestamp** (`updatedAt: "2020-01-01T00:00:00Z"` instead of `request.time`).
12. **Poisoned document ID** (ID containing invalid characters or length > 128).
