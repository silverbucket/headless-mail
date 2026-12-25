import test from "node:test";
import assert from "node:assert/strict";
import { readFolders, accountKey, checkMail } from "./mail.js";

const cursor = uid => ({ uidValidity: "7", uid });

test("starts near the end of each new folder, then resumes independently", async () => {
  const high = { INBOX: 5000, "Lists/Orders": 3 };
  const starts = [];
  const request = async (type, options) => {
    if (type === "watch") return { object: { cursor: cursor(high[options.folder]) } };
    if (type === "unwatch") return;
    const [folder] = options.folders;
    const start = options.cursors[folder].uid;
    starts.push(start);
    const items = start < high[folder]
      ? [{ object: { folder, html: "<script>", content: "hello" } }] : [];
    return { items, cursors: { [folder]: cursor(high[folder]) } };
  };
  const folders = ["INBOX", "Lists/Orders", "INBOX"];
  const first = await readFolders(request, folders);
  assert.deepEqual(first.errors, []);
  assert.equal(first.messages.length, 2);
  high["Lists/Orders"]++;
  const second = await readFolders(request, folders, first.cursors);
  assert.deepEqual(starts, [4980, 0, 5000, 3]);
  assert.deepEqual(second.messages, [{ folder: "Lists/Orders", content: "hello" }]);
});

test("empty pages can have more mail, and a failed folder keeps its cursor", async () => {
  const result = await readFolders(async (_, { folders: [folder] }) => {
    if (folder === "Bad") throw new Error("unavailable");
    return { items: [], hasMore: true, cursors: { INBOX: cursor(508) } };
  }, ["Bad", "INBOX"], { Bad: cursor(2), INBOX: cursor(8) });
  assert.deepEqual(result.more, ["INBOX"]);
  assert.deepEqual(result.errors, [{ folder: "Bad", error: "unavailable" }]);
  assert.deepEqual(result.cursors.Bad, cursor(2));
  assert.deepEqual(result.cursors.INBOX, cursor(508));
});

test("recovers an invalid cursor without resetting other folders", async () => {
  const result = await readFolders(async (type, options) => {
    if (type === "watch") return { object: { cursor: cursor(30) } };
    if (type === "unwatch") return;
    if (options.cursors.X.uidValidity !== "7") throw new Error("email:cursor-invalid");
    assert.equal(options.cursors.X.uid, 10);
    return { items: [], cursors: { X: cursor(30) } };
  }, ["X"], { X: { uid: 19, uidValidity: "6" }, Y: cursor(2) });
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.reset, ["X"]);
  assert.deepEqual(result.cursors.Y, cursor(2));
});

test("separates accounts without saving secrets and refuses remote HTTP", async () => {
  const imap = { host: "mail.example.org", username: "bot", password: "secret" };
  assert.ok(!accountKey({ imap }).includes("secret"));
  assert.notEqual(accountKey({ imap }), accountKey({ imap: { ...imap, username: "other" } }));
  await assert.rejects(checkMail({ hub: "http://example.org", imap }), /HTTPS/);
});
