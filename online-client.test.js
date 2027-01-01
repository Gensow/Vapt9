import test from 'node:test';
import assert from 'node:assert/strict';
import { OnlineClient } from './online-client.js';

class MemoryLocalStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 3;
  static instances = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.listeners = new Map();
    this.sent = [];
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }
  emit(type, event = {}) {
    for (const callback of this.listeners.get(type) ?? []) callback(event);
  }
  open() {
    this.readyState = 1;
    this.emit('open');
  }
  receive(message) {
    this.emit('message', { data: JSON.stringify(message) });
  }
  send(value) { this.sent.push(JSON.parse(value)); }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.closed = true;
    this.emit('close', { code, reason });
  }
}

const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;
const originalLocalStorage = globalThis.localStorage;

test.after(() => {
  globalThis.fetch = originalFetch;
  globalThis.WebSocket = originalWebSocket;
  if (originalLocalStorage === undefined) delete globalThis.localStorage;
  else globalThis.localStorage = originalLocalStorage;
});

test('online client creates a room, stores a session, authenticates over WebSocket, and sends actions without a client-supplied identity', async () => {
  globalThis.localStorage = new MemoryLocalStorage();
  globalThis.WebSocket = FakeWebSocket;
  FakeWebSocket.instances = [];
  globalThis.fetch = async () => new Response(JSON.stringify({
    roomCode: 'A7K29P', playerId: 'host-id', token: 'host-secret-token', name: 'Host', isHost: true,
  }), { status: 201, headers: { 'Content-Type': 'application/json' } });

  const states = [];
  const client = new OnlineClient({ apiBase: 'https://vapt9-online.example.workers.dev', onState: (state) => states.push(state) });
  const created = await client.createRoom('Host');
  assert.equal(created.roomCode, 'A7K29P');
  assert.equal(OnlineClient.readSavedSession().playerId, 'host-id');

  const socket = FakeWebSocket.instances[0];
  assert.match(socket.url, /^wss:\/\/vapt9-online\.example\.workers\.dev\/ws\/rooms\/A7K29P$/);
  socket.open();
  assert.deepEqual(socket.sent[0], { type: 'AUTH', playerId: 'host-id', token: 'host-secret-token' });

  socket.receive({ type: 'STATE', revision: 2, roomCode: 'A7K29P', playerId: 'host-id', view: { phase: 'lobby' }, events: [], onlinePlayerIds: ['host-id'] });
  assert.equal(states.length, 1);
  assert.equal(client.sendAction({ type: 'START_GAME' }), true);
  assert.deepEqual(socket.sent[1], { type: 'ACTION', action: { type: 'START_GAME' } });
  assert.equal('playerId' in socket.sent[1], false);
});

test('online client treats a closed room as terminal and removes the saved session', () => {
  globalThis.localStorage = new MemoryLocalStorage();
  globalThis.WebSocket = FakeWebSocket;
  FakeWebSocket.instances = [];
  const closed = [];
  const client = new OnlineClient({
    apiBase: 'https://vapt9-online.example.workers.dev',
    onRoomClosed: (message, code) => closed.push({ message, code }),
  });
  client.setSession({ roomCode: 'A7K29P', playerId: 'guest-id', token: 'token' });
  client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  socket.receive({ type: 'ERROR', code: 'ROOM_CLOSED', message: 'ホストがルームを閉じました。' });
  assert.equal(client.session, null);
  assert.equal(OnlineClient.readSavedSession(), null);
  assert.equal(socket.closed, true);
  assert.deepEqual(closed, [{ message: 'ホストがルームを閉じました。', code: 'ROOM_CLOSED' }]);
});


test("restoring an expired room clears the stale session instead of reconnecting forever", async () => {
  globalThis.localStorage = new MemoryLocalStorage();
  globalThis.WebSocket = FakeWebSocket;
  FakeWebSocket.instances = [];
  const saved = { roomCode: "A7K29P", playerId: "old-player", token: "old-token", name: "Old" };
  globalThis.localStorage.setItem("vapt9.online.session.v1", JSON.stringify(saved));
  globalThis.fetch = async () => new Response(JSON.stringify({ message: "ルームが見つかりません。" }), { status: 404 });
  const closed = [];
  const client = new OnlineClient({
    apiBase: "https://vapt9-online.example.workers.dev",
    onRoomClosed: (message, code) => closed.push({ message, code }),
  });
  const restored = await client.restoreSession();
  assert.equal(restored, false);
  assert.equal(OnlineClient.readSavedSession(), null);
  assert.equal(FakeWebSocket.instances.length, 0);
  assert.equal(closed[0].code, "ROOM_EXPIRED");
});
