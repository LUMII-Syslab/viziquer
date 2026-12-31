//Guards the server's requests to URLs that users choose: SPARQL endpoints and project uploads by URL.
//Anyone can create a public diagram with any endpoint (POST /api/public-diagram) and then let the
//server query it, so without this guard the server could be made to request internal addresses
//(MongoDB, the Docker network, cloud metadata) and pass the answer back.
//
//Pass `agent: endpointAgent` to fetch or to a Request. The address is checked when the connection is
//made, so the check also covers redirects and host names that resolve to internal addresses.
//Requests to servers set by the admin (VQ_SCHEMA_SERVER_URL) must not use it: they may be internal.

import http from "http";
import https from "https";
import dns from "dns";
import net from "net";

//Internal hosts that may still be requested: comma-separated host names, IP addresses or CIDR
//ranges, for example "virtuoso,10.0.5.0/24". Empty by default. (Not VQ_*, the prefix of the
//variables that getEnvVariable gives to clients.)
const ALLOWED_HOSTS_VARIABLE = "ENDPOINT_ALLOWED_INTERNAL_HOSTS";

const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], //"this" network
  ["10.0.0.0", 8], //private
  ["100.64.0.0", 10], //carrier-grade NAT
  ["127.0.0.0", 8], //loopback
  ["169.254.0.0", 16], //link-local, cloud metadata
  ["172.16.0.0", 12], //private, Docker networks
  ["192.0.0.0", 24], //IETF protocol assignments
  ["192.168.0.0", 16], //private
  ["198.18.0.0", 15], //benchmark testing
  ["224.0.0.0", 4], //multicast
  ["240.0.0.0", 4], //reserved, broadcast
]) {
  blocked.addSubnet(address, prefix, "ipv4");
}
//BlockList also applies the IPv4 ranges to IPv4-mapped IPv6 addresses (::ffff:127.0.0.1)
for (const [address, prefix] of [
  ["::", 128], //unspecified
  ["::1", 128], //loopback
  ["fc00::", 7], //unique local
  ["fe80::", 10], //link-local
  ["ff00::", 8], //multicast
]) {
  blocked.addSubnet(address, prefix, "ipv6");
}

//read on each request, because the server reads .env in Meteor.startup, after this module loads
function allowed_hosts() {
  const names = new Set();
  const addresses = new net.BlockList();
  for (const entry of (process.env[ALLOWED_HOSTS_VARIABLE] || "").split(",")) {
    const item = entry.trim().toLowerCase();
    if (!item) continue;

    const [address, prefix] = item.split("/");
    const type = net.isIPv6(address) ? "ipv6" : "ipv4";
    if (!net.isIP(address)) names.add(item);
    else if (prefix !== undefined) addresses.addSubnet(address, Number(prefix), type);
    else addresses.addAddress(address, type);
  }
  return { names, addresses };
}

function is_allowed_address(address, allowed) {
  const type = net.isIPv6(address) ? "ipv6" : "ipv4";
  return !blocked.check(address, type) || allowed.addresses.check(address, type);
}

function refused(host, address) {
  console.warn(
    `Request to ${host} (${address}) refused: internal address.`,
    `To allow it, add the host to ${ALLOWED_HOSTS_VARIABLE}.`,
  );
  const error = new Error(`Requests to internal addresses are not allowed: ${host}`);
  error.code = "EENDPOINTINTERNAL";
  return error;
}

//dns.lookup that leaves out internal addresses (net.connect passes {all: true} since Node 20)
function guarded_lookup(hostname, options, callback) {
  const allowed = allowed_hosts();
  if (allowed.names.has(hostname.toLowerCase())) {
    return dns.lookup(hostname, options, callback);
  }

  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);

    const usable = addresses.filter((a) => is_allowed_address(a.address, allowed));
    if (usable.length === 0) {
      return callback(refused(hostname, addresses.map((a) => a.address).join(", ")));
    }
    if (options.all) return callback(null, usable);
    callback(null, usable[0].address, usable[0].family);
  });
}

//net.connect does not call lookup for an IP address, so those are checked here
function guarded_agent(AgentClass) {
  return class extends AgentClass {
    createConnection(options, callback) {
      const host = (options.host || "").replace(/^\[|\]$/g, "");
      if (net.isIP(host)) {
        if (!is_allowed_address(host, allowed_hosts())) {
          const error = refused(host, host);
          process.nextTick(() => callback(error));
          return undefined;
        }
      }
      return super.createConnection({ ...options, lookup: guarded_lookup }, callback);
    }
  };
}

const httpAgent = new (guarded_agent(http.Agent))();
const httpsAgent = new (guarded_agent(https.Agent))();

//node-fetch calls this for every request, redirects included
function endpointAgent(parsedURL) {
  return parsedURL.protocol === "http:" ? httpAgent : httpsAgent;
}

export { endpointAgent };
