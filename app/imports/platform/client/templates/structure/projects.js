import { Template } from "meteor/templating";

import { Utilities } from "../../js/utilities/utils.js";
import {
  Users,
  Projects,
  ProjectsUsers,
} from "../../../../db/platform/collections.js";

import "./projects.html";

//#######################

//Start of projects
Template.activeProject.helpers({
  activeProject: function () {
    var user = Users.findOne({ systemId: Session.get("userSystemId") });
    if (user) {
      //the project of this page (from the URL on project pages), not only the user's active one
      var proj = Projects.findOne({ _id: Session.get("activeProject") });
      if (proj) return proj.name;
      else return "No Projects";
    }
  },
});

//navbar_projects and Tools are subscribed in Meteor.startup (client/templates/main.js)

Template.projectsT.events({
  //opens new project dialog (modal)
  "click #createProject": function (e, templ) {
    e.preventDefault();
    //the dialog's template was renamed to VQcreateProjectModal (no #createProject button
    //renders this handler now)
    // Template.createProjectModal.loading.set(false);
    Template.VQcreateProjectModal.loading.set(false);
    $("#add-project").modal("show");

    return false;
  },
});

Template.projectsList.events({
  //removes project when clicks on remove project item
  "click .remove-project": function (e, templ) {
    e.preventDefault();
    var proj_id = $(e.target).closest(".projects-dropdown-item").attr("id");

    var list = { projectId: proj_id };
    Utilities.callMeteorMethod("removeProject", list);

    return false;
  },

  //changes active project
  "click .projects-dropdown-item": async function (e, templ) {
    //e.preventDefault();
    var proj_id = $(e.target).closest(".projects-dropdown-item").attr("id");

    await Utilities.changeUserActiveProject(proj_id);
    //await dataShapes.changeActiveProject(proj_id, 'click .projects-dropdown-item');
  },
});

Template.projectsList.helpers({
  projectsCount: function () {
    return ProjectsUsers.find({
      userSystemId: Session.get("userSystemId"),
    }).count();
  },

  projects: function () {
    return ProjectsUsers.find(
      { userSystemId: Session.get("userSystemId") },
      { limit: 10 },
    ).map(function (proj_user) {
      //selecting the project name
      var project = Projects.findOne({ _id: proj_user.projectId });
      if (project) {
        proj_user.name = project.name;
      }

      return proj_user;
    });
  },
});
//End of projects
