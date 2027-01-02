// The staff app of the conformance tests in vard-format.
import {
  allow,
  type CommandInput,
  command,
  defineService,
  e,
  entity,
  event,
  f,
  forbid,
  hasMany,
  view,
  write,
} from "../../src/index.ts";

const name = () => f.string().length(1, 60);
const hr = allow.role("hr");

const User = entity("User", {
  track_creator: false,
  fields: { email: f.email().unique(), name: name() },
  visibility: {
    row: allow.authenticated(),
    open: ["name"],
    fields: { email: allow.any(allow.self(), hr) },
  },
});

const Department = entity("Department", {
  track_creator: false,
  fields: {
    name: name(),
    code: f.string().unique().pattern("[A-Z]{2,5}"),
    manager_id: f.ref(User).nullable().onDelete("set_null"),
  },
  relations: { employees: hasMany("Employee", "department_id") },
  visibility: { row: allow.authenticated(), open: ["name", "code", "manager_id"] },
});

const Employee = entity("Employee", {
  description: "One person's job. The User is the login.",
  fields: {
    user_id: f.ref(User).unique().onDelete("restrict"),
    department_id: f.ref(Department).onDelete("restrict"),
    name: name(),
    title: f.string().nullable().length(1, 20),
    phone: f.string().nullable().pattern("\\+?[0-9 ]{3,20}"),
    salary: f.decimal(2).min("0"),
    hired_on: f.date(),
    active: f.bool().default(true),
    confidential: f.bool().default(false),
    national_id: f
      .string()
      .nullable()
      .describe("Never readable: it is not listed under visibility."),
  },
  indexes: [{ fields: ["department_id", "name"] }],
  visibility: {
    row: {
      permit: [
        hr,
        allow.owner("user_id"),
        allow.where(
          e.exists("row.department.employees", "peer", (peer) => e.eq(peer.user_id, "actor.id")),
        ),
      ],
      forbid: forbid.where(
        e.and(
          e.eq("row.confidential", true),
          e.neq("actor.role", "hr"),
          e.neq("row.user_id", "actor.id"),
        ),
      ),
    },
    open: ["version", "user_id", "department_id", "name", "title", "hired_on", "active"],
    fields: {
      salary: { permit: [hr, allow.owner("user_id")], forbid: forbid.actorKind("agent") },
      phone: allow.any(
        hr,
        allow.owner("user_id"),
        allow.where(e.exists("row.department", "dept", (d) => e.eq(d.manager_id, "actor.id"))),
      ),
    },
  },
});

const Payslip = entity("Payslip", {
  track_creator: false,
  fields: {
    employee_id: f.ref(Employee).onDelete("cascade"),
    period: f.date(),
    amount: f.decimal(2),
  },
  indexes: [{ fields: ["employee_id", "period"], unique: true }],
  visibility: { row: hr, open: ["employee_id", "period", "amount"] },
});

const SalaryChanged = event("SalaryChanged", {
  payload: { employee_id: f.uuid(), salary: f.decimal(2) },
});

const views = [
  view("employee.list", {
    from: Employee,
    clients: ["web", "assistant"],
    params: {
      department_id: f.uuid().optional(),
      search: f.string().optional(),
      titles: f.string().array().optional(),
      min_salary: f.decimal(2).optional(),
      hired_after: f.date().optional(),
      only_active: f.bool().default(false),
    },
    where: [
      e.given("param.department_id", e.eq("row.department_id", "param.department_id")),
      e.given("param.search", e.contains("row.name", "param.search")),
      e.given("param.titles", e.in("row.title", "param.titles")),
      e.given("param.min_salary", e.gte("row.salary", "param.min_salary")),
      e.given("param.hired_after", e.gt("row.hired_on", "param.hired_after")),
      e.or(e.eq("param.only_active", false), e.eq("row.active", true)),
    ],
    fields: ["id", "version", "name", "title", "phone", "salary", "hired_on"],
    sort_by: ["name", "title", "salary", "hired_on"],
    count: true,
    default_limit: 10,
    max_limit: 20,
  }),
  view("employee.me", {
    from: Employee,
    where: e.eq("row.user_id", "actor.id"),
    fields: ["name", "salary", "phone"],
    include: {
      department: { fields: ["name"], include: { manager: { fields: ["name", "email"] } } },
    },
  }),
  view("employee.notTitled", {
    description: "A null title is unknown, so it is neither equal nor different.",
    from: Employee,
    params: { title: f.string() },
    where: e.neq("row.title", "param.title"),
    fields: ["name"],
    sort_by: ["name"],
  }),
  view("employee.wellPaidPeers", {
    description: "The exists filter only sees what the caller may read.",
    from: Department,
    params: { min_salary: f.decimal(2) },
    where: e.exists("row.employees", "e", (row) => e.gte(row.salary, "param.min_salary")),
    fields: ["name"],
    sort_by: ["name"],
  }),
  view("department.list", {
    from: Department,
    fields: ["name", "code"],
    sort_by: ["name"],
    include: {
      employees: {
        fields: ["name", "salary"],
        where: e.eq("row.active", true),
        sort_by: [{ field: "name", dir: "desc" }],
        limit: 2,
      },
    },
  }),
  view("payslip.list", { from: Payslip, fields: ["period", "amount"], sort_by: ["period"] }),
];

const onEmployee: CommandInput = {
  access: hr,
  idempotency: "none",
  input: { employee_id: f.uuid() },
  target: { entity: Employee, by: "employee_id" },
  writes: [write.update(Employee, "title")],
};

const anything = {
  a_uuid: f.uuid().optional(),
  an_int: f.int().optional(),
  a_float: f.float().optional(),
  a_decimal: f.decimal(3).optional(),
  a_bool: f.bool().optional(),
  a_date: f.date().optional(),
  a_timestamp: f.timestamp().optional(),
  an_email: f.email().optional(),
  a_json: f.json().optional(),
  a_list: f.int().array().optional(),
};

const commands = [
  command("employee.updateProfile", {
    access: allow.owner("user_id"),
    idempotency: "none",
    input: { employee_id: f.ref(Employee), phone: Employee.fields.phone },
    output: { version: f.int() },
    target: { entity: Employee, by: "employee_id", check_version: true },
    writes: [write.update(Employee, "phone")],
  }),
  command("employee.changeSalary", {
    access: { permit: hr, forbid: forbid.owner("user_id") },
    idempotency: "required",
    input: { employee_id: f.uuid(), salary: Employee.fields.salary.max("1000000") },
    output: { version: f.int(), salary: f.decimal(2) },
    target: { entity: Employee, by: "employee_id" },
    writes: [write.update(Employee, "salary")],
    emits: [SalaryChanged],
  }),
  command("employee.hire", {
    access: hr,
    input: {
      // Unique and on_delete belong to the entity and do not follow along.
      user_id: Employee.fields.user_id,
      department_id: Employee.fields.department_id,
      name: Employee.fields.name,
      title: Employee.fields.title.optional(),
      salary: f.decimal(2),
      hired_on: f.date(),
    },
    output: { employee_id: f.uuid() },
    errors: { HiredTooEarly: 422 },
    writes: [
      write.create(Employee, "user_id", "department_id", "name", "title", "salary", "hired_on"),
    ],
  }),
  command("department.rename", {
    access: hr,
    idempotency: "none",
    input: { code: f.string(), name: f.string() },
    target: { entity: Department, by: "code", field: "code" },
    writes: [write.update(Department, "name")],
  }),
  command("probe.overreach", {
    ...onEmployee,
    description: "The handler writes a field that is not listed in writes.",
  }),
  command("probe.createOutsideWrites", {
    ...onEmployee,
    description: "The handler creates a row, but writes only allows updates.",
  }),
  command("probe.setTitle", {
    ...onEmployee,
    description: "The input has no limits, so only the entity's own limits protect the row.",
    input: { employee_id: f.uuid(), title: f.string().nullable() },
  }),
  command("probe.failAfterWrite", {
    ...onEmployee,
    idempotency: "optional",
    errors: { Stopped: 409 },
    emits: [SalaryChanged],
  }),
  command("probe.undeclaredError", onEmployee),
  command("probe.wrongPayload", {
    ...onEmployee,
    description: "The handler emits an event with a payload that does not fit the event.",
    emits: [SalaryChanged],
  }),
  command("probe.values", {
    description: "Gives the values back in canonical form.",
    access: allow.public(),
    clients: ["web", "assistant"],
    idempotency: "none",
    input: {
      ...anything,
      a_string: f.string().optional().maxLength(3),
      a_default: f.int().default(7),
    },
    output: { ...anything, a_string: f.string().optional(), a_default: f.int() },
  }),
];

export default defineService({
  service: {
    id: "staff",
    name: "Staff",
    version: "1.0.0",
    description: "Employees can see their own salary, but only HR can change it.",
  },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    assistant: { label: "AI assistant", auth: "api_key", actor_kind: "agent" },
  },
  roles: ["employee", "hr"],
  entities: [User, Department, Employee, Payslip],
  views,
  commands,
  events: [SalaryChanged],
});
