import {
  is_project_admin,
  build_project_role,
  build_project_admin_role,
  build_project_version_admin_role,
  build_project_version_reader_role,
} from "../../../../libs/platform/user_rights.js";
import {
  ProjectsUsers,
  Notifications,
  Versions,
  UserVersionSettings,
  Users,
  Projects,
} from "../../../../db/platform/collections.js";
import { get_unknown_public_user_name } from "../../_helpers.js";
import { send_email } from "../../../../libs/platform/lib.js";

import { Roles } from "meteor/roles";

ProjectsUsers.before.insert(async function (user_id, doc) {
  if (!doc) return false;

  //cheking if the user is already attached to the project
  var proj_user = await ProjectsUsers.findOneAsync({
    userSystemId: doc.userSystemId,
    projectId: doc.projectId,
  });
  if (proj_user) {
    console.log(
      "ProjectsUsers error: The user is already attached to the project",
    );
    return false;
  }
});
ProjectsUsers.hookOptions.before.insert = { fetchPrevious: false };

ProjectsUsers.after.insert(async function (user_id, doc) {
  if (!doc) return false;

  //not sending notifications to the user himself
  if (doc.userSystemId !== user_id) {
    //adding notification to the user that was invited
    await Notifications.insertAsync({
      createdBy: user_id,
      receiver: doc.userSystemId,
      createdAt: new Date(),
      type: "Invitation",
      status: "new",
      projectId: doc.projectId,
      data: {
        role: doc.role,
      },
    });

    //sending email
    var subject = "Invitation";
    var proj_name = await get_project_name(doc.projectId);
    var text = "You have a new invitation for the project " + proj_name + ".";

    // sending_notification_email(doc.userSystemId, doc.projectId, subject, text);
  }
});
ProjectsUsers.hookOptions.after.insert = { fetchPrevious: false };

// ProjectsUsers.before.update(function (user_id, doc, fieldName, modifier, options) {
// 	modifier.$set = modifier.$set || {};

// 	//only admins can change the role
// 	if (modifier.$set.role && !is_project_admin(user_id, doc)) {
// 		console.log("Update failed: Only admins can change the role");
// 		return false;
// 	}

// 	//user status can be changed from invited to member only
// 	else if (modifier.$set.status && modifier.$set.status !== "Member") {
// 		console.log("Update failed: User status can only be changed to Member");
// 		return false;
// 	}

// 	//if role is not changed, then stop the update (prevents sending the notification)
// 	else if (modifier.$set.role === doc.role) {
// 		if (!modifier.$set.status) {
// 			console.log("Update stoped: Changing role value to the same value");
// 			return false;
// 		}
// 	}
// 	else
// 		modifier.$set.modifiedAt = new Date();
// });

ProjectsUsers.after.update(
  async function (user_id, doc, fieldNames, modifier, options) {
    if (!doc || !modifier.$set) return false;

    var proj_id = doc.projectId;
    var version_id = doc.versionId;
    var target_user = doc.userSystemId;

    //only a role that really changes changes the rights and is notified (setting the same role
    //returned here and skipped a version change made with it)
    var prev_role = this.previous ? this.previous.role : undefined;
    var role_changed =
      Boolean(modifier.$set.role) && modifier.$set.role !== prev_role;

    if (role_changed) {
      var role = modifier.$set.role;

      var proj_versions = Versions.find({ projectId: proj_id });

      //removing old role rights
      if (prev_role) {
        var old_roles = [build_project_admin_role(proj_id)];

        //removing admins rights from any project version
        await proj_versions.forEachAsync(function (version) {
          old_roles.push(
            build_project_version_admin_role(proj_id, version._id),
          );
          old_roles.push(
            build_project_version_reader_role(
              proj_id,
              version._id,
              prev_role,
            ),
          );
        });

        await Roles.removeUsersFromRolesAsync(target_user, old_roles);
      }

      var roles = [];

      //if the role was modified to the admin, then adding admin rights
      if (role === "Admin") {
        roles = [build_project_admin_role(proj_id)];

        var last_new_version = await Versions.findOneAsync({
          projectId: proj_id,
          status: "New",
        });
        if (last_new_version)
          roles.push(
            build_project_version_admin_role(proj_id, last_new_version._id),
          );
      }

      //adding reading rights
      await proj_versions.forEachAsync(function (version) {
        roles.push(
          build_project_version_reader_role(proj_id, version._id, role),
        );
      });

      //roles of custom groups and newer versions may not exist yet
      for (const name of roles) {
        await Roles.createRoleAsync(name, { unlessExists: true });
      }
      await Roles.addUsersToRolesAsync(target_user, roles);
    }

    //the member gets settings in the version, and it becomes their active version if this is their
    //active project (both went to whoever made the change, e.g. the admin moving members)
    if (modifier.$set.versionId) {
      version_id = modifier.$set.versionId;
      var settings_id = await UserVersionSettings.findOneAsync({
        userSystemId: target_user,
        projectId: proj_id,
        versionId: version_id,
      });
      if (!settings_id) {
        settings_id = await UserVersionSettings.insertAsync({
          userSystemId: target_user,
          versionId: version_id,
          projectId: proj_id,
          view: "Default",
          consistencyCheck: false,
          collapsedDiagrams: [],
          diagramsSortBy: "alphabetTopDown",
          diagramsSelectedGroup: "none",
          documentsSortBy: "alphabetTopDown",
          documentsSelectedGroup: "none",
        });
      }

      await Users.updateAsync(
        { systemId: target_user, activeProject: proj_id },
        { $set: { activeVersion: version_id } },
      );
    }

    //only a role change is notified (a version change sent "role changed" too), and not to the
    //user who made it
    if (!role_changed || target_user === user_id) return false;

    role = doc.role;
    var date = new Date();

    var notification = await Notifications.findOneAsync({
      receiver: doc.userSystemId,
      projectId: doc.projectId,
      type: "Invitation",
    });

    //if there is an invitation that is confirmed or there is no notification, then creates one
    if (
      !notification ||
      (notification && notification.status === "confirmed")
    ) {
      await Notifications.insertAsync({
        createdBy: user_id,
        receiver: doc.userSystemId,
        createdAt: date,
        type: "ChangeRole",
        status: "new",
        projectId: doc.projectId,
        data: {
          role: role,
        },
      });

      //sending email
      var subject = "Role changed";
      var proj_name = await get_project_name(doc.projectId);
      var text =
        "Your role in project " +
        proj_name +
        " was changed to the " +
        role +
        ".";

      // sending_notification_email(doc.userSystemId, doc.projectId, subject, text);
    }

    //if there is an invitation that is new or seen, then updates it
    else if (
      notification.status === "seen" ||
      notification.status === "new"
    ) {
      await Notifications.updateAsync(
        {
          receiver: doc.userSystemId,
          projectId: doc.projectId,
          type: "Invitation",
        },
        { $set: { "data.role": role, sender: user_id, status: "new" } },
      );
    }
  },
);
//ProjectsUsers.hookOptions.after.update = {fetchPrevious: false};

ProjectsUsers.after.remove(async function (user_id, doc) {
  if (!doc) return false;

  user_id = user_id || get_unknown_public_user_name();

  var target_user = doc.userSystemId;
  var role = doc.role;

  //removing all the project related notifications
  await Notifications.removeAsync({
    receiver: target_user,
    projectId: doc.projectId,
    status: { $ne: "rejected" },
  });

  //remove any user rights from the project
  var proj_id = doc.projectId;
  var roles = [build_project_admin_role(proj_id), build_project_role(proj_id)];

  //removing admin and reader rights from any project version
  await Versions.find({ projectId: proj_id }).forEachAsync(function (version) {
    roles.push(build_project_version_admin_role(proj_id, version._id));
    roles.push(
      build_project_version_reader_role(proj_id, version._id, role),
    );
  });

  await Roles.removeUsersFromRolesAsync(target_user, roles);

  //removing user's project settings
  await UserVersionSettings.removeAsync({
    projectId: proj_id,
    userSystemId: target_user,
  });

  //removing the active project
  await Users.updateAsync(
    { systemId: target_user, activeProject: proj_id },
    { $set: { activeProject: "no-project" } },
  );

  if (target_user !== user_id) {
    //creates the new messages to inform that user is removed
    await Notifications.insertAsync({
      createdBy: user_id,
      receiver: target_user,
      createdAt: new Date(),
      type: "Removed",
      status: "new",
      projectId: doc.projectId,
      data: {},
    });

    var receiver_user = await Users.findOneAsync({
      systemId: doc.userSystemId,
    });
    if (receiver_user) {
      var proj_name = await get_project_name(proj_id);
      var email = {
        email: receiver_user.email,
        subject: "Deletion",
        text: "You have been removed from the project " + proj_name,
        //html: '<body></body>'
      };
    }

    //sending email
    var subject = "Deletion";
    proj_name = await get_project_name(doc.projectId);
    var text = "You have been removed from the project " + proj_name + ".";

    //await sending_notification_email( target_user, doc.projectId, subject, text,);
  }
});
ProjectsUsers.hookOptions.after.remove = { fetchPrevious: false };

Meteor.methods({
  insertProjectsUsers: async function (list) {
    var user_id = Meteor.userId();
    if (await is_project_admin(user_id, list)) {
      var date = new Date();

      list.status = "Invited";
      list.invitedBy = user_id;

      list.createdAt = date;
      list.modifiedAt = date;

      await ProjectsUsers.insertAsync(list);
    }
  },

  updateProjectsUsers: async function (list) {
    var user_id = Meteor.userId();
    var is_admin = await is_project_admin(user_id, list);
    if (is_admin || list.userSystemId === user_id) {
      //only admins can change the role
      var update = _.pick(
        list.update.$set,
        is_admin ? ["role", "versionId"] : ["versionId"],
      );
      if (_.isEmpty(update)) return;

      await ProjectsUsers.updateAsync(
        { projectId: list.projectId, userSystemId: list.userSystemId },
        { $set: update },
      );
    }
  },

  removeProjectsUsers: async function (list) {
    var user_id = Meteor.userId();
    if (
      (await is_project_admin(user_id, list)) ||
      list.userSystemId === user_id
    ) {
      await ProjectsUsers.removeAsync(list);
    }
  },
});

async function get_project_name(proj_id) {
  var project = await Projects.findOneAsync({ _id: proj_id });
  var proj_name = "";
  if (project) proj_name = project.name;

  return proj_name;
}

async function sending_notification_email(user_id, proj_id, subject, text) {
  var receiver_user = await Users.findOneAsync({ systemId: user_id });
  if (receiver_user) {
    var proj_name = await get_project_name(proj_id);
    var email = {
      email: receiver_user.email,
      subject: subject,
      text: text,
      //html: '<body></body>'
    };

    send_email(email);
  }
}
