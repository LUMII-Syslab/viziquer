import { Template } from "meteor/templating";

import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import { Interpreter } from "../../../../client/lib/interpreter.js";
import {
  Diagrams,
  Elements,
  ElementsSections,
  DiagramTypes,
  ElementTypes,
  Sections,
  Documents,
  Users,
} from "../../../../db/platform/collections.js";
import { Utilities, reset_variable, project_tool_group } from "../../js/utilities/utils.js";

import "./diagram.html";

import {
  is_ajoo_editor,
  is_zoom_chart_editor,
} from "../../../../libs/platform/lib.js";

//The diagram page of each tool group, chosen by diagramTemplate
const TOOL_PAGES = { VQ: "VQ_diagram_page", OWLGrEd: "OWLGRED_diagram_page" };

//The sessionStorage keys that tell that a pane is hidden in this diagram, in this browser tab
const hidden_dialog_pane_key = (diagram_id) => "hiddenDialogPane:" + diagram_id;
const hidden_bottom_pane_key = (diagram_id) => "hiddenBottomPane:" + diagram_id;

//The localStorage keys of the sizes set by dragging the borders, for all diagrams of a type
const dialog_width_key = (diagram_type_id) => "dialogPaneWidth:" + diagram_type_id;
const diagram_height_key = (diagram_type_id) => "diagramHeight:" + diagram_type_id;

const MIN_CANVAS_WIDTH = 300;
const MIN_CANVAS_HEIGHT = 150;
const MIN_DIALOG_WIDTH = 180;

Interpreter.methods({
  UpdateDiagram: function (obj_id, list) {
    list.projectId = Session.get("activeProject");
    list.versionId = Session.get("versionId");

    return { serverMethod: "updateDiagram" };
  },
});

_.extend(Interpreter, {
  createEditor: function () {
    if ($("#Diagram_Editor").length === 0) {
      console.error("Error: no container");
      return;
    }

    var diagram = Diagrams.findOne({ _id: Session.get("activeDiagram") });
    if (!diagram) {
      console.error("Error: no diagram");
      return;
    } else {
      Interpreter.destroyErrorMsg();
    }

    //selecting an editor type
    var editor_type = diagram.editorType;
    Session.set("editorType", editor_type);

    //loading an editor
    var editor = Interpreter.loadAjooEditor(diagram);

    Interpreter.editor = editor;

    return editor;
  },
});

//Start of sections template

Template.diagramTemplate.onCreated(function () {
  const projectId = FlowRouter.getParam('projectId')
  const id = FlowRouter.getParam('_id')
  const diagramTypeId = FlowRouter.getParam('diagramTypeId')
  const versionId = FlowRouter.getParam('versionId')

  const personality = FlowRouter.getParam('personality')

  //the project of this page: when the route goes to another project's diagram, this page must not
  //change to the other tool's page before it is destroyed
  this.projectId = projectId;

  this.subscribe('Diagram_Types', { id, projectId, versionId, diagramTypeId })
  this.subscribe('Diagram_Palette_ElementType', { id, projectId, versionId, diagramTypeId })
  this.subscribe('Diagram_Locker', { projectId, diagramId: id, versionId })

  this.subscribe('Services', {});

});

Template.diagramTemplate.onRendered(function () {

  // $("#lockDiagram").trigger("click");

  // YASQE.registerAutocompleter('customClassCompleter', customClassCompleter);
  // YASQE.registerAutocompleter('customPropertyCompleter', customPropertyCompleter);
  // YASQE.defaults.autocompleters = ['customClassCompleter', "customPropertyCompleter", "variables"];

  var diagram = Diagrams.findOne({ _id: Session.get("activeDiagram") });
  if (!diagram) {
    //not opened from the diagram list: the diagram isn't loaded yet
    if (Session.get("editMode")) edit_when_loaded(this);
    return;
  }

  var diagram_type_id = diagram.diagramTypeId;
  var diagram_type = DiagramTypes.findOne({ _id: diagram_type_id });

  // console.log("in diagram rendered")
  // Interpreter.executeExtensionPoint(compart_type, "processKeyStroke", [e]);

  var list = {};
  var res = Interpreter.executeExtensionPoint(
    diagram_type,
    "beforeRenderDiagram",
    list,
  );

  if (Session.get("editMode")) {
    set_locked_diagram();
  }
});

Template.diagramTemplate.helpers({
  //undefined (the page shows "Loading") until the diagram's data and the project's tool are there
  toolPage: function () {
    // return FlowRouter.subsReady("Diagram_Palette_ElementType");
    const template = Template.instance();
    if (!template.subscriptionsReady()) return;
    const tool_group = project_tool_group(template.projectId);
    //a configuration outside the vq and owlgred folders can have another group ("Unknown Tool")
    return tool_group && (TOOL_PAGES[tool_group] || TOOL_PAGES.VQ);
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

//the canvas and the attributes
Template.diagramWithAttributes.onCreated(function () {
  this.hiddenKey = hidden_dialog_pane_key(Session.get("activeDiagram"));
  this.widthKey = dialog_width_key(Session.get("diagramType"));
  this.isHidden = new ReactiveVar(sessionStorage.getItem(this.hiddenKey) !== null);
  //the width of the attributes in percent, if it was set by dragging the border
  this.width = new ReactiveVar(Number(localStorage.getItem(this.widthKey)) || undefined);
});

Template.diagramWithAttributes.helpers({
  diagram_type: function () {
    return DiagramTypes.findOne({ _id: Session.get("diagramType") });
  },

  isHidden: function () {
    return Template.instance().isHidden.get();
  },

  //the configurator sets the default as a number of Bootstrap's 12 columns
  width: function () {
    return Template.instance().width.get() ?? ((this.size?.dialogSize ?? 2) / 12) * 100;
  },

  isPublicPage: function () {
    return FlowRouter.getRouteName() === "public-diagram";
  },
});

Template.diagramWithAttributes.events({
  "click #vertical-line .pane-toggle": function (e, template) {
    toggle_pane(template);
  },

  "pointerdown #vertical-line": function (e, template) {
    if (template.isHidden.get()) return;
    const row_width = template.$(".diagram-with-attributes").width();
    const start_width = template.$(".compartment-dialog").outerWidth();
    drag_border(
      e,
      (dx) => {
        const width = Math.max(
          Math.min(start_width - dx, row_width - MIN_CANVAS_WIDTH),
          MIN_DIALOG_WIDTH,
        );
        template.width.set((width / row_width) * 100);
      },
      () => {
        //undefined after a click without moving
        const width = template.width.get();
        if (width) localStorage.setItem(template.widthKey, width);
      },
    );
  },
});

//the border under the diagram and the pane under it
Template.bottomPane.onCreated(function () {
  this.hiddenKey = hidden_bottom_pane_key(Session.get("activeDiagram"));
  this.heightKey = diagram_height_key(Session.get("diagramType"));
  this.isHidden = new ReactiveVar(sessionStorage.getItem(this.hiddenKey) !== null);
});

//runs after the editor is created (diagramEditor is rendered before this template)
Template.bottomPane.onRendered(function () {
  const height = Number(localStorage.getItem(this.heightKey));
  if (height) set_diagram_height(height);
  if (this.isHidden.get()) fill_window(this);
});

Template.bottomPane.helpers({
  contentTemplate: function () {
    return (
      Template.currentData()?.content ||
      DiagramTypes.findOne({ _id: Session.get("diagramType") })?.footer
    );
  },

  isHidden: function () {
    return Template.instance().isHidden.get();
  },
});

Template.bottomPane.events({
  "click #horizontal-line .pane-toggle": function (e, template) {
    toggle_pane(template);
    if (template.isHidden.get()) {
      fill_window(template);
    } else {
      set_diagram_height(template.heightWithPane);
    }
  },

  "pointerdown #horizontal-line": function (e, template) {
    if (template.isHidden.get()) return;
    const start_height = $("#ajoo_scene").height();
    let height;
    drag_border(
      e,
      (dx, dy) => {
        height = Math.max(start_height + dy, MIN_CANVAS_HEIGHT);
        set_diagram_height(height);
      },
      () => {
        //undefined after a click without moving
        if (height) localStorage.setItem(template.heightKey, height);
      },
    );
  },
});

Template.editingMessage.helpers({
  //synchronous: an async helper is not rerun for the reads after its first await, so for an admin
  //who may not edit, the message did not follow the diagram's lock
  editing: function () {
    var user_id = Session.get("userSystemId");
    var user_doc = user_id && Users.findOne({ systemId: user_id });
    if (Utilities.isEditable() || (user_doc && user_doc.isSystemAdmin === true)) {
      var diagram = Diagrams.findOne({ _id: Session.get("activeDiagram") });

      //diagram is being edited
      // if (diagram && diagram.editingUserId && !diagram.isPublic) {
      if (diagram && diagram.editingUserId && !diagram.isPublic) {
        //diagram is being edited by someone else
        if (diagram.editingUserId !== user_id) {
          var res = { isEdited: true };

          var user = Users.findOne({ systemId: diagram.editingUserId });
          if (user) {
            res.userName = user.name + " " + user.surname;
          }

          remove_sections_sortable();
          return res;
        }

        //diagram is being edited by the user
        else {
          make_sections_sortable();
          return { unLockButton: true };
        }
      }

      //diagram is not being edited
      else {
        remove_sections_sortable();
        return { lockingButton: true };
      }
    }
  },
});

Template.editingMessage.events({
  "click #lockDiagram": function (e) {
    e.preventDefault();
    set_locked_diagram();
  },

  "click #unLockDiagram": function (e) {
    e.preventDefault();

    Session.set("editMode", reset_variable());

    var list = {
      diagramId: Session.get("activeDiagram"),
      versionId: Session.get("versionId"),
    };

    if (DiagramTypes.findOne({ diagramId: Session.get("activeDiagram") })) {
      list.toolId = Session.get("toolId");
    } else {
      list.projectId = Session.get("activeProject");
    }

    var editor = Interpreter.editor;
    editor.isEditing = reset_variable();

    Utilities.callMeteorMethod("removeLocking", list);

    //takes "/edit" out of the address, so a reload doesn't start editing again (only the address is
    //replaced, as in TogglePlainMode)
    const url = new URL(window.location.href);
    const path = url.pathname.replace(/(\/version\/[^/]+)\/.*/, "$1") + url.search + url.hash;
    window.history.replaceState({ ...window.history.state, path }, "", path);

    return;
  },
});

Template.sectionsTemplate.helpers({
  sections: function () {
    var dialog = $("#compartment-forms").first();
    var new_width = dialog.width();

    return ElementsSections.find(
      { elementId: Session.get("activeElement") },
      { sort: { index: 1 } },
    ).map(function (elem_sec) {
      var item = {};

      item._id = elem_sec._id;
      item.documentId = elem_sec.documentId;

      var section = Sections.findOne({ _id: elem_sec.sectionId });
      if (section) {
        //var html = transform_html(section.text, new_width);
        var html = section.text;
        item.text = html;
      }

      if (Session.get("editMode")) item.sectionsEdit = true;

      //sets document name
      var doc_id = elem_sec.documentId;
      var doc = Documents.findOne({ _id: doc_id });
      if (doc) {
        item.documentName = doc.name;
      }

      item.projectId = Session.get("activeProject");
      item.versionId = Session.get("versionId");
      item.index = elem_sec.index;

      return item;
    });
  },

  editMode: function () {
    return Session.get("editMode");
  },

  addSectionsEnabled: function () {
    if (Session.get("activeElement")) {
      return true;
    } else {
      return false;
    }
  },

  editable: function () {
    return Utilities.isAdmin();
  },
});

Template.sectionsTemplate.events({
  //removes section attachment to the element
  "click .removeSection": function (e, templ) {
    e.preventDefault();

    var src = $(e.target);
    var elem_section_id = src.closest(".section-item").attr("id");

    var list = {
      id: elem_section_id,
      projectId: Session.get("activeProject"),
      versionId: Session.get("versionId"),
    };

    Utilities.callMeteorMethod("removeSectionToElement", list);

    return false;
  },

  //opens element and section mapping dialog
  "click #addSections": function (e, templ) {
    //sets default selection
    $("#modalDocument").prop("selectedIndex", 0);

    $("#add-sections-form").modal("show");
  },
});

Template.sectionsTemplate.onRendered(function () {
  if (Interpreter.editor.isEditMode()) {
    make_sections_sortable();
  }
});

//End of sections template

Template.addSectionsForm.onRendered(function () {
  var screen_height = 0.85 * $(window).height();

  $(".add-sections-content").css({ height: screen_height });
});

Template.addSectionsForm.events({
  "click #modalCloseButton": function (e) {
    Session.set("activeDocument", reset_variable());
    Session.set("documentSections", Utilities.resetQuery());
  },
});

// // Start of diagram editor
// Template.diagramEditor.helpers({

// 	//THIS is HACK
// 	elements: function() {
// 		var editor_type = Interpreter.getEditorType();
// 		if (is_zoom_chart_editor(editor_type)) {

// 			var elems = Elements.find({isInVisible: {$ne: true}});

// 			var chart = Interpreter.editor;
// 			if (!chart) {
// 				return elems.count();
// 			}

// 			var editor_node_ids = {};
// 			_.each(get_zoomchart_nodes(), function(elem, id) {
// 				editor_node_ids[id] = true;
// 			});

// 			var editor_link_ids = {};
// 			_.each(get_zoomchart_links(), function(elem, id) {
// 				editor_link_ids[id] = true;
// 			});

// 			var diagram_type = DiagramTypes.findOne({_id: Session.get("diagramType")});
// 			if (diagram_type && !is_ajoo_editor(diagram_type.editorType)) {

// 				var nodes = [];
// 				var links = [];

// 				elems.forEach(function(elem) {

// 					var id = elem._id;

// 					if (editor_node_ids[id]) {
// 						editor_node_ids[id] = false;
// 						return;
// 					}

// 					if (editor_link_ids[id]) {
// 						editor_link_ids[id] = false;
// 						return;
// 					}

// 					if (elem.type === "Box") {
// 						build_zoom_chart_node(id, elem, nodes);
// 					}

// 					else if (elem.type === "Line") {
// 						build_zoom_chart_link(id, elem, links);
// 					}
// 				});

// 				var data = {nodes: nodes, links: links};
// 				chart.addData(data);

// 				//data to remove
// 				var nodes_to_remove = [];
// 				_.each(editor_node_ids, function(node_val, node_id) {

// 					if (node_val) {
// 						nodes_to_remove.push({id: node_id});
// 					}
// 				});

// 				var links_to_remove = [];
// 				_.each(editor_link_ids, function(link_val, link_id) {

// 					if (link_val) {
// 						links_to_remove.push({id: link_id});
// 					}
// 				});

// 				var data_to_remove = {nodes: nodes_to_remove, links: links_to_remove};
// 				chart.removeData(data_to_remove);

// 				var active_element_id = Session.get("activeElement");
// 				if (editor_node_ids[active_element_id] || editor_link_ids[active_element_id]) {
// 					Interpreter.resetActiveElement();
// 				}

// 				return elems.count();
// 			}
// 		}
// 	},
// });

Template.diagramEditor.onCreated(function () {
  //the diagram of this editor (onDestroyed runs after the next route has set its own diagram)
  this.diagramId = Session.get("activeDiagram");
});

Template.diagramEditor.onRendered(function () {
  Session.set("editingDialog", reset_variable());

  //a hack to register keydowns for the editor (onDestroyed removes this handler only: it removed
  //every keydown handler of the body, also the one of a diagram opened right after this one)
  this.keydownHandler = function (e) {
    Interpreter.processKeyDown(e);
  };
  $("body").on("keydown", this.keydownHandler);

  //adding the graphical editor
  var editor = Interpreter.createEditor();
  if (!editor) {
    console.error("Error: no editor");
    return;
  }
  //onDestroyed frees this editor: Interpreter.editor can be the next diagram's by then
  this.editor = editor;

  var editor_type = Interpreter.getEditorType();

  Interpreter.renderAjooEditorDiagram(editor, this);
  // editor.switchEditMode();

  //computing edit mode
  var edit_mode = Diagrams.find({
    $or: [{ editingUserId: Session.get("userSystemId") }, { isPublic: true }],
  }).observeChanges({
    added: function (id, fields) {
      Session.set("editMode", true);

      // if (is_ajoo_editor(editor_type)) {
      editor.switchEditMode();
      // }
    },

    removed: function (id) {
      Session.set("editMode", reset_variable());
      // if (is_ajoo_editor(editor_type)) {
      editor.switchReadMode();
      // }
    },
  });

  this.editMode = new ReactiveVar(edit_mode);
});

Template.diagramEditor.onDestroyed(function () {
  //console.log("on destroy diagram editor")

  var list = { diagramId: this.diagramId };
  Utilities.addingProjectOrToolParams(list);
  //false when the route went straight to another diagram, which has set the session already
  var is_leaving_diagram = Session.get("activeDiagram") === this.diagramId;

  var editor = this.editor || Interpreter.editor;

  if (this.editMode) {
    var edit_mode = this.editMode.get();
    edit_mode.stop();
  }

  var editor_type = Interpreter.getEditorType();
  if (is_ajoo_editor(editor_type)) {
    var palette_handle = this.paletteHandle.get();
    palette_handle.stop();

    var diagram_handle = this.diagramHandle.get();
    diagram_handle.stop();

    var elem_handle = this.elementHandle.get();
    elem_handle.stop();

    var compart_handle = this.compartmentHandle.get();
    compart_handle.stop();

    var elem_type_handle = this.elementTypeHandle.get();
    elem_type_handle.stop();

    var diagram_type_handle = this.diagramTypeHandle.get();
    diagram_type_handle.stop();

    //if the diagram was in edit mode, then refreshing the diagram image
    if (Session.get("edited")) {
      canvas_to_image(list, undefined, editor);
    }

    //if the diagram can be edited by the user
    if (Utilities.isEditable()) {
      //checking if someone is not already editing
      var diagram = Diagrams.findOne({ _id: list.diagramId });
      if (diagram && diagram.editingUserId === Session.get("userSystemId")) {
        //unlocking the diagram
        Utilities.callMeteorMethod("removeLocking", list);
      }
    }

    editor.destroy();
  } else if (is_zoom_chart_editor(editor_type)) {
    elem_handle = this.elementHandle.get();
    elem_handle.stop();

    compart_handle = this.compartmentHandle.get();
    compart_handle.stop();

    if (Session.get("edited")) {
      zoom_chart_canvas_to_image(editor, list);
    }

    editor.remove();
  } else {
    console.error("Error: no editor type");
  }

  update_seen_count(list);

  //unbinds this editor's keydown of the body
  $("body").off("keydown", this.keydownHandler);

  if (!is_leaving_diagram) {
    return;
  }

  Session.set("editorType", reset_variable());

  //reseting editor's variable (the typo "ediotr" left the destroyed editor in Interpreter.editor
  //after leaving the diagram page; only this page's own editor is cleared)
  // Interpreter.ediotr = reset_variable();
  if (Interpreter.editor === editor) {
    Interpreter.editor = reset_variable();
  }

  // rspack: Rspack bundles app files as strict-mode ES modules, so assigning an
  // undeclared name throws a ReferenceError. That aborted this onDestroyed
  // callback and left the diagram page on screen after navigating away.
  // Under Meteor's sloppy mode it created a global that nothing reads.
  // _EDITOR = reset_variable();

  Session.set("editMode", reset_variable());
  Session.set("editingDialog", reset_variable());
  Session.set("edited", reset_variable());
  Session.set("activeDiagram", reset_variable());
  Session.set("activeElement", reset_variable());

  Session.set("activeElementType", reset_variable());
  Session.set("documentSections", reset_variable());
  Session.set("activeDocument", reset_variable());
  Session.set("diagramType", reset_variable());
  Session.set("logsCount", reset_variable());

  Session.set("toolId", reset_variable());
  Session.set("targetDiagramType", reset_variable());
  Session.set("toolVersionId", reset_variable());
});

// End of diagram editor

//selects sections that are not linked to the active element to display in mapping dialog
Template.docSections.helpers({
  documentSections: function () {
    var sections_ids = get_element_section_ids();

    Session.set("sections", {
      sectionCollection: sections_ids,
      projectId: Session.get("activeProject"),
      versionId: Session.get("versionId"),
    });

    var new_width = $("#sections-dialog").width();

    return Sections.find({
      documentId: Session.get("activeDocument"),
      _id: { $nin: sections_ids },
    });
  },
});

Template.docSections.events({
  //adds section to the list
  "click .sectionAddRemove": function (e, templ) {
    e.preventDefault();
    var src = $(e.target);

    //saves changes for database
    var section = src.closest(".modal-section");
    var section_id = section.attr("id");

    var elem_id = Session.get("activeElement");

    var index = ElementsSections.find({ elementId: elem_id }).count() + 1;

    var list = {
      projectId: Session.get("activeProject"),
      versionId: Session.get("versionId"),
      sectionId: section_id,
      elementId: elem_id,
      diagramId: Session.get("activeDiagram"),
      documentId: Session.get("activeDocument"),
      index: index,
    };

    Utilities.callMeteorMethod("addSectionToElement", list);
  },
});

/* End of doc sections */

/* Start of sections from drop down */

Template.sectionsFormDropDown.helpers({
  documents: function () {
    return Documents.find({});
  },
});

Template.sectionsFormDropDown.events({
  "change #modalDocument": function (e) {
    var option = $("select#modalDocument option:selected");
    var id = option.attr("id");

    Session.set("activeDocument", id);
    Session.set("documentSections", {
      projectId: Session.get("activeProject"),
      versionId: Session.get("versionId"),
      id: Session.get("activeDocument"),
    });
  },
});

/* End of sections from drop down */

Template.errorMessages.helpers({
  error_msg: function () {
    return Session.get("errorMsg");
  },
});

//Functions
function get_element_section_ids() {
  return ElementsSections.find({ elementId: Session.get("activeElement") }).map(
    function (elem_sec) {
      return elem_sec.sectionId;
    },
  );
}

function get_active_element_style_property(property) {
  var element = Elements.findOne({ _id: Session.get("activeElement") });
  if (element && element.style) {
    return element.style[property];
  }
}

function update_seen_count(list) {
  Utilities.callMeteorMethod("updateDiagramsSeenCount", list);
}

function make_sections_sortable() {
  var current_elem_sec_id;
  $("#sections").sortable({
    items: ".section-item",
    // distance: 3,

    //selecting the dragged elem-section id
    start: function (event, ui) {
      var el = $(ui.item);
      current_elem_sec_id = el.closest(".section-item").attr("id");
    },

    stop: function (event, ui) {
      var el = $(ui.item[0]);
      if (el.hasClass("section-item")) {
        //selecting the before elem-sec index
        var before = ui.item.prev().get(0);
        var prev_index = -1;
        if (before) prev_index = $(before).attr("index");

        //update
        var params = {
          prevIndex: Number(prev_index),
          currentIndex: Number(el.attr("index")),

          elementSectionId: current_elem_sec_id,
          projectId: Session.get("activeProject"),
          versionId: Session.get("versionId"),
          diagramId: Session.get("activeDiagram"),
        };

        Utilities.callMeteorMethod("reoredrSectionToElement", params);
      }
    },
  });
}

function remove_sections_sortable() {
  $("#sections").sortable("destroy");
}

function canvas_to_image(list_in, quality, editor_in) {
  var editor = editor_in || Interpreter.editor;
  var stage = editor.stage;
  if (!stage) {
    return;
  }

  quality = quality || 0.5;

  //hiding the palette
  editor.palette.hide();

  //unselecting all selected elements
  editor.unSelectElements();

  //refreshing layers
  var shapes_layer = editor.getLayer("ShapesLayer");

  //the stage covers only the visible part of the diagram: the image shows the whole diagram area
  var extent = editor.size.extent;

  var background_rect = new Konva.Rect({
    x: 0,
    y: 0,
    width: extent.width,
    height: extent.height,
    fill: $(stage.container()).css("background-color"),
  });

  var swimlane_layer = editor.getLayer("SwimlaneLayer");
  if (swimlane_layer) {
    swimlane_layer.add(background_rect);
    background_rect.moveToBottom();

    swimlane_layer.draw();
  } else {
    shapes_layer.add(background_rect);
    background_rect.moveToBottom();
  }

  shapes_layer.draw();

  var drag_layer = editor.getLayer("DragLayer");
  drag_layer.draw();

  editor.removeGrid();

  editor.size.withFullStage(function (stage, width, height) {
    stage.toDataURL({
      mimeType: "image/jpeg",
      quality: quality,
      width: width,
      height: height,
      callback: function (data_url) {
        list_in.attrName = "imageUrl";
        list_in.attrValue = data_url;

        Utilities.callMeteorMethod("updateDiagram", list_in);
      },
    });
  });
}

function zoom_chart_canvas_to_image(chart, list) {
  if (!chart) {
    console.log("Error in zoom chart canvas to image: no editor");
    return;
  }

  var data_url = chart.exportImageAsString(".gif", 2, 1);

  list.id = list.diagramId;
  list.attrName = "imageUrl";
  list.attrValue = data_url;

  Utilities.callMeteorMethod("updateDiagram", list);
}

//Starts editing as soon as the diagram is loaded, for an edit address opened directly (a bookmark, a
//reload, Back). A diagram someone else is editing is not taken over: the page tells who it is
function edit_when_loaded(template) {
  const diagram_id = Session.get("activeDiagram");
  template.autorun(function (computation) {
    const user_id = Session.get("userSystemId");
    if (!user_id || !template.subscriptionsReady()) return;
    computation.stop();

    const diagram = Diagrams.findOne({ _id: diagram_id });
    if (diagram && (!diagram.editingUserId || diagram.editingUserId === user_id)) {
      set_locked_diagram();
    }
  });
}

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

//Hides or shows the pane of a template with isHidden and hiddenKey
function toggle_pane(template) {
  const is_hidden = !template.isHidden.get();
  template.isHidden.set(is_hidden);
  if (is_hidden) sessionStorage.setItem(template.hiddenKey, "true");
  else sessionStorage.removeItem(template.hiddenKey);
}

//Dragging a border between two panes: on_move gets the distance from the start, on_end runs after it
function drag_border(e, on_move, on_end) {
  const { button, pointerId, clientX, clientY } = e.originalEvent;
  if (button !== 0 || $(e.target).closest(".pane-toggle").length) return;
  e.preventDefault();

  //the border gets all events of the pointer until its button is released, wherever it goes
  const border = e.currentTarget;
  const move = (ev) => on_move(ev.clientX - clientX, ev.clientY - clientY);
  border.addEventListener("pointermove", move);
  border.addEventListener(
    "lostpointercapture",
    () => {
      border.removeEventListener("pointermove", move);
      on_end();
    },
    { once: true },
  );
  border.setPointerCapture(pointerId);
}

//The attributes get the same height (they are stretched to the canvas), and the editor fits itself to
//its new size (the ResizeObserver in the editor's size.js)
function set_diagram_height(height) {
  //whole pixels: on a zoomed page the mouse gives fractions, and the palette, whose stage has whole
  //pixels, got a scroll bar for the rest (heights saved earlier can have them too)
  $("#ajoo_scene, #ajoo_palette").height(Math.round(height));
}

//With the bottom pane hidden, the diagram reaches the bottom of the window (never lower than before)
function fill_window(template) {
  const scene = $("#ajoo_scene");
  template.heightWithPane = scene.height();
  //the SPARQL only view hides the diagram
  if (!scene.is(":visible")) return;
  const margin = 40;
  set_diagram_height(
    Math.max($(window).height() - scene.offset().top - margin, template.heightWithPane),
  );
}
