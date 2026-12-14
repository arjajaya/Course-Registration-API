# Course Registration

Single-offering course registration with prerequisite validation, idempotent enrollment, drops, and FIFO waitlist promotion. The implementation uses only Node.js built-ins and in-memory state.

## Solution approach

There was no starter project in the workspace, so I used the assessment's in-memory fallback instead of introducing a database or extra setup. I kept the workflow in one service and used readable sample IDs so the API can be tried locally.

- **Architecture:** a small HTTP adapter delegates to a registration service; the service applies the workflow against an in-memory repository. Domain validation and errors are shared by both layers.
- **Atomicity:** repository transactions operate on a cloned state and publish it only after the operation and invariant checks succeed. A failed operation leaves the original state unchanged.
- **Waitlist policy:** scan entries in FIFO order and promote the first currently eligible learner. An ineligible entry is skipped but retained at its original position; later eligible learners may proceed. This is applied whenever seats are filled, including after a drop.
- **Duplicate requests:** enrollment is idempotent. A repeated request returns the current enrolled/waitlisted status and does not create another record.
- **Concurrency:** each state-changing transaction is synchronous and contains no `await`, so Node's event loop serializes requests within this process. This does not provide coordination across multiple processes.
- **Scope:** one offering, one registration state, and no catalog, user authentication, UI, payment, term selection, or persistence.
- **Trade-off:** in-memory copy-on-write transactions are simple and reliable for this bounded feature, but consume additional memory per write and lose data when the process exits.

## Domain model and data structures

| Entity | Fields / role |
|---|---|
| Course | `id`, `title`; descriptive course record embedded in its offering |
| Course offering | `id`, `course`, positive `capacity`, required `prerequisiteCourseIds` |
| Learner | `id`, `completedCourseIds` |
| Enrollment | `learnerId`, `enrolledAt`; stored by offering ID and learner ID for uniqueness |
| Waitlist entry | `learnerId`, monotonically increasing `position`, `createdAt`; stored in an ordered array per offering |

Capacity is derived from the offering's capacity and enrollment map size; it is not separately incremented/decremented. Prerequisites are satisfied when every required course ID appears in the learner's completed-course IDs. Enrollment writes are checked against this rule, including promotion.

The repository asserts these invariants before committing every transaction:

1. Enrollment count is at most capacity.
2. No learner appears more than once in an offering's enrollment map or waitlist.
3. A learner cannot be enrolled and waitlisted simultaneously.
4. Waitlist sequence positions remain strictly increasing.
5. Every enrolled learner exists and still satisfies the offering prerequisites.

## REST API

Base URL: `http://localhost:3000`. IDs are URL path segments. Requests and responses use JSON.

### Enroll

`POST /courses/{offeringId}/enrollments`

Request:

```json
{ "learnerId": "learner-1" }
```

Success response (new enrollment `201`, new waitlist entry `202`, idempotent repeat `200`):

```json
{ "status": "enrolled", "learnerId": "learner-1", "duplicate": false }
```

Waitlisted result includes its stable queue position:

```json
{ "status": "waitlisted", "learnerId": "learner-3", "position": 1, "duplicate": false }
```

An ineligible learner receives `422 PREREQUISITES_NOT_MET`; missing offering/learner receives `404 NOT_FOUND`; malformed input receives `400 INVALID_REQUEST`.

### Drop

`DELETE /courses/{offeringId}/enrollments/{learnerId}`

Response `200`:

```json
{ "droppedLearnerId": "learner-1", "promotedLearners": ["learner-3"] }
```

The promoted list is empty if nobody on the waitlist is eligible. A learner not currently enrolled, including a repeated drop, receives `409 NOT_ENROLLED`; an unknown offering receives `404 NOT_FOUND`.

### Get offering state

`GET /courses/{offeringId}`

Response `200`:

```json
{
  "offeringId": "offering-1",
  "courseId": "CS201",
  "title": "Data Structures",
  "capacity": 2,
  "enrolledCount": 1,
  "availableSeats": 1,
  "waitlistCount": 0,
  "enrolledLearners": ["learner-1"]
}
```

### Get waitlist

`GET /courses/{offeringId}/waitlist`

Response `200`, ordered by original queue position:

```json
{
  "offeringId": "offering-1",
  "entries": [
    { "learnerId": "learner-3", "position": 1, "createdAt": "2026-01-01T00:00:00.000Z", "eligible": true }
  ]
}
```

### Error envelope

All known errors use this shape; prerequisite failures additionally provide `details.missingCourseIds`.

```json
{
  "error": {
    "code": "PREREQUISITES_NOT_MET",
    "message": "Learner has not completed all course prerequisites.",
    "details": { "missingCourseIds": ["CS101"] }
  }
}
```

Unexpected errors are logged server-side and returned as generic `500 INTERNAL_ERROR`. Request bodies are limited to 16 KiB.

## Workflow

1. **Enrollment:** validate IDs and existence, check prerequisites, honor an existing enrollment, fill open seats from eligible waitlist entries, then enroll if capacity remains or append one waitlist entry. Older eligible queue entries are never bypassed.
2. **Drop:** validate offering and enrollment, remove the enrollment within a transaction, then repeatedly scan the waitlist from its head and promote eligible learners until no seat or eligible candidate remains. If a candidate is ineligible it stays queued, and the next eligible candidate is considered.
3. **Promotion:** the same eligibility check and enrollment write are used as direct enrollment. A failed operation discards its transaction draft.

## Setup and run

Prerequisite: Node.js 20 or newer. No package installation is required.

```powershell
npm test
npm start
```

The sample server listens on port 3000 (override with `PORT`, e.g. `$env:PORT=3100; npm start`). It seeds one offering and four learners. For example:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/courses/offering-1/enrollments `
  -ContentType 'application/json' -Body '{"learnerId":"learner-1"}'
```

The executable specification is in `test/course-registration.test.js` and `test/http.test.js`.

## Test cases and expected outcomes

| Case | Expected outcome |
|---|---|
| Available capacity | Eligible learner is enrolled and available seats decrease |
| Full course | Eligible learner receives exactly one FIFO waitlist entry |
| Duplicate enrollment | Existing state is returned; enrollment count stays unchanged |
| Duplicate waitlist request | Existing position is returned; queue length/order stay unchanged |
| Successful drop | Enrollment removed; earliest eligible waiter promoted |
| Invalid / repeated drop | `NOT_ENROLLED`; state remains unchanged |
| FIFO promotion | Eligible waiters promote in increasing original queue position |
| Missing prerequisites | `PREREQUISITES_NOT_MET`; no enrollment or waitlist entry |
| Ineligible front entry | Retained and skipped; next eligible waiter is promoted |
| New request with a free seat and an eligible queue | Queue is served before newcomer |
| Unknown IDs / invalid capacity | Explicit validation/not-found errors |
| Transaction exception | State draft discarded; committed state unchanged |
| Concurrent requests in one process | Seat count never exceeds capacity |
| HTTP contract | Enrollment, waitlist, drop, state and malformed JSON responses conform |

Run all cases with `npm test`.

## Design specification

### Overview and architecture

The bounded context is one course offering. The HTTP adapter translates requests and domain errors; the service owns registration workflows; the repository owns in-memory collections, copy-on-write transaction boundaries and invariant checks. There are no separate services or external dependencies.

### Data model

An offering owns capacity and prerequisite IDs. Learner completion records supply prerequisite evidence. Enrollments are unique by `(offeringId, learnerId)`. Waitlist entries have a monotonically increasing position and timestamp. Enrollment count is derived, not duplicated in mutable state.

### APIs

See the REST API section above for request/response schemas and error statuses.

### Enrollment, drop, and promotion flows

Enrollment validates identity and prerequisites before any committed mutation. A repeated enrollment is idempotent. A full offering appends one queue entry. On a drop, the service removes the enrollment and then scans queue order for the earliest eligible candidate; skipped ineligible candidates remain in place. A later eligible request cannot bypass an eligible queued learner.

### Concurrency approach

The repository transaction callback is synchronous, clones the current state, validates all invariants, then swaps the committed state reference. Node processes callbacks one at a time as long as no asynchronous boundary is introduced inside a transaction. A multi-process deployment would require a shared transactional database and an appropriate row/lock strategy.

### Assumptions

- Exactly one offering is in scope per API operation, though the repository can hold multiple independent offerings.
- Learner and offering records are seeded by the host; public learner/catalog management endpoints are intentionally excluded.
- Eligibility is checked at enrollment and again at promotion. The host may update learner completion data via the repository; a queued learner can therefore become ineligible after joining.
- Existing waitlist entries are kept when temporarily ineligible; positions are not renumbered.
- The process-local in-memory store is sufficient for the assessment.


## AI usage record

- **Prompt used:** “Build a bounded Course Registration feature” covering enrollment, drop, FIFO waitlist promotion, prerequisites, tests, REST API design, documentation, setup instructions, and an AI usage record. use specified an in-memory fallback when no starter project exists. 
This was the  prompt that drove the implementation.
- **AI response summary:** Recommended a small in-memory Node.js HTTP service, prerequisite checks at enrollment and promotion, idempotent duplicate handling, transactional state changes, and focused unit/HTTP tests. During verification, a test exposed that newcomers could be queued behind an ineligible retained entry despite an open seat; the service and regression test were adjusted.
- **Accepted and where applied:** Domain validation and prerequisite errors are in `src/domain/validation.js` and `src/domain/errors.js`; ordered enrollment/waitlist storage and copy-on-write invariant checks are in `src/repositories/in-memory-registration-repository.js`; enrollment, drop, and promotion behavior is in `src/services/course-registration-service.js`; routes and JSON error handling are in `src/http/server.js`; workflow tests are in `test/course-registration.test.js` and `test/http.test.js`.
- **Modified:** Chose “skip an ineligible front entry but retain it at its original position,” then tested that behavior in `test/course-registration.test.js`. Also ensured a new eligible learner can use an open seat when every queued learner is ineligible, while still promoting an eligible queue entry before a newcomer.
- **Rejected / not implemented:** Frontend, authentication, payments, catalog, multi-term support, deployment infrastructure, configurable policy engine, and a database were excluded to follow the assessment's scope and in-memory fallback. No external service or additional service layer was introduced.
- **Verification evidence:** `npm test` completed with 16 passing tests and zero failures; `node --check` passed for all source and test JavaScript files. The focused cases include FIFO promotion, an ineligible queue head, an eligible waiter with a free seat, transaction rollback, and concurrent registration calls. The exact commands are `npm test` and `Get-ChildItem 'src','test' -Recurse -Filter '*.js' | ForEach-Object { node --check $_.FullName }`.
- **Independent review:** I compared the implementation with the PDF acceptance criteria and checked capacity, uniqueness, FIFO positions, prerequisite eligibility, and rollback behavior against the tests. The ineligible-front and free-seat scenarios were reviewed after the initial test run found a defect. 
- **Manual check:** I started the API and posted enrollments for `learner-1` and `learner-2`; both returned `status: enrolled` and `duplicate: false`. I also tried `Ganesh` and `Test Learner` before adding that learner to the seed data and received `404 NOT_FOUND`. That confirmed the API expects a learner record to exist before enrollment; it does not create learner records itself.

### Risks and limitations

Process termination loses all state. Copying state per write has O(n) overhead. There is no authentication/authorization, durable audit history, cancellation endpoint for waitlist entries, multi-instance coordination, or cross-offering prerequisite enrollment verification. Capacity is fixed for an offering's lifetime.
