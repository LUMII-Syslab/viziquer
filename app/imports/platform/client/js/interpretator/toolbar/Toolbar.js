import { Template } from "meteor/templating";
import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import { Interpreter } from "../../../../../client/lib/interpreter.js";
import { Dialog } from "../Dialog.js";
import { Utilities } from "../../utilities/utils.js";

import {
  Diagrams,
  Elements,
  Compartments,
  DiagramTypes,
  ElementTypes,
  CompartmentTypes,
  DiagramLogs,
  ImportedTranslets,
  Users,
} from "../../../../../db/platform/collections.js";
import { generate_id } from "../../../../../libs/platform/lib.js";
import { reset_variable } from "../../utilities/utils.js";
import { joined_date_time } from "../../utilities/time_utilities.js";

//Start of diagram ribbon
Interpreter.methods({
  ShowDiagramLog: function () {
    Session.set("logs", {
      diagramId: Session.get("activeDiagram"),
      versionId: Session.get("versionId"),
      projectId: Session.get("activeProject"),
      logsCount: 5,
    });

    $("#diagram-log-form").modal("show");
  },

  ToggleGrid: function () {
    var editor = Interpreter.editor;

    if (editor.grid.isGridEnabled) {
      editor.removeGrid();
    } else {
      editor.showGrid();
    }
  },

  ShowDiagramSettings: function () {
    $("#diagram-settings-form").modal("show");
  },

  Permissions: function () {
    $("#permissions-form").modal("show");
  },

  SwitchToReadMode: function () {
    var path = {
      projectId: Session.get("activeProject"),
      _id: Session.get("activeDiagram"),
      diagramTypeId: Session.get("diagramType"),
      versionId: Session.get("versionId"),
    };

    FlowRouter.go("diagram", path);
  },

  SwitchToEditMode: function () {
    var path = {
      projectId: Session.get("activeProject"),
      _id: Session.get("activeDiagram"),
      diagramTypeId: Session.get("diagramType"),
      versionId: Session.get("versionId"),
      editMode: "edit",
    };

    FlowRouter.go("diagram", path);
  },

  DownloadDiagramImage: function () {
    const diagram = Diagrams.findOne({ _id: Session.get("activeDiagram") });

    // the stage covers only the visible part of the diagram: export the whole diagram area
    const link = document.createElement("a");
    link.href = Interpreter.editor.size.withFullStage(function (stage, width, height) {
      return stage.toDataURL({ pixelRatio: 3, width: width, height: height });
    });
    link.download = `${diagram.name}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  },

  ShowFileDownloadForm: function () {
    $("#download-file-form").modal("show");
  },

  ShowImportedTranslets: function () {
    $("#imported-translets-form").modal("show");
  },

  DeleteDiagram: function () {
    Session.set("confirmationText", "ConfirmDeleteDiagram");
    Session.set("confirmationProcedure", "delete_diagram");
    $("#delete-confirm-form").modal("show");
  },

  ZoomingIn: function () {
    var editor = Interpreter.editor;
    editor.zoomIn();
  },

  ZoomingOut: function () {
    var editor = Interpreter.editor;
    editor.zoomOut();
  },

  ZoomingToFit: function () {
    var editor = Interpreter.editor;
    editor.zoomToFit();
  },

  ZoomingTo100: function () {
    var editor = Interpreter.editor;
    editor.zoomTo100();
  },

  TestDynamicContextMenu: function () {
    console.log("test dynamic context menu");

    return [
      { item: "AAA", procedure: "aaa" },
      { item: "BBB", procedure: "bbb" },
      {
        item: "CCC",
        procedure: "ccc",
        subMenu: [
          { item: "DELETE", procedure: "Delete" },
          { item: "submenu2", procedure: "submenu2" },
          { item: "submenu3", procedure: "submenu3" },
        ],
      },

      {
        item: "DDD",
        subMenu: [
          { item: "submenu11", procedure: "submenu11" },
          { item: "submenu21", procedure: "submenu21" },
          { item: "submenu31", procedure: "submenu31" },
        ],
      },
    ];
  },

  ExportDiagramConfiguration: function () {
    var config_export = new ExportDiagramConfig();
    var list = {
      config: config_export.export(),
      toolId: Session.get("toolId"),
      versionId: Session.get("toolVersionId"),
    };

    console.log("list ", list);
  },
});

//returns acive diagram name
Template.diagramRibbon.helpers({
  is_toolbar_buttons: function () {
    var diagram_type = DiagramTypes.findOne({
      _id: Session.get("diagramType"),
    });
    if (diagram_type) {
      return true;
    }
  },

  diagramName: function () {
    var diagram = Diagrams.findOne({ _id: Session.get("activeDiagram") });
    if (diagram) {
      return diagram.name;
    }
  },
});

Template.diagramRibbon.events({
  "click .toolbar-button": function (e) {
    Dialog.hideRibbonTooltip(e);
    var src = $(e.target).closest(".toolbar-button");
    var proc = src.attr("procedure");

    Interpreter.execute(proc);
  },
});

/* End of diagram ribbon */

//Tooltips of the toolbar buttons. {{#each}} matches the toolbar items by their position, and the
//list changes after the toolbar is rendered: from the read-mode toolbar to the longer edit-mode
//toolbar when the diagram is opened for editing, and back. Blaze then adds buttons, and reuses the
//others for other items (see Dialog.initRibbonTooltips).
Template.diagram_toolbar.onRendered(function () {
  Dialog.initRibbonTooltips(this.$(".ribbon-button-alignment"));
});

Template.diagram_toolbar.helpers({
  toolbar_buttons: function () {
    var diagram_type = DiagramTypes.findOne({
      _id: Session.get("diagramType"),
    });
    if (!diagram_type) {
      return;
    }

    if (!Session.get("editMode")) {
      var editable = Utilities.isEditable();

      var is_admin = Utilities.isAdmin();
      var res = [];

      _.each(diagram_type.readModeToolbar, function (toolbar_item) {
        if (toolbar_item.isForAdminOnly) {
          if (is_admin) {
            add_toolbar_button(res, toolbar_item, editable);
          }
        } else {
          add_toolbar_button(res, toolbar_item, editable);
        }
      });

      return res;
    } else {
      //this is a hack to show the imported translet button in the toolbar
      var imported_translets = ImportedTranslets.findOne();
      if (imported_translets) {
        res = [];
        var item = {
          icon: "fa-tasks",
          id: generate_id(),
          name: "Imported Translets",
          procedure: "ShowImportedTranslets",
        };

        res.push(item);

        _.each(diagram_type.toolbar, function (item) {
          res.push(item);
        });

        return res;
      }

      //if on imported translets, then showing the toolbar as-is
      else {
        return diagram_type.toolbar;
      }
    }
  },
});

//The entries of the open dialog: ShowDiagramLog sets "logs", "Load more" raises its count, and
//closing the dialog clears it. (Nothing subscribed to them, so the dialog was always empty.)
Template.diagram_log.onCreated(function () {
  this.autorun(() => {
    const logs = Session.get("logs");
    if (logs) this.subscribe("DiagramLogs", logs);
  });
});

Template.diagram_log.onDestroyed(function () {
  Session.set("logs", reset_variable());
});

Template.diagram_log.helpers({
  logs: function () {
    //collected for the first entry only: this helper also runs while the dialog is closed
    let names;
    const element_label = (elem_id) => get_element_label(elem_id, (names ??= collect_element_names()));

    return DiagramLogs.find(
      { diagramId: Session.get("activeDiagram") },
      // { $sort: { createdAt: -1 } },
      { sort: { createdAt: -1 } },
    ).map(function (diagram_log) {
      var user = Users.findOne({ systemId: diagram_log.authorId });
      if (user) {
        diagram_log.fullName = user.name + " " + user.surname;
        diagram_log.image = user.profileImage;
      }

      diagram_log.time = joined_date_time(diagram_log.createdAt);

      var action_data = diagram_log.actionData || {};
      var list_items = (names) => (names || []).map((name) => "- " + name);

      //lines of plain text, which the template escapes: element names and attribute values are typed
      //by users (this was one HTML text, shown as it is)
      var lines = [];
      if (diagram_log.action === "added") {
        var name = "";
        var elem_type = ElementTypes.findOne({
          _id: action_data.elementTypeId,
        });
        if (elem_type) name = elem_type.name;

        //entries written before elementId was added to them tell only the type
        elem_id = action_data.elementId;
        if (elem_id) {
          var label = element_label(elem_id);
          name = label === `unnamed ${name} (${elem_id})` ? `${name} (${elem_id})` : `${name}: ${label}`;
        }

        lines = ["Added element " + name];
      } else if (diagram_log.action === "resized") {
        var elem_id = action_data.elementId;
        name = element_label(elem_id);

        lines = ["Resized element " + name];
      } else if (diagram_log.action === "moved") {
        var moved = [...(action_data.boxes || []), ...(action_data.lines || [])];

        lines = ["Moved elements:", ...list_items(moved.map(element_label))];
      } else if (diagram_log.action === "deleted") {
        lines = ["Deleted elements:", ...list_items(action_data.elementNames)];
      } else if (diagram_log.action === "style") {
        elem_id = action_data.elementId;
        name = element_label(elem_id);

        lines = ["Updated style " + name];
      } else if (diagram_log.action === "updated") {
        //the attribute as it is called in the element's dialog; entries written before
        //compartmentTypeId was added to them don't tell which attribute it was
        var attr_type = CompartmentTypes.findOne({ _id: action_data.compartmentTypeId });
        var attribute = attr_type ? ` "${attr_type.label || attr_type.name}"` : "";
        elem_id = action_data.elementId;
        var of_element = elem_id ? " of " + element_label(elem_id) : "";

        lines = [
          "Updated attribute" + attribute + of_element + ":",
          "old value: " + (action_data.oldValue || "(empty)"),
          "new value: " + (action_data.newValue || "(empty)"),
        ];
      }

      diagram_log.lines = lines;

      return diagram_log;
    });
  },
});

Template.diagram_log.events({
  "click #load-more-logs": function () {
    var logs = Session.get("logs");
    var logs_count = logs.logsCount;
    logs.logsCount = logs_count + 5;

    Session.set("logs", logs);
  },

  //also when it is closed with Esc or a click outside, not only with its button
  // "click #diagram-log-modalCloseButton": function () {
  "hidden.bs.modal #diagram-log-form": function () {
    Session.set("logs", reset_variable());
  },
});

function add_toolbar_button(res, toolbar_item, editable) {
  if (editable) {
    res.push(toolbar_item);
  } else {
    if (!toolbar_item.isInEditableVersion) {
      res.push(toolbar_item);
    }
  }
}

//The elements as the action history shows them: "name (_id)"
function build_element_names_array(elementIds) {
  const names = collect_element_names();
  return _.map(elementIds, (elem_id) => get_element_label(elem_id, names));
}

function get_element_label(elem_id, names) {
  const elem = Elements.findOne({ _id: elem_id });

  //if there is no element object, then the element is deleted
  if (!elem) return `${names.deleted[elem_id] || elem_id} (deleted)`;

  const elem_type = ElementTypes.findOne({ _id: elem.elementTypeId });
  return `${names.existing[elem_id] || "unnamed " + (elem_type?.name || "element")} (${elem_id})`;
}

//Names by element id. An element's name is its attribute marked as the object representation or, as
//the ViziQuer and OWLGrEd configurations mark none, the one called "Name". All names are collected
//in one pass: an entry about moved elements can list hundreds of them.
function collect_element_names() {
  const existing = {};
  const name_types = CompartmentTypes.find({ name: "Name" }).map((type) => type._id);
  Compartments.find({
    $or: [{ compartmentTypeId: { $in: name_types } }, { isObjectRepresentation: true }],
  }).forEach((compart) => {
    if (existing[compart.elementId] && !compart.isObjectRepresentation) return;

    //some names have many lines (a data schema's properties)
    const name = String(compart.input || compart.value || "").replace(/\s+/g, " ").trim();
    existing[compart.elementId] = name.length > 80 ? name.slice(0, 80) + "…" : name;
  });

  //a deleted element's name is in the entry about its deletion, which is newer than the others about
  //it and so is always loaded with them
  const deleted = {};
  DiagramLogs.find({ action: "deleted" }).forEach(({ actionData }) => {
    _.each(actionData?.elementIds, (elem_id, i) => {
      deleted[elem_id] = actionData.elementNames?.[i];
    });
  });

  return { existing, deleted };
}

export { build_element_names_array };
