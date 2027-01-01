// Creates the MongoDB indexes for ViziQuer's frequent queries. The app itself creates none for its
// own collections (the accounts and roles packages create theirs at startup). On a database without
// a replica set, Meteor polls every published query again every 10 seconds, so these queries run
// all the time.
//
// It also makes two logs expire (TTL indexes): MongoDB deletes entries of DiagramLogs and
// DiagramNotifications six months after their createdAt. The app writes an entry for each edit; it
// reads only DiagramLogs, for a diagram's action history. When the expiry is first set, MongoDB
// deletes all older entries within the next minutes (the script reports how many first): back these
// collections up first if they should be kept.
//
// Safe to run again, and on a database with indexes made by hand. A wanted index is left out when
// an existing index (under any name) has the same fields, has them in another order, or starts with
// them. Nothing is ever dropped: indexes made redundant by a new one are only named in the report.
//
// Run it with mongosh, giving a connection string that names the database:
//   mongosh "mongodb://HOST:PORT/DATABASE" scripts/create-indexes.js
//   mongosh "$MONGO_URL" scripts/create-indexes.js
// Meteor's own database in development (the app's port + 1, database "meteor"):
//   mongosh "mongodb://127.0.0.1:3001/meteor" scripts/create-indexes.js     (meteor, app on 3000)
//   mongosh "mongodb://127.0.0.1:3334/meteor" scripts/create-indexes.js     (npm run dev, app on 3333)
// Inside a MongoDB container, e.g. the one of docker-compose.yml (the script is read from stdin):
//   docker compose exec -T mongo mongosh --quiet meteor /dev/stdin < scripts/create-indexes.js
//
// DRY_RUN=1 only reports what would be created (with docker compose exec: -e DRY_RUN=1).
// The script stops if the database has no Projects collection (probably the wrong database);
// FORCE=1 runs it anyway, e.g. on a new database.
//
// Building an index on a large collection takes a while and some disk I/O, but the collection stays
// usable meanwhile. scripts/list-indexes.js lists the indexes afterwards, with how often each is used.

const SIX_MONTHS = 183 * 24 * 60 * 60; //in seconds

//[collection, keys, the queries it serves, index options]
const INDEXES = [
  //user content: the largest collections
  ["Elements", { diagramId: 1 }, "the diagram editor's elements"],
  ["Elements", { startElement: 1 }, "deleting an element deletes its lines (with endElement)"],
  ["Elements", { endElement: 1 }, "deleting an element deletes its lines (with startElement)"],
  ["Compartments", { elementId: 1 }, "deleting an element deletes its compartments"],
  ["Compartments", { diagramId: 1 }, "the diagram editor's compartments, deleting a diagram"],
  ["Compartments", { projectId: 1, versionId: 1 }, "searching diagrams by text, copying a version"],
  ["Diagrams", { projectId: 1, versionId: 1 }, "the diagram list of a project version"],

  //projects and users
  ["ProjectsUsers", { projectId: 1, userSystemId: 1 }, "a user's membership in a project (rights checks)"],
  ["ProjectsUsers", { userSystemId: 1, status: 1 }, "the navbar's project list"],
  ["Users", { systemId: 1 }, "a user's profile"],
  ["Notifications", { receiver: 1, createdAt: -1 }, "a user's notifications, newest first"],
  ["Versions", { projectId: 1 }, "the versions of a project"],
  ["UserVersionSettings", { projectId: 1, versionId: 1, userSystemId: 1 }, "a user's settings in a version"],
  ["ProjectsGroups", { projectId: 1 }, "the groups of a project"],

  //tool configuration that the diagram editor publishes
  ["DiagramTypes", { toolId: 1, versionId: 1 }, "the diagram types of a tool version"],
  ["ElementTypes", { diagramTypeId: 1 }, "the element types of a diagram type"],
  ["CompartmentTypes", { diagramTypeId: 1 }, "the compartment types of a diagram type"],
  ["CompartmentTypes", { elementTypeId: 1 }, "the compartment types of an element type"],
  ["DialogTabs", { diagramTypeId: 1 }, "the dialog tabs of a diagram type"],
  ["PaletteButtons", { diagramTypeId: 1 }, "the palette of a diagram type"],

  //logs that the app writes on each edit: entries expire six months after createdAt
  ["DiagramLogs", { diagramId: 1, createdAt: -1 }, "a diagram's action history, newest first"],
  ["DiagramLogs", { createdAt: 1 }, "deletes entries older than six months", { expireAfterSeconds: SIX_MONTHS }],
  ["DiagramNotifications", { createdAt: 1 }, "deletes entries older than six months", { expireAfterSeconds: SIX_MONTHS }],
];

const dryRun = Boolean(process.env.DRY_RUN);
const force = Boolean(process.env.FORCE);

const show = (keys) => JSON.stringify(keys).replace(/"/g, "");
const fields = (keys) => Object.keys(keys);
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
const startsWith = (long, short) => short.length < long.length && short.every((x, i) => x === long[i]);

//How an existing index relates to a wanted one. Only the fields count, not the directions: these
//queries look up exact values and sort by at most one more field, and MongoDB reads an index both ways.
function relation(existing, wanted) {
  const e = fields(existing);
  const w = fields(wanted);
  if (sameList(e, w)) return "same";
  if (startsWith(e, w)) return "covers";
  //exact-value lookups on all fields can use any order; a sort (createdAt) needs its field last
  if (sameSet(e, w) && !w.includes("createdAt")) return "reordered";
  if (startsWith(w, e)) return "redundant"; //the wanted index makes the existing one unneeded
  return null;
}

const collections = db.getCollectionNames();
print(`database ${db.getName()}${dryRun ? " (dry run: nothing is changed)" : ""}`);
if (!collections.includes("Projects") && !force) {
  print("This database has no Projects collection, so it is probably not a ViziQuer database.");
  print("Check the database name in the connection string, or set FORCE=1 to run anyway.");
  quit(1);
}

//expiring entries: how many of a collection's entries are older than the expiry
const days = (seconds) => `${Math.round(seconds / 86400)} days`;
function expiryReport(name, seconds) {
  if (!collections.includes(name)) return "";
  const coll = db.getCollection(name);
  const old = coll.countDocuments({ createdAt: { $lt: new Date(Date.now() - seconds * 1000) } });
  return `; ${old} of ${coll.estimatedDocumentCount()} entries are older than ${days(seconds)}`;
}

let created = 0;
let changed = 0;
let present = 0;
let failed = 0;
const notes = [];
const known = new Set(); //existing indexes this script relates to its own list

for (const [name, keys, purpose, options = {}] of INDEXES) {
  const existing = collections.includes(name) ? db.getCollection(name).getIndexes() : [];
  const label = `${name} ${show(keys)}`.padEnd(62);
  const ttl = options.expireAfterSeconds;

  let match = null;
  for (const index of existing) {
    const r = relation(index.key, keys);
    if (ttl !== undefined) {
      //an expiring index must be on this one field alone
      if (r === "same" && !match) match = { index, r };
    } else if (r === "redundant") {
      known.add(`${name}/${index.name}`);
      notes.push(`${name} ${show(index.key)} (${index.name}) is not needed once ${show(keys)} exists: it can be dropped`);
    } else if (r && !match) {
      match = { index, r };
    }
  }

  //the field has an index, but without this expiry: change the expiry of that index
  if (match && ttl !== undefined && match.index.expireAfterSeconds !== ttl) {
    known.add(`${name}/${match.index.name}`);
    const from = match.index.expireAfterSeconds === undefined ? "no expiry" : days(match.index.expireAfterSeconds);
    const what = `${match.index.name} from ${from} to ${days(ttl)}${expiryReport(name, ttl)}`;
    if (dryRun) {
      print(`${label} would change ${what}`);
      changed++;
      continue;
    }
    try {
      db.runCommand({ collMod: name, index: { keyPattern: match.index.key, expireAfterSeconds: ttl } });
      print(`${label} changed ${what}`);
      changed++;
    } catch (e) {
      print(`${label} FAILED to change ${match.index.name}: ${e.message}`);
      failed++;
    }
    continue;
  }

  if (match) {
    known.add(`${name}/${match.index.name}`);
    const how = { same: "already there", covers: "covered by", reordered: "same fields in another order:" }[match.r];
    print(`${label} ${how} ${match.r === "same" ? match.index.name : `${show(match.index.key)} (${match.index.name})`}`);
    present++;
    continue;
  }

  const expiry = ttl === undefined ? "" : expiryReport(name, ttl);
  if (dryRun) {
    print(`${label} would be created  (${purpose}${expiry})`);
    created++;
    continue;
  }
  try {
    const indexName = db.getCollection(name).createIndex(keys, options);
    print(`${label} created: ${indexName}${expiry}`);
    created++;
  } catch (e) {
    print(`${label} FAILED: ${e.message}`);
    failed++;
  }
}

if (notes.length) {
  print("\nnotes (nothing was dropped):");
  for (const note of notes) print(`  ${note}`);
}

//existing indexes of these collections that the list does not know about
const others = [];
for (const name of new Set(INDEXES.map(([n]) => n))) {
  if (!collections.includes(name)) continue;
  for (const index of db.getCollection(name).getIndexes()) {
    const related = INDEXES.some(([n, k, , o]) => n === name && (o?.expireAfterSeconds !== undefined ? relation(index.key, k) === "same" : relation(index.key, k)));
    if (index.name !== "_id_" && !known.has(`${name}/${index.name}`) && !related) {
      others.push(`${name} ${show(index.key)} (${index.name})`);
    }
  }
}
if (others.length) {
  print("\nother indexes on these collections (kept):");
  for (const other of others) print(`  ${other}`);
}

print(
  `\n${dryRun ? "would create" : "created"} ${created}` +
    (changed ? `, ${dryRun ? "would change" : "changed"} ${changed}` : "") +
    `, already there ${present}${failed ? `, FAILED ${failed}` : ""}`,
);
if (failed) quit(1);
