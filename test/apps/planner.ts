// The planner app of the conformance tests in vard-format.
import {
  allow,
  type CommandInput,
  choiceSet,
  command,
  defineService,
  e,
  entity,
  enumType,
  event,
  f,
  forbid,
  hasMany,
  view,
  write,
} from "../../src/index.ts";

const admin = allow.role("admin");
const signedIn = allow.authenticated();

const Priority = enumType("Priority", ["low", "normal", "high", "urgent"]);
const TaskStatus = enumType("TaskStatus", ["open", "doing", "done"]);
const category = choiceSet("category", {
  managed_by_roles: ["admin"],
  options: [
    { key: "road", label: "Road" },
    { key: "water", label: "Water", color: "#0a66c2" },
    { key: "rail", label: "Rail" },
    { key: "air", label: "Air" },
  ],
});

const User = entity("User", {
  track_creator: false,
  fields: { name: f.string() },
  visibility: { row: signedIn, open: ["name"] },
});

const Project = entity("Project", {
  fields: {
    name: f.string().length(1, 60),
    code: f.string().unique().length(1, 10),
    slug: f.string().unique().maxLength(10),
    closed: f.bool().default(false),
    opened_on: f.date().default("request.today"),
    review_on: f.date().default(e.today(90)),
    opened_at: f.timestamp().default("request.now"),
  },
  // Two relations with one foreign key, so that a view can count all tasks and the open ones.
  relations: {
    tasks: hasMany("Task", "project_id"),
    open_tasks: hasMany("Task", "project_id"),
  },
  visibility: { row: allow.public(), open: ["name", "created_by_id"] },
});

const ownerOrAdmin = allow.any(admin, allow.owner("owner_id"));
const Task = entity("Task", {
  fields: {
    project_id: f.ref(Project).onDelete("restrict"),
    owner_id: f.ref(User).nullable().onDelete("set_null"),
    category_id: f.choice(category).nullable(),
    title: f.string().length(1, 80),
    status: f.enum(TaskStatus).default("open"),
    priority: f.enum(Priority).nullable(),
    tags: f.string().length(1, 20).array(),
    watchers: f.string().array(),
    starts_on: f.date().default("request.today"),
    due_on: f.date().nullable(),
    noted_at: f.timestamp().default("request.now"),
    estimate: f.int().nullable().min(0),
    cost: f.decimal(2).nullable(),
    shared: f.bool().default(false),
    level: f.string().nullable().default("normal"),
    attachment: f.file({ accept: ["text/plain"], max_bytes: 1000 }).nullable(),
  },
  invariants: { due_after_start: e.gte("row.due_on", "row.starts_on") },
  visibility: {
    row: {
      permit: [ownerOrAdmin, allow.all(signedIn, allow.where(e.eq("row.shared", true)))],
      // On purpose without a check for null: a task without a level is then hidden from everyone.
      forbid: forbid.where(e.eq("row.level", "secret")),
    },
    open: [
      "version",
      "owner_id",
      "category_id",
      "title",
      "status",
      "priority",
      "tags",
      "starts_on",
      "due_on",
      "noted_at",
      "estimate",
      "attachment",
    ],
    fields: { project_id: ownerOrAdmin, cost: ownerOrAdmin, watchers: admin },
  },
});

const Invoice = entity("Invoice", {
  fields: { customer: f.string(), amount: f.decimal(2), units: f.int() },
  visibility: { row: admin, open: ["customer", "amount", "units"] },
});

const TaskFinished = event("TaskFinished", { payload: { task_id: f.ref(Task) } });

const tag = f.string().optional();
const withTag = e.given("param.tag", e.in("param.tag", "row.tags"));

const views = [
  view("project.list", {
    from: Project,
    clients: ["web", "public", "assistant"],
    params: { q: f.string().optional() },
    where: e.given("param.q", e.contains("row.name", "param.q")),
    fields: ["name"],
    include: {
      tasks: {
        fields: [],
        totals: { count: { op: "count" }, total_cost: { op: "sum", field: "cost" } },
      },
      open_tasks: {
        fields: [],
        where: e.neq("row.status", "done"),
        totals: { count: { op: "count" } },
      },
    },
  }),
  view("project.board", {
    from: Project,
    fields: ["name"],
    include: {
      tasks: {
        fields: ["status"],
        totals: { count: { op: "count" } },
        sort_by: [{ field: "count", dir: "desc" }],
      },
    },
  }),
  view("project.byCreator", {
    description: "A caller without credentials sees the id of a creator, but not the User.",
    from: Project,
    clients: ["web", "public"],
    fields: ["created_by_id"],
    totals: { projects: { op: "count" } },
    include: { created_by: { fields: ["name"] } },
  }),
  view("project.tasks", {
    from: Project,
    fields: ["name"],
    include: {
      tasks: { fields: ["title", "priority"], sort_by: [{ field: "priority", dir: "desc" }] },
    },
  }),
  view("task.list", {
    from: Task,
    clients: ["web", "assistant"],
    params: {
      tag,
      not_watched_by: f.string().optional(),
      not_priorities: f.enum(Priority).array().optional(),
    },
    where: [
      withTag,
      e.given("param.not_watched_by", e.not(e.in("param.not_watched_by", "row.watchers"))),
      e.given("param.not_priorities", e.not(e.in("row.priority", "param.not_priorities"))),
    ],
    fields: ["id", "title", "priority", "tags"],
    sort_by: ["priority", "title"],
    count: true,
  }),
  view("task.byStatus", {
    from: Task,
    fields: ["status"],
    totals: {
      tasks: { op: "count" },
      total_cost: { op: "sum", field: "cost" },
      total_estimate: { op: "sum", field: "estimate" },
    },
    sort_by: ["status", "tasks", "total_cost"],
    count: true,
  }),
  view("task.byOwner", {
    from: Task,
    fields: ["owner_id"],
    totals: { tasks: { op: "count" } },
    include: { owner: { fields: ["name"] } },
  }),
  view("task.byCategory", {
    from: Task,
    fields: ["category_id"],
    totals: { tasks: { op: "count" } },
    include: { category: { fields: ["key", "label"] } },
  }),
  view("task.total", {
    from: Task,
    params: { tag },
    where: withTag,
    fields: [],
    totals: {
      tasks: { op: "count" },
      total_cost: { op: "sum", field: "cost" },
      total_estimate: { op: "sum", field: "estimate" },
    },
    count: true,
  }),
  view("task.dueSoon", {
    from: Task,
    clients: ["web", "assistant"],
    where: [e.gte("row.due_on", "request.today"), e.lte("row.due_on", e.today(14))],
    fields: ["id", "due_on"],
    sort_by: ["due_on"],
  }),
  view("task.planned", {
    from: Task,
    params: {
      from: f.date().default("request.today"),
      to: f.date().default(e.today(14)),
      noted_before: f.timestamp().default("request.now"),
    },
    where: [
      e.gte("row.starts_on", "param.from"),
      e.lte("row.starts_on", "param.to"),
      e.lte("row.noted_at", "param.noted_before"),
    ],
    fields: ["id"],
  }),
  view("task.forAdmins", {
    description: "The where closes the view for members. They get an empty list.",
    from: Task,
    where: e.in("actor.role", ["admin"]),
    fields: ["id"],
  }),
  view("invoice.total", {
    from: Invoice,
    fields: [],
    totals: { invoices: { op: "count" }, total: { op: "sum", field: "amount" } },
  }),
  view("invoice.byCustomer", {
    from: Invoice,
    fields: ["customer"],
    totals: { invoices: { op: "count" }, total: { op: "sum", field: "amount" } },
    sort_by: ["total"],
  }),
  view("invoice.units", {
    description: "The sum is larger than an int can be.",
    from: Invoice,
    fields: [],
    totals: { total_units: { op: "sum", field: "units" } },
  }),
];

const onProject: CommandInput = {
  access: admin,
  idempotency: "none",
  input: { project_id: f.ref(Project) },
  target: { entity: Project, by: "project_id" },
};
const onTask: CommandInput = {
  access: ownerOrAdmin,
  idempotency: "none",
  input: { task_id: f.ref(Task) },
  target: { entity: Task, by: "task_id" },
};

const commands = [
  command("message.send", {
    access: allow.public(),
    clients: ["web", "public"],
    idempotency: "none",
    input: { text: f.string() },
  }),
  command("project.create", {
    access: admin,
    idempotency: "none",
    input: { name: Project.fields.name, code: Project.fields.code },
    output: { project_id: f.ref(Project) },
    writes: [write.create(Project, "name", "code", "slug")],
  }),
  command("project.close", {
    ...onProject,
    errors: {
      HasOpenTasks: {
        status: 409,
        when: e.exists("target.tasks", "t", (t) => e.neq(t.status, "done")),
      },
    },
    writes: [write.update(Project, "closed")],
  }),
  command("project.delete", { ...onProject, writes: [write.delete(Project)] }),
  command("task.create", {
    access: signedIn,
    clients: ["web", "assistant"],
    input: {
      project_id: Task.fields.project_id,
      title: Task.fields.title,
      owner_id: f.ref(User).optional(),
      tags: Task.fields.tags.optional(),
      starts_on: Task.fields.starts_on,
      due_on: f.date().default(e.today(30)),
    },
    output: { task_id: f.ref(Task) },
    errors: {
      InThePast: { status: 422, when: e.lt("input.starts_on", "request.today") },
      BadPeriod: { status: 422, when: e.lt("input.due_on", "input.starts_on") },
    },
    writes: [write.create(Task, "project_id", "title", "owner_id", "tags", "starts_on", "due_on")],
  }),
  command("task.start", {
    ...onTask,
    access: allow.all(
      allow.owner("owner_id"),
      allow.where(e.lte("target.starts_on", "request.today")),
    ),
    writes: [write.update(Task, "status")],
  }),
  command("task.finish", {
    access: allow.owner("owner_id"),
    input: { task_id: f.ref(Task), category_id: f.choice(category).optional() },
    output: { version: f.int() },
    errors: {
      Finished: { status: 409, when: e.eq("target.status", "done") },
      EstimateMissing: { status: 409, when: e.isNull("target.estimate") },
    },
    target: { entity: Task, by: "task_id", check_version: true },
    writes: [write.update(Task, "status")],
    emits: [TaskFinished],
  }),
  command("task.escalate", {
    ...onTask,
    description: "A task without a priority stops too: the condition is then unknown.",
    errors: {
      AlreadyUrgent: {
        status: 409,
        when: e.not(e.in("target.priority", ["low", "normal", "high"])),
      },
    },
    writes: [write.update(Task, "priority")],
  }),
  command("task.assign", {
    ...onTask,
    access: allow.any(ownerOrAdmin, allow.where(e.eq("input.owner_id", "actor.id"))),
    idempotency: "optional",
    input: { task_id: f.ref(Task), owner_id: f.ref(User) },
    writes: [write.update(Task, "owner_id")],
  }),
  command("task.plan", {
    ...onTask,
    description: "A task without a priority is refused too: the forbid is then unknown.",
    access: { permit: ownerOrAdmin, forbid: forbid.where(e.eq("target.priority", "urgent")) },
    input: { task_id: f.ref(Task), due_on: Task.fields.due_on },
    writes: [write.update(Task, "due_on")],
  }),
  command("task.setTags", {
    ...onTask,
    description: "The input has no limits, so only the limits of the entity protect the row.",
    input: { task_id: f.ref(Task), tags: f.string().array() },
    writes: [write.update(Task, "tags")],
  }),
  command("task.attach", {
    ...onTask,
    access: signedIn,
    clients: ["web", "assistant"],
    input: {
      task_id: f.ref(Task),
      attachment: f.file({ accept: ["text/plain"], max_bytes: 1000 }),
    },
    writes: [write.update(Task, "attachment")],
  }),
  command("task.flag", {
    ...onTask,
    description: "Works on a task that the caller cannot read.",
    clients: ["web", "assistant"],
    target: { entity: Task, by: "task_id", allow_hidden: true },
    writes: [write.update(Task, "priority")],
  }),
  command("probe.values", {
    description: "Gives the values back, with the defaults that were filled in.",
    access: signedIn,
    input: {
      project_id: f.ref(Project),
      day: f.date().default("request.today"),
      later: f.date().default(e.today(7)),
      before: f.date().default(e.today(-7)),
      at: f.timestamp().default("request.now"),
      constructor: f.string().optional(),
    },
    output: {
      project_id: f.ref(Project),
      day: f.date(),
      later: f.date(),
      before: f.date(),
      at: f.timestamp(),
      constructor: f.string().optional(),
    },
  }),
  command("probe.limits", {
    access: signedIn,
    idempotency: "none",
    input: {
      needed: f.string(),
      text: f.string().length(2, 4).optional(),
      code: f.string().pattern("[a-z]+").optional(),
      number: f.int().min(1).max(9).optional(),
      price: f.decimal(2).min("0.50").max("9.50").optional(),
      items: f.int().min(1).array().optional(),
    },
  }),
  command("probe.outside", {
    description: "Stands for a command that calls an outside service which is down for a while.",
    access: allow.owner("owner_id"),
    input: { task_id: f.ref(Task) },
    errors: { OutsideBroken: 502, OutsideDown: 503, OutsideSlow: 504 },
    target: { entity: Task, by: "task_id" },
    writes: [write.update(Task, "title")],
  }),
  command("probe.adminsOnly", {
    description: "The condition of the error can only be false for an admin.",
    access: signedIn,
    idempotency: "none",
    errors: { NotForMembers: { status: 409, when: e.neq("actor.role", "admin") } },
  }),
];

export default defineService({
  service: {
    id: "planner",
    name: "Planner",
    version: "1.0.0",
    description:
      "Projects with tasks. Some fields of a task are only for its owner and for admins.",
    time_zone: "Europe/Oslo",
  },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    public: { label: "Public site", auth: "none", actor_kind: "anonymous" },
    assistant: { label: "AI assistant", auth: "api_key", actor_kind: "agent" },
  },
  roles: ["member", "admin"],
  types: [Priority, TaskStatus],
  choice_sets: [category],
  entities: [User, Project, Task, Invoice],
  views,
  commands,
  events: [TaskFinished],
});
