import { Template } from "meteor/templating";

import { reset_variable } from "../../js/utilities/utils.js";

import "./reset_password_page.html";

Template.resetPasswordPageTemplate.events({
  "submit form": function (e, templ) {
    e.preventDefault();

    var email = templ.$("#email").val().trim();
    if (!email) return;

    Meteor.call("sendResetPasswordLink", { email: email }, function (err) {
      Session.set(
        "resetPasswordMessage",
        err
          ? err.reason || err.message
          : "If there is an account with this address, a link was sent to it.",
      );
    });
  },
});

Template.resetPasswordPageTemplate.helpers({
  message: function () {
    return Session.get("resetPasswordMessage");
  },
});

Template.resetPasswordPageTemplate.onDestroyed(function () {
  Session.set("resetPasswordMessage", reset_variable());
});
