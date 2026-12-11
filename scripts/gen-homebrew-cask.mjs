/**
 * 生成 Homebrew Cask 定义文件（Casks/mcpilot.rb）。
 *
 * 用途：
 * - 发版 CI（.github/workflows/build.yml）在 macOS universal dmg 上传到 GitHub Release 后，
 *   计算真实 SHA256 并自动更新本仓库的 Casks/mcpilot.rb，让用户可直接通过 Homebrew 安装与升级。
 * - 本地也可手动执行以初始化或校验 Cask 文件。
 *
 * 用法：
 *   node scripts/gen-homebrew-cask.mjs --tag v0.2.13 --dmg ./MCPilot_0.2.13_universal.dmg -o Casks/mcpilot.rb
 *   node scripts/gen-homebrew-cask.mjs --tag v0.2.13 --sha256 <64位十六进制> -o Casks/mcpilot.rb
 *
 *   --tag     必填，Release 标签（如 v0.2.13），version 取去掉 v 的部分
 *   --dmg     与 --sha256 二选一，指向已构建的 universal dmg 文件路径，脚本实时计算 SHA256
 *   --sha256  与 --dmg 二选一，直接传入 64 位小写十六进制 SHA256 摘要
 *   --repo    owner/repo；缺省读环境变量 GITHUB_REPOSITORY，再缺省为 diduweiwu/mcp-pilot
 *   -o        输出路径；缺省输出到 stdout
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** 默认 GitHub 仓库标识 */
const DEFAULT_REPO = "diduweiwu/mcp-pilot";

/**
 * 解析并校验命令行参数。
 *
 * @param {string[]} argv Node 进程参数数组（process.argv）
 * @returns {{ tag: string, version: string, dmg: string | null, sha256: string | null, repo: string, out: string | null }}
 * @throws {Error} 参数缺失或格式非法时抛出明确错误
 *
 * @example
 * const opts = parseArgs(["node", "gen-homebrew-cask.mjs", "--tag", "v0.2.13", "--sha256", "a".repeat(64)]);
 */
export function parseArgs(argv) {
  const args = { tag: null, dmg: null, sha256: null, repo: null, out: null };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tag") args.tag = argv[++i] ?? null;
    else if (a === "--dmg") args.dmg = argv[++i] ?? null;
    else if (a === "--sha256") args.sha256 = argv[++i] ?? null;
    else if (a === "--repo") args.repo = argv[++i] ?? null;
    else if (a === "-o") args.out = argv[++i] ?? null;
    else throw new Error(`未知参数：${a}`);
  }
  if (!args.tag || !args.tag.startsWith("v")) {
    throw new Error("--tag 必须以 v 开头，如 v0.2.13");
  }
  const version = args.tag.slice(1);
  if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(version)) {
    throw new Error(`--tag 版本号格式非法：${args.tag}`);
  }
  if (!args.dmg && !args.sha256) {
    throw new Error("必须提供 --dmg 或 --sha256 其中之一");
  }
  const repo = args.repo || process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) {
    throw new Error(`--repo 格式非法：${repo}`);
  }
  return { tag: args.tag, version, dmg: args.dmg, sha256: args.sha256, repo, out: args.out };
}

/**
 * 流式计算本地文件的 SHA256 摘要（小写 64 位十六进制）。
 *
 * @param {string} filePath 本地文件路径
 * @returns {Promise<string>} 64 位小写十六进制 SHA256 字符串
 * @throws {Error} 文件不存在或读取失败时抛出错误
 *
 * @example
 * const digest = await computeFileSha256("./MCPilot_0.2.13_universal.dmg");
 */
export async function computeFileSha256(filePath) {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new Error(`找不到 dmg 文件：${abs}`);
  }
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash("sha256");
    const stream = createReadStream(abs);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolveHash(hash.digest("hex")));
    stream.on("error", rejectHash);
  });
}

/**
 * 渲染 Homebrew Cask Ruby 脚本内容。
 *
 * 说明：
 * - MCPilot 发布包为 macOS universal（Apple Silicon / Intel 合一）dmg，单份 sha256 通吃双架构。
 * - 目前采用自签证书（未 Apple 公证），新版 Homebrew 已移除 --no-quarantine 参数，
 *   因此在 postflight 中自动清除 com.apple.quarantine 属性（must_succeed: false 兜底），
 *   让用户安装后即可直接打开。
 *
 * @param {{ version: string, sha256: string, repo: string }} params Cask 模板渲染参数
 * @returns {string} 完整的 Casks/mcpilot.rb 文件内容（末尾带换行）
 * @throws {Error} sha256 格式不是 64 位十六进制时抛出错误
 *
 * @example
 * const rb = renderCask({ version: "0.2.13", sha256: "3d6d...", repo: "diduweiwu/mcp-pilot" });
 */
export function renderCask({ version, sha256, repo }) {
  const normalizedSha = sha256.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalizedSha)) {
    throw new Error(`SHA256 格式非法（应为 64 位十六进制）：${sha256}`);
  }
  return `cask "mcpilot" do
  version "${version}"
  sha256 "${normalizedSha}"

  url "https://github.com/${repo}/releases/download/v\#{version}/MCPilot_\#{version}_universal.dmg"
  name "MCPilot"
  desc "Local MCP (Model Context Protocol) Inspector desktop client"
  homepage "https://github.com/${repo}"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true

  app "MCPilot.app"

  if respond_to?(:postflight_steps)
    postflight_steps do
      run "/usr/bin/xattr",
          args:         ["-dr", "com.apple.quarantine", "{{appdir}}/MCPilot.app"],
          must_succeed: false,
          print_stderr: false
    end
  else
    postflight do
      system_command "/usr/bin/xattr",
                     args:         ["-dr", "com.apple.quarantine", "\#{appdir}/MCPilot.app"],
                     must_succeed: false,
                     print_stderr: false
    end
  end

  zap trash: [
    "~/Library/Application Support/com.mcpilot.app",
    "~/Library/Caches/com.mcpilot.app",
    "~/Library/Preferences/com.mcpilot.app.plist",
    "~/Library/Saved Application State/com.mcpilot.app.savedState",
    "~/Library/WebKit/com.mcpilot.app",
  ]
end
`;
}

/**
 * CLI 主入口：解析参数、获取 SHA256、渲染 Cask 并写入目标文件或 stdout。
 *
 * @returns {Promise<void>}
 * @throws {Error} 参数或 IO 失败时抛出异常并以非 0 退出码中止进程
 *
 * @example
 * // 直接通过命令行执行：
 * // node scripts/gen-homebrew-cask.mjs --tag v0.2.13 --dmg ./MCPilot_0.2.13_universal.dmg -o Casks/mcpilot.rb
 */
async function main() {
  const opts = parseArgs(process.argv);
  const sha256 = opts.sha256 ?? (await computeFileSha256(opts.dmg));
  const content = renderCask({ version: opts.version, sha256, repo: opts.repo });

  if (opts.out) {
    const outPath = resolve(opts.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, content, "utf8");
    console.log(`已生成 ${opts.out}（v${opts.version}，sha256: ${sha256.slice(0, 12)}…）`);
  } else {
    process.stdout.write(content);
  }
}

/* 仅作为主脚本直接执行时运行（方便其他脚本或测试 import 纯函数） */
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`生成 Homebrew Cask 失败：${err.message}`);
    process.exit(1);
  });
}
