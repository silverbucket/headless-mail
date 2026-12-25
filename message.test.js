import test from "node:test";
import assert from "node:assert/strict";
import { readableMessage } from "./message.js";

test("extracts HTML-only mail without exposing markup, scripts or styles", () => {
  const html = `<html><head><title>ignore</title><style>p{color:red}</style></head>
    <body><script>alert(1)</script><p>Flights &amp; <b>deals</b></p>
    <div hidden><div>hidden</div></div>
    <table><tr><td>Prague</td><td>&euro;95</td></tr></table>
    <img src="https://example.org/pixel"><div>Expires<br>Jan 2</div></body></html>`;
  assert.deepEqual(readableMessage({ object: { html, content: "  " } }), {
    content: "Flights & deals\nPrague €95\nExpires\nJan 2",
  });
});

test("keeps plain text verbatim and preserves server omission metadata", () => {
  const object = { content: "  plain\n", html: "<b>HTML</b>" };
  assert.deepEqual(readableMessage({ object }), { content: object.content });
  const omitted = { content: "", bodyOmitted: true, attachments: [] };
  assert.deepEqual(readableMessage({ object: omitted }), omitted);
});

test("extracts HTML documents sent in the plain-text field", () => {
  const content = `\uFEFF  <!DoCtYpE html><html lang="en">
    <head><style>p { color:red }</style></head>
    <body><script>alert(1)</script><p>Account &amp; security update</p></body></html>`;
  assert.deepEqual(readableMessage({ object: { content } }), {
    content: "Account & security update",
  });
});

test("prefers a usable HTML part when content is markup", () => {
  const content = "<HTML lang='en'><body>Fallback</body></HTML>";
  const read = html => readableMessage({ object: { content, html } }).content;
  assert.equal(read("<p>Preferred</p>"), "Preferred");
  assert.equal(read("<style>p { color:red }</style>"), "Fallback");
  assert.equal(read("   "), "Fallback");
});

test("recognizes markup fragments while preserving ordinary plain text", () => {
  const wrapped = { content: "<div lang='en'>Transfer &amp; renewal</div>" };
  assert.equal(readableMessage({ object: wrapped }).content, "Transfer & renewal");
  const content = "Notice: <table><tr><td>Price</td><td>&euro;20</td></tr></table>";
  assert.equal(readableMessage({ object: { content } }).content, "Notice:\nPrice €20");
  for (const text of [
    "Alice <alice@example.com> wrote: 2 < 3 and 4 > 1",
    "Use <div> for a container and <br> for a line break.",
    "Example: <b>bold</b> &amp; text",
    "  if (a < b && b > c) return;\n",
  ]) {
    assert.equal(readableMessage({ object: { content: text, html: "<p>Other</p>" } }).content, text);
  }
});
