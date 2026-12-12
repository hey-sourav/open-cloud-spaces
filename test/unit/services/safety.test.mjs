import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import axios from "axios";
import { OpenCloudSpaces, OpenCloudError, ERROR_CODE } from "open-cloud-spaces";

const fileXml = readFileSync(
  new URL("../../fixtures/webdav/file.xml", import.meta.url),
  "utf8",
);
const folderXml = readFileSync(
  new URL("../../fixtures/webdav/folder.xml", import.meta.url),
  "utf8",
);
function client(config = {}) {
  return new OpenCloudSpaces({
    base_url: "https://example.invalid",
    user: "u",
    token: "secret",
    space: "space",
    ...config,
  });
}
function server(spaces, respond) {
  const calls = [];
  spaces.client.defaults.adapter = async (config) => {
    calls.push(config);
    return {
      config,
      status: 200,
      headers: {},
      data: Buffer.alloc(0),
      ...respond(config),
    };
  };
  return calls;
}

for (const root of ["", "/", "///"]) {
  test(`space root mutations are blocked locally: ${JSON.stringify(root)}`, async () => {
    const spaces = client();
    const calls = server(spaces, () => ({}));
    for (const operation of [
      () => spaces.folder.delete(root),
      () => spaces.folder.rename(root, "new"),
      () => spaces.folder.rename("old", root),
      () => spaces.file.delete(root),
      () => spaces.file.rename(root, "new"),
      () => spaces.folder.create(root),
    ]) {
      const result = await operation();
      assert.equal(result.success, false);
      assert.equal(result.error.code, ERROR_CODE.ROOT_OPERATION_NOT_ALLOWED);
      assert.equal(result.status, null);
    }
    assert.equal(calls.length, 0);
  });
}

for (const name of [
  "",
  ".",
  "..",
  "a/b",
  "a\\b",
  "nul\0",
  "control\n",
  "delete\x7f",
]) {
  test(`unsafe file names are rejected before creating destination folders: ${JSON.stringify(name)}`, async () => {
    const spaces = client();
    const calls = server(spaces, () => ({}));
    await assert.rejects(
      spaces.file.upload({
        destination: "new/parent",
        fileName: name,
        buffer: Buffer.alloc(1),
        ensureDestination: true,
      }),
      TypeError,
    );
    assert.throws(() => spaces.file.rename("old.txt", name), TypeError);
    assert.equal(calls.length, 0);
  });
}

test("unsafe path segments and space IDs never issue HTTP requests", async () => {
  const spaces = client();
  const calls = server(spaces, () => ({}));
  for (const path of ["../file", "a/./b", "a/../b", "a\\b", "a\0b", "a\tb"]) {
    assert.throws(() => spaces.folder.list(path), TypeError);
    assert.throws(() => spaces.folder.delete(path), TypeError);
    await assert.rejects(spaces.file.download(path), TypeError);
  }
  assert.equal(calls.length, 0);
  for (const space of ["", ".", "..", "a/b", "a\\b", "a\r\nb"]) {
    assert.throws(() => client({ space }).folder.list(), TypeError);
  }
});

for (const kind of ["file", "folder", "unknown"]) {
  test(`delete and rename require the requested resource type: ${kind}`, async () => {
    const spaces = client();
    const xml =
      kind === "folder"
        ? folderXml
        : kind === "file"
          ? fileXml
          : fileXml.replace("<d:resourcetype/>", "");
    const calls = server(spaces, (config) =>
      config.method === "propfind"
        ? {
            status: 207,
            data: Buffer.from(xml.replace("__HREF__", config.url)),
            headers: { "x-request-id": "lookup" },
          }
        : { status: 204 },
    );
    for (const serviceKind of ["file", "folder"]) {
      for (const method of ["delete", "rename"]) {
        const result = await spaces[serviceKind][method]("target", "new");
        assert.equal(result.success, serviceKind === kind);
        if (!result.success) {
          assert.equal(result.error.code, "RESOURCE_TYPE_MISMATCH");
          assert.equal(result.requestId, "lookup");
        }
      }
    }
    assert.equal(
      calls.filter((c) => c.method !== "propfind").length,
      kind === "unknown" ? 0 : 2,
    );
  });
}

test("rename validates the destination before checking source metadata", () => {
  const spaces = client();
  const calls = server(spaces, () => ({}));
  assert.throws(
    () => spaces.folder.rename("source", "bad/../target"),
    TypeError,
  );
  assert.equal(calls.length, 0);
});

test("literal percent sequences, Unicode, spaces and punctuation are encoded once", async () => {
  const spaces = client();
  const calls = server(spaces, () => ({ status: 201 }));
  const result = await spaces.file.upload({
    destination: "/नमस्ते//literal%20name/",
    fileName: "a #%.txt",
    buffer: Buffer.from("a"),
  });
  const encoded = ["नमस्ते", "literal%20name", "a #%.txt"]
    .map(encodeURIComponent)
    .join("/");
  assert.equal(calls[0].url, "/dav/spaces/space/" + encoded);
  assert.equal(result.data.path, encoded);
});

test("transport limits are configurable without changing binary download behavior", async () => {
  const spaces = client({
    timeout: 1234,
    maxContentLength: 20000000,
    maxBodyLength: 10000000,
  });
  assert.equal(spaces.client.defaults.timeout, 1234);
  assert.equal(spaces.client.defaults.maxContentLength, 20000000);
  assert.equal(spaces.client.defaults.maxBodyLength, 10000000);
  const bytes = Buffer.from("<broken>\0");
  const calls = server(spaces, () => ({
    data: bytes,
    headers: { "content-type": "application/xml", "x-request-id": "download" },
  }));
  const result = await spaces.file.download("a #.xml");
  assert.equal(result.success, true);
  assert.strictEqual(result.data.bytes, bytes);
  assert.equal(result.data.resource.path, "a%20%23.xml");
  assert.equal(result.data.resource.size, bytes.length);
  assert.equal(result.requestId, "download");
  assert.equal(calls.length, 1);
});

test("download returns failures while read throws the same typed failure", async () => {
  const spaces = client();
  for (const rejected of [false, true]) {
    server(spaces, (config) => {
      const response = {
        config,
        status: 404,
        headers: { "x-request-id": "missing" },
        data: Buffer.from('{"message":"Missing"}'),
      };
      if (rejected)
        throw new axios.AxiosError(
          "Not found",
          "ERR_BAD_RESPONSE",
          config,
          null,
          response,
        );
      return response;
    });
    const result = await spaces.file.download("missing.txt");
    assert.equal(result.error.code, "NOT_FOUND");
    assert.equal(result.requestId, "missing");
    assert.ok(!JSON.stringify(result).includes("secret"));
    await assert.rejects(
      spaces.file.read("missing.txt"),
      (error) => error instanceof OpenCloudError && error.code === "NOT_FOUND",
    );
  }
  server(spaces, () => {
    throw new axios.CanceledError("Canceled");
  });
  assert.equal((await spaces.file.download("file")).error.code, "CANCELED");
});

test("downloads reject folder content types and the space root", async () => {
  const spaces = client();
  const calls = server(spaces, () => ({
    headers: { "content-type": "httpd/unix-directory" },
  }));
  assert.equal(
    (await spaces.file.download("folder")).error.code,
    "RESOURCE_TYPE_MISMATCH",
  );
  assert.equal(
    (await spaces.file.download("/")).error.code,
    "RESOURCE_TYPE_MISMATCH",
  );
  assert.equal(calls.length, 1);
});

test("stats projects the Graph fixture and scans an empty WebDAV root", async () => {
  const spaces = client();
  const drive = readFileSync(
    new URL("../../fixtures/graph/drive.json", import.meta.url),
  );
  const calls = server(spaces, (config) =>
    config.method === "get"
      ? { data: drive }
      : {
          status: 207,
          data: Buffer.from(folderXml.replace("__HREF__", config.url)),
        },
  );
  const result = await spaces.stats();
  assert.equal(result.success, true);
  assert.equal(result.data.storage.usagePercentage, 25);
  assert.deepEqual(result.data.statistics, { totalFiles: 0, totalFolders: 0 });
  assert.equal(calls.length, 2);
});

test("overwrite false never sends PUT for an existing target, even when the server ignores conditions", async () => {
  const spaces = client();
  const calls = server(spaces, (config) => ({
    status: 207,
    data: Buffer.from(fileXml.replace("__HREF__", config.url)),
  }));
  const result = await spaces.file.upload({
    destination: "reports",
    fileName: "existing.txt",
    buffer: Buffer.from("replacement"),
    overwrite: false,
  });
  assert.equal(result.success, false);
  assert.equal(result.error.code, "FILE_ALREADY_EXISTS");
  assert.equal(result.status, 207);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "propfind");
});
