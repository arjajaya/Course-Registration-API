import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { InMemoryRegistrationRepository } from "../src/repositories/in-memory-registration-repository.js";
import { CourseRegistrationService } from "../src/services/course-registration-service.js";
import { createHttpServer } from "../src/http/server.js";

async function withServer(run) {
  const repository = new InMemoryRegistrationRepository();
  repository.addOffering({
    id: "offering",
    courseId: "COURSE",
    title: "Example",
    capacity: 1,
    prerequisiteCourseIds: []
  });
  repository.saveLearner({ id: "learner-a" });
  repository.saveLearner({ id: "learner-b" });
  const server = createHttpServer(new CourseRegistrationService(repository));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("HTTP API enrolls, reads course state and waitlist, then drops", async () => {
  await withServer(async (baseUrl) => {
    const enrolled = await fetch(`${baseUrl}/courses/offering/enrollments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ learnerId: "learner-a" })
    });
    assert.equal(enrolled.status, 201);
    assert.equal((await enrolled.json()).status, "enrolled");

    const queued = await fetch(`${baseUrl}/courses/offering/enrollments`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ learnerId: "learner-b" })
    });
    assert.equal(queued.status, 202);

    const waitlist = await fetch(`${baseUrl}/courses/offering/waitlist`);
    assert.equal((await waitlist.json()).entries.length, 1);

    const drop = await fetch(`${baseUrl}/courses/offering/enrollments/learner-a`, {
      method: "DELETE"
    });
    assert.equal(drop.status, 200);
    assert.deepEqual((await drop.json()).promotedLearners, ["learner-b"]);

    const state = await fetch(`${baseUrl}/courses/offering`);
    assert.equal((await state.json()).enrolledCount, 1);
  });
});

test("HTTP API returns structured validation errors for malformed JSON", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/courses/offering/enrollments`, {
      method: "POST",
      body: "{invalid"
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, "INVALID_REQUEST");
  });
});
