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
      const old_value = history_value(this.previous);
      const new_value = history_value(doc);

      //not for a changed style or index only, or a value written again. A sub-attribute can change
      //without changing the value: this is logged
      if (old_value !== new_value || !_.isEqual(this.previous.subCompartments, doc.subCompartments)) {
        await log_attribute_change(user_id, doc, old_value, new_value);
      }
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

        //an attribute filled in for the first time. Logged here and not in an insert hook: drawing,
        //pasting or importing an element inserts its compartments too
        const new_value = history_value(compart_in);
        if (new_value !== "") await log_attribute_change(user_id, compart_in, "", new_value);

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
          await clear_attribute(user_id, {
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

      await clear_attribute(user_id, {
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

//an attribute's value as the action history shows it: many checkboxes have a blank value, and only
//their input tells true or false. A blank text (like OWLGrEd's horizontal lines) counts as empty.
function history_value(compart) {
  const texts = [compart.value, compart.input].filter((text) => !_.isObject(text));
  return texts.find((text) => String(text ?? "").trim() !== "") ?? "";
}

//A field with a list (like the class name in ViziQuer) saves on each typed character: changes of the
//same attribute that follow each other within this time become one entry of the action history
const SAME_EDIT_MILLISECONDS = 5000;

//writes a changed attribute of an element into the action history
async function log_attribute_change(user_id, compart, old_value, new_value) {
  if (!compart.elementId) return;

  const now = new Date();
  const last = await DiagramLogs.findOneAsync(
    { diagramId: compart.diagramId },
    { sort: { createdAt: -1 } },
  );
  if (
    last?.action === "updated" &&
    last.authorId === user_id &&
    now - last.createdAt < SAME_EDIT_MILLISECONDS &&
    last.actionData.elementId === compart.elementId &&
    last.actionData.compartmentTypeId === compart.compartmentTypeId &&
    last.actionData.newValue === old_value
  ) {
    //changed back to what it was
    if (old_value !== new_value && last.actionData.oldValue === new_value) {
      await DiagramLogs.removeAsync({ _id: last._id });
    } else {
      await DiagramLogs.updateAsync(
        { _id: last._id },
        { $set: { createdAt: now, "actionData.newValue": new_value } },
      );
    }
    return;
  }

  const edit = {
    action: "updated",
    time: now,
    actionData: {
      oldValue: old_value,
      newValue: new_value,
      elementId: compart.elementId,
      compartmentTypeId: compart.compartmentTypeId,
    },
  };

  await DiagramLogs.insertAsync(build_diagram_notification(user_id, compart, edit));
}

//removes the compartment of an attribute that was cleared, and logs the value it had
async function clear_attribute(user_id, query) {
  const compart = await Compartments.findOneAsync(query);
  if (!compart) return;

  await Compartments.removeAsync({ _id: compart._id });

  const old_value = history_value(compart);
  if (old_value !== "") await log_attribute_change(user_id, compart, old_value, "");
}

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
