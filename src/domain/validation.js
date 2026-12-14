import { invalidRequest } from "./errors.js";

export function requireIdentifier(value, fieldName) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw invalidRequest(`${fieldName} must be a non-empty string.`);
  }
  return value.trim();
}

export function createCourse({ id, title }) {
  return Object.freeze({
    id: requireIdentifier(id, "courseId"),
    title: requireIdentifier(title, "title")
  });
}

export function createCourseOffering({
  id,
  courseId,
  title,
  capacity,
  prerequisiteCourseIds = []
}) {
  const offeringId = requireIdentifier(id, "offeringId");
  const course = createCourse({ id: courseId, title });

  if (!Number.isSafeInteger(capacity) || capacity < 1) {
    throw invalidRequest("capacity must be a positive safe integer.");
  }
  if (!Array.isArray(prerequisiteCourseIds)
    || prerequisiteCourseIds.some((course) => typeof course !== "string" || !course.trim())) {
    throw invalidRequest("prerequisiteCourseIds must be an array of non-empty strings.");
  }

  return Object.freeze({
    id: offeringId,
    course,
    capacity,
    prerequisiteCourseIds: Object.freeze(
      [...new Set(prerequisiteCourseIds.map((course) => course.trim()))]
    )
  });
}

export function createLearner({ id, completedCourseIds = [] }) {
  const learnerId = requireIdentifier(id, "learnerId");
  if (!Array.isArray(completedCourseIds)
    || completedCourseIds.some((course) => typeof course !== "string" || !course.trim())) {
    throw invalidRequest("completedCourseIds must be an array of non-empty strings.");
  }

  return Object.freeze({
    id: learnerId,
    completedCourseIds: Object.freeze(
      [...new Set(completedCourseIds.map((course) => course.trim()))]
    )
  });
}
