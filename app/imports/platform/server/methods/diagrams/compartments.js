import { is_project_member } from "../../../../libs/platform/user_rights.js";
import {
  DiagramLogs,
  Diagrams,
  Elements,
  Compartments,
  CompartmentTypes,
} from "../../../../db/platform/collections";
import {
  is_public_diagram,
  get_unknown_public_user_name,
} from "../../_helpers.js";
import { build_diagram_notification } from "./elements.js";

Compartments.after.update(
  async function (user_id, doc, fields, modifier, options) {
    if (!doc) return;

    await update_compartment(user_id, doc);

    //if element compartment was updated
    if (doc.elementId) {
      var prev_doc = this.previous;

      var edit = {
        action: "updated",
        time: new Date(),
        actionData: {
          oldValue: prev_doc.value,
          newValue: doc.value,
          elementId: doc.elementId,
          compartmentTypeId: doc.compartmentTypeId,
        },
      };

      var action = build_diagram_notification(user_id, doc, edit);

      await DiagramLogs.insertAsync(action);
    }
  },
);

Compartments.hookOptions.after.insert = { fetchPrevious: false };
Compartments.after.insert(async function (user_id, doc) {
  if (!doc) return;

  if (doc.isObjectRepresentation) await update_compartment(user_id, doc);
});

Meteor.methods({
  insertCompartment: async function (list) {
    var user_id = Meteor.userId() || get_unknown_public_user_name();
    var compart_in = list.compartment;
    if (
      (await is_project_member(user_id, compart_in)) ||
      (await is_public_diagram(compart_in))
    ) {
      if (
        !_.isUndefined(compart_in.value) &&
        !_.isUndefined(compart_in.input && compart_in.input !== "")
      ) {
        compart_in.valueLC = compart_in.value.toLowerCase();

        var compart_type = await CompartmentTypes.findOneAsync({
          _id: compart_in.compartmentTypeId,
        });

        compart_type.type = compart_type.type || "text";

        await Compartments.insertAsync(compart_in);
        // Compartments.insert(compart_in, {trimStrings: false});

        if (list.elementStyleUpdate) {
          await Elements.updateAsync(
            {
              _id: compart_in.elementId,
              projectId: compart_in.projectId,
              versionId: compart_in.versionId,
            },
            { $set: only_style(list.elementStyleUpdate) },
          );
        }
      }
    }
  },

  updateCompartment: async function (list) {
    var user_id = Meteor.userId() || get_unknown_public_user_name();
    if (
      (await is_project_member(user_id, list)) ||
      (await is_public_diagram(list))
    ) {
      if (list.value || list.value === "") {
        var update = {};
        if (list.compartmentStyleUpdate) {
          update = only_style(list.compartmentStyleUpdate);
        }

        if (list.subCompartments) {
          update.subCompartments = list.subCompartments;
        }

        update.value = list.value;
        update.input = list.input;
        update.valueLC = list.value.toLowerCase();

        if (list.value === "" && list.input === "") {
          await Compartments.removeAsync({
            _id: list.id,
            projectId: list.projectId,
            versionId: list.versionId,
          });
        } else {
          await Compartments.updateAsync(
            {
              _id: list.id,
              projectId: list.projectId,
              versionId: list.versionId,
            },
            { $set: update },
          );
          // {$set: update}, {trimStrings: false, removeEmptyStrings: false,});
        }

        if (list.elementStyleUpdate) {
          var elem_update = only_style(list.elementStyleUpdate);
          await Elements.updateAsync(
            { _id: list.elementId, projectId: list.projectId },
            { $set: elem_update },
          );
        }
      }
    }
  },

  removeCompartment: async function (list) {
    var user_id = Meteor.userId() || get_unknown_public_user_name();
    if (
      (await is_project_member(user_id, list)) ||
      (await is_public_diagram(list))
    ) {
      if (!list.compartmentId) return;

      await Compartments.removeAsync({
        _id: list.compartmentId,
        projectId: list.projectId,
        versionId: list.versionId,
      });
    }
  },

  swapCompartments: async function (list) {
    var user_id = Meteor.userId() || get_unknown_public_user_name();
    if (
      (await is_project_member(user_id, list)) ||
      (await is_public_diagram(list))
    ) {
      var prev_compart = list.prevCompartment;
      var current_compart = list.currentCompartment;

      await Compartments.updateAsync(
        { _id: prev_compart.id, projectId: list.projectId },
        { $set: { index: current_compart.index } },
      );
      await Compartments.updateAsync(
        { _id: current_compart.id, projectId: list.projectId },
        { $set: { index: prev_compart.index } },
      );
    }
  },
});

//leaves out other fields, like projectId, that would move the object to another project
function only_style(update) {
  return _.pick(update, function (val, key) {
    return key.startsWith("style");
  });
}

async function update_compartment(user_id, doc) {
  var update = {};

  if (!doc.elementId && doc.isObjectRepresentation) {
    update.name = doc.value;

    await Diagrams.updateAsync(
      { _id: doc.diagramId, projectId: doc.projectId },
      { $set: update },
    );
  }
}

async function add_compartments_by_values(list, compartments) {
  var compart_ids = _.map(compartments, function (item) {
    return item.compartmentTypeId;
  });

  await CompartmentTypes.find(
    { _id: { $in: compart_ids } },
    // { $sort: { index: 1 } },
    { sort: { index: 1 } },
  ).forEachAsync(async function (compart_type, i) {
    await add_compartment(
      compart_type,
      list,
      _.find(compartments, function (c) {
        return c.compartmentTypeId === compart_type._id;
      }),
    );
  });
}

//adding compartments in the DB
async function add_compartments(list) {
  await CompartmentTypes.find(
    { elementTypeId: list.elementTypeId },
    // { $sort: { index: 1 } },
    { sort: { index: 1 } },
  ).forEachAsync(async function (compart_type) {
    if (
      compart_type.inputType &&
      compart_type.inputType.templateName === "multiField"
    ) {
      return;
    } else if (compart_type.defaultValue) {
      await add_compartment(compart_type, list);
    }
  });
}

async function add_compartment(compart_type, list, compart_in) {
  var compart = build_compartment(compart_type, list, compart_in);
  await Compartments.insertAsync(compart);
}

function build_compartment(compart_type, list, compart_in) {
  if (compart_type.styles && compart_type.styles[0]) {
    var input = "";
    var value = "";
    if (compart_in) {
      input = compart_in.input;
      value = compart_in.value;
    } else {
      let default_value = get_default_value(compart_type);
      var prefix = get_prefix(compart_type, default_value);
      var suffix = get_suffix(compart_type, default_value);

      if (default_value && default_value !== "") {
        value = prefix + default_value + suffix;
      }
    }

    var style_obj = compart_type.styles[0];
    var style = style_obj.style;

    var compart = {
      elementId: list.id,
      diagramId: list.diagramId,
      diagramTypeId: list.diagramTypeId,
      elementTypeId: list.elementTypeId,
      versionId: list.versionId,
      compartmentTypeId: compart_type._id,

      input: input,
      index: compart_type.index,

      type: compart_type.type || "text",

      styleId: style_obj.id,
      style: style,

      isObjectRepresentation: compart_type.isObjectRepresentation,
    };

    if (value || value === "") {
      compart.value = value;
      compart.valueLC = value.toLowerCase();
    }
    if (list.projectId) {
      compart.projectId = list.projectId;
    } else if (list.toolId) {
      compart.toolId = list.toolId;
    }

    // console.log("in new compart", compart);

    return compart;
  }
}

//TODO: Needs extension points executions
function get_default_value(compart_type) {
  //
  return compart_type.defaultValue;
}

function get_prefix(compart_type, default_value) {
  return compart_type.prefix || "";
}

function get_suffix(compart_type, default_value) {
  return compart_type.suffix || "";
}

export { add_compartments_by_values, build_compartment, add_compartments };
