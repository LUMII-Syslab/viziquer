import { Template } from "meteor/templating";
import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import { Interpreter } from "../../../../client/lib/interpreter.js";
import { Utilities } from "../../js/utilities/utils.js";
import { is_system_admin } from "../../../../libs/platform/user_rights.js";
import {
  Diagrams,
  Elements,
  ElementsSections,
  DiagramTypes,
  ElementTypes,
  Sections,
  Documents,
} from "../../../../db/platform/collections.js";
import { Dialog } from "../../js/interpretator/Dialog.js";

import "./public_diagram.html";

Template.publicDiagramTemplate.onCreated(function () {
  const projectId = FlowRouter.getParam('projectId')
  const id = FlowRouter.getParam('_id')
  const diagramTypeId = FlowRouter.getParam('diagramTypeId')
  const versionId = FlowRouter.getParam('versionId')

  const personality = FlowRouter.getParam('personality')

  this.subscribe('Diagram_Types', { id, projectId, versionId, diagramTypeId })
  this.subscribe('Diagram_Palette_ElementType', { id, projectId, versionId, diagramTypeId })
  this.subscribe('Diagram_Locker', { projectId, diagramId: id, versionId })

  this.subscribe('Services', {});
})

Template.publicDiagramTemplate.onRendered(function () {
  // $("#lockDiagram").trigger("click");

  // YASQE.registerAutocompleter('customClassCompleter', customClassCompleter);
  // YASQE.registerAutocompleter('customPropertyCompleter', customPropertyCompleter);
  // YASQE.defaults.autocompleters = ['customClassCompleter', "customPropertyCompleter", "variables"];

  // if (Session.get("editMode")) {
  Session.set("userSystemId", "unknown");
  set_locked_diagram();
  // }
});

Template.publicDiagramTemplate.helpers({
  //the template subscribes itself (onCreated): FlowRouter.subsReady knows only the subscriptions
  //a route registers, so the page stayed on "Loading" (the diagram page had this change already)
  isReady: function () {
    // return FlowRouter.subsReady("Diagram_Palette_ElementType");
    return Template.instance().subscriptionsReady();
  },

  plain: function () {
    return Session.get("plain");
  },

  diagram_type: function () {
    var diagram_type = DiagramTypes.findOne({
      _id: Session.get("diagramType"),
    });
    if (diagram_type && diagram_type.size) {
      return {
        diagram_size: diagram_type.size.diagramSize,
        dialog_size: diagram_type.size.dialogSize,
        is_ajoo_editor: true,
      };
    } else {
      return { diagram_size: 10, dialog_size: 2, is_ajoo_editor: true };
    }
  },

  templates: function () {
    var templates = [];

    var get_templates = function (arr) {
      _.each(arr, function (item) {
        if (item.template) {
          templates.push({ templateId: item.template });
        }
      });
    };

    var diagram_type = DiagramTypes.findOne();
    if (diagram_type) {
      get_templates(diagram_type.toolbar);
      get_templates(diagram_type.readModeToolbar);

      //contextMenu
      get_templates(diagram_type.noCollectionContextMenu);
      get_templates(diagram_type.collectionContextMenu);

      get_templates(diagram_type.readModeCollectionContextMenu);
      get_templates(diagram_type.readModeNoCollectionContextMenu);

      //keystrokes
      get_templates(diagram_type.noCollectionKeyStrokes);
      get_templates(diagram_type.collectionKeyStrokes);

      get_templates(diagram_type.readModeCollectionKeyStrokes);
      get_templates(diagram_type.readModeNoCollectionKeyStrokes);

      ElementTypes.find().forEach(function (elem_type) {
        //contextMenu
        get_templates(elem_type.contextMenu);
        get_templates(elem_type.readModeContextMenu);

        //keystrokes
        get_templates(elem_type.keyStrokes);
        get_templates(elem_type.readModeKeyStrokes);
      });
    }

    return templates;
  },
});

//Tooltips of the ribbon buttons. The ribbon is a template of its own because it is rendered only
//when the diagram data is there ({{#if isReady}} in publicDiagramTemplate)
Template.publicDiagramRibbon.onRendered(function () {
  Dialog.initRibbonTooltips(this.$("#ribbon"));
});

Template.publicDiagramTemplate.events({
  //hides the tooltip of the clicked ribbon button
  "click #ribbon .toolbar-button": function (e) {
    Dialog.hideRibbonTooltip(e);
  },

  "click #settings": function (e, templ) {
    //the dialog of VQontologySettings (ontologySettings and its #ontology-settings-form are gone)
    // $("#ontology-settings-form").modal("show");
    $("#VQontology-settings-form").modal("show");
  },

  "click #download-project": function (e) {
    var list = {
      projectId: Session.get("activeProject"),
      versionId: Session.get("versionId"),
      diagramId: Session.get("activeDiagram"),
    };

    Utilities.callMeteorMethod("getProjectJson", list, function (resp) {
      if (resp.diagrams) {
        //    var data = "text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(resp, 0, 4));
        // var link = $('<a href="data:' + data + '" download="data.json">download JSON</a>');
        // link.appendTo('#download-hack')
        // link[0].click();

        // let csvContent = "";
        // res.forEach(function(rowArray) {
        // 	let row = rowArray.join(",");
        // 	csvContent += row + "\r\n";
        // });

        var link = document.createElement("a");
        link.setAttribute("download", "data.json");
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(resp, 0, 4)], {
            type: "application/json;charset=utf-8;",
          }),
        );
        document.body.appendChild(link);
        link.click();
      }
    });
  },
});

function set_locked_diagram() {
  Session.set("editMode", true);
  Session.set("edited", true);

  var list = {
    diagramId: Session.get("activeDiagram"),
    versionId: Session.get("versionId"),
  };

  if (DiagramTypes.findOne({ diagramId: Session.get("activeDiagram") })) {
    list.toolId = Session.get("toolId");
  } else {
    list.projectId = Session.get("activeProject");
  }

  Utilities.callMeteorMethod("lockingDiagram", list);

  var editor = Interpreter.editor;
  if (editor) {
    editor.isEditing = Session.get("userSystemId");
  }
}
