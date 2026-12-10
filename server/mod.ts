import { Profile } from "../profiles/profile.ts";
import { targetForUserAgent } from "../profiles/target.ts";

const jsonType = "application/json; charset=utf-8";
const textType = "text/plain; charset=utf-8";

export interface ServeOptions {
  port: number;
  hostname: string;
  profiles: ReadonlyMap<string, Profile>;
}

export function serve(options: ServeOptions): Deno.HttpServer {
  const names = [...options.profiles.keys()];
  console.error(`profiles: ${names.map((name) => `/${name}`).join(" ")}`);
  return Deno.serve(
    { port: options.port, hostname: options.hostname },
    (req, info) => respond(req, info, options.profiles, names),
  );
}

function respond(
  req: Request,
  info: Deno.ServeHandlerInfo,
  profiles: ReadonlyMap<string, Profile>,
  names: string[],
): Response {
  const profile = profiles.get(pathProfile(req.url) ?? "");
  const status = profile ? 200 : 404;
  console.error(requestLog(req, info.remoteAddr, status));
  if (!profile) {
    return new Response(`Unknown profile. Available: ${names.join(", ")}\n`, {
      status,
      headers: { "content-type": textType },
    });
  }
  const target = targetForUserAgent(req.headers.get("user-agent"));
  return new Response(JSON.stringify(profile.generateConfig(target), null, 2), {
    status,
    headers: { "content-type": jsonType },
  });
}

function clientIp(addr: Deno.Addr): string {
  return "hostname" in addr ? addr.hostname : addr.path;
}

function quoteField(value: string | null): string {
  if (value == null || value === "") return '"-"';
  return `"${value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"")}"`;
}

// Nginx access log fields: IP method path header status.
function requestLog(req: Request, addr: Deno.Addr, status: number): string {
  const url = new URL(req.url);
  return `${clientIp(addr)} ${req.method} ${url.pathname}${url.search} ${
    quoteField(req.headers.get("user-agent"))
  } ${status}`;
}

function pathProfile(rawUrl: string): string | undefined {
  const parts = new URL(rawUrl).pathname.split("/").filter((part) =>
    part !== ""
  );
  if (parts.length !== 1) return undefined;
  try {
    return decodeURIComponent(parts[0]);
  } catch {
    return undefined;
  }
}
