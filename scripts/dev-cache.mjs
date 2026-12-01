import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = fs.realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const cacheHome = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
const checkout = createHash("sha256").update(root).digest("hex").slice(0, 16);
const cacheRoot = path.resolve(cacheHome, "vana-dev", checkout);
const cargoPaths = ["src-tauri/target", "tests/native-core/target"];
const gradlePaths = [
  "src-tauri/gen/android/.gradle",
  "src-tauri/gen/android/build",
  "src-tauri/gen/android/app/build",
  "src-tauri/gen/android/buildSrc/.gradle",
  "src-tauri/gen/android/buildSrc/.kotlin",
  "src-tauri/gen/android/buildSrc/build",
];

function managedLink(source, target) {
  try {
    return path.resolve(path.dirname(source), fs.readlinkSync(source)) === target;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EINVAL") return false;
    throw error;
  }
}

export function prepareBuildCache({ android = false } = {}) {
  if (process.platform !== "linux" || process.env.CI) return;
  const paths = android ? [...cargoPaths, ...gradlePaths] : cargoPaths;
  for (const name of paths) {
    if (name.endsWith("/target") && process.env.CARGO_TARGET_DIR) continue;
    const source = path.join(root, name);
    const target = path.join(cacheRoot, name);
    fs.mkdirSync(target, { recursive: true });
    if (managedLink(source, target)) continue;
    try {
      fs.symlinkSync(target, source, "dir");
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (!managedLink(source, target)) {
        console.warn(`[Vana] Kept existing ${name}. Run npm run dev:clean before switching its cache location.`);
      }
    }
  }
}

function clean({ dependencies, packages }) {
  const paths = [...cargoPaths, ...gradlePaths, ".next", "out"];
  if (dependencies) paths.push("node_modules");
  else if (!fs.lstatSync(path.join(root, "node_modules"), { throwIfNoEntry: false })?.isSymbolicLink()) paths.push("node_modules/.vite");
  if (packages) paths.push("dist/linux", "dist/windows", "dist/android");
  for (const name of paths) {
    const source = path.join(root, name);
    const target = path.join(cacheRoot, name);
    if (managedLink(source, target)) fs.rmSync(target, { recursive: true, force: true });
    fs.rmSync(source, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...options] = process.argv.slice(2);
  if (command === "prepare" && options.every(value => value === "--android")) {
    prepareBuildCache({ android: options.includes("--android") });
    if (process.platform === "linux" && !process.env.CI) console.log(`Vana build cache: ${cacheRoot}`);
  } else if (command === "clean" && options.every(value => ["--deps", "--packages"].includes(value))) {
    clean({ dependencies: options.includes("--deps"), packages: options.includes("--packages") });
    console.log("Vana build caches cleared.");
  } else {
    console.error("Usage: node scripts/dev-cache.mjs prepare [--android] | clean [--deps] [--packages]");
    process.exitCode = 2;
  }
}
