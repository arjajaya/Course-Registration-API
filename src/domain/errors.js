export class RegistrationError extends Error {
  constructor(code, message, status, details) {
    super(message);
    this.name = "RegistrationError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function invalidRequest(message) {
  return new RegistrationError("INVALID_REQUEST", message, 400);
}

export function notFound(message) {
  return new RegistrationError("NOT_FOUND", message, 404);
}

export function conflict(message) {
  return new RegistrationError("NOT_ENROLLED", message, 409);
}

export function prerequisiteFailure(missingCourseIds) {
  return new RegistrationError(
    "PREREQUISITES_NOT_MET",
    "Learner has not completed all course prerequisites.",
    422,
    { missingCourseIds }
  );
}
