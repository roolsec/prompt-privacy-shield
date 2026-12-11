import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function assertNoWarnings(result, label) {
  if (result.warnings.length > 0) {
    throw new Error(
      `${label} produced ${result.warnings.length} esbuild warning(s); failing closed`,
    );
  }
}

async function loadManifestModule() {
  const result = await esbuild.build({
    entryPoints: [
      path.join(rootDir, "src", "extension", "manifests", "manifest.ts"),
    ],
    bundle: true,
    platform: "neutral",
    format: "esm",
    target: "es2022",
    write: false,
    legalComments: "none",
    logLevel: "warning",
  });
  assertNoWarnings(result, "manifest module compilation");
  const output = result.outputFiles[0];
  if (!output) {
    throw new Error("Failed to compile manifest builder module");
  }
  const dataUrl = `data:text/javascript;base64,${Buffer.from(output.contents).toString("base64")}`;
  return import(dataUrl);
}

function parseTargets(argv, validTargets, isBuildTarget) {
  if (argv.length === 0) {
    return [...validTargets];
  }
  if (argv.length === 1 && isBuildTarget(argv[0])) {
    return [argv[0]];
  }
  const expected = validTargets.map((t) => `"${t}"`).join(", ");
  throw new Error(
    `Invalid build target argument(s): ${argv.join(" ")}. Expected ${expected}, or none.`,
  );
}

function readPackageVersion() {
  const raw = fs.readFileSync(path.join(rootDir, "package.json"), "utf8");
  const pkg = JSON.parse(raw);
  if (typeof pkg.version !== "string") {
    throw new Error("package.json is missing a string version field");
  }
  return pkg.version;
}

function stripJsExt(artifactPath) {
  return artifactPath.replace(/\.js$/, "");
}

function verifyArtifactFile(stagingDir, relPath, requireNonEmpty) {
  const fullPath = path.join(stagingDir, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing built artifact: ${relPath}`);
  }
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    throw new Error(`Expected regular file for artifact: ${relPath}`);
  }
  if (requireNonEmpty && stat.size === 0) {
    throw new Error(`Built artifact is unexpectedly empty: ${relPath}`);
  }
}

async function buildTarget(
  target,
  manifest,
  artifacts,
  collectManifestFilePaths,
) {
  const distRoot = path.join(rootDir, "dist");
  fs.mkdirSync(distRoot, { recursive: true });
  const stagingDir = fs.mkdtempSync(path.join(distRoot, `.staging-${target}-`));
  const outDir = path.join(distRoot, target);

  try {
    const sharedBuildOpts = {
      outdir: stagingDir,
      bundle: true,
      platform: "browser",
      target: "es2022",
      minify: true,
      legalComments: "none",
      logLevel: "warning",
    };

    const esmEntryPoints = {
      [stripJsExt(artifacts.background)]: path.join(
        rootDir,
        "src/extension/background/index.ts",
      ),
      [stripJsExt(artifacts.uiPopupJs)]: path.join(
        rootDir,
        "src/extension/ui/popup.ts",
      ),
    };

    const iifeEntryPoints = {
      [stripJsExt(artifacts.contentIsolated)]: path.join(
        rootDir,
        "src/extension/content/isolated.ts",
      ),
    };

    const [esmResult, iifeResult] = await Promise.all([
      esbuild.build({
        ...sharedBuildOpts,
        entryPoints: esmEntryPoints,
        format: "esm",
      }),
      esbuild.build({
        ...sharedBuildOpts,
        entryPoints: iifeEntryPoints,
        format: "iife",
      }),
    ]);

    assertNoWarnings(esmResult, `${target} esm bundle`);
    assertNoWarnings(iifeResult, `${target} iife bundle`);

    const staticAssets = [
      artifacts.uiPopupHtml,
      artifacts.uiStylesCss,
      artifacts.icon16,
      artifacts.icon48,
      artifacts.icon128,
      artifacts.icon16Off,
      artifacts.icon48Off,
      artifacts.icon128Off,
    ];
    for (const relPath of staticAssets) {
      const destPath = path.join(stagingDir, relPath);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(path.join(rootDir, "src/extension", relPath), destPath);
    }

    fs.copyFileSync(
      path.join(rootDir, "LICENSE"),
      path.join(stagingDir, "LICENSE"),
    );

    const manifestPath = path.join(stagingDir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );

    const parsedManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const nonEmptyArtifacts = new Set([
      "manifest.json",
      "LICENSE",
      artifacts.background,
      artifacts.contentIsolated,
      artifacts.uiPopupJs,
      ...staticAssets,
    ]);
    const allExpected = new Set([
      ...collectManifestFilePaths(parsedManifest),
      artifacts.uiPopupJs,
      artifacts.uiStylesCss,
      artifacts.icon16Off,
      artifacts.icon48Off,
      artifacts.icon128Off,
      "LICENSE",
      "manifest.json",
    ]);

    for (const relPath of allExpected) {
      verifyArtifactFile(stagingDir, relPath, nonEmptyArtifacts.has(relPath));
    }

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.renameSync(stagingDir, outDir);
    console.log(
      `Built ${target} extension at ${path.relative(rootDir, outDir)}`,
    );
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }
}

const {
  VALID_TARGETS,
  EXTENSION_ARTIFACTS,
  isBuildTarget,
  buildManifest,
  collectManifestFilePaths,
} = await loadManifestModule();

const targets = parseTargets(process.argv.slice(2), VALID_TARGETS, isBuildTarget);
const version = readPackageVersion();
const manifests = targets.map((target) => ({
  target,
  manifest: buildManifest(target, version),
}));

for (const { target, manifest } of manifests) {
  await buildTarget(
    target,
    manifest,
    EXTENSION_ARTIFACTS,
    collectManifestFilePaths,
  );
}
