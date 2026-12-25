import assert from "node:assert/strict";
import test from "node:test";
import SockethubClient from "@sockethub/client";
import { parseDraft, prepareDraft, replyDraft } from "./draft.js";
import { sendMail } from "./mail.js";

const fields = {
  to: "one@example.org, two@example.org",
  cc: "copy@example.org",
  subject: "Review this",
  body: "Hello\n<literal text> & goodbye",
};

test("JSON fills editable fields and never supplies SMTP settings or extra headers", () => {
  const input = { ...fields, to: ["one@example.org", "two@example.org"] };
  assert.deepEqual(parseDraft(JSON.stringify(input)), fields);
  for (const key of ["from", "smtp", "hub", "bcc", "inReplyTo", "html", "send"]) {
    assert.throws(() => parseDraft(JSON.stringify({ ...input, [key]: "extra" })));
  }
  assert.throws(() => parseDraft(JSON.stringify({ ...input, subject: "A\r\nBcc: other@example.org" })));
  assert.throws(() => prepareDraft({ ...fields, body: "  " }));
  assert.throws(() => prepareDraft({ ...fields, to: " , " }));
});

test("reviewed fields map exactly to a plain text submission", () => {
  const draft = prepareDraft(fields);
  assert.deepEqual(draft, {
    to: ["one@example.org", "two@example.org"], cc: [fields.cc],
    subject: fields.subject, content: fields.body,
  });
  assert.equal("cc" in prepareDraft({ ...fields, cc: "" }), false);
});

test("replies preserve the thread, avoid repeated prefixes and cap references at 50", () => {
  const message = {
    from: [{ address: "author@example.org" }], subject: "Re: Hello",
    messageId: "<current@example.org>", inReplyTo: "<parent@example.org>",
  };
  const { draft, thread } = replyDraft(message);
  assert.equal(draft.to, "author@example.org");
  assert.equal(draft.subject, "Re: Hello");
  assert.deepEqual(parseDraft('{"body":"Thanks"}', draft), { ...draft, body: "Thanks" });
  assert.deepEqual(thread, {
    inReplyTo: message.messageId, references: [message.inReplyTo, message.messageId],
  });
  assert.equal(prepareDraft({ ...draft, body: "Reply" }, thread).inReplyTo, message.messageId);
  const references = Array.from({ length: 60 }, (_, i) => `<${i}@example.org>`);
  const long = replyDraft({ ...message, references });
  assert.deepEqual(long.thread.references, [...references.slice(-49), message.messageId]);
  assert.deepEqual(replyDraft({ ...message, messageId: null }).thread, {});
  assert.throws(() => replyDraft({ ...message, messageId: "bad\nheader" }));
});

test("SMTP uses separate credentials, reports partial rejection and never retries an uncertain send", async t => {
  const calls = [];
  const result = {
    status: "accepted-by-server", accepted: ["one@example.org"], rejected: ["two@example.org"],
  };
  let response = { object: result };
  t.mock.method(SockethubClient, "connect", async () => ({
    ready() {}, contextFor() { return []; }, clearCredentials() {},
    socket: {
      emit(event, activity, ack) {
        calls.push(activity);
        ack(activity.type === "send" ? response : {});
      },
      disconnect() {},
    },
  }));
  const account = {
    address: "sender@example.org", hub: "https://example.org",
    smtp: { host: "smtp.example.org", port: 587, secure: false },
    imap: { password: "unused" },
  };
  const draft = prepareDraft(fields);
  assert.deepEqual(await sendMail(account, draft), result);
  assert.deepEqual(calls[0].object, { type: "credentials", from: account.address, smtp: account.smtp });
  assert.deepEqual(calls[2].object, { type: "message", ...draft });
  calls.length = 0;
  const smtp = { ...account.smtp, username: "mailbox-login" };
  const from = "alias@example.net";
  await sendMail({ ...account, from, smtp }, draft);
  assert.deepEqual(calls[0].object, { type: "credentials", from, smtp });
  assert.equal(calls[2].actor.id, account.address);
  assert.deepEqual(calls[2].object, { type: "message", ...draft });
  calls.length = 0;
  response = { error: "uncertain" };
  await assert.rejects(sendMail(account, draft), /uncertain/);
  assert.deepEqual(calls.map(call => call.type), ["credentials", "connect", "send", "disconnect"]);
});
