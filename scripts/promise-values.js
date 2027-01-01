// Finds attribute values that a bug in the diagram editor overwrote with a JavaScript Promise, and
// looks up in the action history what they were before. Read-only: it changes nothing.
//
// After the conversion to Meteor 3 two calls in the ViziQuer class dialog missed their "await":
//   - ticking "Group by this" replaced the class's "Instance" with "{group} [object Promise]"
//   - filling in "Instance" replaced "Group by this" with an empty object, which counts as not ticked
// The stored values stay damaged until someone edits them again.
//
// An earlier value comes from DiagramLogs, which has the old and the new value of each change. Its
// entries expire after six months (see create-indexes.js), so run this soon. No earlier value is
// found when the entry has expired, when the class had no instance before, and for copies (pasted
// classes, diagrams copied into a new version).
//
// Filling in "Instance" damaged "Group by this" also where it was never ticked, and that does no
// harm. The report therefore counts separately the classes where the action history shows that it was
// ticked: only there the query lost its grouping.
//
// Run it with mongosh, giving a connection string that names the database:
//   mongosh "mongodb://HOST:PORT/DATABASE" scripts/promise-values.js
//
// The report has only counts. LIST=instance, LIST=group or LIST=other prints instead the damaged
// values of "Instance", of "Group by this" or of other attributes as tab-separated lines (with the
// names of projects, diagrams and classes, and the earlier values), for a spreadsheet:
//   LIST=instance mongosh --quiet "mongodb://HOST:PORT/DATABASE" scripts/promise-values.js > instances.tsv
//
// It reads all compartments and the whole log once, as no index helps to find these values.

const list = process.env.LIST || "";
if (list && !["instance", "group", "other"].includes(list)) {
  print("LIST must be instance, group or other");
  quit(1);
}
if (!db.getCollectionNames().includes("Compartments")) {
  print(`Database ${db.getName()} has no Compartments collection, so it is probably not a ViziQuer database.`);
  quit(1);
}

const PROMISE = /\[object Promise\]/;
const GROUP = /^\{group\}\s*/; //what "Group by this" puts before the instance

const pad = (n) => String(n).padStart(2, "0");
const day = (time) => (time ? `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}` : "");
const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const cell = (value) => String(value ?? "").replace(/[\t\r\n]+/g, " ");
const different = (items, field) => new Set(items.map((item) => item[field])).size;
const byId = (collection, ids, fields) =>
  new Map(db.getCollection(collection).find({ _id: { $in: [...new Set(ids)] } }, fields).toArray().map((doc) => [doc._id, doc]));

//the damaged values: a Promise became an empty object on its way to the server, or this text
const damaged = db.Compartments.find(
  { $or: [{ value: PROMISE }, { input: PROMISE }, { value: {} }, { input: {} }] },
  { value: 1, compartmentTypeId: 1, elementId: 1, diagramId: 1, projectId: 1, versionId: 1 },
).toArray();
const types = byId("CompartmentTypes", damaged.map((c) => c.compartmentTypeId), { name: 1 });
const found = { instance: [], group: [], other: [] };
for (const compart of damaged) {
  compart.attribute = types.get(compart.compartmentTypeId)?.name ?? "(unknown attribute)";
  if (compart.attribute === "Instance") found.instance.push(compart);
  else if (compart.attribute === "Group by this") found.group.push(compart);
  else found.other.push(compart);
}

//from the action history, by element: the last value that was overwritten with a Promise, and when a
//grouped instance was last replaced with one that is not grouped
const overwritten = new Map();
const ungrouped = new Map();
let firstLog;
if (damaged.length) {
  const text = (value) => typeof value === "string";
  db.DiagramLogs.find(
    { action: "updated", $or: [{ "actionData.newValue": PROMISE }, { "actionData.oldValue": GROUP }] },
    { createdAt: 1, actionData: 1 },
  )
    .toArray()
    .sort((a, b) => a.createdAt - b.createdAt)
    .forEach(({ createdAt, actionData: { elementId, oldValue, newValue } }) => {
      if (PROMISE.test(newValue)) {
        const old = text(oldValue) && !PROMISE.test(oldValue) ? oldValue.replace(GROUP, "").trim() : "";
        if (old) overwritten.set(elementId, { value: old, time: createdAt });
      } else if (GROUP.test(oldValue) && text(newValue) && !GROUP.test(newValue)) {
        ungrouped.set(elementId, { time: createdAt });
      }
    });
  firstLog = db.DiagramLogs.find({}, { createdAt: 1 }).sort({ createdAt: 1 }).limit(1).toArray()[0]?.createdAt;
}

//An instance's value is always text with "[object Promise]": its log entry has the same text. Another
//attribute of the class can have such a text too, so the earlier value is given for instances only.
for (const compart of found.instance) compart.earlier = overwritten.get(compart.elementId);
for (const compart of found.group) compart.ticked = ungrouped.get(compart.elementId);

if (list) {
  const items = found[list];
  const projects = byId("Projects", items.map((c) => c.projectId), { name: 1 });
  const diagrams = byId("Diagrams", items.map((c) => c.diagramId), { name: 1, diagramTypeId: 1, isPublic: 1 });
  const nameTypes = db.CompartmentTypes.find({ name: "Name" }, { _id: 1 }).toArray().map((type) => type._id);
  const elementNames = new Map(
    db.Compartments.find(
      { elementId: { $in: items.map((c) => c.elementId) }, compartmentTypeId: { $in: nameTypes } },
      { elementId: 1, input: 1, value: 1 },
    )
      .toArray()
      .map((c) => [c.elementId, [c.input, c.value].find((name) => typeof name === "string" && name)]),
  );
  const path = (c) => {
    const diagram = diagrams.get(c.diagramId);
    if (!diagram) return "(the diagram no longer exists)";
    return `${diagram.isPublic ? "/public" : ""}/project/${c.projectId}/diagram/${c.diagramId}/type/${diagram.diagramTypeId}/version/${c.versionId}`;
  };

  const extra = {
    instance: [["earlier value", (c) => c.earlier?.value], ["overwritten on", (c) => day(c.earlier?.time)]],
    group: [["was ticked", (c) => (c.ticked ? "yes" : "not known")], ["lost on", (c) => day(c.ticked?.time)]],
    other: [["attribute", (c) => c.attribute], ["value now", (c) => (typeof c.value === "string" ? c.value : "")]],
  }[list];
  const columns = [
    ["project", (c) => projects.get(c.projectId)?.name],
    ["diagram", (c) => diagrams.get(c.diagramId)?.name],
    ["element", (c) => elementNames.get(c.elementId)],
    ...extra,
    ["element id", (c) => c.elementId],
    ["path", path],
  ];
  print(columns.map(([title]) => title).join("\t"));
  items
    .map((c) => columns.map(([, value]) => cell(value(c))))
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]))
    .forEach((line) => print(line.join("\t")));
  quit(0);
}

const places = (items) => `in ${count(different(items, "diagramId"), "diagram")} of ${count(different(items, "projectId"), "project")}`;
print(`Attribute values damaged by a missing "await" in database ${db.getName()}, ${day(new Date())}\n`);
if (!damaged.length) {
  print("None found.");
  quit(0);
}

print(`"Instance" overwritten: ${count(found.instance.length, "class", "classes")}${found.instance.length ? ` ${places(found.instance)}` : ""}`);
if (found.instance.length) {
  const known = found.instance.filter((c) => c.earlier).length;
  print(`  earlier value found in the action history: ${num(known)}`);
  print(`  not found: ${num(found.instance.length - known)} (no instance before, a copy, or the log entry has expired)`);
}

print(`\n"Group by this" reset: ${count(found.group.length, "class", "classes")}${found.group.length ? ` ${places(found.group)}` : ""}`);
if (found.group.length) {
  const ticked = found.group.filter((c) => c.ticked);
  print(`  was ticked before, so the query lost its grouping: ${num(ticked.length)}${ticked.length ? ` ${places(ticked)}` : ""}`);
  print(`  not known: ${num(found.group.length - ticked.length)} (mostly never ticked, which does no harm)`);
}

print(`\nOther attributes: ${count(found.other.length, "value")}`);
const names = {};
for (const c of found.other) names[c.attribute] = (names[c.attribute] ?? 0) + 1;
for (const [name, n] of Object.entries(names).sort((a, b) => b[1] - a[1])) print(`  ${name}: ${num(n)}`);

print(`\nThe action history goes back to ${day(firstLog) || "(it is empty)"}.`);
print("LIST=instance, LIST=group or LIST=other prints the places (see the comment at the top of this script).");
