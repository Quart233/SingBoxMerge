import { parseArgs } from "jsr:@std/cli/parse-args";

import { loadProfile, loadProfiles } from "./profiles/config.ts";

const defaultConfig = new URL("./profile.yaml", import.meta.url).href;
const defaultPort = 3000;
const defaultHost = "0.0.0.0";

const parsedArgs = parseArgs(Deno.args, {
  boolean: ["help"],
  string: ["port", "host", "config", "profile"],
  alias: {
    p: "port",
    l: "host",
    listen: "host",
    h: "help",
    c: "config",
    n: "profile",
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
  -p, --port <port>        Port to listen on (default: ${defaultPort}) (for server)
  -l, --listen <host>      Host to listen on (default: ${defaultHost}) (for server)
  -h, --help               Show this help message
`);
  Deno.exit(0);
}

const command = (parsedArgs._[0] as string) || "";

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
  const port = Number(parsedArgs.port) || defaultPort;
  const hostname = parsedArgs.host || defaultHost;
  const profiles = await loadProfiles(parsedArgs.config);
  const names = [...profiles.keys()];
  console.error(`profiles: ${names.map((name) => `/${name}`).join(" ")}`);
  Deno.serve({ port, hostname }, (req) => {
    const profile = profiles.get(pathProfile(req.url) ?? "");
    if (!profile) {
      return new Response(
        `Unknown profile. Available: ${names.join(", ")}\n`,
        {
          status: 404,
          headers: { "content-type": "text/plain; charset=utf-8" },
        },
      );
    }
    return new Response(JSON.stringify(profile.generateConfig(), null, 2), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  });
} else if (command === "generate") {
  const profile = await loadProfile(
    parsedArgs.config,
    parsedArgs.profile || undefined,
  );
  console.log(JSON.stringify(profile.generateConfig(), null, 2));
} else {
  console.error("Invalid command. Use --help for usage.");
  Deno.exit(1);
}
