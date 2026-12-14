import { createServer as createNodeServer } from "node:http";
import { invalidRequest, RegistrationError } from "../domain/errors.js";
import { requireIdentifier } from "../domain/validation.js";

const MAX_BODY_BYTES = 16 * 1024;

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) {
      throw new RegistrationError("PAYLOAD_TOO_LARGE", "Request body exceeds 16 KiB.", 413);
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw invalidRequest("Request body must be a JSON object.");
    }
    return body;
  } catch (error) {
    if (error instanceof RegistrationError) throw error;
    throw invalidRequest("Request body must contain valid JSON.");
  }
}

function decodePathPart(value) {
  try {
    return requireIdentifier(decodeURIComponent(value), "path parameter");
  } catch (error) {
    if (error instanceof RegistrationError) throw error;
    throw invalidRequest("Path parameter contains invalid encoding.");
  }
}

function sendError(response, error) {
  if (error instanceof RegistrationError) {
    sendJson(response, error.status, {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      }
    });
    return;
  }
  console.error(error);
  sendJson(response, 500, {
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred." }
  });
}

export function createHttpServer(service) {
  return createNodeServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      const enrollmentMatch = url.pathname.match(/^\/courses\/([^/]+)\/enrollments(?:\/([^/]+))?$/);
      const courseMatch = url.pathname.match(/^\/courses\/([^/]+)$/);
      const waitlistMatch = url.pathname.match(/^\/courses\/([^/]+)\/waitlist$/);

      if (request.method === "POST" && enrollmentMatch && !enrollmentMatch[2]) {
        const body = await readJson(request);
        const result = service.enroll(
          decodePathPart(enrollmentMatch[1]),
          body.learnerId
        );
        sendJson(response, result.duplicate ? 200 : result.status === "enrolled" ? 201 : 202, result);
        return;
      }

      if (request.method === "DELETE" && enrollmentMatch && enrollmentMatch[2]) {
        const result = service.drop(
          decodePathPart(enrollmentMatch[1]),
          decodePathPart(enrollmentMatch[2])
        );
        sendJson(response, 200, result);
        return;
      }

      if (request.method === "GET" && waitlistMatch) {
        sendJson(response, 200, {
          offeringId: decodePathPart(waitlistMatch[1]),
          entries: service.getWaitlist(decodePathPart(waitlistMatch[1]))
        });
        return;
      }

      if (request.method === "GET" && courseMatch) {
        sendJson(response, 200, service.getCourseState(decodePathPart(courseMatch[1])));
        return;
      }

      sendJson(response, 404, {
        error: { code: "NOT_FOUND", message: "API route was not found." }
      });
    } catch (error) {
      sendError(response, error);
    }
  });
}
