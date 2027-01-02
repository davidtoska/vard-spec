import assert from "node:assert/strict";
import { test } from "node:test";
import { validate } from "vard-format";
import { compile, diff } from "../src/index.ts";
import casework from "./apps/casework.ts";
import planner from "./apps/planner.ts";
import staff from "./apps/staff.ts";
import { found } from "./unseen.ts";

const docs = { staff: compile(staff), casework: compile(casework), planner: compile(planner) };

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

test("a field with limits can get any other type, and the other changes are still said", () => {
  const types = {
    int: { type: "int", constraints: { min: 1, max: 9 } },
    float: { type: "float", constraints: { min: 1.5, max: 9.5 } },
    decimal: { type: "decimal", scale: 2, constraints: { min: "0.50", max: "9.50" } },
    string: { type: "string", constraints: { min_len: 1, max_len: 9 } },
  };
  for (const [from, was] of Object.entries(types)) {
    for (const [to, is] of Object.entries(types)) {
      if (from === to) continue;
      const old = structuredClone(docs.staff) as any;
      const now = structuredClone(docs.staff) as any;
      old.entities.Employee.fields.grade = { ...was, nullable: true };
      now.entities.Employee.fields.grade = { ...is, nullable: true };
      for (const doc of [old, now]) doc.entities.Employee.visibility.open.push("grade");
      now.entities.Employee.visibility.open.push("national_id");
      for (const doc of [old, now]) assert.deepEqual(validate(doc).errors, [], `${from} to ${to}`);
      const codes = diff(old, now).map((c) => c.code);
      assert.ok(codes.includes("ACCESS_WIDENED"), `${from} to ${to}: ${codes}`);
      assert.ok(codes.includes("LIMITS_CHANGED"), `${from} to ${to}: ${codes}`);
    }
  }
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

/** Level, code, path and message when the planner is changed, and when the change is undone. */
const bothWays = (edit: Edit) => {
  const after = structuredClone(docs.planner);
  edit(after);
  assert.deepEqual(validate(after).errors, []);
  const list = (a: any, b: any) =>
    diff(a, b).map((c) => {
      assert.ok(found(a, c.path) || found(b, c.path), `${c.path} leads nowhere`);
      return `${c.level} ${c.code} ${c.path}`;
    });
  return [list(docs.planner, after), list(after, docs.planner)];
};
const V = "/views";

test("another number of days is another rule", () => {
  const permit = (days: number) => (d: any) => {
    const [both] = d.commands["task.start"].access.permit;
    both.args[1].right.days = days;
  };
  const access = "/commands/task.start/access";
  assert.deepEqual(bothWays(permit(300)), [
    [`review ACCESS_WIDENED ${access}`],
    [`info ACCESS_NARROWED ${access}`],
  ]);
  const [message] = messagesOf("planner", permit(300));
  assert.match(message!, /\npermit, added: .*target\.starts_on <= request\.today \+ 300 days$/);
  // No days, written as 0, is no change.
  assert.deepEqual(bothWays(permit(0)), [[], []]);
  // In the where of a view that an agent can use, and in a default.
  assert.deepEqual(
    bothWays((d) => {
      d.views["task.dueSoon"].where.args[1].right.days = 365;
    }),
    [
      [`review FILTER_CHANGED ${V}/task.dueSoon/where`],
      [`review FILTER_CHANGED ${V}/task.dueSoon/where`],
    ],
  );
  assert.deepEqual(
    messagesOf("planner", (d) => {
      d.views["task.planned"].params.to.default.days = 30;
    }),
    [
      `info DEFAULT_CHANGED ${V}/task.planned/params/to\nWas request.today + 14 days, is now request.today + 30 days.`,
    ],
  );
});

test("another time zone moves the day of every rule", () => {
  const zone = (d: any) => {
    d.service.time_zone = "Pacific/Auckland";
  };
  const review = ["review CHANGED /service/time_zone"];
  assert.deepEqual(bothWays(zone), [review, review]);
  const without = structuredClone(docs.staff);
  const added = structuredClone(docs.staff);
  added.service.time_zone = "UTC";
  for (const [a, b] of [
    [without, added],
    [added, without],
  ] as const) {
    assert.deepEqual(
      diff(a, b).map((c) => `${c.level} ${c.code} ${c.path}`),
      review,
    );
  }
});

test("a command that is stopped less is a review", () => {
  const errors = (d: any, name: string) => d.commands[name].errors;
  const path = "/commands/task.finish/errors/Finished";
  // Removed from the error, and with the error: the service no longer stops it.
  assert.deepEqual(
    bothWays((d) => {
      errors(d, "task.finish").Finished = 409;
    }),
    [[`review ERROR_CHANGED ${path}/when`], [`info ERROR_CHANGED ${path}/when`]],
  );
  assert.deepEqual(
    bothWays((d) => {
      delete errors(d, "task.finish").Finished;
    }),
    [[`review ERROR_REMOVED ${path}`], [`info ERROR_ADDED ${path}`]],
  );
  // Stricter is only said when it is proven, and the other way is a review.
  assert.deepEqual(
    bothWays((d) => {
      const error = errors(d, "task.finish").Finished;
      error.when = { op: "or", args: [error.when, { op: "is_null", arg: { var: "target.cost" } }] };
    }),
    [[`info ERROR_CHANGED ${path}/when`], [`review ERROR_CHANGED ${path}/when`]],
  );
  assert.deepEqual(
    bothWays((d) => {
      errors(d, "task.finish").Finished.when.right.lit = "doing";
    }),
    [[`review ERROR_CHANGED ${path}/when`], [`review ERROR_CHANGED ${path}/when`]],
  );
  assert.deepEqual(
    bothWays((d) => {
      errors(d, "task.create").InThePast.when.right.days = -30;
    }),
    [
      ["review ERROR_CHANGED /commands/task.create/errors/InThePast/when"],
      ["info ERROR_CHANGED /commands/task.create/errors/InThePast/when"],
    ],
  );
  // An unknown condition stops. A check for null that is added can let a row through.
  assert.deepEqual(
    bothWays((d) => {
      const error = errors(d, "task.escalate").AlreadyUrgent;
      const filled = { op: "not", arg: { op: "is_null", arg: { var: "target.priority" } } };
      error.when = { op: "and", args: [filled, error.when] };
    })[0],
    ["review ERROR_CHANGED /commands/task.escalate/errors/AlreadyUrgent/when"],
  );
  // The status is for the clients, as before, and the condition is judged on its own.
  assert.deepEqual(
    bothWays((d) => {
      errors(d, "task.finish").Finished = 422;
    })[0],
    [`review ERROR_CHANGED ${path}/when`, `breaking ERROR_CHANGED ${path}`],
  );
});

test("totals, and a view that starts or stops giving groups", () => {
  const byStatus = (d: any) => d.views["task.byStatus"];
  const at = `${V}/task.byStatus`;
  assert.deepEqual(
    bothWays((d) => {
      byStatus(d).totals.done = { op: "count" };
    }),
    [[`info OUTPUT_ADDED ${at}/totals/done`], [`breaking OUTPUT_REMOVED ${at}/totals/done`]],
  );
  const estimate = (d: any) => {
    byStatus(d).totals.total_cost.field = "estimate";
  };
  const changed = [`review CHANGED ${at}/totals/total_cost`];
  assert.deepEqual(bothWays(estimate), [changed, changed]);
  assert.match(messagesOf("planner", estimate)[0]!, /Was sum of cost, is now sum of estimate\./);
  // The name of a total is a name, whatever it is.
  const named = structuredClone(docs.planner);
  named.views["invoice.total"].totals = { name: { op: "count" } };
  const other = structuredClone(named);
  other.views["invoice.total"].totals.name = { op: "sum", field: "amount" };
  assert.deepEqual(
    diff(named, other).map((c) => `${c.level} ${c.code}`),
    ["review CHANGED"],
  );
  // One more field gives other groups, and the order of the fields is the order of the groups.
  assert.deepEqual(
    bothWays((d) => byStatus(d).fields.push("owner_id")),
    [[`breaking OUTPUT_ADDED ${at}/fields`], [`breaking OUTPUT_REMOVED ${at}/fields`]],
  );
  const two = structuredClone(docs.planner);
  byStatus(two).fields = ["status", "owner_id"];
  const turned = structuredClone(two);
  byStatus(turned).fields.reverse();
  assert.deepEqual(
    diff(two, turned).map((c) => `${c.level} ${c.code} ${c.path}`),
    [`info ORDER_CHANGED ${at}/fields`],
  );
  // In a view without totals it means nothing, as before.
  assert.deepEqual(
    bothWays((d) => d.views["task.dueSoon"].fields.reverse()),
    [[], []],
  );

  for (const [edit, path] of [
    [(d: any) => delete d.views["task.byOwner"].totals, `${V}/task.byOwner`],
    [
      (d: any) => {
        const { tasks } = d.views["project.board"].include;
        delete tasks.totals;
        delete tasks.sort_by;
      },
      `${V}/project.board/include/tasks`,
    ],
  ] as const) {
    const [stops, starts] = bothWays(edit);
    assert.equal(stops![0], `breaking TYPE_CHANGED ${path}/totals`);
    assert.equal(starts![0], `breaking TYPE_CHANGED ${path}/totals`);
  }
});

test("what an id belongs to changes no behaviour on a value, and does on a stored field", () => {
  for (const [edit, path] of [
    [
      (d: any) => delete d.commands["task.flag"].input.task_id.references,
      "/commands/task.flag/input/task_id",
    ],
    [
      (d: any) => delete d.commands["task.create"].output.task_id.references,
      "/commands/task.create/output/task_id",
    ],
    [
      (d: any) => delete d.events.TaskFinished.payload.task_id.references,
      "/events/TaskFinished/payload/task_id",
    ],
  ] as const) {
    const info = [`info TEXT_CHANGED ${path}/references`];
    assert.deepEqual(bothWays(edit), [info, info]);
  }
  // A port too, and another change of the same port is still a review.
  const port = (input: any) => {
    const doc = structuredClone(docs.planner);
    doc.ports = { Mail: { methods: { send: { input, output: {} } } } };
    assert.deepEqual(validate(doc).errors, []);
    return doc;
  };
  const uuid = { to: { type: "uuid" } };
  const user = { to: { type: "uuid", references: "User" } };
  const levels = (a: any, b: any) =>
    diff(port(a), port(b)).map((c) => `${c.level} ${c.code} ${c.path}`);
  const said = "info TEXT_CHANGED /ports/Mail/methods/send/input/to/references";
  assert.deepEqual(levels(uuid, user), [said]);
  assert.deepEqual(levels(user, { to: { ...uuid.to, optional: true } }), [
    "review CHANGED /ports/Mail/methods",
    said,
  ]);
  // A flag that is false is the same as none. One that is true, and a default of false, are not.
  for (const flag of ["array", "nullable", "optional"]) {
    const [off, on] = [{ to: { ...uuid.to, [flag]: false } }, { to: { ...uuid.to, [flag]: true } }];
    assert.deepEqual([levels(uuid, off), levels(off, uuid)], [[], []], flag);
    const review = ["review CHANGED /ports/Mail/methods"];
    assert.deepEqual([levels(off, on), levels(on, off)], [review, review], flag);
  }
  assert.deepEqual(
    levels({ urgent: { type: "bool" } }, { urgent: { type: "bool", default: false } }),
    ["review CHANGED /ports/Mail/methods"],
  );
  assert.deepEqual(
    bothWays((d) => {
      d.entities.Task.fields.owner_id.references = "Project";
      d.views["task.byOwner"].include = {};
      for (const name of ["task.assign", "task.create"])
        delete d.commands[name].input.owner_id.references;
    })[0]!.filter((line) => line.includes("/entities/Task/fields")),
    ["review CHANGED /entities/Task/fields/owner_id/references"],
  );
});

test("a text that only explains is info when it is added, changed and removed", () => {
  const base: any = structuredClone(docs.planner);
  const value = () => ({ type: "string" });
  base.ports = {
    Mail: {
      // A value may be named description, and is then no text.
      methods: { send: { input: { to: value(), description: value() }, output: { id: value() } } },
    },
  };
  const send = "/ports/Mail/methods/send";
  const places = [
    "/service",
    "/types/Priority",
    "/choice_sets/category",
    "/entities/Task",
    "/entities/Task/fields/title",
    "/views/task.list",
    "/views/task.planned/params/to",
    "/commands/task.create",
    "/commands/task.create/input/title",
    "/commands/task.create/output/task_id",
    "/events/TaskFinished",
    "/events/TaskFinished/payload/task_id",
    "/ports/Mail",
    send,
    `${send}/input/to`,
    `${send}/output/id`,
  ];
  const levels = (a: any, b: any) => diff(a, b).map((c) => `${c.level} ${c.code} ${c.path}`);
  for (const place of places) {
    const [without, one, two] = [undefined, "One.", "Two."].map((description) => {
      const doc = structuredClone(base);
      let here = doc;
      for (const key of place.split("/").slice(1)) here = here[key];
      delete here.description;
      if (description) here.description = description;
      assert.deepEqual(validate(doc).errors, [], place);
      return doc;
    });
    const info = [`info TEXT_CHANGED ${place}/description`];
    assert.deepEqual(levels(without, one), info, `added to ${place}`);
    assert.deepEqual(levels(one, two), info, `changed in ${place}`);
    assert.deepEqual(levels(two, without), info, `removed from ${place}`);
  }
  // Everything else about a port is still a review, also together with a text.
  const review = (edit: Edit) => {
    const doc = structuredClone(base);
    edit(doc.ports.Mail.methods);
    assert.deepEqual(validate(doc).errors, []);
    for (const changes of [levels(base, doc), levels(doc, base)])
      assert.ok(changes.includes("review CHANGED /ports/Mail/methods"), edit.toString());
  };
  review((m) => delete m.send.input.description);
  review((m) => {
    m.send.input.description.type = "int";
  });
  review((m) => {
    m.send.input.to = { type: "string", optional: true, description: "Who gets it." };
  });
  review((m) => {
    m.sendLater = { description: "Later.", input: {}, output: {} };
  });
});

test("a stored list, the options of a set and the order of an enum", () => {
  const E = "/entities/Task";
  assert.deepEqual(
    bothWays((d) => {
      d.entities.Task.fields.labels = { type: "string", array: true };
    }),
    [[`info FIELD_ADDED ${E}/fields/labels`], [`data FIELD_REMOVED ${E}/fields/labels`]],
  );
  const one = structuredClone(docs.planner);
  one.entities.Task.fields.labels = { type: "string" };
  one.commands["task.create"].writes.Task.create.push("labels");
  const many = structuredClone(one);
  many.entities.Task.fields.labels.array = true;
  assert.deepEqual(
    diff(one, many).map((c) => `${c.level} ${c.code} ${c.path}`),
    [`breaking TYPE_CHANGED ${E}/fields/labels`, `data TYPE_CHANGED ${E}/fields/labels`],
  );
  // `array: false` is the same as no `array`, on a stored field and on a value.
  for (const edit of [
    (d: any) => (d.entities.Task.fields.title.array = false),
    (d: any) => (d.commands["task.create"].input.title.array = false),
    (d: any) => (d.commands["task.create"].output.task_id.array = false),
  ])
    assert.deepEqual(bothWays(edit), [[], []]);

  const options = "info DEFAULT_CHANGED /choice_sets/category/options";
  assert.deepEqual(
    bothWays((d) => {
      d.choice_sets.category.options[0].label = "Roads";
    }),
    [[options], [options]],
  );
  assert.deepEqual(
    bothWays((d) => delete d.choice_sets.category.options),
    [[options], [options]],
  );

  const order = "info ORDER_CHANGED /types/Priority/values";
  const turned = (d: any) => d.types.Priority.values.reverse();
  assert.deepEqual(bothWays(turned), [[order], [order]]);
  assert.match(messagesOf("planner", turned)[0]!, /sorted by this enum come in the new order/);
  // A new value does not hide that the others have moved.
  assert.deepEqual(bothWays((d) => turned(d).push("none"))[0], [
    "info VALUE_ADDED /types/Priority",
    order,
  ]);
  assert.deepEqual(bothWays((d) => d.types.Priority.values.splice(1, 0, "none"))[0], [
    "info VALUE_ADDED /types/Priority",
  ]);
});
