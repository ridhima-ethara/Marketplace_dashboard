// Sets or resets the password of an account: how Ethara staff and admins get
// a password (they can't sign themselves up), and how anyone's password is
// reset. Run it where the app runs, by someone with access to the server.
//
//   npm run auth:set-password -- <email>
//
// The password is asked for twice and never shown. When input is piped
// instead (for automation), the first line is the password.
//
// The account must already exist: add staff in User Management, approve
// buyers on Buyer Access. A bootstrap admin (BOOTSTRAP_ADMIN_EMAILS) is
// created as an Admin if it doesn't exist yet. Every open session of the
// account is ended, and the change is recorded in the admin audit log.
import { userInfo } from "node:os";
import { createInterface } from "node:readline";
import { pool } from "../src/lib/server/db";
import { setPassword } from "../src/lib/server/password-admin";

/** Asks each question in turn on one terminal reader, echoing nothing typed. */
async function askHidden(prompts: string[]): Promise<string[]> {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let current = "";
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (current && s.includes(current)) process.stdout.write(current);
  };
  // The iterator queues lines, so nothing typed ahead of a prompt is lost.
  const lines = rl[Symbol.asyncIterator]();
  const answers: string[] = [];
  for (const prompt of prompts) {
    current = prompt;
    rl.setPrompt(prompt);
    rl.prompt();
    const next = await lines.next();
    current = "";
    process.stdout.write("\n");
    if (next.done) break;
    answers.push(next.value);
  }
  rl.close();
  return answers;
}

async function readPiped(): Promise<string> {
  let data = "";
  for await (const chunk of process.stdin) data += chunk;
  return data.split(/\r?\n/)[0] ?? "";
}

async function main() {
  const email = process.argv.slice(2).find((a) => !a.startsWith("-"));
  if (!email) {
    console.error("Usage: npm run auth:set-password -- <email>");
    process.exit(2);
  }
  let password: string;
  if (process.stdin.isTTY) {
    const [first, again] = await askHidden([`New password for ${email}: `, "Type it again: "]);
    password = first;
    if (again !== password) {
      console.error("The passwords don't match. Nothing was changed.");
      process.exit(1);
    }
  } else {
    password = await readPiped();
  }

  const r = await setPassword(email, password, `command line (${userInfo().username})`);
  console.log(
    `Password set for ${email.trim().toLowerCase()} (${r.role}${r.created ? ", account created" : ""}).` +
      (r.sessionsEnded ? ` Ended ${r.sessionsEnded} open session${r.sessionsEnded === 1 ? "" : "s"}.` : ""),
  );
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  })
  .finally(() => pool().end());
