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

async function folderTip(request, folder) {
  const watch = await request("watch", { folder });
  await request("unwatch");
  return watch.object.cursor;
}

async function fetchPage(request, folder, { uidValidity, uid }, limit) {
  const page = await request("fetch", {
    folders: [folder], cursors: { [folder]: { uidValidity, uid } }, limit,
  });
  const next = page.cursors?.[folder];
  if (!Number.isInteger(next?.uid) || next.uidValidity !== uidValidity ||
      next.uid < uid || (page.hasMore && next.uid === uid)) {
    throw new Error("Invalid folder cursor");
  }
  return { items: page.items, next, more: page.hasMore };
}

// Sockethub scans forward only. Work backwards in disjoint UID ranges,
// following byte-limited pages within each range before moving to the left.
async function history(request, folder, cursor, limit) {
  let end = cursor.olderThrough ?? cursor.uid;
  let width = limit;
  let items = [];
  // Bound work on nearly empty folders with very large gaps between UIDs.
  for (let scan = 0; scan < 12 && end > 0 && items.length < limit; scan++) {
    const start = Math.max(0, end - width);
    let position = start;
    const batch = [];
    while (position < end) {
      const page = await fetchPage(request, folder, {
        uidValidity: cursor.uidValidity, uid: position,
      }, Math.min(50, end - position));
      // The server may return newer mail if this range has holes.
      batch.push(...page.items.filter(item => item.object.uid <= end));
      // Only the last page plus one overflow item is needed to resume.
      if (batch.length > limit + 1) batch.splice(0, batch.length - limit - 1);
      position = page.next.uid;
      if (!page.more) break;
    }
    items = batch.concat(items);
    end = start;
    width = batch.length ? limit : Math.min(500, width * 2);
  }
  if (items.length > limit) {
    items = items.slice(-limit);
    end = items[0].object.uid - 1;
  }
  return { items, next: { ...cursor, olderThrough: end } };
}

export async function readFolders(request, folders, previous = {}, { older = false, limit = 20 } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error("Page size must be an integer from 1 to 50");
  }
  const messages = [];
  const cursors = Object.assign(Object.create(null), previous);
  const errors = [];
  const more = [];
  const reset = [];
  const olderFolders = [];

  for (const folder of new Set(folders)) {
    const recent = async () => history(request, folder, await folderTip(request, folder), limit);
    const cursor = cursors[folder];
    try {
      let page;
      try {
        if (!cursor) page = await recent();
        else if (older) page = await history(request, folder, cursor, limit);
        else {
          page = await fetchPage(request, folder, cursor, limit);
          page.next = { ...page.next, olderThrough: cursor.olderThrough ?? cursor.uid };
        }
      } catch (error) {
        if (!error.message.includes("email:cursor-invalid")) throw error;
        reset.push(folder);
        page = await recent();
      }
      messages.push(...page.items.map(readableMessage));
      cursors[folder] = page.next;
      if (page.next.olderThrough > 0) olderFolders.push(folder);
      if (older ? page.next.olderThrough > 0 : page.more) more.push(folder);
    } catch (error) {
      errors.push({ folder, error: error.message });
    }
  }
  return { messages, more, older: olderFolders, errors, reset, cursors };
}

export async function checkMail({ hub, address, imap, folders, older, limit }, previous) {
  return withEmail(hub, address, { from: address, imap }, request =>
    readFolders(request, folders, previous, { older, limit }));
}

export async function sendMail({ hub, address, from = address, smtp }, draft) {
  return withEmail(hub, address, { from, smtp }, async request => {
    const { object } = await request("send", draft);
    if (object?.status !== "accepted-by-server" || !object.accepted?.length) {
      throw new Error("Missing SMTP acceptance");
    }
    return object;
  });
}

async function withEmail(hub, address, credentials, operation) {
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
    await request("credentials", { type: "credentials", ...credentials });
    await request("connect");
    try {
      return await operation(request);
    } finally {
      await request("disconnect").catch(() => {});
    }
  } finally {
    client.clearCredentials();
    client.socket.disconnect();
  }
}
