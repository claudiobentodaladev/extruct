import dotenv, { DotenvConfigOptions } from "dotenv";

export interface LoadEnvOptions extends DotenvConfigOptions {
  required?: string[];
}

export function loadEnv(options: LoadEnvOptions = {}): void {
  const { required, ...dotenvOptions } = options;

  const result = dotenv.config(dotenvOptions);
  if (result.error && (dotenvOptions.path || (result.error as NodeJS.ErrnoException).code !== "ENOENT")) {
    throw result.error;
  }

  if (required?.length) {
    const missing = required.filter((key) => !process.env[key]);
    if (missing.length) {
      throw new Error(`Missing required environment variable(s): ${missing.join(", ")}`);
    }
  }
}
