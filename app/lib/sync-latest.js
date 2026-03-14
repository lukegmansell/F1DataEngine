const { execFile } = require("child_process");
const path = require("path");

function runLatestSync(rootDir, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const scriptPath = path.join(rootDir, "scripts", "sync_latest_weekend.py");
  const args = [scriptPath, "--json"];
  if (dryRun) {
    args.push("--dry-run");
  }

  return new Promise((resolve, reject) => {
    execFile(
      "python3",
      args,
      {
        cwd: rootDir,
        maxBuffer: 20 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          error.stdout = stdout;
          error.stderr = stderr;
          reject(error);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          resolve({
            ...parsed,
            stdout,
            stderr,
          });
        } catch (parseError) {
          parseError.stdout = stdout;
          parseError.stderr = stderr;
          reject(parseError);
        }
      }
    );
  });
}

module.exports = {
  runLatestSync,
};
