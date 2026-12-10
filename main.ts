import { parseArgs } from "jsr:@std/cli/parse-args";

import { loadProfile } from "./profiles/config.ts";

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
  server     Start the HTTP server
  generate   Generate the config

Options:
  -c, --config <path>      Profile file (default: profile.yaml next to main.ts)
  -n, --profile <name>     Profile name (required when the file has more than one)
  -p, --port <port>        Port to listen on (default: ${defaultPort}) (for server)
  -l, --listen <host>      Host to listen on (default: ${defaultHost}) (for server)
  -h, --help               Show this help message
`);
  Deno.exit(0);
}

const command = (parsedArgs._[0] as string) || "";

if (command === "server") {
  const port = Number(parsedArgs.port) || defaultPort;
  const hostname = parsedArgs.host || defaultHost;
  const profile = await loadProfile(
    parsedArgs.config,
    parsedArgs.profile || undefined,
  );
  Deno.serve({ port, hostname }, () => {
    const body = JSON.stringify(profile.generateConfig(), null, 2);
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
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
