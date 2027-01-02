// The casework app of the conformance tests in vard-format.
import {
  allow,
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

const caseworker = allow.role("caseworker");
const CaseStatus = enumType("CaseStatus", ["open", "closed"]);
const category = choiceSet("case_category", { managed_by_roles: ["caseworker"] });

const User = entity("User", {
  track_creator: false,
  fields: { name: f.string() },
  visibility: { row: allow.authenticated(), open: ["name"] },
});

const Case = entity("Case", {
  fields: {
    title: f.string().length(1, 80),
    status: f.enum(CaseStatus).default("open"),
    resolution: f.string().nullable(),
    priority: f.int().default(3).min(1).max(5),
    public: f.bool().default(false),
    public_from: f.timestamp().nullable(),
    category_id: f.choice(category).nullable(),
    owner_id: f.ref(User).nullable().onDelete("set_null"),
  },
  relations: { photos: hasMany("CasePhoto", "case_id") },
  invariants: {
    closed_has_resolution: e.or(e.eq("row.status", "open"), e.notNull("row.resolution")),
  },
  visibility: {
    row: {
      permit: [
        caseworker,
        allow.owner("owner_id"),
        allow.where(
          e.and(
            e.eq("row.public", true),
            e.or(e.isNull("row.public_from"), e.lte("row.public_from", "request.now")),
          ),
        ),
      ],
      forbid: forbid.all(forbid.actorKind("agent"), forbid.where(e.eq("row.public", false))),
    },
    open: ["version", "title", "status", "priority", "category_id", "owner_id"],
    fields: { resolution: allow.any(caseworker, allow.owner("owner_id")) },
  },
});

const image = f.file({ accept: ["image/jpeg", "image/png"], max_bytes: 1000 });
const CasePhoto = entity("CasePhoto", {
  fields: { case_id: f.ref(Case).onDelete("cascade"), caption: f.string(), image },
  visibility: {
    row: allow.any(
      allow.where(
        e.exists("row.case", "c", (c) => e.or(e.eq(c.owner_id, "actor.id"), e.eq(c.public, true))),
      ),
      caseworker,
    ),
    open: ["case_id", "caption"],
    fields: {
      image: allow.any(
        caseworker,
        allow.where(e.exists("row.case", "c", (c) => e.eq(c.owner_id, "actor.id"))),
      ),
    },
  },
});

const CaseNote = entity("CaseNote", {
  fields: { case_id: f.ref(Case).onDelete("restrict"), text: f.string() },
  visibility: { row: caseworker, open: ["text"] },
});

const CaseReported = event("CaseReported", { payload: { case_id: f.uuid(), title: f.string() } });

export default defineService({
  service: {
    id: "casework",
    name: "Casework",
    version: "1.0.0",
    description: "Anyone can report a case. Photos are only for those who work on it.",
  },
  clients: {
    web: { label: "Web", auth: "session", actor_kind: "user", default_exposed: true },
    public: { label: "Public site", auth: "none", actor_kind: "anonymous" },
    assistant: { label: "AI assistant", auth: "api_key", actor_kind: "agent" },
  },
  roles: ["member", "caseworker"],
  types: [CaseStatus],
  choice_sets: [category],
  entities: [User, Case, CasePhoto, CaseNote],
  views: [
    view("case.list", {
      from: Case,
      clients: ["web", "public", "assistant"],
      params: { status: f.enum(CaseStatus).optional() },
      where: e.given("param.status", e.eq("row.status", "param.status")),
      fields: ["id", "title", "status", "resolution"],
      sort_by: ["priority", "title"],
      include: {
        category: { fields: ["key", "label", "active"] },
        owner: { fields: ["name"] },
      },
    }),
    view("photo.list", {
      from: CasePhoto,
      fields: ["id", "caption", "image"],
      sort_by: ["caption"],
    }),
  ],
  commands: [
    command("case.report", {
      access: allow.public(),
      clients: ["web", "public"],
      idempotency: "none",
      input: { title: Case.fields.title, category_id: Case.fields.category_id.optional() },
      output: { case_id: f.uuid() },
      writes: [write.create(Case, "title", "category_id", "owner_id")],
      emits: [CaseReported],
    }),
    command("case.addPhoto", {
      access: allow.any(caseworker, allow.owner("owner_id")),
      idempotency: "none",
      input: { case_id: f.uuid(), caption: f.string(), image },
      output: { photo_id: f.uuid() },
      target: { entity: Case, by: "case_id" },
      writes: [write.create(CasePhoto, "case_id", "caption", "image")],
    }),
    command("case.close", {
      access: caseworker,
      idempotency: "none",
      input: { case_id: f.uuid(), resolution: Case.fields.resolution },
      target: { entity: Case, by: "case_id", check_version: true },
      writes: [write.update(Case, "status", "resolution")],
    }),
    command("case.addNote", {
      access: caseworker,
      idempotency: "none",
      input: { case_id: f.uuid(), text: f.string() },
      target: { entity: Case, by: "case_id" },
      writes: [write.create(CaseNote, "case_id", "text")],
    }),
    command("case.delete", {
      access: caseworker,
      idempotency: "none",
      input: { case_id: f.uuid() },
      target: { entity: Case, by: "case_id" },
      writes: [write.delete(Case)],
    }),
    command("user.delete", {
      description: "The cases of the user stay, without an owner.",
      access: caseworker,
      idempotency: "none",
      input: { user_id: f.uuid() },
      target: { entity: User, by: "user_id" },
      writes: [write.delete(User)],
    }),
    command("case.flag", {
      description: "Anyone signed in can raise the priority of a case, even one they cannot read.",
      access: allow.authenticated(),
      clients: ["web", "assistant"],
      idempotency: "none",
      input: { case_id: f.uuid() },
      target: { entity: Case, by: "case_id", allow_hidden: true },
      writes: [write.update(Case, "priority")],
    }),
  ],
  events: [CaseReported],
  extensions: { studio: { note: "Tools can keep their own data here." } },
});
