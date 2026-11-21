// Documentation checks: (1) every relative link/anchor-free target exists, (2) every import shown in a ts/js code block resolves
// against the REAL package (names, subpaths, types), (3) every documented subpath is in package.json "exports".
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const docs = [join(root, "README.md"), join(root, "DOCS.md"), join(root, "CHANGELOG.md"), ...readdirSync(join(root, "docs")).map((f) => join(root, "docs", f))].filter((f) => f.endsWith(".md"));
let failures = 0;
const fail = (msg) => { console.log(`FAIL  ${msg}`); failures += 1; };

// 1. links
for (const file of docs) {
  const text = readFileSync(file, "utf8");
  for (const [, target] of text.matchAll(/\]\((\.{1,2}\/[^)#\s]+)(?:#[^)]*)?\)/g)) {
    if (!existsSync(resolve(dirname(file), target))) fail(`${file.replace(root + "/", "")}: broken link ${target}`);
  }
}
console.log(`checked links in ${docs.length} files`);

// 2. imports from the package inside code blocks
const imports = [];
for (const file of docs) {
  const text = readFileSync(file, "utf8");
  for (const [, , code] of text.matchAll(/```(ts|typescript|js|javascript)\n([\s\S]*?)```/g)) {
    for (const m of code.matchAll(/import\s+(?:type\s+)?\{[^}]*\}\s+from\s+"(@claudiobentodaladev\/expressix[^"]*)";?/g)) imports.push({ file, statement: m[0] });
  }
}
const subpaths = new Set(imports.map((i) => i.statement.match(/from\s+"([^"]+)"/)[1]));
for (const spec of subpaths) {
  const sub = spec.replace(pkg.name, ".") === "." ? "." : spec.replace(pkg.name, ".");
  if (!pkg.exports[sub]) fail(`documented import path ${spec} is not in package.json exports`);
}
const work = mkdtempSync(join(tmpdir(), "extruct-docs-"));
mkdirSync(join(work, "node_modules", "@claudiobentodaladev"), { recursive: true });
for (const entry of readdirSync(join(root, "node_modules"))) if (entry !== ".bin" && entry !== "@claudiobentodaladev") symlinkSync(join(root, "node_modules", entry), join(work, "node_modules", entry), "dir");
symlinkSync(root, join(work, "node_modules", "@claudiobentodaladev", "expressix"), "dir");
const unique = [...new Set(imports.map((i) => i.statement))];
// Wrap each statement so duplicate names across statements do not clash.
const body = unique.map((s, i) => `namespace N${i} {\n${s.replace(/^import\s+(type\s+)?/, "import $1")}\n}`).join("\n");
writeFileSync(join(work, "imports.ts"), unique.map((s, i) => s.replace(/\{/, `{ `).replace(/^import(\s+type)?\s+\{/, (m) => m)).join("\n") + "\nexport {};\n");
// Duplicate identifiers across statements would raise TS2300; filter that code since we only care about resolution errors.
writeFileSync(join(work, "tsconfig.json"), JSON.stringify({ compilerOptions: { module: "ESNext", moduleResolution: "Bundler", target: "ES2022", strict: false, noEmit: true, skipLibCheck: true, esModuleInterop: true, types: ["node"], typeRoots: [join(root, "node_modules", "@types")] }, include: ["imports.ts"] }));
const result = spawnSync("node", [join(root, "node_modules", "typescript", "bin", "tsc"), "-p", work], { cwd: work, encoding: "utf8" });
const bad = result.stdout.split("\n").filter((l) => /TS(2305|2307|2724|2614|2459|2305|2300)/.test(l) && !/TS2300/.test(l));
for (const line of bad) fail(`doc import does not resolve: ${line}`);
console.log(`checked ${unique.length} distinct import statements from code blocks`);

// 3. the migration guide and README mention only entry points that exist
for (const entry of ["/csrf", "/upload", "/openapi", "/docs"]) if (!pkg.exports["." + entry]) fail(`export ${entry} missing`);

rmSync(work, { recursive: true, force: true });
console.log(failures ? `\n${failures} documentation check(s) FAILED.` : "\nAll documentation checks passed.");
process.exit(failures ? 1 : 0);
