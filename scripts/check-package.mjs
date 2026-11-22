// Verifies the PUBLISHED artefact (the npm tarball), not the source tree:
//  1. required files are in the tarball, 2. every export loads under CJS and ESM,
//  3. one copy of AppError is shared across entry points, 4. an external TS project type-checks under
//  several moduleResolution modes, 5. are-the-types-wrong reports no problems.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const work = mkdtempSync(join(tmpdir(), "extruct-pack-"));
let failures = 0;
const check = (ok, message) => { console.log(`${ok ? "PASS" : "FAIL"}  ${message}`); if (!ok) failures += 1; };
const run = (cmd, args, options = {}) => spawnSync(cmd, args, { encoding: "utf8", ...options });

// 1. pack ---------------------------------------------------------------------------------------------------
const packed = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", work], { cwd: root, encoding: "utf8" }));
const tarball = join(work, packed[0].filename);
const files = new Set(packed[0].files.map((f) => f.path));
const entries = ["index", "csrf", "upload", "openapi", "docs"];
for (const name of entries) for (const ext of [".js", ".mjs", ".d.ts", ".d.mts"]) check(files.has(`dist/${name}${ext}`), `tarball contains dist/${name}${ext}`);
for (const f of ["package.json", "README.md"]) check(files.has(f), `tarball contains ${f}`);
check(![...files].some((f) => f.startsWith("src/") || f.startsWith("test/") || f.endsWith(".map") === false && f.includes("node_modules")), "tarball contains no src/test/node_modules");
for (const [subpath, target] of Object.entries(pkg.exports)) {
  if (typeof target === "string") continue;
  for (const kind of ["import", "require"]) {
    check(files.has(target[kind].types.slice(2)) && files.has(target[kind].default.slice(2)), `exports["${subpath}"].${kind} files exist`);
  }
}

// 2. install the tarball next to the repo's dev dependencies -----------------------------------------------
const consumer = join(work, "consumer");
const nm = join(consumer, "node_modules");
const installDir = join(nm, ...pkg.name.split("/"));
mkdirSync(join(installDir, ".."), { recursive: true });
const scopeDir = pkg.name.startsWith("@") ? pkg.name.split("/")[0] : undefined;
for (const entry of readdirSync(join(root, "node_modules"))) {
  if (entry === ".bin" || entry === scopeDir || entry === pkg.name) continue;
  symlinkSync(join(root, "node_modules", entry), join(nm, entry), "dir");
}
const extracted = join(work, "extracted");
mkdirSync(extracted);
run("tar", ["-xzf", tarball, "-C", extracted]);
cpSync(join(extracted, "package"), installDir, { recursive: true });
writeFileSync(join(consumer, "package.json"), JSON.stringify({ name: "consumer", private: true }));

// 3. runtime: CJS and ESM, all subpaths, one shared AppError --------------------------------------------------
const name = pkg.name;
const runtimeScript = (esm) => {
  const load = (spec, id) => (esm ? `const ${id} = await import("${spec}");` : `const ${id} = require("${spec}");`);
  return `
${load(name, "core")}
${load(`${name}/upload`, "upload")}
${load(`${name}/openapi`, "openapi")}
${load(`${name}/docs`, "docs")}
${load(`${name}/csrf`, "csrf")}
const need = (o, keys, label) => { for (const k of keys) if (typeof o[k] === "undefined") throw new Error(label + " is missing export " + k); };
need(core, ["createApp","createErrorHandler","createRateLimiter","jwtAuth","AppError","createHealthRouter","requestId","createSanitizeRequest","getExpressMajor"], "index");
need(upload, ["createUpload","createDiskStorage","FileTooLargeError"], "upload");
need(openapi, ["createOpenApiSpec","errorResponses"], "openapi");
need(docs, ["createDocsRouter"], "docs");
need(csrf, ["createCsrfProtection"], "csrf");
// An error class from the /upload entry must be understood by the error handler from the main entry.
const app = core.createApp({ morgan: false, rateLimit: false });
app.get("/t", () => { throw new upload.FileTooLargeError({ limit: 1 }); });
app.use(core.errorHandler);
const server = app.listen(0);
const res = await fetch("http://127.0.0.1:" + server.address().port + "/t");
const body = await res.json();
server.close();
if (res.status !== 413 || body.message !== "The uploaded file is too large") throw new Error("AppError not shared across entry points: " + res.status + " " + JSON.stringify(body));
console.log("ok");`;
};
writeFileSync(join(consumer, "run.cjs"), `(async () => {${runtimeScript(false)}})().catch((e) => { console.error(e); process.exit(1); });`);
writeFileSync(join(consumer, "run.mjs"), runtimeScript(true));
for (const file of ["run.cjs", "run.mjs"]) {
  const result = run("node", [file], { cwd: consumer });
  check(result.status === 0 && result.stdout.trim() === "ok", `runtime: ${file} loads every entry point and shares AppError${result.status ? `\n${result.stderr}` : ""}`);
}

// 4. external TypeScript consumer under several resolution modes ----------------------------------------------
const sample = `
import { createApp, errorHandler, jwtAuth, authorize, createRateLimiter, rateLimitPresets, BadRequestError, createHealthRouter, requestId } from "${name}";
import type { AuthMiddleware, CreateAppOptions } from "${name}";
import { createUpload } from "${name}/upload";
import { createOpenApiSpec, securitySchemes } from "${name}/openapi";
import { createDocsRouter } from "${name}/docs";
import { createCsrfProtection } from "${name}/csrf";

interface Payload { sub: string }
interface User { id: string }
const options: CreateAppOptions = { cors: { origin: ["https://app.example.com"], credentials: true }, requestId: true };
const app = createApp(options);
const auth = jwtAuth({ secret: "s", resolveUser: (p: Payload): User => ({ id: p.sub }) });
const typed: AuthMiddleware<User> = auth;
void typed;
app.get("/me", auth, authorize<User>({ check: (u) => u.id.length > 0 }), (_req, res) => { res.json({}); });
app.use(createRateLimiter({ ...rateLimitPresets.global, limit: 10 }), createHealthRouter(), requestId());
const upload = createUpload({ limits: { fileSize: 1024 } });
app.post("/u", upload.single("file"), (req, res) => { res.json({ size: req.file?.size }); });
app.use("/", createDocsRouter({ spec: createOpenApiSpec({ info: { title: "t", version: "1" }, paths: {}, securitySchemes: { b: securitySchemes.bearerAuth() } }) }));
void createCsrfProtection({ secret: "x".repeat(32) });
app.use(errorHandler);
const err = new BadRequestError("x", [{ a: 1 }]);
const code: string = err.code;
void code;
`;
const modes = [
  { label: "moduleResolution=bundler", ext: "ts", compilerOptions: { module: "ESNext", moduleResolution: "Bundler" } },
  { label: "node16 (CommonJS consumer)", ext: "ts", compilerOptions: { module: "Node16", moduleResolution: "Node16" } },
  { label: "node16 (ESM consumer, .mts)", ext: "mts", compilerOptions: { module: "Node16", moduleResolution: "Node16" } },
  { label: "node10 (legacy, via typesVersions)", ext: "ts", compilerOptions: { module: "CommonJS", moduleResolution: "Node10" } },
];
const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
for (const mode of modes) {
  const dir = join(work, `ts-${mode.label.replace(/\W+/g, "-")}`);
  mkdirSync(dir);
  symlinkSync(nm, join(dir, "node_modules"), "dir");
  writeFileSync(join(dir, `sample.${mode.ext}`), sample);
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { ...mode.compilerOptions, target: "ES2022", strict: true, noEmit: true, skipLibCheck: false, esModuleInterop: true, types: ["node"], typeRoots: [join(nm, "@types")] }, include: [`sample.${mode.ext}`] }));
  const result = run("node", [tsc, "-p", dir], { cwd: dir });
  check(result.status === 0, `types: external consumer compiles with ${mode.label} (skipLibCheck: false)${result.status ? `\n${result.stdout}` : ""}`);
}

// 5. are-the-types-wrong ----------------------------------------------------------------------------------------
const attw = run("node", [join(root, "node_modules", "@arethetypeswrong", "cli", "dist", "index.js"), tarball, "--format", "ascii", "--ignore-rules", "cjs-resolves-to-esm"], { cwd: root });
const attwOutput = `${attw.stdout}${attw.stderr}`;
check(attw.status === 0, `attw: no type-resolution problems${attw.status ? `\n${attwOutput}` : ""}`);

rmSync(work, { recursive: true, force: true });
console.log(failures === 0 ? "\nAll package checks passed." : `\n${failures} package check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
