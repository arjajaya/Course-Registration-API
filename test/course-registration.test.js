import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryRegistrationRepository } from "../src/repositories/in-memory-registration-repository.js";
import { CourseRegistrationService } from "../src/services/course-registration-service.js";
import { RegistrationError } from "../src/domain/errors.js";

function setup({ capacity = 1, prerequisites = ["PRE101"] } = {}) {
  let time = 0;
  const repository = new InMemoryRegistrationRepository();
  repository.addOffering({
    id: "offering",
    courseId: "COURSE",
    title: "Example course",
    capacity,
    prerequisiteCourseIds: prerequisites
  });
  for (const id of ["a", "b", "c", "d", "ineligible"]) {
    repository.saveLearner({
      id,
      completedCourseIds: id === "ineligible" ? [] : ["PRE101"]
    });
  }
  const service = new CourseRegistrationService(
    repository,
    () => new Date(Date.UTC(2026, 0, 1, 0, 0, time++)).toISOString()
  );
  return { repository, service };
}

function expectRegistrationError(operation, code, status) {
  assert.throws(operation, (error) => {
    assert.ok(error instanceof RegistrationError);
    assert.equal(error.code, code);
    assert.equal(error.status, status);
    return true;
  });
}

test("enrolls an eligible learner when capacity is available", () => {
  const { service } = setup({ capacity: 2 });
  assert.deepEqual(service.enroll("offering", "a"), {
    status: "enrolled",
    learnerId: "a",
    duplicate: false
  });
  assert.equal(service.getCourseState("offering").enrolledCount, 1);
  assert.equal(service.getCourseState("offering").availableSeats, 1);
});

test("waitlists an eligible learner when the course is full", () => {
  const { service } = setup();
  service.enroll("offering", "a");
  assert.deepEqual(service.enroll("offering", "b"), {
    status: "waitlisted",
    learnerId: "b",
    position: 1,
    duplicate: false
  });
  assert.deepEqual(service.getWaitlist("offering").map(({ learnerId }) => learnerId), ["b"]);
});

test("duplicate enrollment is idempotent and creates no duplicate record", () => {
  const { service } = setup();
  service.enroll("offering", "a");
  assert.deepEqual(service.enroll("offering", "a"), {
    status: "enrolled",
    learnerId: "a",
    duplicate: true
  });
  assert.equal(service.getCourseState("offering").enrolledCount, 1);
});

test("duplicate waitlist requests preserve the original entry and position", () => {
  const { service } = setup();
  service.enroll("offering", "a");
  service.enroll("offering", "b");
  service.enroll("offering", "c");
  assert.deepEqual(service.enroll("offering", "b"), {
    status: "waitlisted",
    learnerId: "b",
    position: 1,
    duplicate: true
  });
  assert.deepEqual(service.getWaitlist("offering").map(({ learnerId }) => learnerId), ["b", "c"]);
});

test("drops an enrolled learner and promotes the earliest eligible waitlisted learner", () => {
  const { service } = setup();
  service.enroll("offering", "a");
  service.enroll("offering", "b");
  const result = service.drop("offering", "a");
  assert.deepEqual(result, { droppedLearnerId: "a", promotedLearners: ["b"] });
  assert.deepEqual(service.getCourseState("offering").enrolledLearners, ["b"]);
  assert.deepEqual(service.getWaitlist("offering"), []);
});

test("invalid and repeated drops do not mutate course state", () => {
  const { service } = setup();
  service.enroll("offering", "a");
  expectRegistrationError(() => service.drop("offering", "b"), "NOT_ENROLLED", 409);
  service.drop("offering", "a");
  expectRegistrationError(() => service.drop("offering", "a"), "NOT_ENROLLED", 409);
  assert.equal(service.getCourseState("offering").enrolledCount, 0);
});

test("promotion preserves FIFO order when multiple seats are available", () => {
  const { service } = setup({ capacity: 2 });
  service.enroll("offering", "a");
  service.enroll("offering", "b");
  service.enroll("offering", "c");
  service.enroll("offering", "d");
  service.drop("offering", "a");
  assert.deepEqual(service.getCourseState("offering").enrolledLearners, ["b", "c"]);
  assert.deepEqual(service.getWaitlist("offering").map(({ learnerId }) => learnerId), ["d"]);
});

test("rejects learners who have not satisfied prerequisites without waitlisting them", () => {
  const { service } = setup();
  expectRegistrationError(
    () => service.enroll("offering", "ineligible"),
    "PREREQUISITES_NOT_MET",
    422
  );
  assert.deepEqual(service.getWaitlist("offering"), []);
});

test("skips an ineligible front entry, retains it, and promotes the next eligible learner", () => {
  const { repository, service } = setup();
  service.enroll("offering", "a");
  service.enroll("offering", "b");
  service.enroll("offering", "c");
  repository.saveLearner({ id: "b", completedCourseIds: [] });

  assert.deepEqual(service.drop("offering", "a"), {
    droppedLearnerId: "a",
    promotedLearners: ["c"]
  });
  assert.deepEqual(service.getCourseState("offering").enrolledLearners, ["c"]);
  assert.deepEqual(
    service.getWaitlist("offering").map(({ learnerId, eligible }) => ({ learnerId, eligible })),
    [{ learnerId: "b", eligible: false }]
  );
});

test("does not bypass an eligible waitlist when a seat becomes available", () => {
  const { repository, service } = setup();
  service.enroll("offering", "a");
  service.enroll("offering", "b");
  repository.saveLearner({ id: "b", completedCourseIds: [] });
  service.drop("offering", "a");
  repository.saveLearner({ id: "b", completedCourseIds: ["PRE101"] });

  assert.deepEqual(service.enroll("offering", "d"), {
    status: "waitlisted",
    learnerId: "d",
    position: 2,
    duplicate: false
  });
  assert.deepEqual(service.getCourseState("offering").enrolledLearners, ["b"]);
  assert.deepEqual(service.getWaitlist("offering").map(({ learnerId }) => learnerId), ["d"]);
});

test("enrolls a new eligible learner into a free seat when all queued learners are ineligible", () => {
  const { repository, service } = setup();
  service.enroll("offering", "a");
  service.enroll("offering", "b");
  repository.saveLearner({ id: "b", completedCourseIds: [] });
  service.drop("offering", "a");

  assert.equal(service.getCourseState("offering").availableSeats, 1);
  assert.deepEqual(service.enroll("offering", "c"), {
    status: "enrolled",
    learnerId: "c",
    duplicate: false
  });
  assert.deepEqual(service.getWaitlist("offering").map(({ learnerId }) => learnerId), ["b"]);
});

test("rejects unknown identifiers and invalid capacity", () => {
  const { service, repository } = setup();
  expectRegistrationError(() => service.enroll("missing", "a"), "NOT_FOUND", 404);
  expectRegistrationError(() => service.enroll("offering", "missing"), "NOT_FOUND", 404);
  expectRegistrationError(() => service.enroll("offering", " "), "INVALID_REQUEST", 400);
  assert.throws(
    () => repository.addOffering({
      id: "bad",
      courseId: "COURSE",
      title: "Bad capacity",
      capacity: 0
    }),
    (error) => error.code === "INVALID_REQUEST"
  );
});

test("transaction rollback leaves state unchanged when an operation fails", () => {
  const { repository, service } = setup();
  service.enroll("offering", "a");
  assert.throws(() => repository.transact((tx) => {
    tx.enrollments.get("offering").delete("a");
    throw new Error("simulated failure");
  }), /simulated failure/);
  assert.deepEqual(service.getCourseState("offering").enrolledLearners, ["a"]);
});

test("does not overfill when registrations are submitted concurrently", async () => {
  const { service } = setup({ capacity: 2 });
  const results = await Promise.all(["a", "b", "c", "d"].map(
    (learnerId) => Promise.resolve().then(() => service.enroll("offering", learnerId))
  ));
  assert.equal(results.filter(({ status }) => status === "enrolled").length, 2);
  assert.equal(results.filter(({ status }) => status === "waitlisted").length, 2);
  assert.equal(service.getCourseState("offering").enrolledCount, 2);
});
