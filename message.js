import { Parser } from "htmlparser2";

const ignored = new Set(["head", "script", "style", "template", "iframe", "title", "svg"]);
const blocks = new Set([
  "p", "div", "br", "hr", "li", "tr", "section", "article", "blockquote",
  "h1", "h2", "h3", "h4", "h5", "h6", "pre",
]);

// Parse without creating DOM nodes, running code, or fetching external resources.
function htmlText(html) {
  const parts = [];
  let hidden = 0;
  new Parser({
    onopentag(tag, attrs) {
      if (hidden || ignored.has(tag) || Object.hasOwn(attrs, "hidden")) hidden++;
      else if (blocks.has(tag)) parts.push("\n");
      else if (tag === "img" && attrs.alt) parts.push(attrs.alt);
    },
    ontext(text) {
      if (!hidden) parts.push(text.replace(/\s+/g, " "));
    },
    onclosetag(tag) {
      if (hidden) hidden--;
      else if (blocks.has(tag)) parts.push("\n");
      else if (tag === "td" || tag === "th") parts.push(" ");
    },
  }).end(html);
  return parts.join("").split("\n").map(line => line.trim()).filter(Boolean).join("\n");
}

function looksLikeHtml(text) {
  if (/^<(?:!doctype\s+html|html|head|body)(?=[\s>])/i.test(text)) return true;
  // Accept a wrapped fragment or multiple closed elements, but leave isolated
  // examples like "Use <b>bold</b>" in otherwise plain messages alone.
  if (/^<(div|p|table|section|article|h[1-6])(?=[\s>])[\s\S]*<\/\1\s*>$/i.test(text)) return true;
  const closingTag = /<\/(?:p|div|table|tr|td|a|span|b|strong|li|h[1-6]|style|html)\s*>/gi;
  return closingTag.test(text) && closingTag.test(text);
}

export function readableMessage({ object: { html, ...message } }) {
  const text = message.content?.trim();
  if (!text) {
    if (html) message.content = htmlText(html);
  } else if (looksLikeHtml(text)) {
    message.content = (html && htmlText(html)) || htmlText(text);
  }
  return message;
}
