import { Template } from "meteor/templating";
import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import { reset_variable } from "../../js/utilities/utils.js";
import { login_on_success } from "../index/index.js";

import "./reset_password.html";

Template.resetPasswordTemplate.events({
  "submit form": function (e, templ) {
    e.preventDefault();

    var password = templ.$("#password").val();

    var errors = {};
    if (!password) errors.password = "Password is required.";
    if (password !== templ.$("#confirmPassword").val())
      errors.confirmed_password = "Passwords do not match.";

    Session.set("resetPasswordErrors", errors);
    if (!_.isEmpty(errors)) return;

    //this also logs in the user
    Accounts.resetPassword(FlowRouter.getParam("token"), password, function (err) {
      if (err)
        Session.set("resetPasswordErrors", { password: err.reason || err.message });
      else login_on_success();
    });
  },
});

Template.resetPasswordTemplate.helpers({
  password_error: function () {
    return Session.get("resetPasswordErrors")?.password;
  },

  confirmed_password_error: function () {
    return Session.get("resetPasswordErrors")?.confirmed_password;
  },
});

Template.resetPasswordTemplate.onDestroyed(function () {
  Session.set("resetPasswordErrors", reset_variable());
});
