import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import axios from "axios";
import { OpenCloudSpaces, OpenCloudError } from "open-cloud-spaces";

function client() {
  return new OpenCloudSpaces({
    base_url: "https://example.invalid",
    user: "admin",
    token: "test-token",
    space: "space$root",
  });
}

test("client enforces transport defaults and verifies TLS unless explicitly disabled", () => {
  const spaces = client();
  const defaults = spaces.client.defaults;
  assert.equal(defaults.timeout, 30000);
  assert.equal(defaults.maxRedirects, 0);
  assert.equal(defaults.maxContentLength, 5242880);
  assert.equal(defaults.maxBodyLength, 5242880);
  assert.equal(defaults.httpsAgent.options.rejectUnauthorized, true);
  assert.equal(spaces.rejectUnauthorized, true);
  const local = new OpenCloudSpaces({
    base_url: "https://localhost:9200",
    user: "admin",
    token: "test-token",
    space: "space",
    rejectUnauthorized: false,
  });
  assert.equal(
    local.client.defaults.httpsAgent.options.rejectUnauthorized,
    false,
  );
  assert.equal(local.rejectUnauthorized, false);
});

test("file and folder renames refuse to overwrite an existing destination", async () => {
  const spaces = client();
  const calls = uploadServer(spaces, (config) =>
    config.method === "propfind"
      ? folderProperties(config.url, config.url.endsWith("Reports"))
      : { status: 412 },
  );
  for (const operation of [
    () => spaces.folder.rename("Reports", "Archive"),
    () => spaces.file.rename("report.txt", "archive.txt"),
  ]) {
    const result = await operation();
    assert.equal(result.success, false);
    assert.equal(result.error.code, "PRECONDITION_FAILED");
  }
  assert.ok(
    calls
      .filter((config) => config.method === "move")
      .every((config) => config.headers.get("Overwrite") === "F"),
  );
});

function uploadServer(spaces, respond) {
  const calls = [];
  spaces.client.defaults.adapter = async (config) => {
    calls.push(config);
    const { status = 201, data = "" } = respond(config, calls);
    const response = {
      config,
      status,
      statusText: String(status),
      headers: { "x-request-id": "upload-test" },
      data: Buffer.from(data),
    };
    if (status >= 400)
      throw new axios.AxiosError(
        "Request failed",
        "ERR_BAD_RESPONSE",
        config,
        null,
        response,
      );
    return response;
  };
  return calls;
}

function folderProperties(url, folder = true) {
  return {
    status: 207,
    data: `<d:multistatus xmlns:d="DAV:"><d:response><d:href>${url}</d:href><d:propstat><d:prop><d:resourcetype>${folder ? "<d:collection/>" : ""}</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`,
  };
}

function statsServer(
  spaces,
  {
    quota = { total: 1000, used: 250, remaining: 750, state: "normal" },
    failAt,
    graph = true,
    unknownSize = false,
  } = {},
) {
  return uploadServer(spaces, (config) => {
    if (config.url === failAt) return { status: 403 };
    if (config.method === "get")
      return {
        status: 200,
        data: JSON.stringify(
          graph
            ? {
                id: "space$root",
                name: "Marketing",
                driveType: "project",
                quota,
              }
            : [],
        ),
      };
    assert.equal(config.headers.get("Depth"), "1");
    const root = "/dav/spaces/space%24root/";
    const nested = root + "Reports%20%23/";
    const entry = (path, folder, size, mime) =>
      `<d:response><d:href>${path}</d:href><d:propstat><d:prop><d:resourcetype>${folder ? "<d:collection/>" : ""}</d:resourcetype>${size === null ? "" : `<d:getcontentlength>${size}</d:getcontentlength>`}<d:getcontenttype>${mime}</d:getcontenttype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
    const children =
      config.url === root
        ? entry(nested, true, 999, "") +
          entry(root + "photo.png", false, 100, "image/png")
        : entry(
            nested + "report.pdf",
            false,
            unknownSize ? null : 50,
            "application/pdf",
          ) + entry(nested + "data.bin", false, 0, "application/octet-stream");
    assert.ok([root, nested].includes(config.url));
    return {
      status: 207,
      data: `<d:multistatus xmlns:d="DAV:">${entry(config.url, true, 999, "")}${children}</d:multistatus>`,
    };
  });
}

test("stats reads the configured Graph drive and aggregates nested files without counting the root or folder bytes", async () => {
  const spaces = client();
  const calls = statsServer(spaces);
  const result = await spaces.stats();
  assert.equal(result.success, true);
  assert.deepEqual(
    calls.map(({ method, url }) => [method, url]),
    [
      ["get", "/graph/v1.0/drives/space%24root"],
      ["propfind", "/dav/spaces/space%24root/"],
      ["propfind", "/dav/spaces/space%24root/Reports%20%23/"],
    ],
  );
  assert.equal(calls[0].responseType, "text");
  assert.deepEqual(calls[0].auth, {
    username: "admin",
    password: "test-token",
  });
  assert.equal(result.data.spaceName, "Marketing");
  assert.deepEqual(result.data.storage, {
    totalBytes: 1000,
    usedBytes: 250,
    remainingBytes: 750,
    usagePercentage: 25,
    status: "normal",
  });
  assert.deepEqual(result.data.statistics, { totalFiles: 3, totalFolders: 1 });
  assert.deepEqual(result.data.fileTypes.images, { count: 1, sizeBytes: 100 });
  assert.deepEqual(result.data.fileTypes.documents, {
    count: 1,
    sizeBytes: 50,
  });
  assert.deepEqual(result.data.fileTypes.others, { count: 1, sizeBytes: 0 });
  assert.deepEqual(result.data.fileTypes.audio, { count: 0, sizeBytes: 0 });
  assert.ok(Number.isFinite(Date.parse(result.data.lastSyncedAt)));
  assert.equal(result.status, 200);
  assert.equal(result.requestId, "upload-test");
  assert.ok(!JSON.stringify(result).includes("test-token"));
});

test("stats preserves unknown quota and file sizes instead of reporting false zero totals", async () => {
  const spaces = client();
  statsServer(spaces, {
    quota: { total: 0, used: -1, remaining: "invalid" },
    unknownSize: true,
  });
  const result = await spaces.stats();
  assert.equal(result.success, true);
  assert.deepEqual(result.data.storage, {
    totalBytes: 0,
    usedBytes: null,
    remainingBytes: null,
    usagePercentage: null,
    status: null,
  });
  assert.deepEqual(result.data.fileTypes.documents, {
    count: 1,
    sizeBytes: null,
  });
  assert.equal(result.data.statistics.totalFiles, 3);
  assert.ok(result.warnings.some((w) => w.property === "quota.used"));
  assert.ok(
    result.warnings.some((w) => w.property === "fileTypes.documents.sizeBytes"),
  );
});

test("stats rejects invalid Graph data and stops on Graph or nested listing failures", async () => {
  for (const options of [
    { graph: false },
    { failAt: "/graph/v1.0/drives/space%24root" },
    { failAt: "/dav/spaces/space%24root/Reports%20%23/" },
  ]) {
    const spaces = client();
    const calls = statsServer(spaces, options);
    const result = await spaces.stats();
    assert.equal(result.success, false);
    assert.equal(result.data, null);
    assert.equal(
      result.error.code,
      options.graph === false ? "INVALID_RESPONSE" : "FORBIDDEN",
    );
    if (options.failAt?.startsWith("/graph") || options.graph === false)
      assert.equal(calls.length, 1);
  }
});

test("stats returns zero counts for an empty space", async () => {
  const spaces = client();
  uploadServer(spaces, (config) =>
    config.method === "get"
      ? { status: 200, data: JSON.stringify({ id: "space$root" }) }
      : folderProperties(config.url),
  );
  const result = await spaces.stats();
  assert.equal(result.success, true);
  assert.deepEqual(result.data.statistics, { totalFiles: 0, totalFolders: 0 });
  assert.equal(result.data.storage.totalBytes, null);
  assert.ok(result.warnings.length);
  assert.ok(
    Object.values(result.data.fileTypes).every(
      (type) => type.count === 0 && type.sizeBytes === 0,
    ),
  );
});

test("overwrite false checks the target and preserves conditional PUT failures", async () => {
  const spaces = client();
  const calls = uploadServer(spaces, (config) =>
    config.method === "propfind"
      ? { status: 404 }
      : { status: 412, data: "existing target" },
  );
  const result = await spaces.file.upload({
    destination: "Reports",
    fileName: "hello.txt",
    buffer: Buffer.from("hello"),
    overwrite: false,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, "put");
  assert.equal(calls[1].headers.get("If-None-Match"), "*");
  assert.equal(result.success, false);
  assert.equal(result.status, 412);
  assert.equal(result.error.code, "FILE_ALREADY_EXISTS");
  assert.match(result.error.message, /Reports\/hello.txt/);
  assert.equal(result.requestId, "upload-test");
  assert.equal(result.error.details.content, "existing target");
});

test("overwrite defaults to true and conditional uploads can create new files", async () => {
  const spaces = client();
  const calls = uploadServer(spaces, (config) =>
    config.method === "propfind" ? { status: 404 } : {},
  );
  for (const options of [{}, { overwrite: true }, { overwrite: false }]) {
    const result = await spaces.file.upload({
      destination: "Reports",
      fileName: "hello.txt",
      buffer: Buffer.from("hello"),
      ...options,
    });
    assert.equal(result.success, true);
  }
  assert.deepEqual(
    calls
      .filter((call) => call.method === "put")
      .map((call) => call.headers.get("If-None-Match")),
    [undefined, undefined, "*"],
  );
  assert.equal(calls.filter((call) => call.method === "put").length, 3);
});

test("ensureDestination creates nested missing folders before the conditional upload", async () => {
  const spaces = client();
  const calls = uploadServer(spaces, (config) =>
    config.method === "propfind" ? { status: 404 } : {},
  );
  const result = await spaces.file.upload({
    destination: "Reports/नमस्ते #",
    fileName: "hello.txt",
    buffer: Buffer.from("hello"),
    ensureDestination: true,
    overwrite: false,
  });
  const root = "/dav/spaces/space%24root/Reports";
  const nested = root + "/" + encodeURIComponent("नमस्ते #");
  assert.equal(result.success, true);
  assert.deepEqual(
    calls.map(({ method, url }) => [method, url]),
    [
      ["propfind", nested + "/hello.txt"],
      ["propfind", root],
      ["mkcol", root],
      ["propfind", nested],
      ["mkcol", nested],
      ["put", nested + "/hello.txt"],
    ],
  );
  assert.equal(calls.at(-1).headers.get("If-None-Match"), "*");
});

test("ensureDestination reuses existing folders and never creates the space root", async () => {
  const spaces = client();
  const calls = uploadServer(spaces, (config) =>
    config.method === "propfind" ? folderProperties(config.url) : {},
  );
  for (const destination of ["Reports/2026", ""]) {
    assert.equal(
      (
        await spaces.file.upload({
          destination,
          fileName: "hello.txt",
          buffer: Buffer.from("hello"),
          ensureDestination: true,
        })
      ).success,
      true,
    );
  }
  assert.deepEqual(
    calls.map((call) => call.method),
    ["propfind", "propfind", "put", "put"],
  );
});

test("folder failures and file-in-parent conflicts prevent uploading", async () => {
  for (const scenario of ["permission", "creation", "file", "unconfirmed"]) {
    const spaces = client();
    const calls = uploadServer(spaces, (config) => {
      if (config.method === "mkcol")
        return { status: scenario === "creation" ? 403 : 405 };
      if (scenario === "permission") return { status: 403 };
      if (scenario === "file") return folderProperties(config.url, false);
      return { status: 404 };
    });
    const result = await spaces.file.upload({
      destination: "Reports/2026",
      fileName: "hello.txt",
      buffer: Buffer.from("hello"),
      ensureDestination: true,
    });
    assert.equal(result.success, false);
    assert.equal(
      result.error.code,
      scenario === "file"
        ? "RESOURCE_TYPE_MISMATCH"
        : scenario === "unconfirmed"
          ? "METHOD_NOT_ALLOWED"
          : "FORBIDDEN",
    );
    assert.ok(calls.every((call) => call.method !== "put"));
  }
});

test("concurrent folder creation is accepted only after verifying the folder", async () => {
  for (const status of [405, 409]) {
    const spaces = client();
    let checks = 0;
    const calls = uploadServer(spaces, (config) => {
      if (config.method === "propfind")
        return ++checks === 1 ? { status: 404 } : folderProperties(config.url);
      return { status: config.method === "mkcol" ? status : 201 };
    });
    const result = await spaces.file.upload({
      destination: "Reports",
      fileName: "hello.txt",
      buffer: Buffer.from("hello"),
      ensureDestination: true,
    });
    assert.equal(result.success, true);
    assert.deepEqual(
      calls.map((call) => call.method),
      ["propfind", "mkcol", "propfind", "put"],
    );
  }
});

test("invalid destinations do not create folders or upload", async () => {
  const spaces = client();
  const calls = uploadServer(spaces, () => ({}));
  await assert.rejects(
    spaces.file.upload({
      destination: "Reports/../other",
      fileName: "hello.txt",
      buffer: Buffer.from("hello"),
      ensureDestination: true,
    }),
    TypeError,
  );
  assert.equal(calls.length, 0);
});

test("ESM and CommonJS consumers can construct the client", () => {
  const require = createRequire(import.meta.url);
  assert.ok(
    new (require("open-cloud-spaces").OpenCloudSpaces)({
      base_url: "https://example.invalid",
      user: "admin",
      token: "test-token",
      space: "space",
    }).folder,
  );
  assert.ok(client().file);
});

test("all nine API methods use the correct method, path, authentication and headers", async () => {
  const spaces = client();
  const calls = [];
  spaces.client.defaults.adapter = async (config) => {
    calls.push(config);
    const status = {
      propfind: 207,
      mkcol: 201,
      put: 201,
      get: 200,
      move: 201,
      delete: 204,
    }[config.method];
    return {
      config,
      status,
      statusText: String(status),
      headers: {},
      data:
        config.method === "get"
          ? Buffer.from("hello")
          : config.method === "propfind"
            ? folderProperties(config.url, !config.url.endsWith(".txt")).data
            : "",
    };
  };
  const folder = "parent/नमस्ते #100%";
  const file = "hello #%.txt";
  const renamed = "new #%.txt";
  const root =
    "/dav/spaces/space%24root/parent/" + encodeURIComponent("नमस्ते #100%");
  const filePath = root + "/" + encodeURIComponent(file);
  await spaces.folder.exists(folder);
  await spaces.folder.create(folder);
  await spaces.folder.rename(folder, "new #folder");
  await spaces.folder.delete(folder);
  await spaces.file.exists(`${folder}/${file}`);
  await spaces.file.upload({
    destination: folder,
    fileName: file,
    buffer: Buffer.from("hello"),
  });
  assert.deepEqual(
    await spaces.file.read(`${folder}/${file}`),
    Buffer.from("hello"),
  );
  await spaces.file.rename(`${folder}/${file}`, renamed);
  await spaces.file.delete(`${folder}/${file}`);
  assert.deepEqual(
    calls.map(({ method, url }) => [method, url]),
    [
      ["propfind", root],
      ["mkcol", root],
      ["propfind", root],
      ["move", root],
      ["propfind", root],
      ["delete", root],
      ["propfind", filePath],
      ["put", filePath],
      ["get", filePath],
      ["propfind", filePath],
      ["move", filePath],
      ["propfind", filePath],
      ["delete", filePath],
    ],
  );
  for (const config of calls) {
    assert.deepEqual(config.auth, {
      username: "admin",
      password: "test-token",
    });
    assert.equal(config.headers.get("Authorization"), undefined);
    if (config.method === "propfind")
      assert.equal(config.headers.get("Depth"), "0");
  }
  const moves = calls.filter((config) => config.method === "move");
  assert.equal(
    moves[0].headers.get("Destination"),
    "/dav/spaces/space%24root/new%20%23folder",
  );
  assert.equal(
    moves[1].headers.get("Destination"),
    root + "/" + encodeURIComponent(renamed),
  );
  const put = calls.find((config) => config.method === "put");
  assert.equal(put.headers.get("Content-Type"), "application/octet-stream");
  assert.equal(put.headers.get("Content-Length"), "5");
  assert.deepEqual(put.data, Buffer.from("hello"));
});

test("file reads automatically request binary and return the original Buffer", async () => {
  const spaces = client();
  const bytes = Buffer.from([0, 255, 128, 13, 10]);
  spaces.client.defaults.adapter = async (config) => {
    assert.equal(config.responseType, "arraybuffer");
    return { config, status: 200, statusText: "OK", headers: {}, data: bytes };
  };
  const binary = await spaces.file.read("folder/binary.bin");
  assert.ok(Buffer.isBuffer(binary));
  assert.strictEqual(binary, bytes);
});

test("file reads preserve XML and JSON files without converting their contents", async () => {
  const spaces = client();
  for (const [contentType, content] of [
    ["application/xml", "<root>hello</root>"],
    ["application/json", '{"ok":true}'],
  ]) {
    const bytes = Buffer.from(content);
    spaces.client.defaults.adapter = async (config) => ({
      config,
      status: 200,
      statusText: "OK",
      headers: { "content-type": contentType },
      data: bytes,
    });
    const response = await spaces.file.read("folder/file");
    assert.strictEqual(response, bytes);
  }
});

test("missing resources and authentication errors propagate with status and body", async () => {
  const spaces = client();
  for (const status of [404, 401, 403, 500]) {
    spaces.client.defaults.adapter = async (config) => {
      const response = {
        config,
        status,
        statusText: String(status),
        headers: {},
        data: "server error body",
      };
      throw new axios.AxiosError(
        "Request failed",
        "ERR_BAD_RESPONSE",
        config,
        null,
        response,
      );
    };
    for (const operation of [
      () => spaces.folder.exists("missing"),
      () => spaces.file.exists("missing/file"),
    ]) {
      const result = await operation();
      assert.equal(result.status, status);
      if (status === 404) {
        assert.equal(result.success, true);
        assert.deepEqual(result.data, { exists: false, resource: null });
        assert.equal(result.error, null);
      } else {
        assert.equal(result.success, false);
        assert.equal(result.error.details.content, "server error body");
      }
    }
  }
});

test("folder traversal segments are rejected before sending a request", () => {
  assert.throws(() => client().folder.exists("folder/../other"), TypeError);
});

test("WebDAV XML becomes JSON with namespaces, attributes and repeated properties intact", async () => {
  const spaces = client();
  const xml = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/a&amp;b</d:href><d:propstat><d:prop><d:displayname>00123</d:displayname></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat><d:propstat><d:prop/><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response><d:response><d:href>/second</d:href></d:response></d:multistatus>`;
  spaces.client.defaults.adapter = async (config) => ({
    config,
    status: 207,
    statusText: "Multi-Status",
    headers: { "content-type": "application/xml" },
    data: xml,
  });
  const response = await spaces.client.request({
    method: "PROPFIND",
    url: "/metadata",
  });
  assert.equal(response.status, 207);
  const root = response.data["d:multistatus"];
  assert.equal(root["@_xmlns:d"], "DAV:");
  assert.equal(root["d:response"].length, 2);
  const first = root["d:response"][0];
  assert.equal(first["d:href"], "/a&b");
  assert.equal(first["d:propstat"].length, 2);
  assert.equal(first["d:propstat"][0]["d:prop"]["d:displayname"], "00123");
  assert.equal(first["d:propstat"][1]["d:status"], "HTTP/1.1 404 Not Found");
  assert.deepEqual(JSON.parse(JSON.stringify(response.data)), response.data);
});

test("XML errors are converted without changing their status, including binary error bodies", async () => {
  const spaces = client();
  for (const binary of [false, true]) {
    spaces.client.defaults.adapter = async (config) => {
      const xml =
        '<d:error xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns"><s:Message>Authentication error</s:Message></d:error>';
      const response = {
        config,
        status: 401,
        statusText: "Unauthorized",
        headers: { "content-type": "application/xml" },
        data: binary ? Buffer.from(xml) : xml,
      };
      throw new axios.AxiosError(
        "Unauthorized",
        "ERR_BAD_REQUEST",
        config,
        null,
        response,
      );
    };
    await assert.rejects(spaces.file.read("folder/file"), (error) => {
      assert.ok(error instanceof OpenCloudError);
      assert.equal(error.status, 401);
      assert.equal(
        error.result.error.details["d:error"]["s:Message"],
        "Authentication error",
      );
      return true;
    });
  }
});

test("empty, JSON, text and malformed XML bodies all yield JSON-compatible objects", async () => {
  const spaces = client();
  for (const [data, expected] of [
    ["", {}],
    [null, {}],
    ['{"ok":true}', { ok: true }],
    ['[1,"two"]', [1, "two"]],
    ["true", { value: true }],
    ["plain text", { content: "plain text" }],
    [
      '<root code="007"><value>001</value></root>',
      { root: { value: "001", "@_code": "007" } },
    ],
  ]) {
    spaces.client.defaults.adapter = async (config) => ({
      config,
      status: 201,
      statusText: "Created",
      headers: {},
      data,
    });
    assert.deepEqual(
      (await spaces.folder.create("folder")).data.body,
      expected,
    );
  }
  for (const data of [
    "<root><broken></root>",
    '<!DOCTYPE root [<!ENTITY x "value">]><root>&x;</root>',
  ]) {
    spaces.client.defaults.adapter = async (config) => ({
      config,
      status: 201,
      statusText: "Created",
      headers: { "content-type": "application/xml" },
      data,
    });
    const failure = await spaces.folder.create("folder");
    assert.equal(failure.success, false);
    const result = failure.error.details;
    assert.equal(result.format, "xml");
    assert.equal(result.content, data);
    assert.equal(typeof result.parseError, "string");
    assert.doesNotThrow(() => JSON.stringify(result));
  }
});

test("folder paths are not mistaken for files by exists() or read()", async () => {
  const spaces = client();
  const body =
    '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/spaces/space%24root/hello/test</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>';
  spaces.client.defaults.adapter = async (config) =>
    config.method === "propfind"
      ? {
          config,
          status: 207,
          statusText: "Multi-Status",
          headers: { "content-type": "application/xml" },
          data: Buffer.from(body),
        }
      : {
          config,
          status: 200,
          statusText: "OK",
          headers: { "content-type": "httpd/unix-directory" },
          data: Buffer.from("listing"),
        };

  const asFile = await spaces.file.exists("hello/test");
  assert.equal(asFile.success, true);
  assert.deepEqual(asFile.data, { exists: false, resource: null });
  assert.equal(asFile.error, null);

  const asFolder = await spaces.folder.exists("hello/test");
  assert.equal(asFolder.success, true);
  assert.equal(asFolder.data.exists, true);

  await assert.rejects(spaces.file.read("hello/test"), (error) => {
    assert.ok(error instanceof OpenCloudError);
    assert.equal(error.code, "RESOURCE_TYPE_MISMATCH");
    assert.deepEqual(error.result.error.details, {
      expected: "file",
      actual: "folder",
    });
    return true;
  });
});

test("file paths are not mistaken for folders by folder.exists()", async () => {
  const spaces = client();
  const body =
    '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/spaces/space%24root/hello/test.txt</d:href><d:propstat><d:prop><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>';
  spaces.client.defaults.adapter = async (config) => ({
    config,
    status: 207,
    statusText: "Multi-Status",
    headers: { "content-type": "application/xml" },
    data: Buffer.from(body),
  });
  const asFolder = await spaces.folder.exists("hello/test.txt");
  assert.equal(asFolder.success, true);
  assert.deepEqual(asFolder.data, { exists: false, resource: null });
  assert.equal((await spaces.file.exists("hello/test.txt")).data.exists, true);
});

test("read() exposes response-header metadata without a second request", async () => {
  const spaces = client();
  const bytes = Buffer.from("hello world");
  const calls = [];
  spaces.client.defaults.adapter = async (config) => {
    calls.push(config.method);
    return {
      config,
      status: 200,
      statusText: "OK",
      data: bytes,
      headers: {
        "content-type": 'text/plain; charset="UTF-8"',
        etag: '"abc123"',
        "last-modified": "Thu, 19 Nov 2026 00:00:00 GMT",
        "oc-fileid": "00123",
      },
    };
  };

  const plain = await spaces.file.read("Reports/Hello.TXT");
  assert.ok(Buffer.isBuffer(plain));

  const { bytes: data, resource } = await spaces.file.read(
    "Reports/Hello.TXT",
    { withMetadata: true },
  );
  assert.strictEqual(data, bytes);
  assert.deepEqual(resource, {
    name: "Hello.TXT",
    path: "Reports/Hello.TXT",
    extension: ".txt",
    mimeType: "text/plain",
    charset: "utf-8",
    id: "00123",
    size: 11,
    etag: '"abc123"',
    lastModified: "Thu, 19 Nov 2026 00:00:00 GMT",
  });
  assert.deepEqual(
    calls,
    ["get", "get"],
    "metadata must not cost an extra request",
  );
});

test("download metadata degrades gracefully for extensionless files and bare content types", async () => {
  const spaces = client();
  spaces.client.defaults.adapter = async (config) => ({
    config,
    status: 200,
    statusText: "OK",
    data: Buffer.from(""),
    headers: { "content-type": "application/octet-stream" },
  });
  const { resource } = await spaces.file.read("Reports/.gitignore", {
    withMetadata: true,
  });
  assert.equal(resource.extension, null, "a leading dot is not an extension");
  assert.equal(resource.mimeType, "application/octet-stream");
  assert.equal(resource.charset, null);
  assert.equal(resource.size, 0);
  for (const key of ["id", "etag", "lastModified"])
    assert.equal(resource[key], null);
});

function listingEntry(href, properties = "<d:resourcetype/>", extra = "") {
  return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${properties}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>${extra}</d:response>`;
}
function listingBody(entries) {
  return `<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${entries}</d:multistatus>`;
}

test("folder.list requests Depth 1 and returns immediate files and folders without self", async () => {
  const spaces = client();
  const root = "/dav/spaces/space%24root/Documents";
  const calls = uploadServer(spaces, () => ({
    status: 207,
    data: listingBody(
      listingEntry(
        `${root}/Images/`,
        "<oc:fileid>00123</oc:fileid><d:resourcetype><d:collection/></d:resourcetype><oc:size>204800</oc:size>",
      ) +
        listingEntry(
          `${root}/`,
          "<d:resourcetype><d:collection/></d:resourcetype>",
        ) +
        listingEntry(
          `https://example.invalid${root}/profile%20%23%25.png`,
          "<oc:fileid>FILE_ID</oc:fileid><d:displayname>My picture</d:displayname><d:resourcetype/><d:getcontentlength>102400</d:getcontentlength><d:getcontenttype>image/png</d:getcontenttype><d:getetag>&quot;v1&quot;</d:getetag><d:getlastmodified>Thu, 03 Dec 2026 00:00:00 GMT</d:getlastmodified><oc:permissions>R</oc:permissions>",
        ),
    ),
  }));
  const result = await spaces.folder.list("/Documents/");
  assert.equal(result.success, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, root + "/");
  assert.equal(calls[0].method, "propfind");
  assert.equal(calls[0].headers.get("Depth"), "1");
  assert.equal(calls[0].headers.get("Content-Type"), "application/xml");
  for (const property of [
    "oc:fileid",
    "d:displayname",
    "d:resourcetype",
    "d:getcontentlength",
    "d:getcontenttype",
    "d:getlastmodified",
    "d:getetag",
    "oc:permissions",
    "oc:size",
  ])
    assert.ok(calls[0].data.includes(`<${property}/>`));
  assert.deepEqual(result.data, {
    path: "/Documents/",
    items: [
      {
        id: "00123",
        name: "Images",
        type: "folder",
        path: "/Documents/Images/",
        size: 204800,
        mimeType: null,
        etag: null,
        lastModified: null,
        permissions: null,
      },
      {
        id: "FILE_ID",
        name: "My picture",
        type: "file",
        path: "/Documents/profile #%.png",
        size: 102400,
        mimeType: "image/png",
        etag: '"v1"',
        lastModified: "Thu, 03 Dec 2026 00:00:00 GMT",
        permissions: "R",
      },
    ],
  });
});

test("folder.list supports root, empty folders, Unicode paths and alternative namespaces", async () => {
  const spaces = client();
  for (const path of ["", "/", "नमस्ते #100%/"]) {
    const calls = uploadServer(spaces, (config) => ({
      status: 207,
      data: listingBody(
        listingEntry(
          config.url,
          "<d:resourcetype><d:collection/></d:resourcetype>",
        ),
      )
        .replaceAll("d:", "dav:")
        .replace("xmlns:d=", "xmlns:dav="),
    }));
    const result = await spaces.folder.list(path);
    assert.equal(result.success, true);
    assert.deepEqual(result.data, {
      path: path.startsWith("न") ? "/" + path : "/",
      items: [],
    });
    assert.equal(
      calls[0].url,
      "/dav/spaces/space%24root/" +
        (path.startsWith("न") ? encodeURIComponent("नमस्ते #100%") + "/" : ""),
    );
  }
  uploadServer(spaces, () => ({ status: 207, data: listingBody("") }));
  assert.deepEqual((await spaces.folder.list()).data, { path: "/", items: [] });
});

test("folder.list preserves property warnings and rejects failed or invalid listings", async () => {
  const spaces = client();
  const href = "/dav/spaces/space%24root/file.txt";
  const unavailable =
    "<d:propstat><d:prop><d:getcontenttype/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>";
  uploadServer(spaces, () => ({
    status: 207,
    data: listingBody(
      listingEntry(
        href,
        "<d:resourcetype/><d:getcontentlength>9007199254740992</d:getcontentlength>",
        unavailable,
      ),
    ),
  }));
  const result = await spaces.folder.list();
  assert.equal(result.success, true);
  assert.equal(result.data.items[0].size, null);
  assert.equal(result.data.items[0].mimeType, null);
  assert.deepEqual(
    result.warnings.map((w) => w.code),
    ["PROPERTY_UNAVAILABLE", "INVALID_PROPERTY_VALUE"],
  );
  for (const [status, data, code] of [
    [404, "", "NOT_FOUND"],
    [403, "", "FORBIDDEN"],
    [200, "", "INVALID_RESPONSE"],
    [207, "<broken>", "INVALID_RESPONSE"],
    [
      207,
      listingBody(listingEntry("/dav/spaces/other/file")),
      "INVALID_RESPONSE",
    ],
    [207, listingBody(listingEntry(href + "/nested")), "INVALID_RESPONSE"],
    [
      207,
      listingBody(listingEntry(href) + listingEntry(href)),
      "INVALID_RESPONSE",
    ],
    [
      207,
      listingBody("<d:response><d:propstat/></d:response>"),
      "INVALID_RESPONSE",
    ],
    [
      207,
      listingBody(listingEntry("/dav/spaces/space%24root/")),
      "RESOURCE_TYPE_MISMATCH",
    ],
    [
      207,
      listingBody(
        `<d:response><d:href>${href}</d:href><d:status>HTTP/1.1 403 Forbidden</d:status></d:response>`,
      ),
      "FORBIDDEN",
    ],
  ]) {
    uploadServer(spaces, () => ({ status, data }));
    const failed = await spaces.folder.list();
    assert.equal(failed.success, false, data);
    assert.equal(failed.error.code, code, data);
  }
  const calls = uploadServer(spaces, () => ({}));
  assert.throws(() => spaces.folder.list("a/../b"), TypeError);
  assert.equal(calls.length, 0);
});

test("listing paths round trip from root through nested folders and into file reads", async () => {
  const spaces = client();
  const folderNames = ["Documents", "नमस्ते #100% &", "literal%20name"];
  const fileName = "hello #100% & नमस्ते.txt";
  const calls = uploadServer(spaces, (config) => {
    if (config.method === "get") return { status: 200, data: "original bytes" };
    const segments = config.url
      .split("/")
      .filter(Boolean)
      .slice(3)
      .map(decodeURIComponent);
    const href = config.url;
    const self = listingEntry(
      href,
      "<d:resourcetype><d:collection/></d:resourcetype>",
    );
    const childName = folderNames[segments.length];
    return {
      status: 207,
      data: listingBody(
        self +
          (childName
            ? listingEntry(
                href + encodeURIComponent(childName) + "/",
                "<d:resourcetype><d:collection/></d:resourcetype><d:getcontentlength>0</d:getcontentlength><oc:size>204800</oc:size>",
              )
            : listingEntry(
                href + encodeURIComponent(fileName),
                "<d:resourcetype/><d:getcontentlength>14</d:getcontentlength>",
              )),
      ),
    };
  });
  for (const root of [undefined, "", "/"]) {
    let path = root;
    for (let depth = 0; depth <= folderNames.length; depth++) {
      const result = await spaces.folder.list(path);
      assert.equal(result.success, true);
      assert.equal(result.data.items.length, 1);
      const item = result.data.items[0];
      const isFolder = depth < folderNames.length;
      assert.equal(item.type, isFolder ? "folder" : "file");
      assert.equal(item.name, isFolder ? folderNames[depth] : fileName);
      assert.equal(
        result.data.path,
        "/" + folderNames.slice(0, depth).join("/") + (depth ? "/" : ""),
      );
      assert.equal(
        item.path,
        "/" +
          [...folderNames.slice(0, depth), item.name].join("/") +
          (isFolder ? "/" : ""),
      );
      if (isFolder) {
        assert.equal(
          item.size,
          204800,
          "folders use oc:size rather than getcontentlength 0",
        );
        path = item.path;
      } else {
        assert.equal(
          (await spaces.file.read(item.path)).toString(),
          "original bytes",
        );
        assert.equal(
          calls.at(-1).url,
          "/dav/spaces/space%24root/" +
            [...folderNames, fileName].map(encodeURIComponent).join("/"),
        );
      }
    }
  }
});

test("listing type is always file or folder, with a failure when type is unavailable", async () => {
  const spaces = client();
  for (const props of ["<d:displayname>unknown</d:displayname>", ""]) {
    uploadServer(spaces, () => ({
      status: 207,
      data: listingBody(
        listingEntry("/dav/spaces/space%24root/unknown", props),
      ),
    }));
    const result = await spaces.folder.list();
    assert.equal(result.success, false);
    assert.equal(result.error.code, "INVALID_RESPONSE");
  }
});
