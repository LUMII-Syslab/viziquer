// Finds project data whose parent no longer exists, and with DELETE=1 deletes it.
//
// The app deletes a project through hooks, one level at a time: the project's memberships and
// versions, each version's diagrams and settings, each diagram's elements, each element's
// compartments and lines. There is no transaction, so an error or a restart midway leaves the rest
// behind, where nothing reaches it any more. This script looks for:
//   - versions of a project that no longer exists
//   - diagrams whose project or version no longer exists
//   - elements whose diagram no longer exists or is itself left behind, and lines whose end element
//     no longer exists
//   - compartments whose element (for a diagram's own compartments: diagram) no longer exists or is
//     left behind, and the element mappings to sections and files (ElementsSections, DiagramFiles)
//   - memberships (ProjectsUsers), user settings (UserVersionSettings) and project groups of a
//     project, version or user that no longer exists
//   - roles of a project or version that no longer exists, and role assignments of such a role or of
//     a user that no longer exists
// It never deletes users, tool configuration (diagrams, elements and compartments without a
// projectId, and the type collections) or the logs. Other collections that refer to projects,
// diagrams or elements are only named in the report.
//
// Run it with mongosh, giving a connection string that names the database:
//   mongosh "mongodb://HOST:PORT/DATABASE" scripts/cleanup-orphans.js
// It only reports, unless DELETE=1. Back up the database before deleting, e.g.
//   mongodump --uri="mongodb://HOST:PORT/DATABASE" --out=backup-before-cleanup
// Deleting can be repeated: a second run finds what a first, interrupted one left.
//
// It reads children before their parents (compartments, then elements, then diagrams, versions and
// projects), so data that the app creates meanwhile always finds its parent and is never taken for
// left behind. It refuses to delete when a collection would lose more than 30% of its documents (and
// more than 20), which points to a wrong database or a broken one; FORCE=1 deletes anyway.

const deleting = Boolean(process.env.DELETE);
const force = Boolean(process.env.FORCE);
const MAX_SHARE = 0.3;

const names = db.getCollectionNames();
const has = (name) => names.includes(name);
if (!has("Projects") || db.Projects.estimatedDocumentCount() === 0) {
  print(`Database ${db.getName()} has no projects, so it is probably not a ViziQuer database (or the wrong one).`);
  quit(1);
}

const present = (value) => value !== undefined && value !== null && value !== "";
const inProject = { projectId: { $nin: [null, ""] } };
const mb = (bytes) => (bytes / 1048576).toFixed(1);
const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const all = (name, fields) => (has(name) ? db.getCollection(name).find({}, fields).toArray() : []);

//read children first, parents last
const assignments = all("role-assignment", { "user._id": 1, "role._id": 1 });
const roles = all("roles", { children: 1 });
const settings = all("UserVersionSettings", { projectId: 1, versionId: 1, userSystemId: 1 });
const groups = all("ProjectsGroups", { projectId: 1 });
const members = all("ProjectsUsers", { projectId: 1, userSystemId: 1 });
const mappings = {
  ElementsSections: all("ElementsSections", { elementId: 1 }),
  DiagramFiles: all("DiagramFiles", { elementId: 1 }),
};
//project compartments, counted per element (a diagram's own compartments: per diagram)
const compartments = db.Compartments.aggregate(
  [
    { $match: inProject },
    { $group: { _id: { element: "$elementId", diagram: "$diagramId" }, count: { $sum: 1 }, size: { $sum: { $bsonSize: "$$ROOT" } } } },
  ],
  { allowDiskUse: true },
).toArray();
const elements = db.Elements.aggregate(
  [{ $project: { projectId: 1, diagramId: 1, startElement: 1, endElement: 1, size: { $bsonSize: "$$ROOT" } } }],
  { allowDiskUse: true },
).toArray();
const diagrams = db.Diagrams.aggregate([{ $project: { projectId: 1, versionId: 1, size: { $bsonSize: "$$ROOT" } } }]).toArray();
const versions = db.Versions.find({}, { projectId: 1 }).toArray();
const projects = new Set(db.Projects.distinct("_id"));
const accounts = new Set(db.users.distinct("_id"));
const profiles = new Set(db.Users.distinct("systemId"));

//what is left behind, per collection: the ids to delete (compartments: their element or diagram ids)
const found = {};
function mark(collection, reason, id, size = 0, count = 1) {
  found[collection] ??= { ids: [], count: 0, size: 0, reasons: {} };
  const entry = found[collection];
  entry.ids.push(id);
  entry.count += count;
  entry.size += size;
  entry.reasons[reason] = (entry.reasons[reason] ?? 0) + count;
}

const liveVersions = new Set();
for (const v of versions) {
  if (!present(v.projectId)) continue; //not a project's version: not checked
  if (projects.has(v.projectId)) liveVersions.add(v._id);
  else mark("Versions", "project no longer exists", v._id);
}

const allDiagrams = new Set(diagrams.map((d) => d._id));
const liveDiagrams = new Set();
for (const d of diagrams) {
  if (!present(d.projectId)) liveDiagrams.add(d._id); //tool configuration
  else if (!projects.has(d.projectId)) mark("Diagrams", "project no longer exists", d._id, d.size);
  else if (present(d.versionId) && !liveVersions.has(d.versionId)) mark("Diagrams", "version no longer exists", d._id, d.size);
  else liveDiagrams.add(d._id);
}

const allElements = new Set(elements.map((e) => e._id));
const liveElements = new Set();
for (const e of elements) {
  if (!present(e.projectId) || liveDiagrams.has(e.diagramId)) liveElements.add(e._id);
  else mark("Elements", allDiagrams.has(e.diagramId) ? "diagram is left behind" : "diagram no longer exists", e._id, e.size);
}
//lines whose end element is gone; repeated, as a line can end at another line
const isLine = (e) => present(e.startElement) || present(e.endElement);
const dangles = (e) => (present(e.startElement) && !liveElements.has(e.startElement)) || (present(e.endElement) && !liveElements.has(e.endElement));
let lines = elements.filter((e) => present(e.projectId) && liveElements.has(e._id) && isLine(e));
for (let dead = lines.filter(dangles); dead.length; dead = lines.filter(dangles)) {
  for (const e of dead) {
    liveElements.delete(e._id);
    mark("Elements", "a line whose end element no longer exists", e._id, e.size);
  }
  lines = lines.filter((e) => liveElements.has(e._id));
}

for (const g of compartments) {
  const { element, diagram } = g._id;
  if (present(element)) {
    if (!liveElements.has(element)) {
      mark("Compartments", allElements.has(element) ? "element is left behind" : "element no longer exists", { elementId: element }, g.size, g.count);
    }
  } else if (present(diagram) && !liveDiagrams.has(diagram)) {
    mark("Compartments", allDiagrams.has(diagram) ? "diagram is left behind" : "diagram no longer exists", { diagramId: diagram }, g.size, g.count);
  }
}

for (const [name, list] of Object.entries(mappings)) {
  for (const m of list) {
    if (present(m.elementId) && !liveElements.has(m.elementId)) mark(name, "element no longer exists or is left behind", m._id);
  }
}

const userGone = (id) => present(id) && id !== "unknown" && !accounts.has(id); //"unknown": a public diagram's creator
for (const m of members) {
  if (!projects.has(m.projectId)) mark("ProjectsUsers", "project no longer exists", m._id);
  else if (userGone(m.userSystemId)) mark("ProjectsUsers", "user no longer exists", m._id);
}
for (const s of settings) {
  if (!projects.has(s.projectId)) mark("UserVersionSettings", "project no longer exists", s._id);
  else if (present(s.versionId) && !liveVersions.has(s.versionId)) mark("UserVersionSettings", "version no longer exists", s._id);
  else if (userGone(s.userSystemId)) mark("UserVersionSettings", "user no longer exists", s._id);
}
for (const g of groups) {
  if (!projects.has(g.projectId)) mark("ProjectsGroups", "project no longer exists", g._id);
}

//project roles: p_<project>, p_admin_<project>, p_<role>_<project>_<version>; other names are kept
const ID = /^[A-Za-z0-9]{17}$/;
function roleTarget(name) {
  const parts = String(name).split("_");
  if (parts[0] !== "p") return null;
  if (parts.length === 2 && ID.test(parts[1])) return { project: parts[1] };
  if (parts.length === 3 && !ID.test(parts[1]) && ID.test(parts[2])) return { project: parts[2] };
  if (parts.length === 4 && !ID.test(parts[1]) && ID.test(parts[2]) && ID.test(parts[3])) return { project: parts[2], version: parts[3] };
  return null;
}
const allRoles = new Set(roles.map((r) => r._id));
const goneRoles = new Map();
for (const r of roles) {
  const target = roleTarget(r._id);
  if (!target) continue;
  if (!projects.has(target.project)) goneRoles.set(r._id, "project no longer exists");
  else if (target.version && !liveVersions.has(target.version)) goneRoles.set(r._id, "version no longer exists");
}
//a role that a kept role includes stays
for (const r of roles) {
  if (!goneRoles.has(r._id)) for (const child of r.children ?? []) goneRoles.delete(child._id);
}
for (const [id, reason] of goneRoles) mark("roles", reason, id);
for (const a of assignments) {
  const role = a.role?._id;
  if (userGone(a.user?._id)) mark("role-assignment", "user no longer exists", a._id);
  else if (goneRoles.has(role)) mark("role-assignment", "role is left behind", a._id);
  else if (present(role) && !allRoles.has(role)) mark("role-assignment", "role no longer exists", a._id);
}

//the report
const ORDER = ["Versions", "Diagrams", "Elements", "Compartments", "ElementsSections", "DiagramFiles", "ProjectsUsers", "UserVersionSettings", "ProjectsGroups", "roles", "role-assignment"];
print(`database ${db.getName()}: project data whose parent no longer exists${deleting ? "" : " (report only; DELETE=1 deletes)"}`);
let total = 0;
const tooMany = [];
for (const name of ORDER) {
  const entry = found[name];
  if (!entry) continue;
  const of = db.getCollection(name).estimatedDocumentCount();
  total += entry.size;
  print(`\n  ${name.padEnd(22)} ${num(entry.count).padStart(8)} of ${num(of)}${entry.size ? `, ${mb(entry.size)} MB` : ""}`);
  for (const [reason, count] of Object.entries(entry.reasons)) print(`    ${num(count).padStart(8)}  ${reason}`);
  if (entry.count > Math.max(of * MAX_SHARE, 20)) tooMany.push(name);
}
if (!Object.keys(found).length) print("\n  nothing found");
else print(`\n  in all ${mb(total)} MB of diagrams, elements and compartments`);

const CHECKED = new Set([...ORDER, "Projects", "users", "Users"]);
const refersTo = { $or: ["projectId", "diagramId", "elementId"].map((field) => ({ [field]: { $nin: [null, ""] } })) };
const unchecked = names.filter((n) => !CHECKED.has(n) && !n.startsWith("system.") && db.getCollection(n).findOne(refersTo, { _id: 1 }));
if (unchecked.length) print(`\nNot checked, kept as they are (they refer to projects, diagrams or elements): ${unchecked.sort().join(", ")}`);
const noProfile = [...accounts].filter((id) => !profiles.has(id)).length;
const noAccount = [...profiles].filter((id) => present(id) && !accounts.has(id)).length;
if (noProfile || noAccount) print(`Users are never deleted: ${num(noProfile)} accounts without a profile (Users), ${num(noAccount)} profiles without an account`);

if (!deleting || !Object.keys(found).length) quit(0);
if (tooMany.length && !force) {
  print(`\nNothing deleted: more than ${MAX_SHARE * 100}% of ${tooMany.join(", ")} would go. Check the database; FORCE=1 deletes anyway.`);
  quit(1);
}

//delete children first, so an interrupted run leaves nothing that a second run cannot find
function deleteMany(name, field, ids, extra = {}) {
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 1000) {
    deleted += db.getCollection(name).deleteMany({ ...extra, [field]: { $in: ids.slice(i, i + 1000) } }).deletedCount;
  }
  return deleted;
}
print("");
for (const name of ["role-assignment", "roles", "ElementsSections", "DiagramFiles", "Compartments", "Elements", "Diagrams", "UserVersionSettings", "ProjectsUsers", "ProjectsGroups", "Versions"]) {
  const entry = found[name];
  if (!entry) continue;
  let deleted;
  if (name === "Compartments") {
    const byElement = entry.ids.filter((k) => k.elementId).map((k) => k.elementId);
    const byDiagram = entry.ids.filter((k) => k.diagramId).map((k) => k.diagramId);
    deleted = deleteMany(name, "elementId", byElement, inProject) + deleteMany(name, "diagramId", byDiagram, { ...inProject, elementId: null });
  } else {
    deleted = deleteMany(name, "_id", entry.ids);
  }
  print(`  ${name.padEnd(22)} deleted ${num(deleted)}`);
}
