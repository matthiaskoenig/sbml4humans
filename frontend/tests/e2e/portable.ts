import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = fileURLToPath(new URL("../../../", import.meta.url));
/** Create the exact report a package user gets, without a local service or native Python library. */
export function portableReport(source: string): { url: string; cleanup: () => void } {
  const directory = mkdtempSync(join(tmpdir(), "sbml4humans-portable-"));
  const destination = join(directory, "report.html");
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  try {
    execFileSync(
      "python3",
      [
        "-c",
        "import sys;from sbml4humans import report;report(sys.argv[1],sys.argv[2])",
        source,
        destination,
      ],
      { cwd: root, env: { ...process.env, PYTHONPATH: join(root, "python") } },
    );
  } catch (error) {
    // a failed report leaves no directory behind: the caller gets no cleanup to call
    cleanup();
    throw error;
  }
  return { url: pathToFileURL(destination).href, cleanup };
}
