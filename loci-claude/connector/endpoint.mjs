import { pathToFileURL } from "node:url";
// Verify the owner-only discovery file and local listener before reading
// Keychain or authenticating. Never resolve DNS, follow redirects, or use a proxy.
import { open, constants } from "node:fs/promises";
import { execFile } from "node:child_process";
import { join } from "node:path";
import {
  ConnectorError,
  AUTHENTICATION_FAILED,
  KEYCHAIN_FAILED,
  INSPECTION_FAILED,
  STALE,
  UNAVAILABLE,
  object,
} from "./protocol.mjs";

const LIMIT = 16 * 1024;
const SERVICES = new Set([
  "ai.askloci.agent-api",
  "ai.askloci.tester.ai.askloci.agent-api",
  "ai.askloci.enterprise.ai.askloci.agent-api",
]);
const HEX = /^[a-f0-9]{64}$/;
const INVALID =
  "Loci’s connection settings need refreshing. In the intended Loci app, turn Settings → Advanced → Agent Access off and on when no work is running, then run loci_setup again.";
export function endpointPath(env = process.env) {
  if (env.LOCI_AGENT_API_FILE) return env.LOCI_AGENT_API_FILE;
  if (!env.HOME) throw new ConnectorError("The home directory is unavailable.");
  return join(env.HOME, "Library/Application Support/LociRust/agent-api.json");
}

export function parseEndpoint(bytes) {
  let file;
  try {
    file = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new ConnectorError(INVALID, "invalid_connection");
  }
  if (!object(file)) throw new ConnectorError(INVALID, "invalid_connection");
  if (!Number.isInteger(file.pid) || file.pid <= 0 || file.pid > 0xffffffff)
    throw new ConnectorError(STALE, "stale_connection");
  if (file.schema === 2) {
    if (
      Object.hasOwn(file, "token") ||
      typeof file.tls_certificate_der !== "string" ||
      !file.tls_certificate_der ||
      Buffer.from(file.tls_certificate_der, "base64").toString("base64") !== file.tls_certificate_der ||
      !SERVICES.has(file.credential_service) ||
      typeof file.credential_account !== "string" ||
      !HEX.test(file.credential_account)
    )
      throw new ConnectorError(INVALID, "invalid_connection");
  } else if (
    (file.schema !== undefined && file.schema !== 1) ||
    Object.hasOwn(file, "tls_certificate_der") ||
    Object.hasOwn(file, "credential_service") ||
    Object.hasOwn(file, "credential_account") ||
    typeof file.token !== "string" ||
    !/^[a-f\d]{64}$/i.test(file.token)
  ) {
    throw new ConnectorError(INVALID, "invalid_connection");
  }
  let url;
  try {
    url = new URL(file.mcp_url);
  } catch {
    throw new ConnectorError(
      "Invalid Loci MCP address. Refresh Agent Access in the intended Loci app.",
      "invalid_connection",
    );
  }
  if (
    url.protocol !== (file.schema === 2 ? "https:" : "http:") ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/mcp" ||
    url.port === "0"
  ) {
    throw new ConnectorError(
      "The Loci connector accepts only a local loopback MCP address.",
      "invalid_connection",
    );
  }
  if (url.hostname === "localhost") url.hostname = "127.0.0.1";
  if (file.schema === 2)
    return {
      url,
      pid: file.pid,
      pin: file.tls_certificate_der,
      service: file.credential_service,
      account: file.credential_account,
    };
  return { url, token: file.token, pid: file.pid };
}

function fields(record) {
  if (!record.endsWith("\0"))
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  const values = record.slice(0, -1).split("\0");
  if (values.some((value) => !value))
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  return values;
}

export function verifyInspection(endpoint, uid, code, output) {
  if (code === 1 && output.length === 0)
    throw new ConnectorError(STALE, "stale_connection");
  if (code !== 0 || output.length > LIMIT)
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(output);
  } catch {
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  }
  if (!text.endsWith("\n"))
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  const records = text.slice(0, -1).split("\n");
  const processFields = fields(records.shift());
  if (
    processFields.length !== 2 ||
    !/^p\d+$/.test(processFields[0]) ||
    !/^u\d+$/.test(processFields[1])
  )
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  const expected = `${endpoint.url.hostname}:${endpoint.url.port || "80"}`;
  let matched = false;
  if (!records.length)
    throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
  for (const record of records) {
    const values = fields(record);
    const data = new Map(values.map((value) => [value[0], value.slice(1)]));
    if (
      values.length !== 4 ||
      data.size !== 4 ||
      !/^\d+$/.test(data.get("f") ?? "") ||
      data.get("T") !== "ST=LISTEN" ||
      !["IPv4", "IPv6"].includes(data.get("t"))
    )
      throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
    const address = data.get("n");
    if (
      !address ||
      !/^(127\.0\.0\.1|\[::1\]):\d+$/.test(address) ||
      (address.startsWith("[") ? "IPv6" : "IPv4") !== data.get("t")
    )
      throw new ConnectorError(INSPECTION_FAILED, "connection_unverified");
    matched ||= address === expected;
  }
  if (
    Number(processFields[0].slice(1)) !== endpoint.pid ||
    Number(processFields[1].slice(1)) !== uid ||
    !matched
  )
    throw new ConnectorError(STALE, "stale_connection");
}

export function inspectListener(endpoint, uid, signal) {
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/sbin/lsof",
      [
        // Socket ownership needs no filesystem stat/readlink probes.
        "-b",
        // Keep unrelated skipped-filesystem warnings out of the bounded buffer.
        "-w",
        "-nP",
        "-l",
        "-a",
        "-p",
        String(endpoint.pid),
        `-iTCP:${endpoint.url.port || "80"}`,
        "-sTCP:LISTEN",
        "-F0puftnT",
        "-Ts",
      ],
      {
        encoding: "buffer",
        timeout: 5000,
        maxBuffer: LIMIT,
        env: { LC_ALL: "C" },
        signal,
      },
      (error, stdout) => {
        try {
          verifyInspection(endpoint, uid, error ? error.code : 0, stdout);
          resolve();
        } catch (failure) {
          reject(failure);
        }
      },
    );
  });
}

function keychainToken({ service, account }, signal, execute) {
  return new Promise((resolve, reject) => {
    // Never forward a subprocess error, stdout or stderr to the client.
    const fail = () =>
      reject(new ConnectorError(KEYCHAIN_FAILED, "connection_unverified"));
    try {
      execute(
        "/usr/bin/security",
        ["find-generic-password", "-s", service, "-a", account, "-w"],
        {
          encoding: "buffer",
          timeout: 5000,
          maxBuffer: LIMIT,
          env: { LC_ALL: "C" },
          signal,
        },
        (error, stdout, stderr) => {
          if (Buffer.isBuffer(stderr)) stderr.fill(0);
          if (!Buffer.isBuffer(stdout)) return fail();
          const token = error ? "" : stdout.toString("utf8").replace(/\n$/, "");
          stdout.fill(0);
          if (!HEX.test(token)) return fail();
          resolve(token);
        },
      );
    } catch {
      fail();
    }
  });
}

// Each bridge owns one credential. Share an outstanding prompt and remember
// denial or timeout until the connector is restarted, even during discovery.
export class Credentials {
  #entry;
  #blocked = false;
  #rejectedPin;

  async get({ pid, url, pin, service, account }, lookup) {
    const key = JSON.stringify([pid, url.href, pin, service, account]);
    if (this.#blocked) throw new ConnectorError(KEYCHAIN_FAILED, "connection_unverified");
    if (pin === this.#rejectedPin) throw new ConnectorError(AUTHENTICATION_FAILED, "authentication_failed");
    if (this.#entry?.key === key) return this.#entry.promise;
    if (this.#entry?.pending) throw new ConnectorError("Loci is changing connections. Try again.");
    const entry = { key, pin, pending: true };
    this.#entry = entry;
    entry.promise = Promise.resolve().then(lookup).catch(() => {
      this.close();
      throw new ConnectorError(KEYCHAIN_FAILED, "connection_unverified");
    }).finally(() => {
      entry.pending = false;
    });
    return entry.promise;
  }

  reject(pin) {
    if (pin && this.#entry?.pin === pin) {
      this.#entry = undefined;
      this.#rejectedPin = pin;
    }
  }

  close() {
    this.#entry = undefined;
    this.#blocked = true;
  }
}

export async function readEndpoint(
  path,
  signal,
  inspect = inspectListener,
  execute = execFile,
  credentials = new Credentials(),
) {
  let file;
  try {
    signal?.throwIfAborted();
    // Nonblocking open prevents an invalid FIFO from hanging setup. No symlinks.
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch (error) {
    throw new ConnectorError(
      error.code === "ENOENT"
        ? UNAVAILABLE
        : "Cannot read Loci’s connection file. Open Loci and check Settings → Advanced → Agent Access.",
      error.code === "ENOENT" ? "unavailable" : "invalid_connection",
    );
  }
  let endpoint, uid;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > LIMIT)
      throw new ConnectorError(INVALID, "invalid_connection");
    if (
      (info.mode & 0o077) !== 0 ||
      typeof process.getuid !== "function" ||
      info.uid !== process.getuid()
    ) {
      throw new ConnectorError(
        "Loci’s connection file must be readable only by its owner. Refresh Agent Access in the intended Loci app when no work is running.",
        "invalid_connection",
      );
    }
    const bytes = Buffer.alloc(LIMIT + 1);
    let total = 0;
    while (total < bytes.length) {
      const { bytesRead } = await file.read(
        bytes,
        total,
        bytes.length - total,
        null,
      );
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > LIMIT) throw new ConnectorError(INVALID, "invalid_connection");
    endpoint = parseEndpoint(bytes.subarray(0, total));
    uid = info.uid;
  } catch (error) {
    throw error instanceof ConnectorError
      ? error
      : new ConnectorError(
          "Cannot read Loci’s connection file. Check Agent Access in the intended Loci app.",
          "invalid_connection",
        );
  } finally {
    await file.close();
  }
  signal?.throwIfAborted();
  await inspect(endpoint, uid, signal);
  signal?.throwIfAborted();
  if (endpoint.token) return endpoint;
  const token = await credentials.get(endpoint, () =>
    keychainToken(endpoint, signal, execute),
  );
  signal?.throwIfAborted();
  // A Keychain prompt can outlast the original listener.
  await inspect(endpoint, uid, signal);
  signal?.throwIfAborted();
  return { pid: endpoint.pid, url: endpoint.url, pin: endpoint.pin, token };
}

if (
  process.env.NODE_TEST_CONTEXT &&
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const { test } = await import("node:test");
  const { default: assert } = await import("node:assert/strict");
  const { mkdtemp, writeFile, chmod, symlink, rm } = await import(
    "node:fs/promises"
  );
  const { tmpdir } = await import("node:os");
  const data = (url, pid = 42) =>
    Buffer.from(JSON.stringify({ mcp_url: url, pid, token: "a".repeat(64) }));
  test("endpoint accepts only authenticated numeric loopback", () => {
    for (const host of ["127.0.0.1", "localhost", "[::1]"])
      assert.notEqual(
        parseEndpoint(data(`http://${host}:1234/mcp`)).url.hostname,
        "localhost",
      );
    for (const url of [
      "https://127.0.0.1/mcp",
      "http://example.com/mcp",
      "http://u:p@127.0.0.1/mcp",
      "http://127.0.0.1/mcp?x",
      "http://127.0.0.1/mcp#x",
      "http://127.0.0.1/private",
      "http://127.0.0.1:0/mcp",
    ])
      assert.throws(() => parseEndpoint(data(url)), ConnectorError);
    for (const pid of [0, -1, 1.1, "42", null, 0x100000000])
      assert.throws(() => parseEndpoint(data("http://127.0.0.1:12/mcp", pid)));
    for (const bytes of [
      Buffer.from("PRIVATE_CONTENT"),
      Buffer.from("null"),
      Buffer.from([255]),
    ])
      assert.throws(
        () => parseEndpoint(bytes),
        (error) => !error.message.includes("PRIVATE"),
      );
  });
  const v2 = {
    schema: 2,
    pid: 42,
    tls_certificate_der: "ZmFrZQ==",
    mcp_url: "https://127.0.0.1:1234/mcp",
    credential_service: "ai.askloci.agent-api",
    credential_account: "a".repeat(64),
  };
  test("discovery rejects unknown schemas and mixed credentials", () => {
    const parse = (changes) =>
      parseEndpoint(Buffer.from(JSON.stringify({ ...v2, ...changes })));
    for (const changes of [
      { schema: 3 },
      { tls_certificate_der: undefined },
      { mcp_url: "http://127.0.0.1:1234/mcp" },
      { schema: "2" },
      { schema: null },
      { schema: 1, token: "a".repeat(64) },
      { token: "b".repeat(64) },
      { credential_service: "other" },
      { credential_account: "a".repeat(63) },
      { credential_account: "A".repeat(64) },
      { credential_account: ["a".repeat(64)] },
    ])
      assert.throws(() => parse(changes), ConnectorError);
  });
  test("concurrent requests share a prompt and denial stops background retries", async () => {
    const folder = await mkdtemp(join(tmpdir(), "loci-session-"));
    const path = join(folder, "agent-api.json");
    const save = (changes) =>
      writeFile(path, JSON.stringify({ ...v2, ...changes }), { mode: 0o600 });
    let reads = 0;
    let checks = 0;
    let denied = false;
    const session = new Credentials();
    const inspect = async () => { checks++; };
    const execute = (_file, _args, _options, done) => {
      reads++;
      setImmediate(() => done(denied ? new Error("denied") : null, Buffer.from("a".repeat(64))));
    };
    const read = (credentials = session) =>
      readEndpoint(path, undefined, inspect, execute, credentials);
    try {
      await save({});
      await Promise.all([read(), read(), read()]);
      assert.equal(reads, 1);
      assert.equal(checks, 6);
      await save({ tls_certificate_der: "bmV3" });
      await read();
      assert.equal(reads, 2);
      denied = true;
      await save({ pid: 43 });
      await Promise.all([read(), read(), read()].map((request) =>
        assert.rejects(request, /Restart/),
      ));
      denied = false;
      await assert.rejects(read(), /Restart/);
      assert.equal(reads, 3);
      const restarted = new Credentials();
      await read(restarted);
      restarted.reject(v2.tls_certificate_der);
      await assert.rejects(read(restarted), { connectionState: "authentication_failed" });
      assert.equal(reads, 4);
      await save({ tls_certificate_der: "bmV3" });
      await read(restarted);
      assert.equal(reads, 5);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
  test("Keychain lookup follows listener checks and never exposes subprocess errors", async () => {
    const folder = await mkdtemp(join(tmpdir(), "loci-keychain-"));
    const path = join(folder, "agent-api.json");
    const token = "d".repeat(64);
    const save = (file) =>
      writeFile(path, JSON.stringify(file), { mode: 0o600 });
    const order = [];
    const inspect = async (endpoint) => {
      assert.equal(endpoint.token, undefined);
      order.push("inspect");
    };
    try {
      for (const service of SERVICES) {
        await save({ ...v2, credential_service: service });
        const execute = (file, args, options, callback) => {
          order.push("lookup");
          assert.equal(file, "/usr/bin/security");
          assert.deepEqual(args, [
            "find-generic-password",
            "-s",
            service,
            "-a",
            v2.credential_account,
            "-w",
          ]);
          assert.equal(options.encoding, "buffer");
          callback(null, Buffer.from(token + "\n"));
        };
        const found = await readEndpoint(path, undefined, inspect, execute);
        assert.deepEqual(order.splice(0), ["inspect", "lookup", "inspect"]);
        assert.deepEqual(found, {
          url: new URL(v2.mcp_url),
          pin: v2.tls_certificate_der,
          pid: v2.pid,
          token,
        });
      }
      let calls = 0;
      const mock = (text, error = null) => (_file, _args, _options, done) => {
        calls++;
        done(error, Buffer.from(text), Buffer.from(token));
      };
      const refuse = async () => {
        throw new ConnectorError(STALE);
      };
      await assert.rejects(readEndpoint(path, undefined, refuse, mock(token)));
      assert.equal(calls, 0);
      for (const execute of [
        mock(""),
        mock(token.toUpperCase()),
        mock(token + "\n\n"),
        mock(" " + token),
        mock(token, new Error(token)),
        () => {
          throw new Error(token);
        },
      ])
        await assert.rejects(readEndpoint(path, undefined, inspect, execute), {
          message: KEYCHAIN_FAILED,
          connectionState: "connection_unverified",
        });
      let checked = false;
      const changed = async () => {
        if (checked) await refuse();
        checked = true;
      };
      await assert.rejects(readEndpoint(path, undefined, changed, mock(token)), {
        message: STALE,
      });
      const before = calls;
      await save({ schema: 1, mcp_url: v2.mcp_url.replace("https:", "http:"), pid: v2.pid, token });
      const legacy = await readEndpoint(
        path,
        undefined,
        async () => {},
        mock(token),
      );
      assert.equal(legacy.token, token);
      assert.equal(calls, before);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
  test("ownership inspection rejects stale, truncated, duplicate and wrong owner records", () => {
    const endpoint = parseEndpoint(data("http://127.0.0.1:1234/mcp"));
    const good = "p42\0u501\0\nf9\0tIPv4\0n127.0.0.1:1234\0TST=LISTEN\0\n";
    verifyInspection(endpoint, 501, 0, Buffer.from(good));
    for (const bad of [
      "",
      good.slice(0, -1),
      good.replace("p42", "p43"),
      good.replace("u501", "u502"),
      good.replace(":1234", ":1235"),
      good.replace("f9\0", "f9\0f10\0"),
      good.replace("IPv4", "IPv6"),
      good.replace("ST=LISTEN", "ST=CLOSED"),
      good.replace("n127.0.0.1", "n*"),
    ])
      assert.throws(() => verifyInspection(endpoint, 501, 0, Buffer.from(bad)));
    assert.throws(() => verifyInspection(endpoint, 501, 1, Buffer.alloc(0)), {
      message: STALE,
    });
    assert.throws(() => verifyInspection(endpoint, 501, 2, Buffer.alloc(0)), {
      message: INSPECTION_FAILED,
    });
  });
  test("file permissions, size, type and symlinks are checked before inspection", async () => {
    const folder = await mkdtemp(join(tmpdir(), "loci-endpoint-"));
    const path = join(folder, "agent-api.json");
    let count = 0;
    const inspect = async () => {
      count++;
    };
    try {
      await assert.rejects(readEndpoint(path, undefined, inspect));
      await writeFile(path, data("http://127.0.0.1:1234/mcp"), { mode: 0o600 });
      await readEndpoint(path, undefined, inspect);
      assert.equal(count, 1);
      await chmod(path, 0o644);
      await assert.rejects(readEndpoint(path, undefined, inspect));
      await chmod(path, 0o600);
      await symlink(path, join(folder, "link"));
      await assert.rejects(
        readEndpoint(join(folder, "link"), undefined, inspect),
      );
      await writeFile(path, "x".repeat(LIMIT + 1));
      await assert.rejects(readEndpoint(path, undefined, inspect));
      await assert.rejects(readEndpoint(folder, undefined, inspect));
      assert.equal(count, 1);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
  test("real system inspector accepts the owner and refuses a stale PID", async () => {
    const { fixture } = await import("./testing.mjs");
    const f = await fixture();
    try {
      await f.write();
      assert.equal((await readEndpoint(f.path)).pid, process.pid);
      await writeFile(f.path, data(f.url, 0xffffffff));
      await assert.rejects(readEndpoint(f.path), ConnectorError);
      assert.equal(f.requests.length, 0);
    } finally {
      await f.close();
    }
  });
}
