// import { Roles } from 'meteor/alanning:roles'
import { Roles } from "meteor/roles";

import {
  is_project_admin,
  is_project_version_admin,
  build_project_version_admin_role,
  build_project_admin_role,
  build_project_version_reader_role,
} from "../../../../libs/platform/user_rights.js";
import {
  Versions,
  ProjectsUsers,
  Projects,
  Diagrams,
  Elements,
  Compartments,
  UserVersionSettings,
  Notifications,
} from "../../../../db/platform/collections.js";
import { send_email } from "../../../../libs/platform/lib.js";
import { remove_version_data } from "../../remove_data.js";
import { Users } from "../../../../db/platform/collections.js";

Versions.before.insert(async function (user_id, doc) {
  if (!doc) return false;

  //if this is not the first version, then perform some checking
  var version = await Versions.findOneAsync({ projectId: doc.projectId });
  if (version) {
    //prevents from adding multiple versions with the status New
    var new_version = await Versions.findOneAsync({
      projectId: doc.projectId,
      status: "New",
    });
    if (new_version) return false;
  }
});
Versions.hookOptions.before.insert = { fetchPrevious: false };

Versions.after.insert(async function (user_id, doc) {
  if (!doc) return false;

  var project_id = doc.projectId;
  var new_version_id = doc._id;

  //the creator's current version is updated to the new one
  await ProjectsUsers.updateAsync(
    { userSystemId: user_id, projectId: project_id },
    { $set: { versionId: new_version_id } },
  );

  //the last published project version
  var last_version = await Versions.findOneAsync(
    { projectId: project_id, status: "Published" },
    { sort: { publishedAt: -1 } },
  );

  //if the inserted version is the first version, then nothing to do
  if (!last_version) return;

  //adding admin role in the new version to the project admins
  await add_admin_role(project_id, new_version_id);

  var last_version_id = last_version._id;

  //copies of diagram things
  var diagrams = Diagrams.find({
    projectId: project_id,
    versionId: last_version_id,
  });
  var users_settings = UserVersionSettings.find({
    projectId: project_id,
    versionId: last_version_id,
  });
  var elements = Elements.find({
    projectId: project_id,
    versionId: last_version_id,
  });
  var compartments = Compartments.find({
    projectId: project_id,
    versionId: last_version_id,
  });

  //diagram things
  var diagram_list = {};
  for (const diagram of await diagrams.fetchAsync()) {
    diagram.versionId = new_version_id;

    var old_id = diagram._id;
    delete diagram._id;

    if (!diagram.seenCount) diagram.seenCount = 0;

    var new_id = await Diagrams.insertAsync(diagram, {
      removeEmptyStrings: false,
    });
    diagram_list[old_id] = new_id;
  }

  for (const user_settings of await users_settings.fetchAsync()) {
    user_settings.versionId = new_version_id;
    user_settings.diagramId = diagram_list[user_settings.diagramId];

    var old_user_diagram_id = user_settings._id;
    delete user_settings._id;

    if (!user_settings.diagramsSortBy)
      user_settings.diagramsSortBy = "alphabetTopDown";

    if (!user_settings.diagramsSelectedGroup)
      user_settings.diagramsSelectedGroup = "none";

    if (!user_settings.documentsSortBy)
      user_settings.documentsSortBy = "alphabetTopDown";

    if (!user_settings.documentsSelectedGroup)
      user_settings.documentsSelectedGroup = "none";

    //one settings doc per user: the creator already has one in the new version (the membership
    //hook made it when they were moved there), which the copy replaces
    for (const key of Object.keys(user_settings)) {
      if (user_settings[key] === undefined) delete user_settings[key];
    }
    await UserVersionSettings.upsertAsync(
      {
        projectId: project_id,
        versionId: new_version_id,
        userSystemId: user_settings.userSystemId,
      },
      { $set: user_settings },
    );
  }

  var element_list = {};
  for (const element of await elements.fetchAsync()) {
    element.versionId = new_version_id;
    element.diagramId = diagram_list[element.diagramId];

    var old_elem_id = element._id;
    delete element._id;

    if (element.startElement)
      element.startElement = element_list[element.startElement];

    if (element.endElement)
      element.endElement = element_list[element.endElement];

    var new_elem_id = await Elements.insertAsync(element);
    element_list[old_elem_id] = new_elem_id;
  }

  for (const compartment of await compartments.fetchAsync()) {
    compartment.versionId = new_version_id;

    compartment.diagramId = diagram_list[compartment.diagramId];

    //if (compartment.elementId)
    compartment.elementId = element_list[compartment.elementId];

    delete compartment._id;
    await Compartments.insertAsync(compartment, { removeEmptyStrings: false });
  }

  var notification = {
    projectId: project_id,
    isAdminsOnly: true,
    notificationType: "NewVersion",
    userId: user_id,
    versionId: new_version_id,
  };

  await send_notifications(user_id, notification);
});
Versions.hookOptions.after.insert = { fetchPrevious: false };

// Versions.after.update(function (user_id, doc) {

// 	var version_id = doc._id;
// 	var project_id = doc.projectId;

// 	//sending the notification to the project members that a new version is published
// 	var notification = {projectId: project_id,
// 						isAdminsOnly: false,
// 						notificationType: "PublishVersion",
// 						userId: user_id,
// 						versionId: version_id,
// 					};
// 	// send_notifications(user_id, notification);

// 	//removing users from the admin role in this version
// 	// remove_from_admin_role(project_id, version_id);

// 	//assigning readers role to the project members
// 	// add_read_role(project_id, version_id);
// });
// Versions.hookOptions.after.update = {fetchPrevious: false};

//A version's diagrams, settings and roles go first, in bulk (see remove_data.js): if that fails,
//the version is still there and can be deleted again
Versions.before.remove(async function (user_id, doc) {
  if (!doc) return false;
  if (doc.projectId) await remove_version_data(doc.projectId, doc._id);
});
Versions.hookOptions.before.remove = { fetchPrevious: false };

//After the version is gone, its members move to the last published version. This must come after
//the removal: a published version that is being removed (with its tool version) is no candidate.
Versions.after.remove(async function (user_id, doc) {
  var new_version_id = doc._id;
  var project_id = doc.projectId;

  //values for the notifictions
  var notification = {
    projectId: project_id,
    isAdminsOnly: true,
    notificationType: "DeleteVersion",
    userId: user_id,
    versionId: new_version_id,
  };

  //selects the last published version to assign it to the users who had the removed version
  var last_version = await Versions.findOneAsync(
    { projectId: project_id, status: "Published" },
    { sort: { publishedAt: -1 } },
  );
  var last_version_id;
  if (last_version) last_version_id = last_version._id;

  //a transaction needed
  if (last_version_id) {
    //all the members (without multi, only the first one moved)
    await ProjectsUsers.updateAsync(
      { projectId: project_id, versionId: new_version_id },
      { $set: { versionId: last_version_id } },
      { multi: true },
    );
    //the membership hook moves the members' active version too; this catches anyone else who
    //still has the removed version as their active version
    await Users.updateAsync(
      { activeProject: project_id, activeVersion: new_version_id },
      { $set: { activeVersion: last_version_id } },
      { multi: true },
    );
  }

  await send_notifications(user_id, notification);
});
Versions.hookOptions.after.remove = { fetchPrevious: false };

Meteor.methods({
  insertVersion: async function (list) {
    var user_id = Meteor.userId();
    if (await is_project_admin(user_id, list)) {
      list.createdAt = new Date();
      list.createdBy = user_id;
      list.status = "New";

      await Versions.insertAsync(list);
    }
  },

  publishVersion: async function (list) {
    var user_id = Meteor.userId();
    if (await is_project_version_admin(user_id, list)) {
      await Versions.updateAsync(
        { _id: list.versionId, projectId: list.projectId, status: "New" },
        {
          $set: {
            publishedAt: new Date(),
            publishedBy: user_id,
            comment: list.comment,
            status: "Published",
          },
        },
      );
    }
  },

  removeVersion: async function (list) {
    var user_id = Meteor.userId();
    if (await is_project_version_admin(user_id, list)) {
      if (!list.versionId) return;

      await Versions.removeAsync({
        _id: list.versionId,
        projectId: list.projectId,
        status: "New",
      });
    }
  },
});

async function add_admin_role(proj_id, version_id) {
  //building role name
  var admin_role = build_project_version_admin_role(proj_id, version_id);

  //selecting project admins
  var project_admin_role = build_project_admin_role(proj_id);
  var admins = await (
    await Roles.getUsersInRoleAsync(project_admin_role)
  ).fetchAsync();

  //adding admin and read roles in the new version to the admins
  await Roles.createRoleAsync(admin_role, { unlessExists: true });
  await Roles.addUsersToRolesAsync(admins, admin_role);
}

async function add_read_role(proj_id, version_id) {
  var users_by_roles = {};

  //selecting project users and classifying them by their roles
  await ProjectsUsers.find({ projectId: proj_id }).forEachAsync(
    function (proj_user) {
      var role = proj_user.role;
      var user_id = proj_user.userSystemId;
      if (users_by_roles[role]) users_by_roles[role].push(user_id);
      else users_by_roles[role] = [user_id];
    },
  );

  //building role name and assigning the specified role for the users
  for (var role in users_by_roles) {
    var users = users_by_roles[role];
    var reader_role = build_project_version_reader_role(
      proj_id,
      version_id,
      role,
    );

    await Roles.addUsersToRolesAsync(users, reader_role);
  }
}

async function remove_from_admin_role(proj_id, version_id, is_remove_role) {
  //selecting admins
  var admin_role = build_project_version_admin_role(proj_id, version_id);
  var users = await (await Roles.getUsersInRoleAsync(admin_role)).fetchAsync();

  //removing users from the roles
  await Roles.removeUsersFromRolesAsync(users, admin_role);

  //if the version is remove, then all the roles are deleted
  if (is_remove_role) await Roles.deleteRoleAsync(admin_role);
}

async function send_notifications(user_id, list) {
  var proj_id = list.projectId;
  var query = { projectId: proj_id, status: "Member" };

  if (list.isAdminsOnly) query.role = "Admin";

  var date = new Date();

  var proj_name = "";
  var project = await Projects.findOneAsync({ _id: proj_id });
  if (project) proj_name = project.name;

  await ProjectsUsers.find(query).forEachAsync(async function (project_user) {
    var receiver_id = project_user.userSystemId;
    if (receiver_id !== user_id) {
      var notification = {
        projectId: proj_id,
        createdBy: list.userId,
        status: "new",
        receiver: receiver_id,
        type: list.notificationType,
        createdAt: date,
        data: { versionId: list.versionId },
      };

      await Notifications.insertAsync(notification);
      //await sending_notification_email( list.notificationType, receiver_id, proj_name, );
    }
  });
}

async function sending_notification_email(
  notification_type,
  user_id,
  proj_name,
) {
  var receiver_user = await Users.findOneAsync({ systemId: user_id });
  if (receiver_user) {
    var subject = "";
    var text = "";
    if (notification_type === "NewVersion") {
      subject = "New version";
      text = "A new version in project " + proj_name + " was created.";
    } else if (notification_type === "PublishVersion") {
      subject = "Published version";
      text = "The latest version in project " + proj_name + " was published.";
    } else if (notification_type === "DeleteVersion") {
      subject = "Deleted version";
      text = "The latest version in project " + proj_name + " was deleted.";
    }

    var email = {
      email: receiver_user.email,
      subject: subject,
      text: text,
      //html: '<body></body>'
    };

    send_email(email);
  }
}
