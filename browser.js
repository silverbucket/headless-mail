import { accountKey, checkMail } from "./mail.js";
import { setupCompose } from "./compose.js";

window.checkMail = checkMail;
const form = document.querySelector("#reader");
const composer = setupCompose(form);
const fields = form.querySelector("fieldset");
const status = document.querySelector("#status");
const messages = document.querySelector("#messages");
const olderButton = document.querySelector("#older");
const settingsKey = "headless-mail.settings";
const preferences = ["host", "hub", "port", "folders", "limit", "auth"];
try {
  const saved = JSON.parse(localStorage.getItem(settingsKey));
  for (const key of preferences) {
    if (typeof saved?.[key] === "string") form.elements[key].value = saved[key];
  }
} catch {
  // Storage can be blocked by browser privacy settings.
}

function saveSettings(data) {
  try {
    const hub = new URL(data.hub);
    const settings = Object.fromEntries(preferences.map(key => [key, data[key]]));
    if (hub.username || hub.password || hub.search || hub.hash) delete settings.hub;
    localStorage.setItem(settingsKey, JSON.stringify(settings));
  } catch {
    // Checking mail works even without persistent settings.
  }
}

let account;
let cursors;

function renderMessage(message) {
  const entry = document.createElement("details");
  entry.dataset.folder = message.folder;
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
  const reply = document.createElement("button");
  reply.type = "button";
  reply.textContent = "Reply";
  reply.onclick = () => composer.reply(message);
  entry.append(summary, body, reply);
  return entry;
}

form.onreset = () => {
  composer.clear();
  messages.replaceChildren();
  account = cursors = undefined;
  olderButton.disabled = true;
  try { localStorage.removeItem(settingsKey); } catch {}
  status.textContent = "Cleared.";
};

form.onsubmit = async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const config = {
    older: event.submitter === olderButton,
    limit: Number(data.limit),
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
    olderButton.disabled = true;
    config.older = false;
  }
  fields.disabled = true;
  status.textContent = config.older ? "Loading older mail…" : "Checking…";
  try {
    const result = await checkMail(config, cursors);
    saveSettings(data);
    if (result.reset.length) {
      for (const entry of messages.querySelectorAll("details")) {
        if (result.reset.includes(entry.dataset.folder)) entry.remove();
      }
    }
    const entries = result.messages.map(renderMessage).reverse();
    if (config.older) messages.append(...entries);
    else messages.prepend(...entries);
    cursors = result.cursors;
    olderButton.disabled = !config.folders.some(folder => cursors[folder]?.olderThrough > 0);
    status.textContent = [
      `${result.messages.length} messages received this check.`,
      !config.older && result.more.length && "Check again for more in " + result.more.join(", "),
      config.older && olderButton.disabled && !result.errors.length && "Start of folder history reached.",
      result.reset.length && "Folder history reset in " + result.reset.join(", "),
      ...result.errors.map(({ folder, error }) => folder + " — " + error),
    ].filter(Boolean).join("\n");
  } catch (error) {
    status.textContent = error.message;
  } finally {
    fields.disabled = false;
  }
};
