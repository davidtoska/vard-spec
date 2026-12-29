import {
  allow,
  command,
  defineService,
  e,
  entity,
  enumType,
  f,
  forbid,
  hasMany,
  view,
  write,
} from "../../src/index.ts"; // In your own project: from "vard-spec"

const Status = enumType("TaskStatus", ["todo", "in_progress", "done"]);

const Project = entity("Project", {
  fields: { name: f.string().length(1, 80), private: f.bool().default(false) },
  relations: { tasks: hasMany("Task", "project_id") },
  visibility: {
    row: allow.any(
      allow.role("admin"),
      allow.owner(),
      allow.all(allow.authenticated(), allow.where(e.eq("row.private", false))),
    ),
    open: ["name", "private"],
  },
});

const Task = entity("Task", {
  fields: {
    project_id: f.ref(Project).onDelete("cascade"),
    assignee_id: f.ref("User").nullable().onDelete("set_null"),
    title: f.string().length(1, 200),
    status: f.enum(Status).default("todo"),
    due_on: f.date().nullable(),
    cost: f.decimal(2).nullable().min("0"),
  },
  visibility: {
    // The same rule as for Project, seen from a task.
    row: allow.any(
      allow.role("admin"),
      allow.where(
        e.exists("row.project", "p", (p) =>
          e.or(
            e.eq(p.created_by_id!, "actor.id"),
            e.and(e.notNull("actor.id"), e.eq(p.private!, false)),
          ),
        ),
      ),
    ),
    open: ["version", "project_id", "assignee_id", "title", "status", "due_on"],
    // Only the one who does the task and admins see what it costs, and never an AI agent.
    fields: {
      cost: {
        permit: [allow.owner("assignee_id"), allow.role("admin")],
        forbid: forbid.actorKind("agent"),
      },
    },
  },
});

export default defineService({
  service: { id: "tasks", name: "Tasks", version: "1.0.0" },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    assistant: { label: "AI assistant", auth: "api_key", actor_kind: "agent" },
  },
  roles: ["member", "admin"],
  types: [Status],
  entities: [Project, Task],
  views: [
    view("project.list", { from: Project, fields: ["id", "name", "private"], sort_by: ["name"] }),
    view("task.list", {
      from: Task,
      clients: ["web", "assistant"],
      params: { project_id: f.uuid(), status: f.enum(Status).optional() },
      where: [
        e.eq("row.project_id", "param.project_id"),
        e.given("param.status", e.eq("row.status", "param.status")),
      ],
      fields: ["id", "version", "title", "status", "due_on", "cost"],
      include: { assignee: { fields: ["name"] } },
      sort_by: ["due_on", "title"],
    }),
  ],
  commands: [
    command("task.create", {
      access: {
        permit: allow.authenticated(),
        // Only the owner and admins add tasks to a private project.
        forbid: forbid.all(
          forbid.where(e.eq("target.private", true)),
          forbid.where(
            e.or(e.isNull("target.created_by_id"), e.neq("target.created_by_id", "actor.id")),
          ),
          forbid.where(e.neq("actor.role", "admin")),
        ),
      },
      input: {
        project_id: Task.fields.project_id,
        title: Task.fields.title,
        due_on: Task.fields.due_on.optional(),
      },
      output: { task_id: f.uuid() },
      target: { entity: Project, by: "project_id" },
      writes: [write.create(Task, "project_id", "title", "due_on")],
    }),
    command("task.setStatus", {
      access: allow.any(allow.owner("assignee_id"), allow.role("admin")),
      input: { task_id: f.ref(Task), status: f.enum(Status) },
      target: { entity: Task, by: "task_id", check_version: true },
      writes: [write.update(Task, "status")],
    }),
    command("task.setCost", {
      access: allow.role("admin"),
      input: { task_id: f.ref(Task), cost: Task.fields.cost },
      target: { entity: Task, by: "task_id" },
      writes: [write.update(Task, "cost")],
    }),
  ],
});
