//The server variables that any client may read (getEnvVariable needs no login): only these, so a
//new variable stays private unless it is added here
const PUBLIC_VARIABLES = ["VQ_SCHEMA_SERVER_URL", "VQ_FAAS_SERVER_URL"];

Meteor.methods({
  getEnvVariable: function (name) {
    if (PUBLIC_VARIABLES.includes(name)) {
      return process.env[name];
    } else {
      console.log(`Requesting this variable is not permitted`);
      return '';
    }
  },
});
