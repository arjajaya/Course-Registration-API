import { createCourseOffering, createLearner } from "../domain/validation.js";

function cloneState(state) {
  return {
    offerings: new Map(state.offerings),
    learners: new Map(state.learners),
    enrollments: new Map(
      [...state.enrollments].map(([offeringId, entries]) => [
        offeringId,
        new Map([...entries].map(([learnerId, record]) => [learnerId, { ...record }]))
      ])
    ),
    waitlists: new Map(
      [...state.waitlists].map(([offeringId, entries]) => [
        offeringId,
        entries.map((entry) => ({ ...entry }))
      ])
    ),
    nextPositions: new Map(state.nextPositions)
  };
}

function assertInvariants(state) {
  for (const [offeringId, offering] of state.offerings) {
    const enrolled = state.enrollments.get(offeringId);
    const waitlist = state.waitlists.get(offeringId);
    if (!enrolled || !waitlist || enrolled.size > offering.capacity) {
      throw new Error(`Registration invariant violated for offering ${offeringId}.`);
    }

    const waitlistedLearners = new Set();
    let previousPosition = 0;
    for (const entry of waitlist) {
      if (!state.learners.has(entry.learnerId)
        || waitlistedLearners.has(entry.learnerId)
        || enrolled.has(entry.learnerId)
        || !Number.isSafeInteger(entry.position)
        || entry.position <= previousPosition) {
        throw new Error(`Waitlist invariant violated for offering ${offeringId}.`);
      }
      waitlistedLearners.add(entry.learnerId);
      previousPosition = entry.position;
    }

    for (const learnerId of enrolled.keys()) {
      const learner = state.learners.get(learnerId);
      if (!learner || offering.prerequisiteCourseIds.some(
        (prerequisite) => !learner.completedCourseIds.includes(prerequisite)
      )) {
        throw new Error(`Enrollment eligibility invariant violated for offering ${offeringId}.`);
      }
    }
  }
}

export class InMemoryRegistrationRepository {
  #state = {
    offerings: new Map(),
    learners: new Map(),
    enrollments: new Map(),
    waitlists: new Map(),
    nextPositions: new Map()
  };

  addOffering(input) {
    const offering = createCourseOffering(input);
    if (this.#state.offerings.has(offering.id)) {
      throw new Error(`Offering ${offering.id} already exists.`);
    }
    const state = cloneState(this.#state);
    state.offerings.set(offering.id, offering);
    state.enrollments.set(offering.id, new Map());
    state.waitlists.set(offering.id, []);
    state.nextPositions.set(offering.id, 1);
    this.#state = state;
    return offering;
  }

  saveLearner(input) {
    const learner = createLearner(input);
    const state = cloneState(this.#state);
    state.learners.set(learner.id, learner);
    assertInvariants(state);
    this.#state = state;
    return learner;
  }

  transact(operation) {
    const draft = cloneState(this.#state);
    const result = operation(draft);
    if (result && typeof result.then === "function") {
      throw new Error("Repository transactions must be synchronous.");
    }
    assertInvariants(draft);
    this.#state = draft;
    return result;
  }

  read(operation) {
    return operation(this.#state);
  }
}
