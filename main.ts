import { parseArgs } from "jsr:@std/cli/parse-args";

import { loadProfile, loadProfiles } from "./profiles/config.ts";
import {
  asTarget,
  fallbackTarget,
  SingBoxTarget,
} from "./profiles/target.ts";
import { serve } from "./server/mod.ts";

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
  -t, --target <version>   sing-box target for generate: ${
    Object.values(SingBoxTarget).join(", ")
  } (default: ${fallbackTarget})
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
  serve({
    port: Number(parsedArgs.port) || defaultPort,
    hostname: parsedArgs.host || defaultHost,
    profiles: await loadProfiles(parsedArgs.config),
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
