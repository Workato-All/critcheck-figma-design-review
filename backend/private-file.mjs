import { chmod } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Make a file readable and writable only by the current user.
 *
 * macOS and Linux: mode 0600. Windows ignores Node's mode bits, so remove the
 * inherited and default permissions with icacls and grant full control to the
 * current user's SID only. This fails closed: if the permissions cannot be restricted
 * it throws, rather than leaving a private file open to other local users.
 */
export async function restrictToOwner(path) {
  if (process.platform !== "win32") {
    await chmod(path, 0o600);
    return;
  }
  try {
    const { stdout } = await run("whoami", ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
    const sid = stdout.trim().split(",")[1]?.replace(/"/g, "");
    if (!/^S-\d-\d+(-\d+)+$/.test(sid ?? "")) throw new Error("could not read the current user's SID");
    // Order matters, and the file is never left with an empty ACL (which would
    // lock the user out): reset drops explicit entries that came from the
    // creating process's default ACL, the grant gives the user full control,
    // and removing inheritance drops everything inherited from the folder.
    await run("icacls", [path, "/reset"], { windowsHide: true });
    await run("icacls", [path, "/grant:r", `*${sid}:(F)`], { windowsHide: true });
    await run("icacls", [path, "/inheritance:r"], { windowsHide: true });
  } catch (error) {
    throw new Error(`Could not restrict ${path} to the current user: ${error.message}`);
  }
}
