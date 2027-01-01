import { Template } from "meteor/templating";
import { FlowRouter } from "meteor/ostrio:flow-router-extra";

import "./VQ_diagram_page.html";

Template.VQ_diagram_page.helpers({
  plain: function () {
    return Session.get("plain");
  },

  //a public diagram always has the SPARQL pane, also with an old configuration that names no footer
  publicPageFooter: function () {
    return FlowRouter.getRouteName() === "public-diagram" ? "sparqlForm" : undefined;
  },
});
