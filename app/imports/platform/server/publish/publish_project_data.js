import { Meteor } from "meteor/meteor";
import { publishComposite } from "meteor/reywood:publish-composite";

import {
  ProjectsUsers,
  ProjectsGroups,
  Versions,
  UserVersionSettings,
  Searches,
  Users,
  Projects,
  Diagrams,
  Elements,
  Compartments,
  Tools,
  DiagramTypes,
  ElementTypes,
  CompartmentTypes,
  PaletteButtons,
  DialogTabs,
  ForumPostTags,
  DiagramLogs,
} from "../../../db/platform/collections.js";
import {
  get_configurator_tool_id,
  escape_regex,
} from "../../../libs/platform/helpers.js";
import {
  is_project_version_reader,
  is_project_member,
  is_project_admin,
  is_system_admin,
} from "../../../libs/platform/user_rights.js";
import {
  error_msg,
  get_maximal_user_query_limit,
  get_user_query_limit,
  build_user_search_query,
} from "../_global_functions.js";
import {
  empty_query,
  get_unknown_public_user_name,
  is_public_diagram,
  not_loggedin_msg,
} from "../_helpers.js";

Meteor.publish("Diagrams", async function (list) {
console.log("Meteor.publish(Diagrams)+Tools");
  var user_id = this.userId;
  if (!list || list.noQuery || !list.projectId || !user_id) {
    return this.stop();
  }

  var proj_id = list.projectId;
  var proj_user = await ProjectsUsers.findOneAsync({
    projectId: proj_id,
    userSystemId: user_id,
  });
  if (!proj_user) {
    //nothing to publish, but ready (a publication that returns nothing without ready() never becomes ready)
    return this.ready();
  }

  var role = proj_user.role;
  if (await is_project_version_reader(user_id, list, role)) {
    //selects project diagrams
    var diagrams_query = {
      projectId: list.projectId,
      versionId: list.versionId,
    };

    if (role !== "Admin" && role !== "Reader") {
      diagrams_query.allowedGroups = role;
    }

    var fields = {
      _id: 1,
      name: 1,
      imageUrl: 1,
      seenCount: 1,
      createdAt: 1,
      isLayoutComputationNeededOnLoad: 1,
      diagramTypeId: 1,
      parentDiagrams: 1,
      allowedGroups: 1,
      isPublic: 1,
      layoutSettings: 1,
      description: 1,
      comment: 1,
    };
	var Tfields = {
      createdBy: 0,
      documents: 0,
      forum: 0,
      users: 0,
      archive: 0,
      analytics: 0,
      training: 0,
      tasks: 0,
      //toolGroup and extensionPoints are sent too: the client takes a tool without toolGroup for an
      //old ViziQuer configuration, so leaving them out was safe only while navbar_projects, which
      //sends whole tools, was subscribed first
      // toolGroup: 0,
      // extensionPoints: 0,
    };

    var query = {
      // _id: { $ne: get_configurator_tool_id() },
      isConfigurator: { $ne: true },
      isDeprecated: { $ne: true },
    };
    return [
      Diagrams.find(diagrams_query, { fields: fields, sort: { name: 1 } }),
      Tools.find(query, { fields: Tfields, sort: { name: 1 } }),
    ];
  } else {
    error_msg();
    return this.stop();
  }
});

Meteor.publish("FoundDiagrams", async function (list) {
  var user_id = this.userId;
  if (!list || list.noQuery || !list.projectId || !user_id)
    return this.stop();

  var proj_id = list.projectId;
  var proj_user = await ProjectsUsers.findOneAsync({
    projectId: proj_id,
    userSystemId: user_id,
  });
  if (!proj_user) {
    //nothing to publish, but ready (a publication that returns nothing without ready() never becomes ready)
    return this.ready();
  }

  var role = proj_user.role;
  if (await is_project_version_reader(user_id, list, role)) {
    //if search filter is applied, then selects diagrams from compartments
    if (list.text && list.text !== "") {
      proj_id = list.projectId;
      var version_id = list.versionId;

      //selects compartments and then their diagrams ids
      //THIS IS NOT REACTIVE
      var comparts = Compartments.find({
        projectId: proj_id,
        versionId: version_id,
        valueLC: { $regex: make_regex_subsring(list.text) },
      });
      var diagram_ids = await comparts.mapAsync(function (compart) {
        return compart.diagramId;
      });

      var diagram_regex = {
        $regex: make_regex_subsring(list.text),
        $options: "i",
      };

      var query1 = {
        projectId: proj_id,
        versionId: version_id,
        name: diagram_regex,
      };

      var query2 = { _id: { $in: diagram_ids } };

      if (role !== "Admin" && role !== "Reader") {
        query1["allowedGroups"] = role;
        query2["allowedGroups"] = role;
      }

      var diagrams_query = { $or: [query1, query2] };

      var self = this;
      var initializing = true;

      var dgrs = { noDiagrams: 1 };
      var count = 0;
      //Meteor 3: on the server observe/observeChanges return a Promise; without await, handle.stop
      //was undefined in onStop and the observer was never stopped
      var handle = await Diagrams.find(diagrams_query).observeChanges({
        added: function (id) {
          count++;
          dgrs[id] = 1;
          if (count > 0) dgrs.noDiagrams = 0;

          if (!initializing) {
            self.changed("FoundDiagrams", user_id, dgrs);
          }
        },
        removed: function (id) {
          count--;
          dgrs[id] = 0;

          if (count === 0) dgrs.noDiagrams = 1;

          self.changed("FoundDiagrams", user_id, dgrs);
        },
      });

      initializing = false;
      self.added("FoundDiagrams", user_id, dgrs);
      self.ready();

      self.onStop(function () {
        handle.stop();
      });
    } else {
      //no search phrase: nothing to publish, but ready
      return this.ready();
    }
  } else {
    error_msg();
    return this.stop();
  }
});

Meteor.publish("DiagramTypes_UserVersionSettings", async function (list) {
  if (!list || list.noQuery) return this.stop();

  var user_id = this.userId;
  if (await is_project_version_reader(user_id, list)) {
    //selecting the version that stores the tool and tool version info
    var version = await Versions.findOneAsync({
      _id: list.versionId,
      projectId: list.projectId,
    });
    if (version) {
      //adding some limits on the fields
      var diagram_type_fields = {
        fields: {
          _id: 1,
          name: 1,
          editorType: 1,
          extensionPoints: 1,
          style: 1,
          layoutSettings: 1,
        },
      };
      var user_version_settings = {
        fields: {
          userSystemId: 0,
          documentsSortBy: 0,
          documentsSelectedGroup: 0,
        },
      };

      return [
        DiagramTypes.find(
          { toolId: version.toolId, versionId: version.toolVersionId },
          diagram_type_fields,
        ),
        UserVersionSettings.find(
          {
            projectId: list.projectId,
            userSystemId: user_id,
            versionId: list.versionId,
          },
          user_version_settings,
        ),
      ];
    } else {
      error_msg();
      return this.stop();
    }
  } else {
    error_msg();
    return this.stop();
  }
});

Meteor.publish("Diagram_Palette_ElementType", async function (list) {
  var user_id = this.userId || get_unknown_public_user_name();
  if (!list || list.noQuery || !list.projectId || !user_id) {
    return this.stop();
  }

  var diagram_query = {
    _id: list.id,
    projectId: list.projectId,
    versionId: list.versionId,
  };

  var diagram_limit = {
    fields: {
      _id: 1,
      name: 1,
      imageUrl: 1,
      style: 1,
      seenCount: 1,
      isPublic: 1,
      allowedGroups: 1,
      diagramTypeId: 1,
      parentDiagrams: 1,
      editingUserId: 1,
      editingStartedAt: 1,
      editorType: 1,
      isLayoutComputationNeededOnLoad: 1,
      layoutSettings: 1,
      isInitialized: 1,
      sparqlText: 1,
      query: 1,
      isVisualizationNeeded: 1,
      endpoint: 1,
      "edit.action": 1,
      "edit.userId": 1,
      description: 1,
    },
  };

  var diagrams = Diagrams.find(diagram_query, diagram_limit);

  var role;
  var proj_id = list.projectId;
  var proj_user = await ProjectsUsers.findOneAsync({
    projectId: proj_id,
    userSystemId: user_id,
  });
  if (proj_user) {
    role = proj_user.role;
  }

  if (
    (await is_project_version_reader(user_id, list, role)) ||
    (await is_public_diagram({ diagramId: list.id, projectId: proj_id }))
  ) {
    var version = await Versions.findOneAsync({
      _id: list.versionId,
      projectId: list.projectId,
    });
    if (version) {
      var tool_id = version.toolId;
      var tool_version_id = version.toolVersionId;

      //diagram types and element types
      var diagram_type_query = {
        _id: list.diagramTypeId,
        toolId: tool_id,
        versionId: tool_version_id,
      };

      var diagram_type_limit = {
        fields: { diagramId: 0, diagramTypeId: 0, toolId: 0, versionId: 0 },
      };

      //elements and compartments
      var element_query = {
        diagramId: list.id,
        projectId: list.projectId,
        versionId: list.versionId,
      };

      var element_limit = { fields: limit_element_fields() };
      var compart_limit = { fields: {} };

      var type_query = {
        diagramTypeId: list.diagramTypeId,
        toolId: tool_id,
        versionId: tool_version_id,
      };

      var elem_type_limit = { fields: {} };
      var palette_button_type_limit = {
        fields: { toolId: 0, versionId: 0, diagramId: 0 },
      };

      if (role !== "Admin" && role !== "Reader" && role) {
        diagram_query.allowedGroups = role;
        //doc_query.allowedGroups = role;
      }

      //if no diagrams found, then no data
      if (!diagrams) {
        diagrams = Diagrams.find(diagram_query, diagram_limit);
      }

      // var diagrams = Diagrams.find(diagram_query, diagram_limit);
      if ((await diagrams.countAsync()) === 0) {
        error_msg();
        return this.stop();
      } else {
        return [
          diagrams,
          Elements.find(element_query, element_limit),
          Compartments.find(element_query, compart_limit),

          DiagramTypes.find(diagram_type_query, diagram_type_limit),
          ElementTypes.find(type_query, elem_type_limit),
          PaletteButtons.find(type_query, palette_button_type_limit),
          Projects.find({ _id: list.projectId }),
        ];
      }
    } else {
      //no such version: nothing to publish, but ready
      return this.ready();
    }
  } else {
    error_msg();
    return this.stop();
  }
});

// Meteor.publish("DiagramLogs", async function(list) {

// 	var user_id = this.userId;
// 	if (!list || list.noQuery || !list.projectId || !user_id)
// 		return this.stop();

// 	var proj_id = list.projectId;
// 	var proj_user = await ProjectsUsers.findOneAsync({projectId: proj_id, userSystemId: user_id});
// 	if (!proj_user)
// 		return;

// 	var role = proj_user.role;
// 	if (await is_project_version_reader(user_id, list, role)) {

// 		return 	Meteor.publishWithRelations({
// 					handle: this,
// 					collection: DiagramLogs,
// 					filter: {diagramId: list.diagramId, projectId: list.projectId,
// 							versionId: list.versionId},
// 					//filter: {diagramId: list.diagramId},
// 					options: {
// 						sort: {createdAt: -1},
// 						limit: list.logsCount,
// 					},
// 					mappings: [
// 						{collection: Meteor.users,
// 						key: "authorId",

// 			        	mappings: [{
// 			        		reverse: true,
// 				        	key: 'systemId',
// 				        	collection: Users
// 				        	},
// 				        ],
// 				        },
// 					]
// 		    	});
// 	}
// });

publishComposite("DiagramLogs", async function (list) {
  const user_id = this.userId;

  if (!list || list.noQuery || !list.projectId || !user_id) {
    return [];
  }

  const proj_id = list.projectId;
  const proj_user = await ProjectsUsers.findOneAsync({
    projectId: proj_id,
    userSystemId: user_id,
  });

  if (!proj_user) {
    return [];
  }

  const role = proj_user.role;
  const canRead = await is_project_version_reader(user_id, list, role);

  if (!canRead) {
    return [];
  }

  return {
    find() {
      return DiagramLogs.find(
        {
          diagramId: list.diagramId,
          projectId: list.projectId,
          versionId: list.versionId,
        },
        {
          sort: { createdAt: -1 },
          limit: list.logsCount,
        },
      );
    },
    children: [
      {
        find(log) {
          return Meteor.users.find(
            { _id: log.authorId },
            { fields: { _id: 1, status: 1 } },
          );
        },
        children: [
          {
            find(user) {
              //only what the action history shows, without the e-mail address
              // return Users.find({ systemId: user._id });
              return Users.find(
                { systemId: user._id },
                { fields: { systemId: 1, name: 1, surname: 1, profileImage: 1 } },
              );
            },
          },
        ],
      },
    ],
  };
});

Meteor.publish("Diagram_Types", async function (list) {
  var user_id = this.userId || get_unknown_public_user_name();
  if (!list || list.noQuery || !list.projectId || !user_id) {
    return this.stop();
  }

  var role;
  var proj_id = list.projectId;
  var proj_user = await ProjectsUsers.findOneAsync({
    projectId: proj_id,
    userSystemId: user_id,
  });
  if (proj_user) {
    role = proj_user.role;
  }

  if (
    (await is_project_version_reader(user_id, list, role)) ||
    (await is_public_diagram({ diagramId: list.id, projectId: proj_id }))
  ) {
    var version = await Versions.findOneAsync({
      _id: list.versionId,
      projectId: list.projectId,
    });
    if (version) {
      var tool_id = version.toolId;
      var tool_version_id = version.toolVersionId;

      var type_query = {
        diagramTypeId: list.diagramTypeId,
        toolId: tool_id,
        versionId: tool_version_id,
      };

      //var elem_type_limit = {fields: {}};
      var compart_type_limit = { fields: {} };
      var dialog_type_limit = { fields: {} };
      //var palette_button_type_limit = {fields: {toolId: 0, versionId: 0, diagramId: 0}};

      // if (role !== "Admin" && role !== "Reader") {
      // 	diagram_query.allowedGroups = role;
      // }

      return [
        //types
        CompartmentTypes.find(type_query, compart_type_limit),
        DialogTabs.find(type_query, dialog_type_limit),

        //PaletteButtons.find(type_query, palette_button_type_limit),
      ];
    } else {
      //no such version: nothing to publish, but ready
      return this.ready();
    }
  } else {
    error_msg();
    return this.stop();
  }
});

Meteor.publish("Diagram_Locker", async function (list) {
  var diagram = Diagrams.find({
    _id: list.diagramId,
    projectId: list.projectId,
    versionId: list.versionId,
  });

  if (
    (await is_project_version_reader(this.userId, list)) ||
    (await is_public_diagram(list))
  ) {
    var self = this;

    //TODO: This is not reactive when user's name changes (need improvement)
    //Meteor 3: on the server observe/observeChanges return a Promise; without await, handle.stop
    //was undefined in onStop and the observer was never stopped
    var handle = await diagram.observe({
      added: async function (doc) {
        var user = await Users.findOneAsync({ systemId: doc.editingUserId });
        if (user && doc.editingUserId) {
          self.added("Users", doc.editingUserId, user);
        }
      },

      changed: async function (new_doc, old_doc) {
        var user = await Users.findOneAsync({
          systemId: new_doc.editingUserId,
        });
        if (new_doc.editingUserId && user) {
          self.added("Users", new_doc.editingUserId, user);
        }
      },

      removed: function (doc) {
        if (doc.editingUserId) {
          self.removed("Users", doc.editingUserId);
        }
      },
    });

    self.ready();

    if (handle && typeof handle.stop === "function") {
      self.onStop(function () {
        handle.stop();
      });
    }
  } else {
    //no rights: nothing to publish, but ready
    return this.ready();
  }
});

Meteor.publish("ProjectsGroups", async function (list) {
  if (!list || list.noQuery) return this.stop();

  if (await is_project_member(this.userId, list)) {
    return ProjectsGroups.find({ projectId: list.projectId });
  } else {
    not_loggedin_msg();
    return this.stop();
  }
});

Meteor.publish("SearchNewProjectUsers", async function (list) {
  if (!list || list.noQuery) return this.stop();

  if (await is_project_admin(this.userId, list)) {
    if (list.text === "") {
      return this.stop();
    } else {
      var query = build_user_search_query(list.text);
      var limit = get_user_query_limit();

      return Users.find(query, limit);
    }
  } else {
    not_loggedin_msg();
    return this.stop();
  }
});

Meteor.publish("Versions", async function (list) {
  if (!list || list.noQuery) return this.stop();

  //gets user's id
  var user_id = this.userId;
  if (await is_project_member(user_id, list)) {
    var query = { projectId: list.projectId, status: "Published" };
    var fields = limit_versions_fields();
    if (await is_project_admin(user_id, list))
      query.status = { $in: ["New", "Published"] };

    return Versions.find(query, { sort: { createdAt: -1 }, fields: fields });
  } else {
    error_msg();
    return this.stop();
  }
});

// server: publish the current size of a collection
Meteor.publish("elementsCount", async function (list) {
  var self = this;
  var count = 0;
  var initializing = true;
  var query = empty_query();

  var user_id = this.userId;
  if (await is_project_version_reader(user_id, list)) {
    query = {
      projectId: list.projectId,
      versionId: list.versionId,
      diagramId: list.diagramId,
    };
  } else if (list.toolId && (await is_system_admin(user_id))) {
    query = {
      toolId: list.toolId,
      versionId: list.versionId,
      diagramId: list.diagramId,
    };
  } else {
    //no rights: nothing to publish, but ready
    return this.ready();
  }

  //Meteor 3: on the server observe/observeChanges return a Promise; without await, handle.stop
  //was undefined in onStop and the observer was never stopped
  var handle = await Elements.find(query).observeChanges({
    added: function (id) {
      count++;
      if (!initializing)
        self.changed("counts", list.diagramId, { count: count });
    },
    removed: function (ids) {
      count--;
      self.changed("counts", list.diagramId, { count: count });
    },
    // don't care about changed
  });

  initializing = false;
  self.added("counts", list.diagramId, { count: count });
  self.ready();

  self.onStop(function () {
    handle.stop();
  });
});

// Meteor.publish("ProjectsUsers_Users", async function(list) {
// 	if (!list || list.noQuery)
// 		return this.stop();

// 	//gets user's id
// 	if (await is_project_member(this.userId, list)) {

// 		return 	Meteor.publishWithRelations({
// 					handle: this,
// 					collection: ProjectsUsers,
// 					filter: {projectId: list.projectId},

// 					mappings: [
// 						{
// 			        	key: 'userSystemId',
// 			        	collection: Meteor.users,

// 						mappings: [
// 							{reverse: true,
// 				        	key: 'systemId',
// 				        	collection: Users,
// 				        	options: get_maximal_user_query_limit(),
// 					        },
// 					    ]
// 				        },
// 				    ]
// 				})
// 	}
// 	else {
// 		error_msg();
// 		return this.stop();
// 	}
// });

publishComposite("ProjectsUsers_Users", async function (list) {
  if (!list || list.noQuery) {
    return [];
  }

  const userId = this.userId;

  if (!(await is_project_member(userId, list))) {
    error_msg();
    return [];
  }

  return {
    find() {
      return ProjectsUsers.find({ projectId: list.projectId });
    },
    children: [
      {
        find(projectUser) {
          return Meteor.users.find(
            { _id: projectUser.userSystemId },
            { fields: { _id: 1, status: 1 } },
          );
        },
        children: [
          {
            find(user) {
              return Users.find(
                { systemId: user._id },
                { fields: get_maximal_user_query_limit() },
              );
            },
          },
        ],
      },
    ],
  };
});

Meteor.publish("Searches", async function (list) {
  if (!list || list.noQuery) return this.stop();

  //gets user's id
  if (await is_project_member(this.userId, list)) {
    if (list.text && list.text !== "") {
      var query = {
        //the typed text is matched literally (escaped), not as a regular expression
        // phrase: { $regex: "^" + list.text.toLowerCase() },
        phrase: { $regex: "^" + escape_regex(list.text.toLowerCase()) },
        type: list.type,
      };
      query["projects." + list.projectId] = { $exists: true };

      return Searches.find(query, { sort: { counter: -1 }, limit: 10 });
    } else return this.stop();
    // lint fix: `system_id` is not defined, so the previous version just crashed
    // for non-members; assuming the logged-in user's id (this.userId) was meant.
    // } else if (system_id) {
  } else if (this.userId) {
    if (list.text && list.text !== "") {
      query = {
        // phrase: { $regex: "^" + list.text.toLowerCase() },
        phrase: { $regex: "^" + escape_regex(list.text.toLowerCase()) },
        type: list.type,
        // lint fix: same as above.
        // userSystemId: system_id,
        userSystemId: this.userId,
      };

      return Searches.find(query, { sort: { counter: -1 }, limit: 10 });
    } else return this.stop();
  } else {
    error_msg();
    return this.stop();
  }
});

Meteor.publish("UserSearches", function (list) {
  if (!list || list.noQuery) return this.stop();

  //gets user's id
  var system_id = this.userId;
  if (system_id) {
    if (list.text && list.text !== "") {
      var query = {};
      query["users." + system_id] = { $exists: true };
      //the typed text is matched literally (escaped), not as a regular expression
      // query.phrase = { $regex: "^" + list.text.toLowerCase() };
      query.phrase = { $regex: "^" + escape_regex(list.text.toLowerCase()) };
      query.type = list.type;

      var user_count = {};
      user_count["users." + system_id] = -1;

      return Searches.find(query, { sort: user_count, limit: 10 });
    } else return this.stop();
  } else {
    error_msg();
    return this.stop();
  }
});

//End of publish
function limit_versions_fields() {
  return { createdBy: 0, projectId: 0, publishedBy: 0 };
}

function limit_element_fields() {
  return {
    _id: 1,
    type: 1,
    style: 1,
    styleId: 1,
    location: 1,
    startElement: 1,
    endElement: 1,
    layoutSettings: 1,
    startSides: 1,
    endSides: 1,
    swimlane: 1,
    points: 1,
    superTypeIds: 1,
    elementTypeId: 1,
    targetId: 1,
    diagramId: 1,
  };
}

//the typed text is matched literally (escaped), not as a regular expression
function make_regex_subsring(text) {
  // if (text) return ".*" + text.toLowerCase() + ".*";
  if (text) return ".*" + escape_regex(text.toLowerCase()) + ".*";
}

function build_forum_project_users_query(list) {
  return { projectId: list.projectId };
}

async function select_project_users(user_id, list) {
  var query_out = {};

  //if (list.projectId)
  //	return {projectId: list.projectId, authorId: user_id};

  //else
  // var proj_users = ProjectsUsers.find({userSystemId: user_id, }).map(
  // 	function(proj_user) {
  // 		return proj_user.userSystemId;
  // 	});

  //var res = {authorId: {$in: proj_users}};
  var query = { userSystemId: user_id };

  if (list.projectId) query.projectId = list.projectId;

  var proj_ids = await ProjectsUsers.find(query).mapAsync(function (proj_user) {
    return proj_user.projectId;
  });

  if (!proj_ids) proj_ids = [];

  return { projectId: { $in: proj_ids } };

  //return {authorId: {$in: proj_users}};
}
