import { Meteor } from "meteor/meteor";
import { Roles } from "meteor/roles";

import {
  Diagrams,
  Elements,
  Compartments,
  ElementsSections,
  DiagramFiles,
  Versions,
  ProjectsUsers,
  ProjectsGroups,
  UserVersionSettings,
  Notifications,
  Users,
} from "../../db/platform/collections.js";
import { get_unknown_public_user_name } from "./_helpers.js";

//Deleting a project, a version or a project's diagram removes what belongs to it in a few bulk
//deletes, called from their before.remove hooks. Going through the hooks instead deleted each
//version's diagrams, each diagram's elements and each element's compartments and lines one document
//at a time, a few queries per element, so a large project took long and an error or a restart
//midway left the rest behind. `.direct` skips those per-document hooks; Meteor's observers still
//see the deletes. The contents go before the project, version or diagram itself, so if this fails
//it is still there and can be deleted again (MongoDB without a replica set has no transactions).
//The element hooks' changes to element and diagram types concern only the configurator's diagrams,
//which belong to no project and still go through the hooks.

const escape_regex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function ids(collection, selector) {
  const docs = await collection.find(selector, { fields: { _id: 1 } }).fetchAsync();
  return docs.map((doc) => doc._id);
}

//the elements, compartments and element mappings of these diagrams; with `scope` (a project, or a
//project version, that goes as a whole) also those that lost their diagram
async function remove_diagrams_contents(diagram_ids, scope) {
  const in_diagrams = { diagramId: { $in: diagram_ids } };
  const selector = scope ? { $or: [scope, in_diagrams] } : in_diagrams;

  await Compartments.direct.removeAsync(selector);
  await Elements.direct.removeAsync(in_diagrams);
  await ElementsSections.direct.removeAsync(selector);
  await DiagramFiles.direct.removeAsync(selector);
}

//roles whose names match the pattern, with their assignments
async function remove_roles(pattern) {
  const roles = await Meteor.roles
    .find({ _id: { $regex: pattern } }, { fields: { _id: 1 } })
    .fetchAsync();
  for (const role of roles) await Roles.deleteRoleAsync(role._id);
}

async function remove_project_data(proj_id, user_id) {
  const scope = { projectId: proj_id };
  const members = await ProjectsUsers.find(scope, {
    fields: { userSystemId: 1 },
  }).fetchAsync();

  await remove_diagrams_contents(await ids(Diagrams, scope), scope);
  await Diagrams.direct.removeAsync(scope);
  await UserVersionSettings.direct.removeAsync(scope);
  await ProjectsGroups.direct.removeAsync(scope);
  await Versions.direct.removeAsync(scope);
  await ProjectsUsers.direct.removeAsync(scope);

  //p_<project>, p_admin_<project> and p_<role>_<project>_<version>
  await remove_roles(`^p_([A-Za-z]+_)?${escape_regex(proj_id)}(_|$)`);

  //what the membership hook did for each member
  await Notifications.removeAsync({ projectId: proj_id, status: { $ne: "rejected" } });
  await Users.updateAsync(
    { activeProject: proj_id },
    { $set: { activeProject: "no-project" } },
    { multi: true },
  );
  for (const member of members) {
    const receiver = member.userSystemId;
    if (receiver === user_id || receiver === get_unknown_public_user_name()) continue;
    await Notifications.insertAsync({
      createdBy: user_id,
      receiver,
      createdAt: new Date(),
      type: "Removed",
      status: "new",
      projectId: proj_id,
      data: {},
    });
  }
}

//the version's diagrams with their contents, the users' settings and the version's roles (the
//version hook used to delete only the admin role); the notifications and moving the members to
//another version stay in the version's after.remove hook
async function remove_version_data(proj_id, version_id) {
  const scope = { projectId: proj_id, versionId: version_id };

  await remove_diagrams_contents(await ids(Diagrams, scope), scope);
  await Diagrams.direct.removeAsync(scope);
  await UserVersionSettings.direct.removeAsync(scope);

  //p_admin_<project>_<version>, p_reader_<project>_<version>, ...
  await remove_roles(`^p_[A-Za-z]+_${escape_regex(proj_id)}_${escape_regex(version_id)}$`);
}

//a project diagram's elements, with their compartments, lines and mappings, and the diagram's own
//compartments (the diagram hook used to leave those)
async function remove_diagram_contents(diagram_id) {
  await remove_diagrams_contents([diagram_id]);
}

export { remove_project_data, remove_version_data, remove_diagram_contents };
