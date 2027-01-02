# What `vard diff` reports

Every change has a level, a code, a path and a message. The levels are explained in the [guide](guide.md#reviewing-changes). The same code can have different levels: a new input is `breaking` if it must be sent, and `info` if it may be left out.

The exit code is 0 whatever is found, also changes that are `review`. With `--fail-on review,breaking,data,info`, or some of these levels, it is 1 when a change has one of them. Wrong use and a document that is not valid give 2.

`--json` gives `{ "changes": [{ "level", "code", "path", "message" }] }`. The path is a JSON Pointer to the place in the new document, or in the old one when the thing is removed. For a change to a list, such as `roles`, `clients` or the `open` fields of an entity, the path is the list, and the message names the item. Messages are for people and may change at any time.

## Access

| Code | Level | Meaning |
|---|---|---|
| `PUBLIC_ACCESS` | review | Open to everyone, also without signing in |
| `ACCESS_WIDENED` | review | A rule lets more through, or could not be proven stricter |
| `ACCESS_NARROWED` | info | A rule lets fewer through |
| `CLIENT_ADDED` | review, info | A client can use something new, or the service has a new client |
| `CLIENT_REMOVED` | breaking | A client can no longer use something |
| `ROLE_ADDED` | review | A new role gets everything that is open to all roles |
| `ROLE_REMOVED` | breaking | A role is gone |
| `FIELD_OPENED` | info | A new field can be read |

A field that is opened has the path of where it is named: `/entities/<Entity>/visibility/open` when it is in the list of open fields, and `/entities/<Entity>/visibility/fields/<field>` when it has a rule of its own. A field that is closed has the path of where it was named in the old document.

### A new field, and a field that is removed

A new field that can be read is `FIELD_OPENED`, and `info`: it did not exist, so it shows nothing that was hidden.

When another field of the same entity is removed in the same change, the new field is reported as `ACCESS_WIDENED`, and `review`. `vard diff` does not recognise a renamed field, and the new field may be the removed one with a new name. If the old one was hidden, its values would now be readable. The message names the fields that were removed, and says how each could be read before. Approve it when the new field is not a hidden one with a new name.

### Days are a part of the rule

`request.today + 14 days` and `request.today + 365 days` are two variables. A rule that goes from one to the other is compared by the days: one that lets more days through is `ACCESS_WIDENED`, and one that is proven to let fewer through is `ACCESS_NARROWED`. What cannot be proven is `review`.

Another `time_zone` of the service moves the day of every such rule. It is `CHANGED`, and `review`.

## What commands can do

| Code | Level | Meaning |
|---|---|---|
| `COMMAND_ADDED` | review | A new command |
| `COMMAND_REMOVED` | breaking | A command is gone |
| `WRITE_ADDED` | review | The handler can change something new |
| `WRITE_REMOVED` | info | The handler can change less |
| `READ_ADDED` | review | The handler can read another entity |
| `READ_REMOVED` | info | The handler can no longer read an entity |
| `PORT_USED` | review | The handler can call an outside service |
| `PORT_UNUSED` | info | The handler can no longer call it |
| `TARGET_CHANGED` | review | The command has got a target, or lost it |
| `VERSION_CHECK_CHANGED` | review, breaking | The version check is gone, or is new |
| `IDEMPOTENCY_CHANGED` | breaking, info | The key is now required, or another change |
| `EMIT_ADDED` | info | Can emit another event |
| `EMIT_REMOVED` | info | Can no longer emit an event |
| `ERROR_ADDED` | info | A new error code |
| `ERROR_REMOVED` | review, info | An error code is gone. Review if it had a `when`, since the service then stopped the command with it |
| `ERROR_CHANGED` | review, breaking, info | An error code has another status or another `when`, see below |

### The condition of an error

An error with a `when` stops the command before the handler, so less of it lets more through:

| Change | Level |
|---|---|
| The `when` is removed, or the error with it | review |
| It is changed, and is not proven to stop everything that it stopped before | review |
| It is new, or is proven to stop everything that it stopped before | info |
| The status is another | breaking |

Both the status and the `when` can be reported for one error. The path of a change to the condition ends with `/when`.

## What clients send and get

| Code | Level | Meaning |
|---|---|---|
| `VIEW_ADDED` | review, info | A new view. Review if others than people can use it |
| `VIEW_REMOVED` | breaking | A view is gone |
| `INPUT_ADDED` | breaking, info | A new param or input |
| `INPUT_REMOVED` | breaking | A param or input is gone |
| `OUTPUT_ADDED` | breaking, info | More is returned. Breaking if it is one more field to group by, see below |
| `OUTPUT_REMOVED` | breaking | Less is returned |
| `OPTIONAL_CHANGED` | breaking, info | May or may not be left out |
| `FILTER_CHANGED` | review, info | A view selects other rows. Review if others than people can use it |
| `SORT_ADDED` | info | Can be sorted by another field |
| `SORT_REMOVED` | breaking | Can no longer be sorted by a field |
| `COUNT_CHANGED` | breaking, info | Callers can or cannot ask for the number of rows |
| `PAGE_CHANGED` | breaking, info | Other limits or another order for pages and included rows |
| `ORDER_CHANGED` | info | The same things in another order. Rows sorted by an enum follow the order of its values, and groups the order of their fields |

### Totals

A total is a field of the answer: a new one is `OUTPUT_ADDED`, and one that is gone is `OUTPUT_REMOVED`. One that counts or sums something else under the same name is `CHANGED`, and `review`.

A view, or an include, that starts or stops giving totals answers with other rows: one for each group in place of one for each row. That is `TYPE_CHANGED`, and `breaking`. So is one more field in `fields` of a view with totals, as `OUTPUT_ADDED`: the same rows are then divided into more groups, and each total is of fewer rows.

## Data

| Code | Level | Meaning |
|---|---|---|
| `ENTITY_ADDED` | info | A new entity |
| `ENTITY_REMOVED` | data | An entity and its rows are gone |
| `FIELD_ADDED` | data, info | A new field. Data if existing rows need a value. A list does not, since it starts empty |
| `FIELD_REMOVED` | data | A field and its values are gone |
| `TYPE_CHANGED` | breaking, data | A field has another type or becomes a list, a view starts from another entity, or a view starts or stops giving totals |
| `NULLABLE_CHANGED` | breaking, data, info | May or may not be null |
| `UNIQUE_CHANGED` | data, info | Rows must or need not be different |
| `DEFAULT_CHANGED` | info | Another default, or a choice set that starts with other options. What is stored is not changed |
| `LIMITS_CHANGED` | breaking, data, info | Other limits. Breaking or data if they are stricter |
| `FILE_RULES_CHANGED` | review | Other file types or another size |
| `ON_DELETE_CHANGED` | review, info | Deleting a row does something else to those that refer to it |
| `CREATOR_CHANGED` | data | `created_by_id` is new or gone |
| `RELATION_ADDED` | info | A new relation |
| `RELATION_REMOVED` | info | A relation is gone |
| `INDEX_ADDED` | data, info | A new index. Data if it is unique |
| `INDEX_REMOVED` | info | An index is gone |
| `INVARIANT_ADDED` | data | A new rule that existing rows must fit |
| `INVARIANT_CHANGED` | data | Another rule |
| `INVARIANT_REMOVED` | info | A rule is gone |

## Types, events, ports and the rest

| Code | Level | Meaning |
|---|---|---|
| `ENUM_ADDED` | info | A new enum |
| `ENUM_REMOVED` | info | An enum is gone |
| `VALUE_ADDED` | info | A new enum value |
| `VALUE_REMOVED` | breaking, data | An enum value is gone |
| `CHOICE_SET_ADDED` | review | A new list that some roles can change |
| `CHOICE_SET_REMOVED` | breaking | A list is gone |
| `EVENT_ADDED` | info | A new event |
| `EVENT_REMOVED` | breaking | An event is gone |
| `PORT_ADDED` | info | A new port |
| `PORT_REMOVED` | info | A port is gone |
| `TEXT_CHANGED` | info | A name, label or description that is new, changed or gone, wherever it is, or which entity the id in a param, input, output, payload or port value is said to belong to |
| `CHANGED` | review | Another time zone, a total that is made of something else, and anything that has no code of its own |
