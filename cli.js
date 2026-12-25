import { readFile, rename, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { accountKey, checkMail } from "./mail.js";

async function main() {
  const env = process.env;
  const address = env.MAIL_ADDRESS;
  const { positionals: folders, values } = parseArgs({
    allowPositionals: true,
    options: { older: { type: "boolean" }, limit: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log("MAIL_ADDRESS, IMAP_HOST and IMAP_PASSWORD or IMAP_TOKEN required.\nnode cli.js [--older] [--limit 1-50] [INBOX] [Folder ...]");
    return;
  }
  if (!address || !env.IMAP_HOST || !(env.IMAP_PASSWORD || env.IMAP_TOKEN)) {
    throw new Error("Set MAIL_ADDRESS, IMAP_HOST and IMAP_PASSWORD or IMAP_TOKEN");
  }
  const config = {
    older: values.older,
    limit: Number(values.limit ?? 20),
    hub: env.SOCKETHUB_URL || "http://localhost:10550",
    address,
    imap: {
      host: env.IMAP_HOST,
      port: Number(env.IMAP_PORT || 993),
      secure: true,
      username: env.IMAP_USER || address,
      ...(env.IMAP_TOKEN ? { token: env.IMAP_TOKEN } : { password: env.IMAP_PASSWORD }),
    },
    folders: folders.length ? folders : ["INBOX"],
  };

  const path = env.MAIL_STATE || ".mail-state.json";
  let state = {};
  try {
    state = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const key = accountKey(config);
  const { cursors, ...result } = await checkMail(config, state[key]);
  await new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(result) + "\n", error => error ? reject(error) : resolve());
  });
  if (result.errors.length) process.exitCode = 1;
  state[key] = cursors;
  const temp = path + "." + process.pid;
  await writeFile(temp, JSON.stringify(state), { mode: 0o600, flag: "wx" });
  await rename(temp, path);
}

main().catch(error => {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
