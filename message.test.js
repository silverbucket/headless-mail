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
