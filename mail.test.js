import test from "node:test";
import assert from "node:assert/strict";
import { readFolders, accountKey, checkMail } from "./mail.js";

const cursor = uid => ({ uidValidity: "7", uid });

// Simulate forward-only Sockethub fetches, including byte-limited responses.
function mailbox(folders, batchSize = 50) {
  return async (type, options) => {
    if (type === "unwatch") return;
    const folder = options.folder ?? options.folders[0];
    const uids = folders[folder];
    const high = uids.at(-1) ?? 0;
    if (type === "watch") return { object: { cursor: cursor(high) } };
    const start = options.cursors[folder].uid;
    assert.deepEqual(options.cursors[folder], cursor(start));
    const end = Math.min(start + 500, high);
    const available = uids.filter(uid => uid > start && uid <= end);
    const selected = available.slice(0, Math.min(batchSize, options.limit));
    const next = selected.length < available.length ? selected.at(-1) : end;
    return {
      items: selected.map(uid => ({ object: { uid, folder, content: "hello" } })),
      cursors: { [folder]: cursor(next) }, hasMore: next < high,
    };
  };
}

function ids(page) {
  assert.deepEqual(page.errors, []);
  return page.messages.map(message => message.uid);
}

test("backfills gaps, follows byte-limited pages and keeps new mail independent", async () => {
  const inbox = [1, 3, 4, 5, 6, 10, 11, 16, 17, 19];
  const request = mailbox({ INBOX: inbox }, 2);
  const read = (previous, older = false) => readFolders(request, ["INBOX"], previous, { limit: 4, older });
  const first = await read();
  assert.deepEqual(ids(first), [11, 16, 17, 19]);
  assert.deepEqual(first.older, ["INBOX"]);
  assert.deepEqual(first.more, []);
  inbox.push(20);
  const second = await read(first.cursors, true);
  assert.deepEqual(ids(second), [4, 5, 6, 10]);
  assert.deepEqual(second.more, ["INBOX"]);
  const poll = await read(second.cursors);
  assert.deepEqual(ids(poll), [20]);
  const last = await read(poll.cursors, true);
  assert.deepEqual(ids(last), [1, 3]);
  assert.deepEqual(last.more, []);
  assert.deepEqual(ids(await read(last.cursors)), []);
  assert.deepEqual(ids(await read(last.cursors, true)), []);
});

test("tracks duplicate, empty and nested folders independently", async () => {
  const folders = ["INBOX", "Lists/Orders", "INBOX"];
  const inbox = [];
  const request = mailbox({ INBOX: inbox, "Lists/Orders": [2, 1000, 1100] });
  const first = await readFolders(request, folders);
  assert.deepEqual(ids(first), [2, 1000, 1100]);
  inbox.push(1);
  const next = await readFolders(request, folders, first.cursors);
  assert.deepEqual(ids(next), [1]);
  assert.equal(next.messages[0].folder, "INBOX");
});

test("empty history scans make bounded progress over very large UID gaps", async () => {
  const request = mailbox({ A: [1, 6000] });
  let page = await readFolders(request, ["A"]);
  assert.deepEqual(ids(page), [6000]);
  assert.deepEqual(page.older, ["A"]);
  page = await readFolders(request, ["A"], page.cursors, { older: true });
  assert.deepEqual(ids(page), [1]);
  assert.deepEqual(page.older, []);
});

test("a dense range after a gap keeps the nearest messages and the overflow", async () => {
  const request = mailbox({ A: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 24] }, 2);
  const first = await readFolders(request, ["A"], {}, { limit: 3 });
  assert.deepEqual(ids(first), [9, 10, 24]);
  const next = await readFolders(request, ["A"], first.cursors, { older: true, limit: 4 });
  assert.deepEqual(ids(next), [5, 6, 7, 8]);
});

test("refuses an invalid limit or stalled cursor", async () => {
  await assert.rejects(readFolders(null, [], {}, { limit: 51 }), /Page size/);
  const previous = { A: { ...cursor(99), olderThrough: 90 } };
  const result = await readFolders(async (_, { cursors }) => ({
    items: [], hasMore: true, cursors,
  }), ["A"], previous, { older: true });
  assert.match(result.errors[0].error, /Invalid folder cursor/);
  assert.deepEqual(result.cursors.A, previous.A);
});

test("empty pages can have more mail, and a failed folder keeps its cursor", async () => {
  const result = await readFolders(async (_, { folders: [folder] }) => {
    if (folder === "Bad") throw new Error("unavailable");
    return { items: [], hasMore: true, cursors: { INBOX: cursor(508) } };
  }, ["Bad", "INBOX"], { Bad: cursor(2), INBOX: cursor(8) });
  assert.deepEqual(result.more, ["INBOX"]);
  assert.deepEqual(result.errors, [{ folder: "Bad", error: "unavailable" }]);
  assert.deepEqual(result.cursors.Bad, cursor(2));
  assert.deepEqual(result.cursors.INBOX, { ...cursor(508), olderThrough: 8 });
});

test("recovers an invalid cursor without resetting other folders", async () => {
  const result = await readFolders(async (type, options) => {
    if (type === "watch") return { object: { cursor: cursor(30) } };
    if (type === "unwatch") return;
    if (options.cursors.X.uidValidity !== "7") throw new Error("email:cursor-invalid");
    assert.ok([0, 10].includes(options.cursors.X.uid));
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
