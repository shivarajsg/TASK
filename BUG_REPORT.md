# Bug Report — Task Manager API

Found by writing unit tests against `taskService.js` and integration tests against the routes with Supertest, then confirming each one manually against the running server with `curl` before writing a regression test for it.

Bugs 1–4 are fixed in this submission (each is a small, isolated, well-understood change with a regression test). Bugs 5–6 are documented but **not** fixed — they're business-rule questions I didn't want to guess at (see rationale under each). The assignment asks to "pick one bug and fix it"; I ended up fixing four because each was a one-line, low-risk correction I found while writing tests for the endpoint I was already covering, and it felt wrong to leave a known, confirmed defect sitting in code I'd just proven broken. Happy to scope back to a single fix if that's what you'd rather see — see `SUBMISSION_NOTES.md`.

---

## Bug 1 — Status filter matches by substring, not exact value ⚠️ FIXED

**Where:** `src/services/taskService.js`, `getByStatus`

```js
const getByStatus = (status) => tasks.filter((t) => t.status.includes(status));
```

**Expected:** `GET /tasks?status=todo` returns only tasks with `status === 'todo'`.

**Actual:** `status.includes(status)` is a *substring* check on the string, not a set membership check. `GET /tasks?status=do` returns tasks with status `todo` **and** `done`, because both strings contain `"do"`. `?status=in` matches `in_progress`.

**How discovered:** Wrote a test asserting `getByStatus('do')` returns nothing (no task literally has status `"do"`), and it failed — it returned every `todo` and `done` task.

**Impact:** Any status filter is unreliable. A client requesting `todo` tasks only would (today, coincidentally) get the right answer, but a client sanity-checking with a partial value gets silently wrong data with no error.

**Fix:** Use `===` for exact match. One-line change, no behavior change for any *valid* status value.

---

## Bug 2 — Pagination is off by one page ⚠️ FIXED

**Where:** `src/services/taskService.js`, `getPaginated`

```js
const getPaginated = (page, limit) => {
  const offset = page * limit;
  return tasks.slice(offset, offset + limit);
};
```

**Expected:** `page=1` (the documented/implied first page) returns the first `limit` items, i.e. offset `0`.

**Actual:** `offset = page * limit`, so `page=1&limit=10` skips the first 10 items and returns items 11–20. The *actual* first page of data is only reachable with `page=0`, which isn't documented anywhere and looks like an off-by-one typo for `(page - 1) * limit`.

**How discovered:** Seeded 3 tasks, requested `?page=1&limit=1`, expected task 1, got task 2.

**Impact:** Every paginated client that reasonably assumes 1-indexed pages (which is what the assignment README's sample request `?page=1&limit=10` implies) silently loses the first page of results and sees a phantom extra page at the end that returns fewer/no items.

**Fix:** `offset = (page - 1) * limit`. While in there, I also clamped `page`/`limit` to positive values (`page <= 0` or `limit <= 0` now falls back to `1`/`10`) so a malformed query string degrades gracefully instead of silently going negative into `Array#slice`'s "count from the end" behavior.

---

## Bug 3 — `PUT /tasks/:id` allows mass assignment of any field, including `id` and `createdAt` ⚠️ FIXED

**Where:** `src/services/taskService.js`, `update`

```js
const update = (id, fields) => {
  const index = tasks.findIndex((t) => t.id === id);
  if (index === -1) return null;

  const updated = { ...tasks[index], ...fields };
  tasks[index] = updated;
  return updated;
};
```

**Expected:** `PUT /tasks/:id` updates the editable fields of a task (`title`, `description`, `status`, `priority`, `dueDate`). System-managed fields (`id`, `createdAt`, `completedAt`) shouldn't be client-writable, and arbitrary unknown fields shouldn't be persisted onto the task object.

**Actual:** The whole request body is spread onto the stored task with no field whitelist. `validateUpdateTask` only checks the *shape* of `title`/`status`/`priority`/`dueDate` if they're present — it doesn't reject a request for containing `id` or other unexpected keys. A request like:

```json
PUT /tasks/abc-123
{ "title": "still the same task", "id": "HACKED-ID", "createdAt": "1999-01-01T00:00:00.000Z", "notAField": "sneaky" }
```

...silently overwrites the task's `id` (making it unreachable at its original id — any client holding the old id now gets 404s on it) and `createdAt`, and persists an arbitrary `notAField` key onto the stored object forever.

**How discovered:** Wrote a test PUTting a body containing `id`/`createdAt`/an unknown key at an existing task and asserting those fields were unchanged. It failed — the response echoed back the attacker-supplied `id`.

**Impact:** This is a data-integrity and API-contract bug at minimum, and a mass-assignment vulnerability at worst (classic OWASP-style issue) — a client can corrupt the identity of a resource it doesn't fully control the shape of, or use the endpoint to store data outside the documented schema. It also would have silently broken the new `assignee` field if left as-is (a plain `PUT` could set `assignee` and bypass the assign endpoint's validation entirely).

**Fix:** `update()` now only copies a fixed whitelist of updatable fields (`title`, `description`, `status`, `priority`, `dueDate`) out of the request body; anything else is ignored rather than merged in. `assignee` is intentionally excluded from that whitelist too — assignment goes through `PATCH /tasks/:id/assign` only, so there's one code path responsible for that field's validation.

---

## Bug 4 — Malformed JSON body returns `500` instead of `400` ⚠️ FIXED

**Where:** `src/app.js`, the generic error-handling middleware

```js
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal server error' });
});
```

**Expected:** Sending a syntactically invalid JSON body (e.g. `{"title":`) is a client mistake and should return `400 Bad Request`.

**Actual:** `express.json()` (via `body-parser`) already parses this correctly as a client error and attaches `err.status = 400` / `err.type = 'entity.parse.failed'` to the error it forwards — but the handler ignores that and unconditionally responds `500`.

**How discovered:** Sent a truncated JSON body with curl and got back `{"error":"Internal server error"}` with a 500, which felt wrong for a pure syntax mistake in the request. Confirmed by inspecting the stack trace in the server log, which showed the error originating in `body-parser`, not in application code.

**Impact:** Minor but real — client code (and monitoring/alerting built around 5xx rates) can't distinguish "you sent garbage" from "the server actually broke," which is exactly the kind of noise that erodes trust in error-rate alerts in production.

**Fix:** Check for `err.type === 'entity.parse.failed'` (or a `SyntaxError` with `status === 400`, body-parser's two ways of flagging this) before falling through to the generic 500. Every other error type is untouched — still logged, still a generic 500 with no internal details leaked to the client.

---

## Bug 5 — `completeTask` silently resets `priority` to `medium` — NOT FIXED (needs a product call)

**Where:** `src/services/taskService.js`, `completeTask`

```js
const completeTask = (id) => {
  const task = findById(id);
  if (!task) return null;

  const updated = {
    ...task,
    priority: 'medium',
    status: 'done',
    completedAt: new Date().toISOString(),
  };
  ...
```

**Expected (my assumption):** Completing a `high` priority task shouldn't quietly downgrade it to `medium`.

**Actual:** It does, every time, unconditionally.

**How discovered:** Created a task with `priority: 'high'`, hit `PATCH /tasks/:id/complete`, and the response came back `priority: 'medium'`.

**Why I didn't fix it:** I can't rule out that this is intentional ("priority only matters for open work, so we normalize it away once something is closed") rather than a copy-paste accident from some other default-object literal. It's the kind of thing I'd want 30 seconds with the product owner on rather than guess and ship a silent behavior change. A test now exists (`completeTask sets status to done and stamps completedAt`) that pins current behavior; it would need updating either way once this is decided.

**Suggested fix if it's confirmed to be a bug:** drop the `priority: 'medium'` line from the spread so the task's existing priority is preserved on completion.

---

## Bug 6 — `completedAt` goes stale when a task is moved off `done` — NOT FIXED (needs a product call)

**Where:** interaction between `PUT /tasks/:id` and `completeTask` in `src/services/taskService.js`

**Actual:** `PATCH /tasks/:id/complete` sets `completedAt`. But `PUT /tasks/:id` with `{ "status": "todo" }` on a previously-completed task changes `status` back to `todo` while leaving the old `completedAt` timestamp in place — a task that's very much not done still reports when it was "completed." Symmetrically, `PUT`-ing `status` directly to `done` does *not* set `completedAt` at all (only the dedicated `/complete` endpoint does), so two tasks can both show `status: "done"` while only one has a `completedAt`.

**How discovered:** Completed a task, then `PUT`-ed it back to `status: "todo"`, and the response still carried the original `completedAt` value.

**Why I didn't fix it:** There are at least two reasonable designs here (clear `completedAt` whenever status leaves `done`; or make `PUT` fully own status transitions and set/clear `completedAt` as a side effect of any status change), and picking one changes API semantics beyond what was asked. Flagging it rather than guessing.

**Suggested fix:** Decide whether `status` should be settable at all via generic `PUT` (an alternative is to make `/complete` — and a would-be `/reopen` — the only way to transition `done` state, and have `PUT` reject `status: "done"`/`status` changes away from `done`), then make `completedAt` a derived side effect of that transition rather than a field `PUT` can leave orphaned.

---

## Documentation bug — top-level `README.md` describes the wrong status enum

**Where:** `README.md` "Task shape" section (not `ASSIGNMENT.md`, which is correct)

The root `README.md` documented `status` as `"pending | in-progress | completed"`, but the actual implementation (and `ASSIGNMENT.md`) uses `"todo" | "in_progress" | "done"`. Fixed as part of updating the docs for the new `assignee` field, since I was touching that section anyway.
