/*
 * subnet.js — all the IPv4 subnet math for Subnet Rush.
 * No DOM access in here, so it runs in the browser (window.Subnet)
 * and in Node (require('./subnet.js')) for the tests.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Subnet = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ORDINALS = ['1st', '2nd', '3rd', '4th'];

  /** "192.168.10.77" -> unsigned 32-bit integer, or null if it is not a valid IPv4 address. */
  function parseIp(text) {
    var m = /^\s*(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*$/.exec(String(text));
    if (!m) return null;
    var value = 0;
    for (var i = 1; i <= 4; i++) {
      var octet = Number(m[i]);
      if (octet > 255) return null;
      value = value * 256 + octet;
    }
    return value;
  }

  /** Unsigned 32-bit integer -> "192.168.10.77". */
  function formatIp(value) {
    return octets(value).join('.');
  }

  function octets(value) {
    return [
      Math.floor(value / 16777216) % 256,
      Math.floor(value / 65536) % 256,
      Math.floor(value / 256) % 256,
      value % 256
    ];
  }

  /** Prefix length (0-32) -> subnet mask as an unsigned 32-bit integer. */
  function maskFor(prefix) {
    if (prefix <= 0) return 0;
    return (0xffffffff << (32 - prefix)) >>> 0;
  }

  /** Unsigned 32-bit integer -> 32-character string of 0s and 1s. */
  function toBits(value) {
    var bits = (value >>> 0).toString(2);
    while (bits.length < 32) bits = '0' + bits;
    return bits;
  }

  /** Number of addresses a host can actually use in a subnet of this size. */
  function usableHosts(prefix) {
    var hostBits = 32 - prefix;
    if (hostBits === 0) return 1; // /32: a single host route
    if (hostBits === 1) return 2; // /31: point-to-point link (RFC 3021)
    return Math.pow(2, hostBits) - 2;
  }

  /**
   * Everything worth knowing about the subnet that `ip` sits in.
   * `ip` may be a dotted string or an unsigned integer.
   */
  function describe(ip, prefix) {
    var ipInt = typeof ip === 'number' ? ip >>> 0 : parseIp(ip);
    if (ipInt === null) throw new Error('Invalid IPv4 address: ' + ip);
    if (!(prefix >= 0 && prefix <= 32) || prefix % 1 !== 0) {
      throw new Error('Invalid prefix length: ' + prefix);
    }

    var mask = maskFor(prefix);
    var network = (ipInt & mask) >>> 0;
    var broadcast = (network | ~mask) >>> 0;
    var hostBits = 32 - prefix;

    // The "interesting" octet is the last one the mask reaches into.
    // 256 minus the mask's value there is the block size (the "magic number").
    var octetIndex = prefix === 0 ? 0 : Math.floor((prefix - 1) / 8);
    var maskOctet = octets(mask)[octetIndex];

    return {
      ip: formatIp(ipInt),
      ipInt: ipInt,
      prefix: prefix,
      mask: formatIp(mask),
      maskInt: mask,
      network: formatIp(network),
      networkInt: network,
      broadcast: formatIp(broadcast),
      broadcastInt: broadcast,
      firstHost: formatIp(hostBits >= 2 ? network + 1 : network),
      lastHost: formatIp(hostBits >= 2 ? broadcast - 1 : broadcast),
      hostBits: hostBits,
      usableHosts: usableHosts(prefix),
      totalAddresses: Math.pow(2, hostBits),
      blockSize: 256 - maskOctet,
      octetIndex: octetIndex,
      octetName: ORDINALS[octetIndex],
      maskOctet: maskOctet,
      ipBits: toBits(ipInt),
      maskBits: toBits(mask)
    };
  }

  /** One or two plain sentences on how to get from the IP to the answers. */
  function explain(d) {
    var hosts = '2^' + d.hostBits + ' − 2 = ' + d.usableHosts;
    if (d.prefix % 8 === 0) {
      var n = d.prefix / 8;
      return 'A /' + d.prefix + ' mask (' + d.mask + ') ends exactly on an octet boundary, so the first ' +
        n + (n === 1 ? ' octet is' : ' octets are') + ' the network and everything after is host bits. ' +
        'Set the host bits to all 0s for the network (' + d.network + ') and all 1s for the broadcast (' +
        d.broadcast + '), leaving ' + hosts + ' usable hosts.';
    }
    var ipOctet = octets(d.ipInt)[d.octetIndex];
    var start = octets(d.networkInt)[d.octetIndex];
    var next = start + d.blockSize;
    return 'A /' + d.prefix + ' mask is ' + d.mask + ', so subnets step by ' + d.blockSize + ' in the ' +
      d.octetName + ' octet (256 − ' + d.maskOctet + ' = ' + d.blockSize + '). ' +
      ipOctet + ' lands in the block that starts at ' + start + ', so the network is ' + d.network +
      ', the broadcast is ' + d.broadcast + ' (the last address before the next block' +
      (next < 256 ? ' at ' + next : '') + '), and ' + hosts + ' hosts are usable.';
  }

  /** The block starts near the answer, as text: "0, 64, 128, 192" or "…, 72, 76, 80, …". */
  function blockStarts(d) {
    var size = d.blockSize;
    var start = octets(d.networkInt)[d.octetIndex];
    var list = [];
    if (256 / size <= 8) {
      for (var v = 0; v < 256; v += size) list.push(v);
      return list.join(', ');
    }
    var from = Math.max(0, start - size);
    var to = Math.min(256 - size, start + 2 * size);
    for (var w = from; w <= to; w += size) list.push(w);
    return (from > 0 ? '…, ' : '') + list.join(', ') + (to < 256 - size ? ', …' : '');
  }

  /** The full method for one question, as a short list of beginner-friendly steps. */
  function steps(d) {
    var out = [];
    var hostLine = 'Usable hosts: ' + d.hostBits + ' host bits give 2^' + d.hostBits + ' = ' + d.totalAddresses +
      ' addresses. Take away 2 (the network and broadcast addresses can\'t be given to a device) and you get ' +
      d.usableHosts + '.';
    out.push('/' + d.prefix + ' means the first ' + d.prefix + ' of the 32 bits name the network and the last ' +
      d.hostBits + ' are left for hosts. Written as a mask, that is ' + d.mask + '.');

    if (d.prefix % 8 === 0) {
      var n = d.prefix / 8;
      out.push('The mask ends exactly at the end of the ' + ORDINALS[n - 1] + ' octet, so no arithmetic is needed: the first ' +
        n + (n === 1 ? ' octet stays' : ' octets stay') + ' as they are.');
      out.push('Network address: set everything after that to 0 → ' + d.network + '.');
      out.push('Broadcast address: set everything after that to 255 → ' + d.broadcast + '.');
      out.push(hostLine);
      return out;
    }

    var ipOctet = octets(d.ipInt)[d.octetIndex];
    var start = octets(d.networkInt)[d.octetIndex];
    var next = start + d.blockSize;
    var after = d.octetIndex < 3;
    out.push('The mask stops partway through the ' + d.octetName + ' octet (' + d.maskOctet + '), so that is the octet to work on. ' +
      'Block size = 256 − ' + d.maskOctet + ' = ' + d.blockSize + ', so subnets start at ' + blockStarts(d) + '.');
    out.push('The IP\'s ' + d.octetName + ' octet is ' + ipOctet + '. The biggest block start that is not above ' + ipOctet +
      ' is ' + start + ', so the network address is ' + d.network +
      (after ? ' (octets after it become 0).' : '.'));
    out.push((next < 256 ? 'The next block starts at ' + next + ', so the broadcast is the last address before it: '
      : 'This is the last block, so the broadcast is the very last address: ') + d.broadcast +
      (after ? ' (octets after it become 255).' : '.'));
    out.push(hostLine);
    return out;
  }

  /** Three nudges of increasing strength that stop short of giving the answers away. */
  function hints(d) {
    var first = '/' + d.prefix + ' is the mask ' + d.mask + ': the first ' + d.prefix + ' bits are network, the last ' +
      d.hostBits + ' are host.';
    var second;
    if (d.prefix % 8 === 0) {
      var n = d.prefix / 8;
      second = 'The mask ends on an octet boundary. Keep the first ' + n + (n === 1 ? ' octet' : ' octets') +
        ', then use all 0s for the network and all 255s for the broadcast.';
    } else {
      second = 'Block size = 256 − ' + d.maskOctet + ' = ' + d.blockSize + ' in the ' + d.octetName +
        ' octet, so blocks start at ' + blockStarts(d) + '. Which block holds ' + octets(d.ipInt)[d.octetIndex] +
        '? Its start is the network; one below the next start is the broadcast.';
    }
    var third = 'Usable hosts = 2^(host bits) − 2. Here that is 2^' + d.hostBits + ' − 2.';
    return [first, second, third];
  }

  function pick(list, rng) {
    return list[Math.floor(rng() * list.length)];
  }

  /** A random address from the RFC 1918 private ranges. */
  function randomPrivateIp(rng) {
    var r = Math.floor(rng() * 3);
    var a, b;
    if (r === 0) { a = 10; b = Math.floor(rng() * 256); }
    else if (r === 1) { a = 172; b = 16 + Math.floor(rng() * 16); }
    else { a = 192; b = 168; }
    return ((a * 256 + b) * 256 + Math.floor(rng() * 256)) * 256 + Math.floor(rng() * 256);
  }

  /**
   * A random question: a private host address (never the network or
   * broadcast address itself) with one of the given prefix lengths.
   */
  function randomQuestion(prefixes, rng) {
    rng = rng || Math.random;
    var prefix = pick(prefixes, rng);
    var d;
    do {
      d = describe(randomPrivateIp(rng), prefix);
    } while (d.hostBits >= 2 && (d.ipInt === d.networkInt || d.ipInt === d.broadcastInt));
    return d;
  }

  /**
   * Multiple-choice options for "which subnet is this host in?":
   * the right subnet plus three of its same-sized neighbours, shuffled.
   * Returns [{ label: "10.0.0.64/26", correct: true|false }, ...].
   */
  function subnetChoices(d, rng) {
    rng = rng || Math.random;
    var size = d.totalAddresses;
    var neighbours = [];
    for (var k = -3; k <= 3; k++) {
      var candidate = d.networkInt + k * size;
      if (k !== 0 && candidate >= 0 && candidate <= 0xffffffff) neighbours.push(candidate);
    }
    var options = [{ label: d.network + '/' + d.prefix, correct: true }];
    while (options.length < 4 && neighbours.length) {
      var i = Math.floor(rng() * neighbours.length);
      options.push({ label: formatIp(neighbours.splice(i, 1)[0]) + '/' + d.prefix, correct: false });
    }
    for (var j = options.length - 1; j > 0; j--) { // Fisher-Yates shuffle
      var s = Math.floor(rng() * (j + 1));
      var tmp = options[j]; options[j] = options[s]; options[s] = tmp;
    }
    return options;
  }

  return {
    parseIp: parseIp,
    formatIp: formatIp,
    maskFor: maskFor,
    toBits: toBits,
    usableHosts: usableHosts,
    describe: describe,
    explain: explain,
    steps: steps,
    hints: hints,
    randomQuestion: randomQuestion,
    subnetChoices: subnetChoices
  };
});
