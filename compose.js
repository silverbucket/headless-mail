import { parseDraft, prepareDraft, replyDraft } from "./draft.js";
import { setupSender } from "./sender.js";
import { sendMail } from "./mail.js";

export function setupCompose(reader) {
  const panel = document.querySelector("#compose");
  const form = document.querySelector("#draft");
  const fields = form.elements;
  const sender = setupSender(reader.elements.address, fields);
  const dialog = document.querySelector("#review");
  const receipt = document.querySelector("#receipt");
  const threadLabel = document.querySelector("#thread");
  const editor = form.querySelector("fieldset");
  let thread = {};
  let pending;

  function fill(draft = {}, headers = {}) {
    for (const key of ["to", "cc", "bcc", "subject", "body"]) fields[key].value = draft[key] ?? "";
    fields.json.value = "";
    thread = headers;
    threadLabel.hidden = !thread.inReplyTo;
    threadLabel.textContent = thread.inReplyTo ? "Replying to " + thread.inReplyTo : "";
    receipt.textContent = "";
  }

  document.querySelector("#discard").onclick = () => {
    fill();
    sender.reset();
  };
  document.querySelector("#load").onclick = () => {
    try {
      const defaults = thread.inReplyTo ? { to: fields.to.value, subject: fields.subject.value } : {};
      fill(parseDraft(fields.json.value, defaults), thread);
      document.querySelector("#import").open = false;
    } catch (error) {
      receipt.textContent = "Could not load draft. " + error.message;
    }
  };

  form.onsubmit = event => {
    event.preventDefault();
    if (editor.disabled || dialog.open) return;
    if (window.top !== window.self) {
      receipt.textContent = "Open Headless Mail in its own tab to send.";
      return;
    }
    if (!reader.elements.address.reportValidity()) return;
    if (!reader.elements.hub.validity.valid) {
      reader.elements.hub.closest("details").open = true;
      reader.elements.hub.reportValidity();
      return;
    }
    const address = reader.elements.address.value;
    const from = sender.value();
    const hub = reader.elements.hub.value;
    const data = Object.fromEntries(new FormData(form));
    try {
      const draft = prepareDraft(data, thread);
      const smtp = {
        host: data.smtpHost.trim(),
        port: Number(data.smtpPort),
        secure: data.smtpPort !== "587",
        username: data.smtpUser.trim() || address,
        password: data.smtpPassword,
      };
      // Both the preview and submission use this snapshot, never live form values.
      document.querySelector("#envelope").textContent = [
        "Sockethub: " + hub,
        "SMTP: " + smtp.host + ":" + smtp.port,
        "From: " + from,
        "To: " + draft.to.join(", "),
        draft.cc && "Cc: " + draft.cc.join(", "),
        draft.bcc && "Bcc: " + draft.bcc.join(", "),
        draft.inReplyTo && "In reply to: " + draft.inReplyTo,
        "Subject: " + draft.subject,
      ].filter(Boolean).join("\n");
      document.querySelector("#review-body").textContent = draft.content;
      pending = { config: { hub, address, from, smtp }, draft };
      dialog.showModal();
    } catch (error) {
      receipt.textContent = error.message;
    }
  };

  document.querySelector("#edit").onclick = () => dialog.close();
  dialog.onclose = () => {
    pending = undefined;
    document.querySelector("#review-body").textContent = "";
    document.querySelector("#envelope").textContent = "";
  };

  document.querySelector("#send").onclick = async event => {
    if (!event.isTrusted || !dialog.open || !pending || window.top !== window.self) return;
    const { config, draft } = pending;
    pending = undefined;
    dialog.close();
    editor.disabled = true;
    reader.querySelector('[type="reset"]').disabled = true;
    receipt.textContent = "Submitting to SMTP…";
    try {
      const result = await sendMail(config, draft);
      fill();
      sender.reset();
      receipt.textContent = [
        "SMTP accepted at " + new Date().toISOString(),
        "From: " + config.from,
        "Accepted: " + result.accepted.join(", "),
        result.rejected?.length && "Rejected: " + result.rejected.join(", "),
        "Subject: " + draft.subject,
        result.messageId && "Message ID: " + result.messageId,
      ].filter(Boolean).join("\n");
    } catch (error) {
      receipt.textContent = "Submission unconfirmed. Check before retrying. " + error.message;
    } finally {
      editor.disabled = false;
      reader.querySelector('[type="reset"]').disabled = false;
    }
  };

  return {
    reply(message) {
      if (editor.disabled) return;
      if ((fields.body.value || fields.subject.value) && !confirm("Replace the current draft?")) return;
      panel.open = true;
      try {
        const { draft, thread } = replyDraft(message);
        fill(draft, thread);
        sender.reset();
        fields.body.focus();
      } catch (error) {
        receipt.textContent = "Cannot prepare reply. " + error.message;
      }
    },
    clear() {
      dialog.close();
      form.reset();
      sender.clear();
      fill();
      panel.open = false;
    },
  };
}
