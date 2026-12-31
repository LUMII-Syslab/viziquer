// Reports inactive users, and the projects and data that only inactive users have, as a basis for
// deciding on a cleanup. Read-only: it changes nothing.
//
// The app records no last-login date, so a user's last activity is the latest of these signs:
//   - the account was created, or the profile changed (Users.lastModified)
//   - a login (users' login tokens: they expire after 90 days, and logging out removes one)
//   - a diagram edit (DiagramLogs, DiagramNotifications: their entries expire after six months)
//   - a query run (VQ_Exec_SPARQL_Logs)
//   - a project, version or diagram created
// The real last activity can be later: looking at diagrams leaves no trace. A project's last
// activity is the latest of its own signs (created, a version or diagram created, an edit or a query
// in it) and of its members' last activity anywhere, so a project stays active while any member is.
//
// Run it with mongosh, giving a connection string that names the database:
//   mongosh "mongodb://HOST:PORT/DATABASE" scripts/inactive-users.js
// MONTHS=12 (the default) sets how long without activity counts as inactive.
//
// The report has no names or e-mail addresses. LIST=users or LIST=projects prints instead the
// inactive users or projects as tab-separated lines (with e-mail addresses), for a spreadsheet:
//   LIST=users mongosh --quiet "mongodb://HOST:PORT/DATABASE" scripts/inactive-users.js > inactive-users.tsv
//
// It reads every diagram, element and compartment once to add up their sizes. On a large database
// that takes a minute or two and some disk I/O, so run it when the server is quiet.

const MONTH = 30.44 * 86400000;
const months = Number(process.env.MONTHS || 12);
const list = process.env.LIST || "";
if (!(months >= 0)) {
  print("MONTHS must be a number of months");
  quit(1);
}
if (list && list !== "users" && list !== "projects") {
  print("LIST must be users or projects");
  quit(1);
}
if (!db.getCollectionNames().includes("Projects")) {
  print(`Database ${db.getName()} has no Projects collection, so it is probably not a ViziQuer database.`);
  quit(1);
}

const now = new Date();
const cutoff = new Date(now - months * MONTH);
const pad = (n) => String(n).padStart(2, "0");
const day = (time) => (time ? `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())}` : "");
const mb = (bytes) => (bytes / 1048576).toFixed(1);
const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const cell = (value) => String(value ?? "").replace(/[\t\r\n]+/g, " ");

//the latest sign of activity of each user and each project: { time, from }
const userSeen = new Map();
const projectSeen = new Map();
function seen(map, id, time, from) {
  if (!id || !(time instanceof Date) || Number.isNaN(time.getTime()) || time > now) return;
  const old = map.get(id);
  if (!old || time > old.time) map.set(id, { time, from });
}

//how far back each kind of sign reaches
const reach = {};
function reaches(what, time) {
  if (time instanceof Date && !Number.isNaN(time.getTime()) && (!reach[what] || time < reach[what])) reach[what] = time;
}

//users: the accounts (users) and their profiles (Users), both keyed by the account id
const users = new Map();
const user = (id) => {
  if (!users.has(id)) users.set(id, { id, email: "", name: "", surname: "", admin: false, account: false, profile: false, projects: [] });
  return users.get(id);
};
db.users.find({}, { createdAt: 1, emails: 1, "services.resume.loginTokens.when": 1 }).forEach((u) => {
  const entry = user(u._id);
  entry.account = true;
  entry.email = u.emails?.[0]?.address ?? "";
  entry.created = u.createdAt;
  seen(userSeen, u._id, u.createdAt, "account created");
  for (const token of u.services?.resume?.loginTokens ?? []) {
    seen(userSeen, u._id, token.when, "login");
    reaches("login", token.when);
  }
});
db.Users.find({}, { systemId: 1, email: 1, name: 1, surname: 1, isSystemAdmin: 1, createdAt: 1, lastModified: 1 }).forEach((u) => {
  if (!u.systemId) return;
  const entry = user(u.systemId);
  entry.profile = true;
  entry.email ||= u.email ?? "";
  entry.name = u.name ?? "";
  entry.surname = u.surname ?? "";
  entry.admin = u.isSystemAdmin === true;
  entry.created ||= u.createdAt;
  const changed = u.lastModified && u.createdAt && u.lastModified - u.createdAt > 60000;
  seen(userSeen, u.systemId, u.lastModified, changed ? "profile changed" : "account created");
});

//projects, with the data that belongs to them
const projects = new Map();
db.Projects.find({}, { name: 1, createdAt: 1, createdBy: 1 }).forEach((p) => {
  projects.set(p._id, {
    id: p._id,
    name: p.name ?? "",
    created: p.createdAt,
    createdBy: p.createdBy,
    //a public diagram gets a project of its own, made by "unknown" (the only member it gets)
    isPublic: p.createdBy === "unknown" || String(p.name).startsWith("__publicVQ"),
    members: [],
    Versions: 0,
    Diagrams: 0,
    Elements: 0,
    Compartments: 0,
    size: 0,
  });
  seen(projectSeen, p._id, p.createdAt, "project created");
  seen(userSeen, p.createdBy, p.createdAt, "project created");
});

//data whose project no longer exists (left behind when a project was deleted)
const leftBehind = { Versions: 0, Diagrams: 0, Elements: 0, Compartments: 0, ProjectsUsers: 0, UserVersionSettings: 0, size: 0 };
function add(projectId, what, count, size) {
  const target = projects.get(projectId) ?? leftBehind;
  target[what] += count;
  target.size += size;
}

db.Versions.find({ projectId: { $exists: true, $ne: null } }, { projectId: 1, createdAt: 1, createdBy: 1 }).forEach((v) => {
  add(v.projectId, "Versions", 1, 0);
  seen(projectSeen, v.projectId, v.createdAt, "version created");
  seen(userSeen, v.createdBy, v.createdAt, "version created");
});

db.Diagrams.aggregate([
  { $match: { projectId: { $exists: true, $ne: null } } },
  { $project: { projectId: 1, createdAt: 1, createdBy: 1, size: { $bsonSize: "$$ROOT" } } },
]).forEach((d) => {
  add(d.projectId, "Diagrams", 1, d.size);
  seen(projectSeen, d.projectId, d.createdAt, "diagram created");
  seen(userSeen, d.createdBy, d.createdAt, "diagram created");
});

for (const name of ["Elements", "Compartments"]) {
  db.getCollection(name)
    .aggregate(
      [
        { $match: { projectId: { $exists: true, $ne: null } } },
        { $group: { _id: "$projectId", count: { $sum: 1 }, size: { $sum: { $bsonSize: "$$ROOT" } } } },
      ],
      { allowDiskUse: true },
    )
    .forEach((g) => add(g._id, name, g.count, g.size));
}

db.ProjectsUsers.find({}, { projectId: 1, userSystemId: 1 }).forEach((m) => {
  const p = projects.get(m.projectId);
  if (!p) {
    leftBehind.ProjectsUsers++;
    return;
  }
  //"unknown" is the anonymous creator of a public diagram, which the app adds as its member
  if (!m.userSystemId || m.userSystemId === "unknown" || p.members.includes(m.userSystemId)) return;
  p.members.push(m.userSystemId);
  user(m.userSystemId).projects.push(p);
});

db.UserVersionSettings.aggregate([{ $group: { _id: "$projectId", count: { $sum: 1 } } }]).forEach((g) => {
  if (!projects.has(g._id)) leftBehind.UserVersionSettings += g.count;
});

//diagram edits, by author and by project
for (const name of ["DiagramLogs", "DiagramNotifications"]) {
  db.getCollection(name)
    .aggregate([{ $group: { _id: { user: "$authorId", project: "$projectId" }, time: { $max: "$createdAt" }, first: { $min: "$createdAt" } } }])
    .forEach((g) => {
      seen(userSeen, g._id.user, g.time, "diagram edit");
      seen(projectSeen, g._id.project, g.time, "diagram edit");
      reaches("diagram edit", g.first);
    });
}

//queries run: the log holds the server's local date as text, e.g. 12/31/2026 (or 31.12.2026.)
let unreadDates = 0;
function logDate(text) {
  const dotted = /^(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})/.exec(text ?? "");
  const time = dotted ? new Date(+dotted[3], dotted[2] - 1, +dotted[1]) : new Date(text);
  return Number.isNaN(time.getTime()) || time > now ? null : time;
}
db.VQ_Exec_SPARQL_Logs.aggregate([{ $group: { _id: { user: "$user", project: "$projectId", date: "$date" }, count: { $sum: 1 } } }]).forEach((g) => {
  const time = logDate(g._id.date);
  if (!time) {
    unreadDates += g.count;
    return;
  }
  seen(userSeen, g._id.user, time, "query run");
  seen(projectSeen, g._id.project, time, "query run");
  reaches("query run", time);
});

//last activity of each user and project, and who counts as inactive
for (const u of users.values()) {
  const s = userSeen.get(u.id);
  u.last = s?.time;
  u.from = s?.from ?? "";
  u.inactive = !(u.last >= cutoff);
}
for (const p of projects.values()) {
  const own = projectSeen.get(p.id);
  p.own = own?.time;
  p.last = own?.time;
  p.from = own?.from ?? "";
  for (const id of p.members) {
    const u = users.get(id);
    if (u?.last && !(u.last <= p.last)) {
      p.last = u.last;
      p.from = `member: ${u.from}`;
    }
  }
  p.inactive = !(p.last >= cutoff);
}
for (const u of users.values()) u.onlyInactive = u.projects.every((p) => p.inactive);

//LIST=users / LIST=projects: tab-separated lines for a spreadsheet, oldest activity first
const byLast = (a, b) => (a.last ?? 0) - (b.last ?? 0);
if (list === "users") {
  print(["user id", "e-mail", "name", "surname", "account created", "last activity", "from", "system admin", "projects", "projects with only inactive members", "their diagrams", "their data MB"].join("\t"));
  for (const u of [...users.values()].filter((u) => (u.account || u.profile) && u.inactive).sort(byLast)) {
    const own = u.projects.filter((p) => p.inactive);
    const sum = (what) => own.reduce((total, p) => total + p[what], 0);
    print([u.id, u.email, u.name, u.surname, day(u.created), day(u.last), u.from, u.admin ? "yes" : "", u.projects.length, own.length, sum("Diagrams"), mb(sum("size"))].map(cell).join("\t"));
  }
  quit(0);
}
if (list === "projects") {
  print(["project id", "name", "public", "created", "created by", "members", "member e-mails", "last activity", "from", "own last activity", "versions", "diagrams", "elements", "compartments", "data MB"].join("\t"));
  for (const p of [...projects.values()].filter((p) => p.inactive).sort(byLast)) {
    const by = p.createdBy === "unknown" ? "unknown" : (users.get(p.createdBy)?.email ?? p.createdBy ?? "");
    const emails = p.members.map((id) => users.get(id)?.email || id).join(" ");
    print([p.id, p.name, p.isPublic ? "yes" : "", day(p.created), by, p.members.length, emails, day(p.last), p.from, day(p.own), p.Versions, p.Diagrams, p.Elements, p.Compartments, mb(p.size)].map(cell).join("\t"));
  }
  quit(0);
}

//the report
const BUCKETS = [
  [3, "less than 3 months"],
  [6, "3 to 6 months"],
  [12, "6 to 12 months"],
  [24, "1 to 2 years"],
  [36, "2 to 3 years"],
  [Infinity, "over 3 years"],
];
const bucket = (time) => (time ? BUCKETS.findIndex(([limit]) => now - time < limit * MONTH) : BUCKETS.length);
const LABELS = [...BUCKETS.map(([, label]) => label), "no sign at all"];

function table(title, header, rows) {
  print(`\n${title}`);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (r) => `  ${String(r[0]).padEnd(widths[0])}  ${r.slice(1).map((c, i) => String(c).padStart(widths[i + 1])).join("  ")}`;
  print(line(header));
  for (const r of rows) print(line(r));
}

function userRows(list) {
  const rows = LABELS.map((label) => [label, 0, 0, 0, 0]);
  for (const u of list) {
    const r = rows[bucket(u.last)];
    r[1]++;
    if (u.projects.length === 0) r[2]++;
    if (u.projects.length && u.onlyInactive) r[3]++;
    if (u.admin) r[4]++;
  }
  return rows.filter((r) => r[1]);
}

function projectRows(list) {
  const rows = LABELS.map((label) => [label, 0, 0, 0, 0, 0, 0]);
  for (const p of list) {
    const r = rows[bucket(p.last)];
    r[1]++;
    r[2] += p.members.length;
    r[3] += p.Diagrams;
    r[4] += p.Elements;
    r[5] += p.Compartments;
    r[6] += p.size;
  }
  return rows.filter((r) => r[1]).map((r) => [r[0], num(r[1]), num(r[2]), num(r[3]), num(r[4]), num(r[5]), mb(r[6])]);
}

print(`database ${db.getName()}, ${day(now)}: inactive means no sign of activity for ${months} months (since ${day(cutoff)})`);
print("\nSigns of activity, and how far back they reach");
print("  account created, profile changed; project, version, diagram created   all time");
print(`  login           ${reach.login ? `since ${day(reach.login)}` : "none"} (login tokens expire after 90 days; logging out removes one)`);
print(`  diagram edit    ${reach["diagram edit"] ? `since ${day(reach["diagram edit"])}` : "none"} (the edit logs expire after six months)`);
print(`  query run       ${reach["query run"] ? `since ${day(reach["query run"])}` : "none"}${unreadDates ? ` (skipped ${count(unreadDates, "log entry", "log entries")} with an unreadable date)` : ""}`);
print("  Looking at diagrams leaves no trace, so a user can have been active later than shown.");

const allUsers = [...users.values()].filter((u) => u.account);
table("Users by last activity", ["", "users", "no projects", "only inactive projects", "system admins"], userRows(allUsers));

const memberProjects = [...projects.values()].filter((p) => !p.isPublic && p.members.length);
const publicProjects = [...projects.values()].filter((p) => p.isPublic);
const noMembers = [...projects.values()].filter((p) => !p.isPublic && !p.members.length);
const projectHeader = ["", "projects", "members", "diagrams", "elements", "compartments", "data MB"];
table("Projects by last activity (of the project and of its members anywhere)", projectHeader, projectRows(memberProjects));
if (publicProjects.length) table("Public diagrams' projects (anonymous, no members) by last activity", projectHeader, projectRows(publicProjects));
if (noMembers.length) table("Other projects without members, by last activity", projectHeader, projectRows(noMembers));

//what a cleanup at this limit would cover
const inactiveUsers = allUsers.filter((u) => u.inactive && !u.admin);
const sum = (list, what) => list.reduce((total, p) => total + p[what], 0);
const describe = (list) =>
  `${count(list.length, "project")}, ${count(sum(list, "Diagrams"), "diagram")}, ${count(sum(list, "Elements"), "element")}, ` +
  `${count(sum(list, "Compartments"), "compartment")}, ${mb(sum(list, "size"))} MB`;
const kept = memberProjects.filter((p) => !p.inactive && !(p.own >= cutoff));

print(`\nInactive for ${months} months or more (system admins are never counted)`);
print(`  users: ${num(inactiveUsers.length)} of ${num(allUsers.length)}; ${num(inactiveUsers.filter((u) => u.onlyInactive).length)} of them are members of no active project`);
print(`  projects whose members are all inactive: ${describe(memberProjects.filter((p) => p.inactive))}`);
print(`  public diagrams' projects: ${describe(publicProjects.filter((p) => p.inactive))}`);
if (noMembers.length) print(`  other projects without members: ${describe(noMembers.filter((p) => p.inactive))}`);
print(`  kept although untouched for ${months} months, because a member is active: ${describe(kept)}`);

const orphanAccounts = [...users.values()].filter((u) => u.account && !u.profile).length;
const orphanProfiles = [...users.values()].filter((u) => u.profile && !u.account).length;
print("\nLeft behind by earlier deletions");
print(
  `  data of projects that no longer exist: ${count(leftBehind.Versions, "version")}, ${count(leftBehind.Diagrams, "diagram")}, ` +
    `${count(leftBehind.Elements, "element")}, ${count(leftBehind.Compartments, "compartment")}, ${mb(leftBehind.size)} MB; ` +
    `${count(leftBehind.ProjectsUsers, "membership")}, ${count(leftBehind.UserVersionSettings, "user setting")}`,
);
print(`  accounts without a profile (Users): ${num(orphanAccounts)}; profiles without an account: ${num(orphanProfiles)}`);
