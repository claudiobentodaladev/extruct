import { Router } from "express";
import type { RequestHandler } from "express";

export type HealthCheck = () => unknown | Promise<unknown>;

export interface HealthOptions {
  /** Liveness path. Default `"/healthz"`. Always 200 while the event loop is responsive. */
  livenessPath?: string;
  /** Readiness path. Default `"/readyz"`. */
  readinessPath?: string;
  /**
   * Dependency checks supplied by the application, keyed by name. A check fails when it throws/rejects,
   * returns `false`, or exceeds `timeoutMs`. Extruct has no database-specific checks by design.
   */
  checks?: Record<string, HealthCheck>;
  /** Per-check timeout. Default 3000 ms. */
  timeoutMs?: number;
  /** Include the per-check status map in the readiness response. Default `false` (avoid leaking topology). */
  exposeDetails?: boolean;
  /** Return `false` to report not-ready, for example while draining during shutdown. */
  isReady?: () => boolean;
}

export type HealthResult = { name: string; status: "up" | "down" };

async function runCheck(name: string, check: HealthCheck, timeoutMs: number): Promise<HealthResult> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const outcome = await Promise.race([
      Promise.resolve().then(check),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
        timer.unref?.();
      }),
    ]);
    return { name, status: outcome === false ? "down" : "up" };
  } catch {
    return { name, status: "down" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Creates a router with liveness and readiness endpoints. Responses never contain error messages. */
export function createHealthRouter(options: HealthOptions = {}): Router {
  const router = Router();
  const timeoutMs = options.timeoutMs ?? 3000;

  const liveness: RequestHandler = (_request, response) => {
    response.set("Cache-Control", "no-store").status(200).json({ status: "ok" });
  };

  const readiness: RequestHandler = async (_request, response) => {
    response.set("Cache-Control", "no-store");

    if (options.isReady && !options.isReady()) {
      return void response.status(503).json({ status: "unavailable" });
    }

    const entries = Object.entries(options.checks ?? {});
    const results = await Promise.all(entries.map(([name, check]) => runCheck(name, check, timeoutMs)));
    const healthy = results.every((result) => result.status === "up");

    const body: Record<string, unknown> = { status: healthy ? "ok" : "unavailable" };
    if (options.exposeDetails) body.checks = Object.fromEntries(results.map((r) => [r.name, r.status]));

    response.status(healthy ? 200 : 503).json(body);
  };

  router.get(options.livenessPath ?? "/healthz", liveness);
  router.get(options.readinessPath ?? "/readyz", readiness);
  return router;
}
