import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const host = process.env.VANA_ANDROID_DEV === "1" ? "0.0.0.0" : "127.0.0.1";
const vite = fileURLToPath(new URL("../node_modules/vite/bin/vite.js", import.meta.url));
if (!existsSync(vite)) {
  console.error("请先运行 npm ci --prefer-offline 安装开发依赖。");
  process.exit(1);
}
const args = [vite, "--host", host, "--port", process.env.PORT || "3000", "--strictPort"];

const child = spawn(process.execPath, args, {
  stdio: "inherit",
  shell: false,
  env: process.env,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }

  process.exit(code ?? 1);
});
