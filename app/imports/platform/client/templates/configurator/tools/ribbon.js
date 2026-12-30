import { Template } from "meteor/templating";

import { Dialog } from "../../../js/interpretator/Dialog.js";
import { Tools, ToolVersions } from "../../../../../db/platform/collections.js";

import "./ribbon.html";

Template.toolRibbon.helpers({
  title: function () {
    var tool = Tools.findOne({ _id: Session.get("toolId") });
    if (tool) {
      return tool.name;
    }
  },

  editMode: function () {
    var tool_version = ToolVersions.findOne({ status: "New" });
    if (tool_version) {
      return true;
    } else {
      return false;
    }
  },
});

//Tooltips of the ribbon buttons
Template.toolRibbon.onRendered(function () {
  Dialog.initRibbonTooltips(this.$("#ribbon"));
});

Template.toolRibbon.events({
  //hides the tooltip of the clicked ribbon button
  "click .toolbar-button": function (e) {
    Dialog.hideRibbonTooltip(e);
  },

  //opens dialog to specify project settings
  "click #settings": function (e) {
    $("#settings-form").modal("show");
  },

  //deletes the tool
  "click #delete": function (e) {
    Session.set("confirmationText", "ConfirmDeleteToolType");
    Session.set("confirmationProcedure", "delete_tool");
    $("#delete-confirm-form").modal("show");
  },

  //edit tool
  "click #edit": function (e) {
    $("#rename-tool-form").modal("show");
  },


  //shows load model form
  "click #load-model": function (e) {
    $("#load-model-form").modal("show");
  },
});
