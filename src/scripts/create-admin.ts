import { AccountRuleError, createAdmin } from "../auth/accounts.js";
import { loadConfig } from "../config.js";
import { openMigratedDb } from "../db/open.js";
import { ask, askHidden } from "./prompt.js";

/**
 * Creates the first Admin. The username may be given as the only argument; the
 * password is always typed at a hidden prompt, never taken from arguments, the
 * environment or logs.
 */
async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const db = openMigratedDb(config.databaseFile);
  try {
    const username = process.argv[2] ?? (await ask("Username: "));
    const password = await askHidden("Password: ");
    const repeated = await askHidden("Repeat password: ");
    if (password !== repeated) throw new AccountRuleError("the passwords do not match");

    const created = await createAdmin(db, username, password);
    console.log(`Created admin "${created.username}".`);
  } finally {
    db.$client.close();
  }
}

main().catch((err) => {
  // Only the message: no stack trace, and never the password.
  console.error(err instanceof Error ? err.message : "unknown error");
  process.exit(1);
});
