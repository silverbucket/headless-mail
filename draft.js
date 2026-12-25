function header(value) {
  if (typeof value !== "string" || /[\r\n\0]/.test(value)) {
    throw new Error("Expected a single line of text");
  }
  return value;
}

function addresses(value) {
  const list = Array.isArray(value) ? value : header(value).split(",");
  return list.map(address => header(address).trim()).filter(Boolean);
}

// Imported data can populate the editor, never the account, SMTP settings or thread.
export function parseDraft(json, defaults = {}) {
  const data = JSON.parse(json);
  const allowed = ["to", "cc", "bcc", "subject", "body"];
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.keys(data).some(key => !allowed.includes(key)) || typeof data.body !== "string") {
    throw new Error("Use only to, cc, bcc, subject and body in a draft");
  }
  return {
    to: addresses(data.to ?? defaults.to ?? "").join(", "),
    cc: addresses(data.cc ?? "").join(", "),
    bcc: addresses(data.bcc ?? "").join(", "),
    subject: header(data.subject ?? defaults.subject ?? ""),
    body: data.body,
  };
}

export function replyDraft(message) {
  const subject = (message.subject || "").replace(/[\r\n]+/g, " ");
  const draft = {
    to: header(message.from[0]?.address || ""),
    cc: "",
    bcc: "",
    subject: /^re:/i.test(subject) ? subject : "Re: " + subject,
    body: "",
  };
  const id = message.messageId;
  if (!id) return { draft, thread: {} };
  const previous = message.references?.length ? message.references : [message.inReplyTo];
  const references = [...new Set(previous.filter(ref => ref && ref !== id)), id].slice(-50);
  return { draft, thread: { inReplyTo: id, references: references.map(header) } };
}

export function prepareDraft(fields, thread = {}) {
  const to = addresses(fields.to);
  const cc = addresses(fields.cc ?? "");
  const bcc = addresses(fields.bcc ?? "");
  const visible = new Set([...to, ...cc].map(address => address.toLowerCase()));
  if (bcc.some(address => visible.has(address.toLowerCase()))) {
    throw new Error("A Bcc address also appears in To or Cc. Remove it from one list.");
  }
  const subject = header(fields.subject);
  const content = fields.body;
  if (!to.length || !subject.trim() || !content.trim()) throw new Error("Enter a recipient, subject and message");
  if (to.length > 100 || cc.length > 100 || bcc.length > 100 || subject.length > 998 || content.length > 131072) {
    throw new Error("Draft exceeds Sockethub's size or recipient limit");
  }
  return { to, ...(cc.length && { cc }), ...(bcc.length && { bcc }), subject, content, ...thread };
}
