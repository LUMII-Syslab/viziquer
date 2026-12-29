import { is_project_version_admin, is_system_admin } from '../../libs/platform/user_rights.js'
import { Elements } from '../../db/platform/collections.js'
import { resize_element } from '../../platform/server/methods/diagrams/elements.js'

Meteor.methods({

	changeColor : async function(list) {
		var user_id = Meteor.userId();
		if (list["projectId"]) {
			if (await is_project_version_admin(user_id, list)) {
				//var query = {projectId: list["projectId"], versionId: list["versionId"]};
				//resize_element(list, query, user_id);

				console.log("change color called ", list);

				var update = {};
				update["style.elementStyle.fill"] = "orange";

				console.log("update color ", update)

				await Elements.updateAsync({_id: list["elementId"], projectId: list["projectId"]},
									{$set: update});
			}
		}
		else if (await is_system_admin(user_id, list)) {
			var query = {toolId: list["toolId"], versionId: list["versionId"]};
			// lint fix: resize_element was not imported, so the previous version just crashed
			// here; assuming the (async) one from diagrams/elements.js was meant.
			// resize_element(list, query, user_id);
			await resize_element(list, query, user_id);
		}
	}

});
