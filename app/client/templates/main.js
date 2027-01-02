import { Template } from 'meteor/templating';
import { FlowRouter } from 'meteor/ostrio:flow-router-extra'
import { ClientStorage } from 'ClientStorage';

import { Users, ProjectsUsers, Projects, Tools, Diagrams } from '../../imports/db/platform/collections.js'
import { project_tool_group } from '../../imports/platform/client/js/utilities/utils.js'
import { i18n } from 'meteor/universe:i18n';

import "./main.html";

//until the language saved in the user's profile is known (see the autorun in Meteor.startup below)
const DEFAULT_LANGUAGE = 'en';
i18n.setLocale(DEFAULT_LANGUAGE);
//i18n.__ is not reactive: with this, the texts on the page follow a change of the language
const currentLocale = new ReactiveVar(i18n.getLocale());
i18n.onChangeLocale((locale) => currentLocale.set(locale));

Template.registerHelper('_', function (key, options) {
  currentLocale.get();
  const params = (options && options.hash) || {};
  //context=X picks the text "key_X", if there is one. tap:i18n did this, universe:i18n doesn't know
  //contexts: every item of the sort menu was "sort_by", and a member's role was "Role".
  const { context } = params;
  if (context !== undefined && context !== null && context !== '') {
    const variant = `${key}_${context}`;
    const text = i18n.__(variant, params);
    //a missing text comes back as its key
    if (text !== variant) return text;
  }
  return i18n.__(key, params);
});

Template.registerHelper('appVersion', function() {
  return Meteor.settings.public?.appVersion || 'Development';
});

//The sidebar, hidden with the button in the navbar: kept in the browser, as each route builds the
//layout again
const HIDDEN_SIDEBAR_KEY = "hiddenSidebar";
const isSidebarHidden = new ReactiveVar(localStorage.getItem(HIDDEN_SIDEBAR_KEY) !== null);

Template.mainLayout.helpers({
  sidebarState: function() {
    return isSidebarHidden.get() ? "sidebar-hide" : "";
  },
});

Template.nav.helpers({

    skin: function() {
        return 6;
    },
    toolGroup: function() {
      return Session.get("toolGroup");
    }
});

Template.nav.events({

  //narrow screens: slides the sidebar in beside the page, until the next page
  "click #sidebarToggle": function(e) {
    e.preventDefault();

    var side_bar_class = "sidebar-display";

    var side_bar = $("#wrapper");
    if (side_bar.hasClass(side_bar_class))
      side_bar.removeClass(side_bar_class);
    else
      side_bar.addClass(side_bar_class);

    return;
  },

  "click #menuToggle": function(e) {
    e.preventDefault();

    const isHidden = !isSidebarHidden.get();
    isSidebarHidden.set(isHidden);
    if (isHidden) localStorage.setItem(HIDDEN_SIDEBAR_KEY, "true");
    else localStorage.removeItem(HIDDEN_SIDEBAR_KEY);
  },


});


Template.userT.onCreated(function() {
  var clientStorage = new ClientStorage("localStorage");
  var user = JSON.parse(clientStorage.get('current_user') || "{}");
  if (!_.isEmpty(user)) {
      Session.set("userSystemId", user["systemId"]);
  }
  //navbar_user is subscribed in Meteor.startup below
});



//sets user name
Template.userT.helpers({
  profile: function() {
    var user = Users.findOne({systemId: Session.get("userSystemId")});
    if (user) {
        //activeProject and versionId are set in Meteor.startup below
        return {name: user["name"],
                surname: user["surname"],
                profileImage: user["profileImage"]};
    }
  },
});

Template.userT.events({

//logs out the user
  'click #logout' : function(e, templ) {
      e.preventDefault();
      Meteor.logout(function(err){
          if (err) {
              console.error("Logout error", err)
          }

          else {
              const clientStorage = new ClientStorage("localStorage");
              clientStorage.set('current_user', "{}");

              // if (UserStatus.isMonitoring())
              //   UserStatus.stopMonitor();
          }

      });

      FlowRouter.go("index");
      return false;
  },
});
//End of user

Meteor.startup(() => {
  //The page title: on project pages the diagram's and the project's name first, as a narrow browser
  //tab shows only the start
  Tracker.autorun(() => {
    const project_id = FlowRouter.getParam("projectId");
    const names = [];
    if (project_id) {
      const fields = { name: 1 };
      names.push(Diagrams.findOne({ _id: FlowRouter.getParam("_id") }, { fields })?.name);
      names.push(Projects.findOne({ _id: project_id }, { fields })?.name);
    }
    const toolGroup = Session.get("toolGroup");
    //the visitors of a public diagram don't get the tool, so its name is not known there
    if (toolGroup) names.push(`${toolGroup} App`);
    document.title = names.filter(Boolean).join(" – ") || "App";
  });

  //The tool name in the navbar and the page title. On a project page it is the tool of the page's
  //project; the other routes set it in their actions. (It was set only by a click on a project, so
  //a diagram of another tool opened by its URL kept the previous tool's name, and after a reload
  //the name was empty.)
  Tracker.autorun(() => {
    if (!FlowRouter.getParam("projectId")) return;
    const tool_group = project_tool_group(Session.get("activeProject"));
    if (!tool_group) return;
    Session.set("toolGroup", tool_group === "VQ" ? "ViziQuer" : tool_group);
  });

  //The navbar's data, while a user is logged in. The navbar templates are built again on every
  //route change, so subscribing in their onCreated added another copy of each subscription every
  //time. An autorun subscribes once and stops the subscriptions on logout.
  Tracker.autorun(() => {
    if (!Meteor.userId()) return;
    Meteor.subscribe("navbar_user", {});
    Meteor.subscribe("navbar_projects", {});
    Meteor.subscribe("Tools", {});
    Meteor.subscribe("Notifications", { limit: 6 });
  });

  //The language of the page: the one in the user's profile, and the default one after logging out.
  Tracker.autorun(() => {
    const user_id = Meteor.userId();
    const language = user_id
      ? Users.findOne({ systemId: user_id }, { fields: { language: 1 } })?.language
      : DEFAULT_LANGUAGE;
    if (!language) return; //the user's data has not arrived yet
    if (i18n.getLocale() !== language) i18n.setLocale(language);
  });

  //The project and version the page works with. A page whose URL names them uses the URL (the
  //route actions set them too, before rendering); other pages use the user's active project.
  //(The navbar used to copy the user's active project into Session on every render, so a link to
  //another project, or a project opened in another tab, mixed up the two.)
  Tracker.autorun(() => {
    const project_id = FlowRouter.getParam("projectId");
    const version_id = FlowRouter.getParam("versionId");
    if (project_id && version_id) {
      Session.set("activeProject", project_id);
      Session.set("versionId", version_id);
      return;
    }

    const user = Users.findOne(
      { systemId: Meteor.userId() },
      { fields: { activeProject: 1, activeVersion: 1 } },
    );
    if (!project_id) {
      if (user) {
        Session.set("activeProject", user.activeProject);
        Session.set("versionId", user.activeVersion);
      }
      return;
    }

    //a project page without a version (project users): the user's version of that project
    Session.set("activeProject", project_id);
    if (user && user.activeProject === project_id) {
      Session.set("versionId", user.activeVersion);
    } else {
      const proj_user = ProjectsUsers.findOne({ projectId: project_id, userSystemId: Meteor.userId() });
      if (proj_user) Session.set("versionId", proj_user.versionId);
    }
  });
});
