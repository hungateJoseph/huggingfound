// The address a request really came from, for the limits that count by it.
//
// Behind a host's proxies the connection itself comes from a proxy, and the
// visitor's address is in X-Forwarded-For: a list each proxy adds to at its
// right end, keeping whatever the visitor put there first. So the left end
// is the visitor's to make up, and counting by it stops nobody. The list is
// read from the right instead: past the proxies in front of the site (the
// host's own private addresses, and Cloudflare's, which hosts like Render
// stand behind), the next address is the one a proxy saw with its own eyes.
// Only so many of Cloudflare's are stepped over, so a visitor who comes
// through Cloudflare themselves is still counted by the address they came from.
//
// A connection that does not come from a proxy has no say through the
// header at all: its address is the connection's.
import net from "node:net";

const PRIVATE = [
  ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8], ["169.254.0.0", 16], ["100.64.0.0", 10],
  ["::1", 128, "ipv6"], ["fc00::", 7, "ipv6"], ["fe80::", 10, "ipv6"],
];
// https://www.cloudflare.com/ips/
const CLOUDFLARE = [
  ["173.245.48.0", 20], ["103.21.244.0", 22], ["103.22.200.0", 22], ["103.31.4.0", 22], ["141.101.64.0", 18], ["108.162.192.0", 18],
  ["190.93.240.0", 20], ["188.114.96.0", 20], ["197.234.240.0", 22], ["198.41.128.0", 17], ["162.158.0.0", 15], ["104.16.0.0", 13],
  ["104.24.0.0", 14], ["172.64.0.0", 13], ["131.0.72.0", 22],
  ["2400:cb00::", 32, "ipv6"], ["2606:4700::", 32, "ipv6"], ["2803:f800::", 32, "ipv6"], ["2405:b500::", 32, "ipv6"],
  ["2405:8100::", 32, "ipv6"], ["2a06:98c0::", 29, "ipv6"], ["2c0f:f248::", 32, "ipv6"],
];

// An address as written in a header or on a socket, in one spelling; null when it is not one.
export function tidyAddress(text) {
  let s = String(text ?? "").trim();
  if (s.startsWith("[")) s = s.slice(1, s.indexOf("]") > 0 ? s.indexOf("]") : undefined);
  // An IPv4 address carried inside an IPv6 one, and one with its port.
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(s)) s = s.slice(7);
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(s)) s = s.slice(0, s.lastIndexOf(":"));
  return net.isIP(s) ? s.toLowerCase() : null;
}

// `hops`: how many public proxies (Cloudflare's, or `extra`) stand in front
// of the site at most; a host's private addresses are stepped over freely,
// since no visitor comes from one. `extra`: more proxy ranges, as "address/bits".
export function createAddressReader({ hops = 1, extra = [] } = {}) {
  const inside = new net.BlockList();
  const edge = new net.BlockList();
  for (const [address, bits, family = "ipv4"] of PRIVATE) inside.addSubnet(address, bits, family);
  for (const [address, bits, family = "ipv4"] of CLOUDFLARE) edge.addSubnet(address, bits, family);
  for (const range of extra) {
    const [address, bits] = String(range).trim().split("/");
    const family = net.isIP(address) === 6 ? "ipv6" : net.isIP(address) === 4 ? "ipv4" : null;
    if (family) edge.addSubnet(address, Number(bits) || (family === "ipv4" ? 32 : 128), family);
  }
  const within = (list, address) => list.check(address, net.isIP(address) === 6 ? "ipv6" : "ipv4");

  return function addressOf(req) {
    const peer = tidyAddress(req.socket?.remoteAddress);
    if (!peer) return "unknown";
    let stepped = 0;
    if (!within(inside, peer)) {
      if (!within(edge, peer)) return peer;
      stepped = 1;
    }
    const said = String(req.headers?.["x-forwarded-for"] ?? "").split(",").map(tidyAddress);
    let seen = peer;
    for (let i = said.length - 1; i >= 0; i--) {
      // Something that is not an address was not written by a proxy: nothing from there leftward is believed.
      if (!said[i]) break;
      seen = said[i];
      if (within(inside, seen)) continue;
      if (!within(edge, seen) || stepped >= hops) break;
      stepped++;
    }
    return seen;
  };
}
