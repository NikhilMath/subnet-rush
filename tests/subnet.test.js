// Run with: node --test
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Subnet = require('../subnet.js');

// A deliberately different way of doing the math (binary strings, no bitwise
// operators) so the tests don't just repeat the implementation's own logic.
function reference(ip, prefix) {
  const bits = ip.split('.').map((o) => Number(o).toString(2).padStart(8, '0')).join('');
  const toIp = (b) => [0, 8, 16, 24].map((i) => parseInt(b.slice(i, i + 8), 2)).join('.');
  const net = bits.slice(0, prefix);
  return {
    network: toIp(net.padEnd(32, '0')),
    broadcast: toIp(net.padEnd(32, '1')),
    mask: toIp(''.padEnd(prefix, '1').padEnd(32, '0')),
    usableHosts: 2 ** (32 - prefix) - 2
  };
}

// Small seeded generator so failures are reproducible.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// One hand-worked answer for every prefix, all for the host 10.37.201.77.
const HAND_WORKED = [
  [16, '255.255.0.0', '10.37.0.0', '10.37.255.255', 65534],
  [17, '255.255.128.0', '10.37.128.0', '10.37.255.255', 32766],
  [18, '255.255.192.0', '10.37.192.0', '10.37.255.255', 16382],
  [19, '255.255.224.0', '10.37.192.0', '10.37.223.255', 8190],
  [20, '255.255.240.0', '10.37.192.0', '10.37.207.255', 4094],
  [21, '255.255.248.0', '10.37.200.0', '10.37.207.255', 2046],
  [22, '255.255.252.0', '10.37.200.0', '10.37.203.255', 1022],
  [23, '255.255.254.0', '10.37.200.0', '10.37.201.255', 510],
  [24, '255.255.255.0', '10.37.201.0', '10.37.201.255', 254],
  [25, '255.255.255.128', '10.37.201.0', '10.37.201.127', 126],
  [26, '255.255.255.192', '10.37.201.64', '10.37.201.127', 62],
  [27, '255.255.255.224', '10.37.201.64', '10.37.201.95', 30],
  [28, '255.255.255.240', '10.37.201.64', '10.37.201.79', 14],
  [29, '255.255.255.248', '10.37.201.72', '10.37.201.79', 6],
  [30, '255.255.255.252', '10.37.201.76', '10.37.201.79', 2]
];

test('the example from the brief: 192.168.10.77/26', () => {
  const d = Subnet.describe('192.168.10.77', 26);
  assert.equal(d.network, '192.168.10.64');
  assert.equal(d.broadcast, '192.168.10.127');
  assert.equal(d.usableHosts, 62);
  assert.equal(d.mask, '255.255.255.192');
  assert.equal(d.blockSize, 64);
  assert.equal(d.firstHost, '192.168.10.65');
  assert.equal(d.lastHost, '192.168.10.126');
  assert.equal(d.ipBits, '11000000101010000000101001001101');
  assert.equal(d.maskBits, '11111111111111111111111111000000');
});

test('hand-worked table covers every prefix from /16 to /30', () => {
  assert.deepEqual(HAND_WORKED.map((row) => row[0]), Array.from({ length: 15 }, (_, i) => i + 16));
});

for (const [prefix, mask, network, broadcast, hosts] of HAND_WORKED) {
  test(`/${prefix}: hand-worked answer for 10.37.201.77`, () => {
    const d = Subnet.describe('10.37.201.77', prefix);
    assert.equal(d.mask, mask);
    assert.equal(d.network, network);
    assert.equal(d.broadcast, broadcast);
    assert.equal(d.usableHosts, hosts);
  });

  test(`/${prefix}: 500 random addresses match the reference math`, () => {
    const rng = seeded(prefix * 7919);
    for (let i = 0; i < 500; i++) {
      const ip = [0, 0, 0, 0].map(() => Math.floor(rng() * 256)).join('.');
      const d = Subnet.describe(ip, prefix);
      const want = reference(ip, prefix);
      assert.equal(d.network, want.network, `${ip}/${prefix} network`);
      assert.equal(d.broadcast, want.broadcast, `${ip}/${prefix} broadcast`);
      assert.equal(d.mask, want.mask, `${ip}/${prefix} mask`);
      assert.equal(d.usableHosts, want.usableHosts, `${ip}/${prefix} usable hosts`);
    }
  });

  test(`/${prefix}: edges of the address space and of a subnet`, () => {
    for (const ip of ['0.0.0.0', '255.255.255.255', '10.37.201.76', '10.37.201.79', '172.31.255.255', '192.168.0.0']) {
      const d = Subnet.describe(ip, prefix);
      const want = reference(ip, prefix);
      assert.equal(d.network, want.network, `${ip}/${prefix} network`);
      assert.equal(d.broadcast, want.broadcast, `${ip}/${prefix} broadcast`);
      // Network and broadcast addresses describe their own subnet.
      assert.equal(Subnet.describe(d.network, prefix).network, d.network);
      assert.equal(Subnet.describe(d.broadcast, prefix).broadcast, d.broadcast);
      assert.equal(d.broadcastInt - d.networkInt + 1, d.totalAddresses);
      assert.equal(d.usableHosts, d.totalAddresses - 2);
    }
  });

  test(`/${prefix}: generated questions, choices, hints and steps are sound`, () => {
    const rng = seeded(prefix + 99);
    for (let i = 0; i < 200; i++) {
      const q = Subnet.randomQuestion([prefix], rng);
      assert.equal(q.prefix, prefix);
      assert.ok(q.ipInt > q.networkInt && q.ipInt < q.broadcastInt, `${q.ip} should be a usable host`);
      const first = Number(q.ip.split('.')[0]);
      assert.ok([10, 172, 192].includes(first), `${q.ip} should be a private address`);

      const choices = Subnet.subnetChoices(q, rng);
      assert.equal(choices.length, 4);
      assert.equal(new Set(choices.map((c) => c.label)).size, 4, 'choices are all different');
      const right = choices.filter((c) => c.correct);
      assert.equal(right.length, 1);
      assert.equal(right[0].label, `${q.network}/${prefix}`);

      const steps = Subnet.steps(q).join(' ');
      for (const fact of [q.mask, q.network, q.broadcast, String(q.usableHosts)]) {
        assert.ok(steps.includes(fact), `steps for ${q.ip}/${prefix} should mention ${fact}`);
        assert.ok(Subnet.explain(q).includes(fact), `explanation for ${q.ip}/${prefix} should mention ${fact}`);
      }
      // Hints nudge; they must never contain the finished answers.
      const hints = Subnet.hints(q);
      assert.equal(hints.length, 3);
      assert.ok(!hints.join(' ').includes(q.network), 'hints do not reveal the network address');
      assert.ok(!hints.join(' ').includes(q.broadcast), 'hints do not reveal the broadcast address');
    }
  });
}

test('block size is 256 minus the interesting mask octet', () => {
  assert.equal(Subnet.describe('10.0.0.1', 17).blockSize, 128);
  assert.equal(Subnet.describe('10.0.0.1', 20).blockSize, 16);
  assert.equal(Subnet.describe('10.0.0.1', 23).blockSize, 2);
  assert.equal(Subnet.describe('10.0.0.1', 27).blockSize, 32);
  assert.equal(Subnet.describe('10.0.0.1', 30).blockSize, 4);
  assert.equal(Subnet.describe('10.0.0.1', 20).octetName, '3rd');
  assert.equal(Subnet.describe('10.0.0.1', 27).octetName, '4th');
});

test('parseIp accepts valid addresses and rejects everything else', () => {
  assert.equal(Subnet.parseIp('192.168.10.77'), 3232238157);
  assert.equal(Subnet.parseIp(' 10.0.0.1 '), 167772161);
  assert.equal(Subnet.parseIp('255.255.255.255'), 4294967295);
  assert.equal(Subnet.parseIp('0.0.0.0'), 0);
  for (const bad of ['', '192.168.10', '192.168.10.256', '1.2.3.4.5', 'a.b.c.d', '192,168,10,77', '1..2.3', '-1.2.3.4']) {
    assert.equal(Subnet.parseIp(bad), null, `"${bad}" should be rejected`);
  }
});

test('formatIp and parseIp round-trip', () => {
  for (const ip of ['0.0.0.0', '10.37.201.77', '172.16.0.1', '192.168.255.254', '255.255.255.255']) {
    assert.equal(Subnet.formatIp(Subnet.parseIp(ip)), ip);
  }
});

test('describe rejects bad input', () => {
  assert.throws(() => Subnet.describe('not an ip', 24));
  assert.throws(() => Subnet.describe('10.0.0.1', 33));
  assert.throws(() => Subnet.describe('10.0.0.1', 24.5));
});
