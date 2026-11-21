import type { Express as ExpressApplication } from "express";
import type { Server } from "http";

const DEFAULT_FORCE_SHUTDOWN_TIMEOUT_MS = 10_000;
const SHUTDOWN_SIGNALS = ["SIGTERM", "SIGINT"] as const;

export interface StartServerOptions {
  port: number;
  host?: string;
  onShutdown?: () => Promise<void> | void;
  forceShutdownTimeoutMs?: number;
}

function forceShutdownAfterTimeout(timeoutMs: number): void {
  setTimeout(() => process.exit(1), timeoutMs).unref();
}

async function shutdown(signal: string, server: Server, options: StartServerOptions): Promise<void> {
  console.log(`${signal} received: shutting down gracefully`);
  forceShutdownAfterTimeout(options.forceShutdownTimeoutMs ?? DEFAULT_FORCE_SHUTDOWN_TIMEOUT_MS);

  server.close(async () => {
    await options.onShutdown?.();
    process.exit(0);
  });
}

function registerGracefulShutdown(server: Server, options: StartServerOptions): void {
  for (const signal of SHUTDOWN_SIGNALS) {
    process.on(signal, () => shutdown(signal, server, options));
  }
}

export function startServer(app: ExpressApplication, options: StartServerOptions): Server {
  const server = app.listen(options.port, options.host ?? "0.0.0.0", () => {
    console.log(`Server running on port ${options.port}`);
  });

  registerGracefulShutdown(server, options);

  return server;
}

export function registerProcessSafetyNets(): void {
  process.on("unhandledRejection", (reason) => {
    console.error("Unhandled promise rejection:", reason);
    process.exit(1);
  });

  process.on("uncaughtException", (error) => {
    console.error("Uncaught exception:", error);
    process.exit(1);
  });
}

export interface BootstrapOptions extends StartServerOptions {
  onBeforeStart?: () => Promise<void> | void;
}

export async function bootstrap(app: ExpressApplication, options: BootstrapOptions): Promise<Server> {
  registerProcessSafetyNets();

  if (options.onBeforeStart) {
    await options.onBeforeStart();
  }

  return startServer(app, options);
}
