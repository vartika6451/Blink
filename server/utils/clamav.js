// utils/clamav.js
// Minimal clamd client (INSTREAM). Optional: used only when CLAMAV_HOST is configured.
import net from "net";

/**
 * @returns {Promise<{clean: boolean, signature?: string}>}
 * Rejects when the scanner is unreachable, times out, or answers with an error. Callers must fail closed.
 */
export const scanBuffer = (buffer, { host, port = 3310, timeoutMs = 15000 }) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let response = "";
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("Virus scan timed out")), timeoutMs);

    socket.on("error", (err) => finish(reject, err));
    socket.on("data", (chunk) => {
      response += chunk.toString("utf8");
    });
    socket.on("end", () => {
      const text = response.replace(/\0/g, "").trim();
      if (/\bOK$/.test(text)) return finish(resolve, { clean: true });
      const found = text.match(/: (.+) FOUND$/);
      if (found) return finish(resolve, { clean: false, signature: found[1] });
      return finish(reject, new Error(`Unexpected scanner response: ${text.slice(0, 80)}`));
    });

    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      const CHUNK = 64 * 1024;
      for (let offset = 0; offset < buffer.length; offset += CHUNK) {
        const part = buffer.subarray(offset, offset + CHUNK);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(part.length);
        socket.write(size);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4)); // zero-length chunk ends the stream
    });
  });
