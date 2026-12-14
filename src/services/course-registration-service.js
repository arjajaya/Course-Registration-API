import {
  conflict,
  notFound,
  prerequisiteFailure
} from "../domain/errors.js";
import { requireIdentifier } from "../domain/validation.js";

function missingPrerequisites(offering, learner) {
  return offering.prerequisiteCourseIds.filter(
    (courseId) => !learner.completedCourseIds.includes(courseId)
  );
}

function enroll(tx, offeringId, learnerId, now) {
  const enrollment = { learnerId, enrolledAt: now };
  tx.enrollments.get(offeringId).set(learnerId, enrollment);
  return enrollment;
}

function promoteEligible(tx, offeringId, now) {
  const offering = tx.offerings.get(offeringId);
  const enrollments = tx.enrollments.get(offeringId);
  const waitlist = tx.waitlists.get(offeringId);
  const promotedLearners = [];

  while (enrollments.size < offering.capacity) {
    const eligibleIndex = waitlist.findIndex((entry) => {
      const learner = tx.learners.get(entry.learnerId);
      return missingPrerequisites(offering, learner).length === 0;
    });
    if (eligibleIndex === -1) break;

    const [entry] = waitlist.splice(eligibleIndex, 1);
    enroll(tx, offeringId, entry.learnerId, now());
    promotedLearners.push(entry.learnerId);
  }
  return promotedLearners;
}

export class CourseRegistrationService {
  constructor(repository, clock = () => new Date().toISOString()) {
    this.repository = repository;
    this.clock = clock;
  }

  enroll(offerIdInput, learnerIdInput) {
    const offeringId = requireIdentifier(offerIdInput, "offeringId");
    const learnerId = requireIdentifier(learnerIdInput, "learnerId");

    return this.repository.transact((tx) => {
      const offering = tx.offerings.get(offeringId);
      const learner = tx.learners.get(learnerId);
      if (!offering) throw notFound(`Offering ${offeringId} was not found.`);
      if (!learner) throw notFound(`Learner ${learnerId} was not found.`);

      const missing = missingPrerequisites(offering, learner);
      if (missing.length > 0) throw prerequisiteFailure(missing);

      const enrollments = tx.enrollments.get(offeringId);
      if (enrollments.has(learnerId)) {
        return { status: "enrolled", learnerId, duplicate: true };
      }

      promoteEligible(tx, offeringId, this.clock);
      if (enrollments.has(learnerId)) {
        return { status: "enrolled", learnerId, duplicate: true };
      }

      const waitlist = tx.waitlists.get(offeringId);
      const existingEntry = waitlist.find((entry) => entry.learnerId === learnerId);
      if (existingEntry) {
        return {
          status: "waitlisted",
          learnerId,
          position: existingEntry.position,
          duplicate: true
        };
      }

      if (enrollments.size < offering.capacity) {
        enroll(tx, offeringId, learnerId, this.clock());
        return { status: "enrolled", learnerId, duplicate: false };
      }

      const entry = {
        learnerId,
        position: tx.nextPositions.get(offeringId),
        createdAt: this.clock()
      };
      tx.nextPositions.set(offeringId, entry.position + 1);
      waitlist.push(entry);
      return {
        status: "waitlisted",
        learnerId,
        position: entry.position,
        duplicate: false
      };
    });
  }

  drop(offerIdInput, learnerIdInput) {
    const offeringId = requireIdentifier(offerIdInput, "offeringId");
    const learnerId = requireIdentifier(learnerIdInput, "learnerId");

    return this.repository.transact((tx) => {
      if (!tx.offerings.has(offeringId)) {
        throw notFound(`Offering ${offeringId} was not found.`);
      }
      const enrollments = tx.enrollments.get(offeringId);
      if (!enrollments.has(learnerId)) {
        throw conflict(`Learner ${learnerId} is not enrolled in offering ${offeringId}.`);
      }

      enrollments.delete(learnerId);
      const promotedLearners = promoteEligible(tx, offeringId, this.clock);
      return { droppedLearnerId: learnerId, promotedLearners };
    });
  }

  getCourseState(offerIdInput) {
    const offeringId = requireIdentifier(offerIdInput, "offeringId");
    return this.repository.read((state) => {
      const offering = state.offerings.get(offeringId);
      if (!offering) throw notFound(`Offering ${offeringId} was not found.`);
      const enrollments = [...state.enrollments.get(offeringId).values()];
      return {
        offeringId,
        courseId: offering.course.id,
        title: offering.course.title,
        capacity: offering.capacity,
        enrolledCount: enrollments.length,
        availableSeats: offering.capacity - enrollments.length,
        waitlistCount: state.waitlists.get(offeringId).length,
        enrolledLearners: enrollments.map(({ learnerId }) => learnerId)
      };
    });
  }

  getWaitlist(offerIdInput) {
    const offeringId = requireIdentifier(offerIdInput, "offeringId");
    return this.repository.read((state) => {
      const offering = state.offerings.get(offeringId);
      if (!offering) throw notFound(`Offering ${offeringId} was not found.`);
      return state.waitlists.get(offeringId).map((entry) => {
        const learner = state.learners.get(entry.learnerId);
        return {
          ...entry,
          eligible: missingPrerequisites(offering, learner).length === 0
        };
      });
    });
  }
}
