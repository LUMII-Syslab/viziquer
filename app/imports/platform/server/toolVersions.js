import { Random } from "meteor/random";
import {
  UserTools,
  Tools,
  ToolVersions,
  Versions,
  DialogTabs,
  PaletteButtons,
  DiagramTypes,
  ElementTypes,
  CompartmentTypes,
  Diagrams,
  Elements,
  Compartments,
} from "../../db/platform/collections";

ToolVersions.after.insert(async function (user_id, doc) {
  if (!doc) {
    return false;
  }

  var tool_id = doc.toolId;
  var _id = this._id;

  //the creator's current version is updated to the new one
  var user_tool = await UserTools.findOneAsync({
    userSystemId: user_id,
    toolId: doc.toolId,
  });
  if (user_tool) {
    await UserTools.updateAsync(
      { userSystemId: user_id, toolId: doc.toolId },
      { $set: { versionId: _id } },
    );
  } else {
    if (!user_id) {
      var configurator = await Tools.findOneAsync({ _id: doc.toolId });
      if (configurator) {
        user_id = configurator.createdBy;
      }
    }

    await UserTools.insertAsync({
      userSystemId: user_id,
      toolId: doc.toolId,
      versionId: _id,
    });
  }

  //the last published project version
  var last_version = await ToolVersions.findOneAsync(
    { toolId: tool_id, status: "Published" },
    { sort: { publishedAt: -1 } },
  );
  if (!last_version) return;

  var last_version_id = last_version._id;

  //copies of diagram things
  var copies = [];
  for (const collection of [
    Diagrams,
    Elements,
    Compartments,
    DiagramTypes,
    ElementTypes,
    DialogTabs,
    CompartmentTypes,
    PaletteButtons,
  ]) {
    const docs = collection.find({ toolId: tool_id, versionId: last_version_id });
    copies.push([collection, await docs.fetchAsync()]);
  }

  //the copies refer to each other, so all new ids are needed before inserting
  var new_ids = {};
  for (const [, docs] of copies) {
    for (const copy of docs) new_ids[copy._id] = Random.id();
  }

  for (const [collection, docs] of copies) {
    for (const copy of docs) {
      for (const [key, value] of Object.entries(copy)) {
        copy[key] = Array.isArray(value)
          ? value.map((item) => new_ids[item] ?? item)
          : (new_ids[value] ?? value);
      }
      copy.versionId = _id;
      await collection.insertAsync(copy);
    }
  }
});

ToolVersions.after.remove(async function (user_id, doc) {
  var tool_id = doc.toolId;
  var version_id = doc._id;

  //removeNewToolVersion
  await Versions.removeAsync({ toolId: tool_id, toolVersionId: version_id });
  await DiagramTypes.removeAsync({ toolId: tool_id, versionId: version_id });

  var last_tool_version = await ToolVersions.findOneAsync(
    { toolId: tool_id },
    { sort: { createdAt: -1 } },
  );
  if (!last_tool_version) return false;

  var last_tool_version_id = last_tool_version._id;

  //the creator's current version is updated to the new one
  var user_tool = await UserTools.findOneAsync({
    userSystemId: user_id,
    toolId: tool_id,
    versionId: version_id,
  });
  if (user_tool)
    await UserTools.updateAsync(
      { _id: user_tool._id },
      { $set: { versionId: last_tool_version_id } },
    );
  //else
  //	UserTools.insert({userSystemId: user_id, toolId: tool_id, versionId: last_tool_version_id});
});
