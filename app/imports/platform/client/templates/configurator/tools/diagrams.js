import { Template } from "meteor/templating";

import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import { Utilities, diagram_image } from "../../../js/utilities/utils.js";
import {
  Tools,
  Diagrams,
  DiagramTypes,
} from "../../../../../db/platform/collections.js";
import { Dialog } from "../../../js/interpretator/Dialog.js";

import "./diagrams.html";

Template.toolDiagrams.helpers({
  diagrams: function () {
    return Diagrams.find({}, { sort: { name: 1 } }).map(function (diagram) {
      diagram.imageUrl = diagram_image(diagram.imageUrl);
      return diagram;
    });
  },

  tool_id: function () {
    return Session.get("toolId");
  },
});

Template.toolDiagrams.events({
  //opens dialog window to create a new configurator diagram
  "click #add": function (e) {
    $("#add-configurator-diagram").modal("show");
  },

  //open dialog window for a configuration import
  "click #import-diagram": function (e) {
    e.preventDefault();

    $("#upload-data").modal("show");

    return;
  },

  "click #migrate-project": function (e, templ) {
    $("#migrate-project-form").modal("show");
  },

  "click #toolbar": function (e, templ) {
    $("#toolbar-form").modal("show");
  },
});

Template.migrateProjectForm.onCreated(function () {
  //the key of the text about the result, with the number of projects
  this.message = new ReactiveVar();
  this.isRunning = new ReactiveVar(false);
});

Template.migrateProjectForm.helpers({
  tools: function () {
    return Tools.find({ isDeprecated: { $ne: true } });
  },

  message: function () {
    return Template.instance().message.get();
  },

  isRunning: function () {
    return Template.instance().isRunning.get();
  },
});

Template.migrateProjectForm.events({
  "show.bs.modal #migrate-project-form, change #migrate-tools": function (e, templ) {
    templ.message.set();
  },

  //the dialog closes if every project was migrated, otherwise it shows how many were refused
  "click #ok-migrate-project-form": function (e, templ) {
    var target_tool_id = templ.$("#migrate-tools").find(":selected").attr("value");

    templ.message.set();
    templ.isRunning.set(true);
    Meteor.call("migrateProject", {
      toolId: Session.get("toolId"),
      targetToolId: target_tool_id,
    }, function (err, result) {
      templ.isRunning.set(false);
      if (err || !result) {
        console.error("Error in migrateProject", err);
        templ.message.set({ text: "migrate_failed" });
      } else if (result.refused > 0) {
        templ.message.set({ text: "migrate_projects_refused", ...result });
      } else {
        $("#migrate-project-form").modal("hide");
      }
    });
  },
});

Template.importConfigurationForm.events({
  "click #ok-upload-files": function (e) {
    $("#upload-data").modal("hide");

    var fileList = $("#fileList")[0].files;
    _.each(fileList, function (myFile) {
      var reader = new FileReader();

      reader.onload = function () {
        try {
          var objectArr = JSON.parse(reader.result);
        } catch (e) {
          console.error("Error in reading JSON ", e);
          return;
        }

        var list = {
          toolId: Session.get("toolId"),
          versionId: Session.get("toolVersionId"),
          data: objectArr,
        };

        Utilities.callMeteorMethod("importConfiguration", list);
      }; //reader.onload

      reader.onerror = function (error) {
        console.error("Error ", error);
      };

      reader.readAsText(myFile);
    }); //each
  },
});

Template.addConfiguratorDiagram.events({
  //opens dialog window to create a new configurator diagram
  "click #create-configurator-diagram": function (e) {
    $("#add-configurator-diagram").attr("OKPressed", true);
    $("#add-configurator-diagram").modal("hide");
  },

  "hidden.bs.modal #add-configurator-diagram": function (e) {
    var src = $("#add-configurator-diagram");
    if (src.attr("OKPressed")) {
      src.removeAttr("OKPressed");

      var diagram_name = $("#diagram-name").val();

      var editor_type_field = $("#editor-type");
      var item = Dialog.getSelectionItem(editor_type_field);
      var editor_type_id = item.attr("id");

      var diagram_type = DiagramTypes.findOne({
        toolId: { $ne: Session.get("toolId") },
        editorType: editor_type_id,
      });

      if (diagram_type) {
        var diagram_type_id = diagram_type._id;
        //create_diagram(diagram_name, diagram_type_id);

        var list = {
          toolId: Session.get("toolId"),
          versionId: Session.get("toolVersionId"),
          diagramTypeId: diagram_type_id,
          name: diagram_name,
          editorType: editor_type_id,
        };

        Utilities.callMeteorMethod(
          "insertDiagramType",
          list,
          function (dgr_obj) {
            FlowRouter.go("configuratorDiagram", {
              toolId: list.toolId,
              versionId: list.versionId,
              _id: dgr_obj.diagramId,
              diagramTypeId: diagram_type_id,
            });
          },
        );
      }
    }
  },
});

Template.toolbarForm.helpers({
  templateName: function () {
    var tool = Tools.findOne({ _id: Session.get("toolId") });
    if (tool) {
      return tool.toolbar;
    }
  },

  // 'click #ok-toolbar-form' : function(e) {
  // 	var list = {toolId: Session.get("toolId"),
  // 				set: {toolbar: $("#toolbar-form-name").val(),}
  // 			};

  // 	Utilities.callMeteorMethod("updateTool", list);
  // },
});

Template.toolbarForm.events({
  "click #ok-toolbar-form": function (e) {
    var list = {
      toolId: Session.get("toolId"),
      set: { toolbar: $("#toolbar-form-name").val() },
    };

    Utilities.callMeteorMethod("updateTool", list);
  },
});

// diagramsToolbar
