import { resetAdminPassword } from "../auth/accounts.js";
import { loadConfig } from "../config.js";
import { openMigratedDb } from "../db/open.js";
import { ask, askHidden } from "./prompt.js";

/**
 * Sets a new password for an Admin. The username may be given as the only
 * argument; the password is always typed at a hidden prompt, never taken from
 * arguments, the environment or logs.
 */
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const db = openMigratedDb(config.databaseFile);
  try {
    const username = process.argv[2] ?? (await ask("Username: "));
    const password = await askHidden("New password: ");
    const repeated = await askHidden("Repeat new password: ");
    if (password !== repeated) throw new Error("the passwords do not match");

    const done = await resetAdminPassword(db, username, password);
    console.log(`Password of admin "${done.username}" was reset. Its Sessions were ended.`);
  } finally {
    db.$client.close();
  }
}

main().catch((err) => {
  // Only the message: no stack trace, and never the password.
  console.error(err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
