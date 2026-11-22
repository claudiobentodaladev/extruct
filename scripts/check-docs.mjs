import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const exportsMap = pkg.exports ?? {};
const rel = (file) => relative(root, file).split("\\").join("/");

let failures = 0;
const fail = (message) => {
  console.log(`FAIL  ${message}`);
  failures += 1;
};

function markdownIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return markdownIn(full);
    return name.toLowerCase().endsWith(".md") ? [full] : [];
  });
}
const docs = [
  ...["README.md", "DOCS.md", "CHANGELOG.md"].map((name) => join(root, name)).filter(existsSync),
  ...markdownIn(join(root, "docs")),
];
if (docs.length === 0) {
  fail("no Markdown documentation found (README.md, DOCS.md, CHANGELOG.md or docs/**/*.md)");
  process.exit(1);
}
const read = new Map(docs.map((file) => [file, readFileSync(file, "utf8")]));

const fence = /```([\w-]*)[^\n]*\n([\s\S]*?)```/g;
const withoutCode = (text) => text.replace(fence, "");

let linkCount = 0;
for (const [file, text] of read) {
  for (const [, target] of withoutCode(text).matchAll(/\]\(((?:\.{1,2}\/)[^)#\s]*)(?:#[^)]*)?\)/g)) {
    linkCount += 1;
    if (!existsSync(resolve(dirname(file), target))) fail(`${rel(file)}: broken link ${target}`);
  }
}
console.log(`checked ${linkCount} relative links in ${docs.length} files`);

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const name = escape(pkg.name);
const specifier = `"${name}(?:/[^"]*)?"`;
const patterns = [
  new RegExp(`import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?(?:\\{[^}]*\\}|\\*\\s+as\\s+[\\w$]+|[\\w$]+)\\s+from\\s+${specifier};?`, "g"),
  new RegExp(`const\\s+\\{([^}]*)\\}\\s*=\\s*require\\(${specifier}\\);?`, "g"),
];

/** @type {Map<string, { statement: string, source: string }>} */
const statements = new Map();
for (const [file, text] of read) {
  for (const match of text.matchAll(fence)) {
    const [, lang, code] = match;
    if (!/^(ts|tsx|typescript|js|jsx|javascript|mjs|cjs)$/i.test(lang)) continue;
    for (const m of code.matchAll(patterns[0])) if (!statements.has(m[0])) statements.set(m[0], { statement: m[0], source: rel(file) });
    for (const m of code.matchAll(patterns[1])) {
      const from = m[0].match(new RegExp(`require\\((${specifier})\\)`))[1];
      const names = m[1].split(",").map((part) => part.trim().replace(/\s*:\s*/, " as ")).filter(Boolean);
      const statement = `import { ${names.join(", ")} } from ${from};`;
      if (!statements.has(statement)) statements.set(statement, { statement, source: rel(file) });
    }
  }
}

for (const { statement, source } of statements.values()) {
  const spec = statement.match(/from\s+"([^"]+)"/)[1];
  const subpath = spec === pkg.name ? "." : `.${spec.slice(pkg.name.length)}`;
  if (!exportsMap[subpath]) fail(`${source}: documented import path "${spec}" is not in package.json "exports"`);
}

if (statements.size > 0) {
  const work = mkdtempSync(join(tmpdir(), "docs-check-"));
  try {
    const scope = pkg.name.startsWith("@") ? pkg.name.split("/")[0] : undefined;
    const link = join(work, "node_modules", ...pkg.name.split("/"));
    mkdirSync(dirname(link), { recursive: true });
    for (const entry of readdirSync(join(root, "node_modules"))) {
      if (entry === ".bin" || entry === scope || entry === pkg.name) continue;
      symlinkSync(join(root, "node_modules", entry), join(work, "node_modules", entry), "junction");
    }
    symlinkSync(root, link, "junction"); // resolves through the package's real "exports" and built dist/

    const list = [...statements.values()];
    list.forEach(({ statement }, index) => writeFileSync(join(work, `snippet-${index}.ts`), `${statement}\nexport {};\n`));
    writeFileSync(
      join(work, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          module: "ESNext", moduleResolution: "Bundler", target: "ES2022", strict: false, noEmit: true,
          skipLibCheck: true, esModuleInterop: true, types: ["node"], typeRoots: [join(root, "node_modules", "@types")],
        },
        include: ["snippet-*.ts"],
      }),
    );

    const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
    if (!existsSync(tsc)) {
      fail("typescript is not installed (run npm install); cannot check documented imports");
    } else if (!existsSync(join(root, "dist"))) {
      fail('dist/ not found: run "npm run build" first, the documented imports are checked against the built package');
    } else {
      const result = spawnSync(process.execPath, [tsc, "-p", work], { cwd: work, encoding: "utf8" });
      const errors = `${result.stdout}${result.stderr}`.split("\n").filter((line) => /error TS\d+/.test(line));
      for (const line of errors) {
        const index = Number(line.match(/snippet-(\d+)\.ts/)?.[1]);
        const entry = list[index];
        fail(`${entry ? entry.source : "docs"}: ${entry ? entry.statement.replace(/\s+/g, " ") : ""}\n      ${line.replace(/^snippet-\d+\.ts\(\d+,\d+\): /, "")}`);
      }
      if (result.status !== 0 && errors.length === 0) fail(`tsc failed unexpectedly:\n${result.stdout}${result.stderr}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
console.log(`checked ${statements.size} distinct import/require statements from code blocks`);

const mentioned = new Map();
for (const [file, text] of read) {
  for (const m of text.matchAll(new RegExp(`${name}(/[A-Za-z0-9._-]+)+`, "g"))) {
    if (!mentioned.has(m[0])) mentioned.set(m[0], rel(file));
  }
}
for (const [spec, source] of mentioned) {
  const subpath = `.${spec.slice(pkg.name.length)}`;
  if (!exportsMap[subpath]) fail(`${source}: "${spec}" is mentioned but "${subpath}" is not in package.json "exports"`);
}
console.log(`checked ${mentioned.size} documented subpath mention(s) against package.json "exports"`);

console.log(failures ? `\n${failures} documentation check(s) FAILED.` : "\nAll documentation checks passed.");
process.exit(failures ? 1 : 0);
