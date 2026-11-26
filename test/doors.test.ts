// Loopback doors (sealed-engine plan, step B): which published ports get a door, and who a door lets through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { doorList, parsePublishedPorts, stopDoors, openDoorForTest } from '../src/doors.ts';

test('published TCP ports are read from docker ps; UDP and unpublished ports are not', () => {
  assert.deepEqual(parsePublishedPorts([
    '0.0.0.0:18089->80/tcp, [::]:18089->80/tcp',
    '80/tcp',
    '0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp, 0.0.0.0:443->443/udp, 0.0.0.0:8080->8080/tcp',
    '0.0.0.0:5353->53/udp',
    '',
  ]), [80, 443, 8080, 18089]);
});

test('a published range gives one port per number', () => {
  assert.deepEqual(parsePublishedPorts(['0.0.0.0:9000-9002->9000-9002/tcp']), [9000, 9001, 9002]);
});

test('a port already taken on this Mac gets a door on a free port instead', async () => {
  const taken = createServer();
  await new Promise<void>((r) => taken.listen(0, '127.0.0.1', () => r()));
  const port = (taken.address() as { port: number }).port;
  await openDoorForTest(port);
  const door = doorList().find((d) => d.port === port)!;
  assert.equal(door.state, 'open');
  assert.notEqual(door.local, port);
  stopDoors(); taken.close();
});
