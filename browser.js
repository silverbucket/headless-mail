import { accountKey, checkMail } from "./mail.js";

window.checkMail = checkMail;
const form = document.querySelector("form");
const fields = document.querySelector("fieldset");
const status = document.querySelector("#status");
const messages = document.querySelector("#messages");
let account;
let cursors;

function show(message) {
  const entry = document.createElement("details");
  entry.dataset.id = message.id;
  const summary = document.createElement("summary");
  const from = message.from.map(person => person.address).join(", ") || "Unknown sender";
  summary.textContent = [message.folder, from, message.subject || "(no subject)", message.published]
    .filter(Boolean).join(" · ");
  const body = document.createElement("pre");
  const text = message.bodyOmitted ? "[Sockethub omitted this body (256 KiB limit). Open it in your mail provider.]" : message.content;
  body.textContent = [
    "To: " + message.to.map(person => person.address).join(", "),
    ...message.attachments.map(file => "Attachment: " + (file.filename || file.contentType)),
    "", text || "[No readable body]",
  ].join("\n");
  entry.append(summary, body);
  messages.prepend(entry);
}

form.onreset = () => {
  messages.replaceChildren();
  account = cursors = undefined;
  status.textContent = "Cleared.";
};

form.onsubmit = async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const config = {
    hub: data.hub,
    address: data.address,
    folders: data.folders.split("\n").map(line => line.trim()).filter(Boolean),
    imap: {
      host: data.host.trim(), port: Number(data.port), secure: true,
      username: data.username.trim() || data.address,
      [data.auth]: data.secret,
    },
  };
  if (!config.folders.length) {
    status.textContent = "Enter at least one folder.";
    return;
  }
  if (account !== accountKey(config)) {
    messages.replaceChildren();
    account = accountKey(config);
    cursors = undefined;
  }
  fields.disabled = true;
  status.textContent = "Checking…";
  try {
    const result = await checkMail(config, cursors);
    result.messages.forEach(show);
    cursors = result.cursors;
    status.textContent = [
      `${result.messages.length} messages received this check.`,
      result.more.length && "Check again for more in " + result.more.join(", "),
      result.reset.length && "Folder history reset in " + result.reset.join(", "),
      ...result.errors.map(({ folder, error }) => folder + " — " + error),
    ].filter(Boolean).join("\n");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    fields.disabled = false;
  }
};
