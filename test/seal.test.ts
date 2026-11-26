// Sealed-engine plan, step D: what the relay passes, how it reads a destination, the rules, the exposure report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dnsAnswer, dnsQuestionOf, httpHostOf, isPublicAddress, publicAddressOf, serverNameOf } from '../src/relay.ts';
import { sealScript } from '../src/machine.ts';
import { parseWideListeners } from '../src/exposure.ts';

test('only public internet addresses are public', () => {
  for (const ip of ['1.1.1.1', '140.82.112.3', '8.8.8.8', '2606:4700:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of ['127.0.0.1', '10.113.99.3', '192.168.64.1', '172.16.0.1', '172.31.255.255', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd66:9ce7:4d97:d00d::1', '::ffff:192.168.1.1', '::ffff:127.0.0.1', '2001:db8::1', '2002:c0a8:101::1', 'not-an-ip']) assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress('172.32.0.1'), true);
  assert.equal(isPublicAddress('::ffff:1.1.1.1'), true);
});

test('a name is passed only when everything it resolves to is public', async () => {
  const lookup = (map: Record<string, string[]>) => async (h: string) => { if (!map[h]) throw new Error('ENOTFOUND'); return map[h]!; };
  assert.deepEqual(await publicAddressOf('github.com', lookup({ 'github.com': ['140.82.112.3'] })), { address: '140.82.112.3' });
  assert.deepEqual(await publicAddressOf('Dual.Example.', lookup({ 'dual.example': ['2606:4700::1', '1.1.1.1'] })), { address: '1.1.1.1' });
  assert.ok('refused' in await publicAddressOf('rebind.example', lookup({ 'rebind.example': ['1.1.1.1', '192.168.64.1'] })));
  assert.ok('refused' in await publicAddressOf('mac.example', lookup({ 'mac.example': ['127.0.0.1'] })));
  assert.ok('refused' in await publicAddressOf('nowhere.example', lookup({})));
  assert.ok('refused' in await publicAddressOf('localhost', lookup({ localhost: ['1.1.1.1'] })), 'a single-label name is never public');
  assert.ok('refused' in await publicAddressOf('192.168.64.1', lookup({})));
  assert.ok('refused' in await publicAddressOf('host.docker.internal/../x', lookup({})));
  assert.deepEqual(await publicAddressOf('1.1.1.1', lookup({})), { address: '1.1.1.1' });
});

/** A minimal TLS 1.2 ClientHello carrying `name` as its server name (or none). */
function clientHello(name: string | null): Buffer {
  const sni = name === null ? Buffer.alloc(0) : (() => {
    const n = Buffer.from(name, 'ascii');
    const entry = Buffer.concat([Buffer.from([0]), Buffer.from([n.length >> 8, n.length & 255]), n]);
    const list = Buffer.concat([Buffer.from([entry.length >> 8, entry.length & 255]), entry]);
    return Buffer.concat([Buffer.from([0, 0, list.length >> 8, list.length & 255]), list]);
  })();
  const other = Buffer.from([0x00, 0x17, 0x00, 0x00]); // an unrelated extension first
  const exts = Buffer.concat([other, sni]);
  const body = Buffer.concat([Buffer.from([3, 3]), Buffer.alloc(32, 7), Buffer.from([0]), Buffer.from([0, 2, 0x13, 0x01]), Buffer.from([1, 0]), Buffer.from([exts.length >> 8, exts.length & 255]), exts]);
  const hs = Buffer.concat([Buffer.from([1, 0, body.length >> 8, body.length & 255]), body]);
  return Buffer.concat([Buffer.from([0x16, 3, 1, hs.length >> 8, hs.length & 255]), hs]);
}

test('the server name is read from a TLS hello, whole or in pieces', () => {
  const hello = clientHello('registry.npmjs.org');
  assert.equal(serverNameOf(hello), 'registry.npmjs.org');
  assert.equal(serverNameOf(hello.subarray(0, 3)), 'more');
  assert.equal(serverNameOf(hello.subarray(0, hello.length - 4)), 'more');
  assert.equal(serverNameOf(clientHello(null)), null);
  assert.equal(serverNameOf(Buffer.from('GET / HTTP/1.1\r\n\r\n')), null, 'not TLS');
  assert.equal(serverNameOf(Buffer.from([0x16, 3, 1, 0xff, 0xff, 1])), null, 'a record longer than TLS allows');
});

test('the host is read from an HTTP request head', () => {
  assert.equal(httpHostOf(Buffer.from('GET / HTTP/1.1\r\nUser-Agent: x\r\nHost: example.com\r\n\r\n')), 'example.com');
  assert.equal(httpHostOf(Buffer.from('GET / HTTP/1.1\r\nhost: example.com:8080\r\n\r\nbody')), 'example.com');
  assert.equal(httpHostOf(Buffer.from('GET / HTTP/1.1\r\nHost: [2606:4700::1]:80\r\n\r\n')), '2606:4700::1');
  assert.equal(httpHostOf(Buffer.from('GET / HTTP/1.1\r\nHost: exam')), 'more');
  assert.equal(httpHostOf(Buffer.from('GET / HTTP/1.0\r\n\r\n')), null);
});

test('the rules point 443, 80 and DNS at the relay and leave private ranges alone', () => {
  const s = sealScript({ address: '192.168.129.1', tls: 50001, http: 50002, dns: 50003 });
  assert.match(s, /-p udp -d \$GW --dport 53 -j DNAT --to-destination \$GW:\$DNS/);
  assert.match(s, /--dport 443 -j DNAT --to-destination \$GW:\$TLS/);
  assert.match(s, /--dport 80 -j DNAT --to-destination \$GW:\$HTTP/);
  assert.match(s, /GW=192\.168\.129\.1; TLS=50001; HTTP=50002; DNS=50003/);
  assert.ok(s.indexOf('--dport 53') < s.indexOf('-j RETURN'), 'DNS is redirected before the private ranges return');
  assert.match(s, /COOLIFY_GUARD -d \$n -j REJECT/);
  assert.match(s, /COOLIFY_SEAL_FWD -p tcp --dport 443 -j REDIRECT --to-ports 15443/, 'containers go through the forwarder in the machine');
  assert.match(s, /socat TCP-LISTEN:15443,fork,reuseaddr TCP:\$GW:\$TLS/);
});

test('a DNS question is read and answered with public A records only in the caller\'s shape', () => {
  const name = Buffer.concat(['dl', 'google', 'com'].map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])));
  const query = Buffer.concat([Buffer.from([0xab, 0xcd, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), name, Buffer.from([0, 0, 1, 0, 1])]);
  const q = dnsQuestionOf(query)!;
  assert.deepEqual([q.name, q.type, q.end], ['dl.google.com', 1, query.length]);
  const answer = dnsAnswer(query, q.end, ['142.250.207.14']);
  assert.equal(answer.readUInt16BE(0), 0xabcd);
  assert.equal(answer[2]! & 0x80, 0x80, 'marked as a response');
  assert.equal(answer.readUInt16BE(6), 1);
  assert.deepEqual([...answer.subarray(answer.length - 4)], [142, 250, 207, 14]);
  const none = dnsAnswer(query, q.end, [], 3);
  assert.deepEqual([none[3]! & 0x0f, none.readUInt16BE(6), none.length], [3, 0, query.length]);
  assert.equal(dnsQuestionOf(answer), null, 'a response is not a question');
  assert.equal(dnsQuestionOf(query.subarray(0, 20)), null, 'truncated');
});

test('the exposure report lists what listens on every address, not loopback-only services nor this process', () => {
  const netstat = [
    'Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)          rxbytes      txbytes  rhiwat  shiwat          process:pid    state  options',
    'tcp46      0      0  *.11434                *.*                    LISTEN                 0            0  131072  131072           ollama:87109  00100 00000006 0 0 0 1 0 0',
    'tcp4       0      0  *.5000                 *.*                    LISTEN                 0            0  131072  131072    ControlCenter:84534  00100 00000006 0 0 0 1 0 0',
    'tcp6       0      0  *.5000                 *.*                    LISTEN                 0            0  131072  131072    ControlCenter:84534  00100 00000006 0 0 0 1 0 0',
    'tcp4       0      0  127.0.0.1.8389         *.*                    LISTEN                 0            0  131072  131072             node:4242   00100 00000006 0 0 0 1 0 0',
    'tcp4       0      0  *.80                   *.*                    LISTEN                 0            0  131072  131072             node:4242   00100 00000006 0 0 0 1 0 0',
    'tcp4       0      0  10.0.0.5.52011         1.1.1.1.443            ESTABLISHED            0            0  131072  131072           Safari:77     00100 00000006 0 0 0 1 0 0',
  ].join('\n');
  assert.deepEqual(parseWideListeners(netstat, 4242), [{ port: 5000, process: 'ControlCenter' }, { port: 11434, process: 'ollama' }]);
});
