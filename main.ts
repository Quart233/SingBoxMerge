import { parseArgs } from "jsr:@std/cli/parse-args";

import { loadProfile, loadProfiles } from "./profiles/config.ts";
import {
  asTarget,
  fallbackTarget,
  SingBoxTarget,
  targetForUserAgent,
} from "./profiles/target.ts";

const defaultConfig = new URL("./profile.yaml", import.meta.url).href;
const defaultPort = 3000;
const defaultHost = "0.0.0.0";

const parsedArgs = parseArgs(Deno.args, {
  boolean: ["help"],
  string: ["port", "host", "config", "profile", "target"],
  alias: {
    p: "port",
    l: "host",
    listen: "host",
    h: "help",
    c: "config",
    n: "profile",
    t: "target",
  },
  default: {
    port: defaultPort.toString(),
    host: defaultHost,
    config: defaultConfig,
  },
});

if (parsedArgs.help) {
  console.log(`Usage: deno run main.ts [command] [options]

Commands:
  server     Start the HTTP server. GET /<profile> returns that profile
  generate   Generate one profile

Options:
  -c, --config <path>      Profile file (default: profile.yaml next to main.ts)
  -n, --profile <name>     Profile name for generate (required when the file has more than one)
  -t, --target <version>   sing-box target for generate: ${Object.values(SingBoxTarget).join(", ")} (default: ${fallbackTarget})
  -p, --port <port>        Port to listen on (default: ${defaultPort}) (for server)
  -l, --listen <host>      Host to listen on (default: ${defaultHost}) (for server)
  -h, --help               Show this help message
`);
  Deno.exit(0);
}

const command = (parsedArgs._[0] as string) || "";

function readTarget(value: string | undefined) {
  if (value == null || value === "") return fallbackTarget;
  try {
    return asTarget(value);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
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

if (command === "server") {
  if (parsedArgs.profile) {
    console.error(
      "server routes by request path (/<profile>); --profile is only for generate",
    );
    Deno.exit(1);
  }
  if (parsedArgs.target) {
    console.error(
      "server selects a target from the client User-Agent; --target is only for generate",
    );
    Deno.exit(1);
  }
  const port = Number(parsedArgs.port) || defaultPort;
  const hostname = parsedArgs.host || defaultHost;
  const profiles = await loadProfiles(parsedArgs.config);
  const names = [...profiles.keys()];
  console.error(`profiles: ${names.map((name) => `/${name}`).join(" ")}`);
  Deno.serve({ port, hostname }, (req, info) => {
    const profile = profiles.get(pathProfile(req.url) ?? "");
    const status = profile ? 200 : 404;
    console.error(requestLog(req, info.remoteAddr, status));
    if (!profile) {
      return new Response(
        `Unknown profile. Available: ${names.join(", ")}\n`,
        {
          status,
          headers: { "content-type": "text/plain; charset=utf-8" },
        },
      );
    }
    const target = targetForUserAgent(req.headers.get("user-agent"));
    return new Response(JSON.stringify(profile.generateConfig(target), null, 2), {
      status,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });
} else if (command === "generate") {
  const target = readTarget(parsedArgs.target);
  const profile = await loadProfile(
    parsedArgs.config,
    parsedArgs.profile || undefined,
  );
  console.log(JSON.stringify(profile.generateConfig(target), null, 2));
} else {
  console.error("Invalid command. Use --help for usage.");
  Deno.exit(1);
}
