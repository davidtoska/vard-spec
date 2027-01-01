import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "vard-format";
import { compile, diff } from "../src/index.ts";
import casework from "./apps/casework.ts";
import staff from "./apps/staff.ts";
import { found } from "./unseen.ts";

const docs = { staff: compile(staff), casework: compile(casework) };

type Edit = (doc: any) => void;
const changed = (app: keyof typeof docs, edit: Edit) => {
  const after = structuredClone(docs[app]);
  edit(after);
  assert.deepEqual(validate(after).errors, []);
  const changes = diff(docs[app], after);
  for (const c of changes) {
    assert.ok(found(after, c.path) || found(docs[app], c.path), `${c.path} leads nowhere`);
  }
  return changes.map((c) => `${c.level} ${c.code} ${c.path}`);
};

test("the same document has no changes", () => {
  for (const doc of Object.values(docs)) assert.deepEqual(diff(doc, structuredClone(doc)), []);
});

test("every change says what it means", () => {
  const E = "/entities/Employee";
  const cases: [keyof typeof docs, Edit, string[]][] = [
    // Someone may see or do more.
    [
      "staff",
      (d) => d.entities.Employee.visibility.open.push("national_id"),
      [`review ACCESS_WIDENED ${E}/visibility/open`],
    ],
    [
      "staff",
      (d) => {
        d.entities.Employee.visibility.fields.salary.forbid = [];
      },
      [`review ACCESS_WIDENED ${E}/visibility/fields/salary`],
    ],
    [
      "staff",
      (d) => {
        d.entities.Payslip.visibility.row.permit = [{ lit: true }];
      },
      ["review PUBLIC_ACCESS /entities/Payslip/visibility/row"],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.updateProfile"].writes.Employee.update.push("salary");
      },
      ["review WRITE_ADDED /commands/employee.updateProfile/writes/Employee/update"],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.updateProfile"].writes.Employee.delete = true;
      },
      ["review WRITE_ADDED /commands/employee.updateProfile/writes/Employee/delete"],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.hire"].reads.push("Payslip");
      },
      ["review READ_ADDED /commands/employee.hire/reads"],
    ],
    [
      "staff",
      (d) => {
        delete d.commands["employee.updateProfile"].target.check_version;
      },
      ["review VERSION_CHECK_CHANGED /commands/employee.updateProfile/target/check_version"],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.changeSalary"].access.permit[0].right.lit = "employee";
      },
      ["review ACCESS_WIDENED /commands/employee.changeSalary/access"],
    ],
    [
      "staff",
      (d) => d.views["employee.me"].clients.push("assistant"),
      ["review CLIENT_ADDED /views/employee.me/clients"],
    ],
    [
      "staff",
      (d) => {
        d.clients.assistant.actor_kind = "user";
      },
      ["review CHANGED /clients/assistant/actor_kind"],
    ],
    ["staff", (d) => d.roles.push("temp"), ["review ROLE_ADDED /roles"]],
    [
      "staff",
      (d) => {
        d.entities.Department.fields.manager_id.on_delete = "cascade";
      },
      ["review ON_DELETE_CHANGED /entities/Department/fields/manager_id/on_delete"],
    ],
    [
      "casework",
      (d) => {
        d.commands["case.close"].target.allow_hidden = true;
      },
      ["review ACCESS_WIDENED /commands/case.close/target/allow_hidden"],
    ],
    [
      "casework",
      (d) => d.choice_sets.case_category.managed_by_roles.push("member"),
      ["review ACCESS_WIDENED /choice_sets/case_category/managed_by_roles"],
    ],
    [
      "casework",
      (d) => {
        delete d.views["case.list"].where;
      },
      ["review FILTER_CHANGED /views/case.list/where"],
    ],
    [
      "casework",
      (d) => d.entities.CasePhoto.fields.image.file.accept.push("image/svg+xml"),
      ["review FILE_RULES_CHANGED /entities/CasePhoto/fields/image/file"],
    ],
    // A field that disappears together with a new, open one may be the same data.
    [
      "staff",
      (d) => {
        const x = d.entities.Employee;
        delete x.fields.national_id;
        x.fields.ssn = { type: "string", nullable: true };
        x.visibility.open.push("ssn");
      },
      [
        `review ACCESS_WIDENED ${E}/visibility/open`,
        `data FIELD_REMOVED ${E}/fields/national_id`,
        `info FIELD_ADDED ${E}/fields/ssn`,
      ],
    ],

    // Clients may stop working.
    [
      "staff",
      (d) => {
        d.views["employee.me"].fields.pop();
      },
      ["breaking OUTPUT_REMOVED /views/employee.me/fields"],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.hire"].input.note = { type: "string" };
      },
      ["breaking INPUT_ADDED /commands/employee.hire/input/note"],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.hire"].input.salary.constraints = { min: "10" };
      },
      ["breaking LIMITS_CHANGED /commands/employee.hire/input/salary/constraints"],
    ],
    [
      "staff",
      (d) => {
        delete d.views["employee.me"];
      },
      ["breaking VIEW_REMOVED /views/employee.me"],
    ],

    // Stored data.
    [
      "staff",
      (d) => {
        d.entities.Employee.fields.level = { type: "int" };
        d.commands["employee.hire"].writes.Employee.create.push("level");
      },
      [
        "review WRITE_ADDED /commands/employee.hire/writes/Employee/create",
        `data FIELD_ADDED ${E}/fields/level`,
      ],
    ],
    [
      "staff",
      (d) => {
        d.entities.Employee.fields.title.constraints.max_len = 10;
      },
      [`data LIMITS_CHANGED ${E}/fields/title/constraints`],
    ],

    // Safe.
    [
      "staff",
      (d) => {
        d.entities.Employee.fields.title.constraints.max_len = 30;
      },
      [`info LIMITS_CHANGED ${E}/fields/title/constraints`],
    ],
    [
      "staff",
      (d) => {
        d.entities.Employee.fields.nick = { type: "string", nullable: true };
        d.entities.Employee.visibility.open.push("nick");
      },
      [`info FIELD_ADDED ${E}/fields/nick`, `info FIELD_OPENED ${E}/visibility/open`],
    ],
    [
      "staff",
      (d) => {
        d.commands["employee.hire"].input.salary.constraints = undefined;
        delete d.commands["employee.hire"].input.salary.constraints;
        d.commands["employee.hire"].input.note = { type: "string", optional: true };
      },
      ["info INPUT_ADDED /commands/employee.hire/input/note"],
    ],
    [
      "staff",
      (d) => {
        d.entities.Payslip.visibility.row.permit = [];
      },
      ["info ACCESS_NARROWED /entities/Payslip/visibility/row"],
    ],
  ];
  for (const [app, edit, expected] of cases)
    assert.deepEqual(changed(app, edit), expected, edit.toString());
});

test("a changed rule says what went in and out, and does not guess the direction", () => {
  const messages = (edit: Edit) => {
    const after = structuredClone(docs.staff);
    edit(after);
    return diff(docs.staff, after).map((c) => c.message);
  };
  const access = (d: any) => d.commands["employee.changeSalary"].access;
  // Another role: some get in and others do not, so nothing is said about more or fewer.
  const [unclear] = messages((d) => {
    access(d).permit[0].right.lit = "employee";
  });
  assert.match(unclear!, /^The rule is different\. .* cannot tell/);
  assert.match(unclear!, /\npermit, removed: actor\.role = "hr"\npermit, added: actor\.role = /);
  assert.doesNotMatch(unclear!, /[{}]/);
  const [wider] = messages((d) => {
    access(d).forbid = [];
  });
  assert.match(wider!, /^More may get through\..*\nforbid, removed: target\.user_id = actor\.id$/);
  const [narrower] = messages((d) => {
    access(d).forbid.push({ op: "is_null", arg: { var: "target.title" } });
  });
  assert.equal(narrower, "Fewer get through.\nforbid, added: target.title is null");
});

const messagesOf = (app: keyof typeof docs, edit: Edit) => {
  const after = structuredClone(docs[app]);
  edit(after);
  assert.deepEqual(validate(after).errors, []);
  return diff(docs[app], after).map((c) => `${c.level} ${c.code} ${c.path}\n${c.message}`);
};

test("a new field was never hidden, also when another field is removed", () => {
  const E = "/entities/Employee";
  // Alone, a new open field is only news.
  assert.deepEqual(
    messagesOf("staff", (d) => {
      d.entities.Employee.fields.nick = { type: "string", nullable: true };
      d.entities.Employee.visibility.open.push("nick");
    }),
    [
      `info FIELD_ADDED ${E}/fields/nick\nNew.`,
      `info FIELD_OPENED ${E}/visibility/open\n"nick" is new, and is open.`,
    ],
  );
  // With a field removed in the same change it may be that field with a new name: still a review,
  // and the message says why.
  const [opened, ...others] = messagesOf("staff", (d) => {
    const x = d.entities.Employee;
    delete x.fields.national_id;
    x.fields.ssn = { type: "string", nullable: true };
    x.visibility.open.push("ssn");
  });
  assert.match(
    opened!,
    new RegExp(`^review ACCESS_WIDENED ${E}/visibility/open\n"ssn" is new, and is open\\.`),
  );
  assert.match(opened!, /"national_id" \(was hidden\) is removed in the same change/);
  assert.doesNotMatch(opened!, /Before/);
  assert.equal(others.length, 2);
  // A new field with a rule of its own is judged the same way.
  const [ruled] = messagesOf("staff", (d) => {
    const x = d.entities.Employee;
    delete x.fields.national_id;
    x.fields.ssn = { type: "string", nullable: true };
    x.visibility.fields.ssn = { permit: [{ lit: true }], forbid: [] };
  });
  assert.match(
    ruled!,
    new RegExp(
      `^review ACCESS_WIDENED ${E}/visibility/fields/ssn\n"ssn" is new, and has a rule of its own\\.`,
    ),
  );
});

test("the path of a visibility change is a place in one of the documents", () => {
  const E = "/entities/Employee";
  const open = (d: any) => d.entities.Employee.visibility;
  assert.deepEqual(
    messagesOf("staff", (d) => open(d).open.push("national_id")),
    [`review ACCESS_WIDENED ${E}/visibility/open\n"national_id" was hidden, and is now open.`],
  );
  // Closed again: the place is in the old document.
  const title = messagesOf("staff", (d) => {
    open(d).open = open(d).open.filter((name: string) => name !== "hired_on");
    d.views = {};
  }).filter((line) => line.includes("/visibility/"));
  assert.deepEqual(title, [
    `info ACCESS_NARROWED ${E}/visibility/open\n"hired_on" was open, and is now hidden.`,
  ]);
  // From a rule of its own to open, and back.
  assert.deepEqual(
    messagesOf("staff", (d) => {
      delete open(d).fields.salary;
      open(d).open.push("salary");
    }),
    [
      `review ACCESS_WIDENED ${E}/visibility/open\n"salary" had a rule of its own, and is now open.`,
    ],
  );
  assert.deepEqual(
    messagesOf("staff", (d) => {
      open(d).fields.national_id = { permit: [{ lit: true }], forbid: [] };
    }),
    [
      `review ACCESS_WIDENED ${E}/visibility/fields/national_id\n"national_id" was hidden, and now has a rule of its own.`,
    ],
  );
});

test("a type is written as a type", () => {
  const input = (d: any) => d.commands["employee.hire"].input;
  assert.deepEqual(
    messagesOf("staff", (d) => {
      input(d).name.array = true;
    }),
    ["breaking TYPE_CHANGED /commands/employee.hire/input/name\nWas string, is now string[]."],
  );
  assert.deepEqual(
    messagesOf("staff", (d) => {
      input(d).salary.scale = 3;
    }),
    [
      "breaking TYPE_CHANGED /commands/employee.hire/input/salary\nWas decimal(2), is now decimal(3).",
    ],
  );
});
