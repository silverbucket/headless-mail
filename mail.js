import { readableMessage } from "./message.js";
import SockethubClient from "@sockethub/client";
import { io } from "socket.io-client";

function emit(client, activity) {
  const event = activity.type === "credentials" ? "credentials" : "message";
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${activity.type} timed out`)), 30000);
    client.socket.emit(event, activity, (response) => {
      clearTimeout(timer);
      if (response?.error) reject(new Error(response.error));
      else resolve(response);
    });
  });
}

export function accountKey({ address, imap }) {
  return JSON.stringify([imap.host, imap.port ?? 993, imap.username, address]);
}

const pageSize = 20;

async function recentCursor(request, folder) {
  // Watch acknowledges the current high UID. Fetch is otherwise oldest-first.
  const watch = await request("watch", { folder });
  await request("unwatch");
  const { uidValidity, uid } = watch.object.cursor;
  return { uidValidity, uid: Math.max(0, uid - pageSize) };
}

export async function readFolders(request, folders, previous = {}) {
  const messages = [];
  const cursors = Object.assign(Object.create(null), previous);
  const errors = [];
  const more = [];
  const reset = [];

  for (const folder of new Set(folders)) {
    const fetchPage = cursor => request("fetch", {
      folders: [folder], cursors: { [folder]: cursor }, limit: pageSize,
    });
    try {
      let page;
      const cursor = cursors[folder] ?? await recentCursor(request, folder);
      try {
        page = await fetchPage(cursor);
      } catch (error) {
        if (!error.message.includes("email:cursor-invalid")) throw error;
        reset.push(folder);
        page = await fetchPage(await recentCursor(request, folder));
      }
      const next = page.cursors[folder];
      if (!next || !Number.isInteger(next.uid)) throw new Error("Missing folder cursor");
      const batch = page.items.map(readableMessage);
      messages.push(...batch);
      cursors[folder] = next;
      if (page.hasMore) more.push(folder);
    } catch (error) {
      errors.push({ folder, error: error.message });
    }
  }
  return { messages, more, errors, reset, cursors };
}

export async function checkMail({ hub, address, imap, folders }, previous) {
  const url = new URL(hub);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new Error("Use HTTPS for remote Sockethub servers");
  }
  const client = await SockethubClient.connect(hub, {
    io, socketOptions: { reconnection: false },
  });
  try {
    await client.ready(10000);
    const actor = { id: address, type: "person" };
    const context = client.contextFor("email");
    const request = (type, object) => emit(client, {
      "@context": context, actor, type,
      ...(object && { object: { type: "message", ...object } }),
    });
    await request("credentials", { type: "credentials", from: address, imap });
    await request("connect");
    try {
      return await readFolders(request, folders, previous);
    } finally {
      await request("disconnect").catch(() => {});
    }
  } finally {
    client.clearCredentials();
    client.socket.disconnect();
  }
}
