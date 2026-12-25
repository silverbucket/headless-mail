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

export function readableMessage({ object: { html, ...message } }) {
  if (!message.content?.trim() && html) message.content = htmlText(html);
  return message;
}
