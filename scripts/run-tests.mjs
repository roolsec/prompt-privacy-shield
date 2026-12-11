import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const testsDir = path.join(rootDir, "tests");

const extraArgs = process.argv.slice(2);
if (extraArgs.length > 0) {
  console.error(
    `Unexpected argument(s): ${extraArgs.join(" ")}. This runner accepts no CLI arguments.`,
  );
  process.exit(1);
}

function collectTestFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTestFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

const testFiles = collectTestFiles(testsDir);
if (testFiles.length === 0) {
  throw new Error(`No *.test.ts files found in ${testsDir}`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pps-tests-"));
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

try {
  const buildResult = await esbuild.build({
    entryPoints: testFiles,
    outbase: testsDir,
    outdir: tmpDir,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    sourcemap: "inline",
    legalComments: "none",
    logLevel: "warning",
  });

  if (buildResult.warnings.length > 0) {
    throw new Error(
      `Test compilation produced ${buildResult.warnings.length} esbuild warning(s); failing closed`,
    );
  }

  const compiledFiles = testFiles.map((testFile) =>
    path.join(
      tmpDir,
      path.relative(testsDir, testFile).replace(/\.ts$/, ".mjs"),
    ),
  );

  const exitCode = await new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--enable-source-maps", "--test", ...compiledFiles],
      {
        cwd: rootDir,
        stdio: "inherit",
      },
    );

    let forceExitTimer = null;

    const onSignal = (signal) => {
      const code = signal === "SIGINT" ? 130 : 143;
      if (!child.killed) {
        child.kill(signal);
      }
      if (!forceExitTimer) {
        forceExitTimer = setTimeout(() => {
          cleanup();
          process.exit(code);
        }, 2000);
        forceExitTimer.unref();
      }
    };

    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);

    child.once("error", (err) => {
      if (forceExitTimer) clearTimeout(forceExitTimer);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      console.error(err);
      resolve(1);
    });

    child.once("exit", (code, signal) => {
      if (forceExitTimer) clearTimeout(forceExitTimer);
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      if (signal) {
        resolve(signal === "SIGINT" ? 130 : 143);
        return;
      }
      resolve(code ?? 1);
    });
  });

  process.exitCode = exitCode;
} finally {
  cleanup();
}
