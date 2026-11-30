import { test } from "node:test";
import assert from "node:assert/strict";
import net from "net";
import { scanBuffer } from "../utils/clamav.js";

// A tiny stand-in for clamd that speaks the INSTREAM protocol.
const fakeClamd = (decide) =>
  new Promise((resolve) => {
    const received = { bytes: 0, command: "" };
    const server = net.createServer((socket) => {
      let buf = Buffer.alloc(0);
      let commandSeen = false;
      socket.on("data", (data) => {
        buf = Buffer.concat([buf, data]);
        if (!commandSeen) {
          const i = buf.indexOf(0);
          if (i === -1) return;
          received.command = buf.subarray(0, i).toString();
          buf = buf.subarray(i + 1);
          commandSeen = true;
        }
        while (buf.length >= 4) {
          const len = buf.readUInt32BE(0);
          if (len === 0) return socket.end(decide(received));
          if (buf.length < 4 + len) return;
          received.bytes += len;
          buf = buf.subarray(4 + len);
        }
      });
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, received }));
  });

test("clean file: INSTREAM protocol is followed and all bytes are streamed", async () => {
  const { server, port, received } = await fakeClamd(() => "stream: OK\0");
  try {
    const r = await scanBuffer(Buffer.alloc(200_000, 1), { host: "127.0.0.1", port });
    assert.deepEqual(r, { clean: true });
    assert.equal(received.command, "zINSTREAM");
    assert.equal(received.bytes, 200_000);
  } finally { server.close(); }
});

test("infected file is reported with its signature", async () => {
  const { server, port } = await fakeClamd(() => "stream: Eicar-Test-Signature FOUND\0");
  try {
    assert.deepEqual(await scanBuffer(Buffer.from("x"), { host: "127.0.0.1", port }), { clean: false, signature: "Eicar-Test-Signature" });
  } finally { server.close(); }
});

test("scanner errors, odd answers, an unreachable scanner and timeouts all reject (callers fail closed)", async () => {
  const bad = await fakeClamd(() => "INSTREAM size limit exceeded. ERROR\0");
  try { await assert.rejects(() => scanBuffer(Buffer.from("x"), { host: "127.0.0.1", port: bad.port }), /Unexpected scanner response/); } finally { bad.server.close(); }

  const closed = await fakeClamd(() => "");
  const closedPort = closed.port;
  closed.server.close();
  await assert.rejects(() => scanBuffer(Buffer.from("x"), { host: "127.0.0.1", port: closedPort, timeoutMs: 1000 }));

  const silent = net.createServer(() => {});
  await new Promise((r) => silent.listen(0, "127.0.0.1", r));
  try { await assert.rejects(() => scanBuffer(Buffer.from("x"), { host: "127.0.0.1", port: silent.address().port, timeoutMs: 200 }), /timed out/); } finally { silent.close(); }
});
