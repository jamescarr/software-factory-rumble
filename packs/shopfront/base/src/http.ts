export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export interface RouteContext {
  param: (name: string) => string;
  query: URLSearchParams;
  body: () => Promise<Record<string, unknown>>;
}

export type Handler = (ctx: RouteContext) => Promise<Response> | Response;

interface Route {
  method: string;
  segments: string[];
  handler: Handler;
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export function noContent(): Response {
  return new Response(null, { status: 204 });
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  try {
    value = await req.json();
  } catch {
    throw new HttpError(400, "invalid_json");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HttpError(400, "invalid_json");
  return value as Record<string, unknown>;
}

export class Router {
  private readonly routes: Route[] = [];

  add(method: string, path: string, handler: Handler): void {
    this.routes.push({ method, segments: path.split("/").filter(Boolean), handler });
  }

  async handle(req: Request): Promise<Response> {
    try {
      const url = new URL(req.url);
      const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      for (const route of this.routes) {
        if (route.method !== req.method || route.segments.length !== parts.length) continue;
        const params: Record<string, string> = {};
        const matched = route.segments.every((segment, i) => {
          const part = parts[i] as string;
          if (!segment.startsWith(":")) return segment === part;
          params[segment.slice(1)] = part;
          return true;
        });
        if (!matched) continue;
        return await route.handler({ param: (name) => params[name] as string, query: url.searchParams, body: () => readBody(req) });
      }
      throw new HttpError(404, "not_found");
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.code });
      return json(500, { error: "internal" });
    }
  }
}
