// Lists the collections of a ViziQuer database with their size and indexes, and how often each index
// has been used since the MongoDB server last started. It only reads; it changes nothing.
//
// Run it with mongosh, giving a connection string that names the database:
//   mongosh "mongodb://HOST:PORT/DATABASE" scripts/list-indexes.js
//   mongosh "$MONGO_URL" scripts/list-indexes.js
// Meteor's own database in development (the app's port + 1, database "meteor"):
//   mongosh "mongodb://127.0.0.1:3001/meteor" scripts/list-indexes.js     (meteor, app on 3000)
//   mongosh "mongodb://127.0.0.1:3334/meteor" scripts/list-indexes.js     (npm run dev, app on 3333)
// Inside a MongoDB container, e.g. the one of docker-compose.yml (the script is read from stdin):
//   docker compose exec -T mongo mongosh --quiet meteor /dev/stdin < scripts/list-indexes.js
//
// The output holds no documents: only collection names, counts, sizes and index definitions.

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1) + " MB";
const hello = db.hello();
print(
  `database ${db.getName()}, MongoDB ${db.version()}, ` +
    (hello.setName ? `replica set ${hello.setName}` : "standalone (no replica set)"),
);

const names = db
  .getCollectionInfos({ type: "collection" })
  .map((info) => info.name)
  .filter((name) => !name.startsWith("system."))
  .sort();

for (const name of names) {
  const coll = db.getCollection(name);

  let size = "";
  try {
    const stats = coll.aggregate([{ $collStats: { storageStats: {} } }]).toArray()[0].storageStats;
    size = `${stats.count} docs, data ${mb(stats.size)}, indexes ${mb(stats.totalIndexSize)}`;
  } catch (e) {
    size = `${coll.estimatedDocumentCount()} docs`;
  }
  print(`\n${name}: ${size}`);

  //uses since the server started ($indexStats needs the clusterMonitor role or similar)
  const uses = {};
  try {
    for (const s of coll.aggregate([{ $indexStats: {} }]).toArray()) {
      uses[s.name] = `${s.accesses.ops} uses since ${s.accesses.since.toISOString().slice(0, 10)}`;
    }
  } catch (e) {
    // no rights to read index statistics: list the indexes without them
  }

  for (const index of coll.getIndexes()) {
    const options = ["unique", "sparse", "expireAfterSeconds", "partialFilterExpression"]
      .filter((option) => index[option] !== undefined)
      .map((option) => `${option}: ${JSON.stringify(index[option])}`);
    print(
      `  ${JSON.stringify(index.key)}  name ${index.name}` +
        (options.length ? `  (${options.join(", ")})` : "") +
        (uses[index.name] ? `  ${uses[index.name]}` : ""),
    );
  }
}
