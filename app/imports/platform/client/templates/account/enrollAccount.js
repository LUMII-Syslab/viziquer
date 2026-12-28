import { Template } from "meteor/templating";
import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import { reset_variable } from "../../js/utilities/utils.js";
import { login_on_success } from "../index/index.js";

import "./enrollAccount.html";

Template.enrollAccountTemplate.events({
  "click #enroll-ok-button a": function (e, templ) {
    e.preventDefault();

    var name = templ.$("#name").val();
    var surname = templ.$("#surname").val();
    var password = templ.$("#password").val();

    var errors = {};
    if (!name) errors.name = "Name is required.";
    if (!surname) errors.surname = "Surname is required.";
    if (!password) errors.password = "Password is required.";
    if (password !== templ.$("#confirmPassword").val())
      errors.confirmed_password = "Passwords do not match.";

    Session.set("enrollErrors", errors);
    if (!_.isEmpty(errors)) return;

    //this also logs in the user
    Accounts.resetPassword(FlowRouter.getParam("token"), password, function (err) {
      if (err) {
        Session.set("enrollErrors", { password: err.reason || err.message });
        return;
      }

      var list = { update: { name: name, surname: surname } };
      Meteor.call("updateUser", list, function (err) {
        if (err) console.error("Error in updateUser callback", err);
        login_on_success();
      });
    });
  },
});

Template.enrollAccountTemplate.helpers({
  name_error: function () {
    return Session.get("enrollErrors")?.name;
  },

  surname_error: function () {
    return Session.get("enrollErrors")?.surname;
  },

  password_error: function () {
    return Session.get("enrollErrors")?.password;
  },

  confirmed_password_error: function () {
    return Session.get("enrollErrors")?.confirmed_password;
  },
});

Template.enrollAccountTemplate.onDestroyed(function () {
  Session.set("enrollErrors", reset_variable());
});
