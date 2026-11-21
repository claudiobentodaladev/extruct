import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    csrf: "src/csrf/index.ts",
    upload: "src/upload/index.ts",
    openapi: "src/openapi/index.ts",
    docs: "src/docs/index.ts",
  },
  format: ["cjs", "esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  // Shared chunks keep a single copy of AppError & friends across entry points.
  splitting: true,
  target: "es2022",
  // Optional integrations stay external so they are only needed when their subpath is imported.
  external: ["multer", "csrf-csrf"],
});
