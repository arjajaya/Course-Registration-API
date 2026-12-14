import { InMemoryRegistrationRepository } from "./repositories/in-memory-registration-repository.js";
import { CourseRegistrationService } from "./services/course-registration-service.js";
import { createHttpServer } from "./http/server.js";

const repository = new InMemoryRegistrationRepository();
repository.addOffering({
  id: "offering-1",
  courseId: "CS201",
  title: "Data Structures",
  capacity: 2,
  prerequisiteCourseIds: ["CS101"]
});
repository.saveLearner({ id: "learner-1", completedCourseIds: ["CS101"] });
repository.saveLearner({ id: "learner-2", completedCourseIds: ["CS101"] });
repository.saveLearner({ id: "learner-3", completedCourseIds: ["CS101"] });
repository.saveLearner({ id: "learner-ineligible", completedCourseIds: [] });

const server = createHttpServer(new CourseRegistrationService(repository));
const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`Course registration API listening on http://localhost:${port}`);
});
