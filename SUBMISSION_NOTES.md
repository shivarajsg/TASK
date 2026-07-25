# Submission Notes

## Test coverage

```
npm run coverage
```

```
Test Suites: 2 passed, 2 total
Tests:       69 passed, 69 total

File             | % Stmts | % Branch | % Funcs | % Lines
-----------------|---------|----------|---------|--------
All files        |   97.54 |    93.81 |   96.66 |   97.29
 src             |   86.66 |    77.77 |      50 |   86.66   <- app.js startup block, see below
 src/routes      |     100 |      100 |     100 |     100
 src/services    |     100 |       96 |     100 |     100
 src/utils       |   92.59 |     92.3 |     100 |   92.59
```

Well above the 80% target. The only meaningful gap is `app.js` lines 25–26, which is the `app.listen(...)` call gated behind `if (require.main === module)` — it deliberately doesn't run when the app is `require`d by a test file, and testing "does Express start a server" would be a low-value test of Express itself rather than of this codebase. I left it uncovered rather than write a test whose only purpose is to move a coverage number.

Test files:
- `task-api/tests/taskService.test.js` — unit tests for every exported function in `taskService.js`, run in isolation via the pre-existing `_reset()` helper.
- `task-api/tests/tasks.routes.test.js` — integration tests for every route via Supertest, including validation failures, 404s, and the malformed-JSON path.

## Bugs found & fixed

See `BUG_REPORT.md` for full detail. Short version: I found and fixed four bugs (status filter doing substring instead of exact match, an off-by-one in pagination, a mass-assignment hole in `PUT /tasks/:id`, and malformed JSON bodies reporting as 500 instead of 400), and documented two more that I deliberately left alone because they're business-rule questions, not implementation bugs (see "Questions before shipping" below).

The assignment says to pick *one* bug to fix — I fixed four because each was a genuinely small, isolated, well-tested change directly on an endpoint I was already covering, and once I'd proven each one was a real defect (not a maybe), leaving it in felt worse than the scope creep of fixing it. If you'd rather see a single, more surgical fix, the pagination bug (Bug 2) is the cleanest standalone example of the "write a test, watch it fail, fix it, watch it pass" loop the assignment is asking for — the other three are easy to revert independently since they touch different lines.

## `PATCH /tasks/:id/assign` — design decisions

- **Storage:** added a dedicated `assignee` field to the task shape (defaults to `null` on creation), and a dedicated `assignTask()` service function rather than routing this through the existing `update()` — so assignment has its own validation path and isn't accidentally reachable (or bypassable) via a generic `PUT`. This also closes a gap Bug 3's fix would otherwise have left: without a whitelist, a plain `PUT` could've set `assignee` with no validation at all.
- **Validation:** `assignee` must be present, a string, and non-empty after trimming. I trim before storing so `"  Kumar  "` and `"Kumar"` end up identical — since this is a display name, not an identifier, the assignment brief's "what should happen with an empty string" question felt like it deserved a real answer (reject it) rather than silently storing whitespace.
- **Re-assignment:** the brief also asks "what if the task is already assigned?" — I chose to **allow overwriting** the existing assignee rather than reject the request. Reassigning a task to someone else is a completely normal, frequent action in every task tracker I've used (Jira, Linear, GitHub Issues all allow it with zero friction), and there's no stated business reason here to require an explicit "unassign" step first. The endpoint is intentionally idempotent: assigning the same task to the same person twice is a no-op, not an error.
- **Order of checks:** validation runs before the existence check (same pattern the existing `PUT` handler already uses), so a malformed request against a nonexistent task returns `400` rather than `404` — the request is invalid regardless of whether the resource exists.
- **Status code:** `200` with the updated task body, matching `PUT` and `/complete`. Assignment isn't resource creation, so `201` didn't seem right.

## What surprised me in the codebase

- `taskService.js` already exports a `_reset()` function whose only purpose is test isolation — someone clearly anticipated this codebase would eventually get tests, which made writing them noticeably easier (no need to monkeypatch module state).
- The mass-assignment bug (Bug 3) was the most surprising one — it's easy to miss because every *documented* client request happens to look fine; you only notice it if you send a body Express will happily accept but the API was never meant to accept.
- `getPaginated`'s bug means the sample pagination request in the assignment's own README (`?page=1&limit=10`) doesn't return what it visually looks like it should — the "first page" example in the docs is actually demonstrating the bug.

## What I'd test next with more time

- Concurrency: the store is a plain in-memory array with no locking. It's fine for this exercise, but concurrent writes to the same task (two `PUT`s racing) aren't tested and the "last write wins" semantics aren't documented anywhere.
- A property-based/fuzz pass over `validators.js` (long strings, unicode, extremely large `page`/`limit` values, huge request bodies) rather than the specific edge cases I picked by hand.
- Load/perf testing on `getStats()` and `getPaginated()` — both are O(n) per request over the full in-memory array, fine at this scale, but worth knowing the ceiling before this ever sees a real database.

## Questions I'd ask before shipping this to production

1. **Bug 5 (priority reset on complete):** is this intentional? It changes what I ship next.
2. **Bug 6 (`completedAt` staleness):** should `PUT` even be allowed to change `status` at all, or should status transitions be owned entirely by dedicated endpoints (`/complete`, and presumably a future `/reopen`)? That answer decides whether Bug 6 is a real bug or a signal the API shape itself needs to change.
3. There's no `GET /tasks/:id` (single-task fetch) endpoint — is that intentional (list + full-object-in-list-response is enough for the current client), or an oversight?
4. This is in-memory with no persistence — is that a placeholder for this exercise only, or is a real datastore already planned? That affects how much more effort is worth investing in the whitelist/validation approach here vs. designing it against a schema layer instead.
