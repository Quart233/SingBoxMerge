import { stringify } from "jsr:@std/yaml";
import { assertEquals } from "jsr:@std/assert";

import { sampleNodes, sampleTemplate, writeJsonFixture } from "./helpers.ts";

const main = new URL("../main.ts", import.meta.url).pathname;

async function runMain(args: string[]) {
  const command = new Deno.Command(Deno.execPath(), {
    args: ["run", "--allow-read", "--allow-net", main, ...args],
    stdout: "piped",
    stderr: "piped",
  });
  const output = await command.output();
  return {
    code: output.code,
    stdout: new TextDecoder().decode(output.stdout),
    stderr: new TextDecoder().decode(output.stderr),
  };
}

async function withFixtures() {
  const dir = await Deno.makeTempDir();
  const subscription = await writeJsonFixture(dir, "nodes.json", sampleNodes());
  const template = await writeJsonFixture(dir, "tpl.json", sampleTemplate());
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      providers: {
        src: {
          prefix: "Region",
          type: "json",
          upstream: subscription,
        },
      },
      lab: {
        template,
      },
    }),
  );
  return { config };
}

function assertFixtureOutbounds(tags: string[]) {
  assertEquals(tags.includes("default"), true);
  assertEquals(tags.includes("Youtube"), true);
  assertEquals(tags.includes("src | tokyo"), true);
}

Deno.test("L5 --help exits 0 without I/O", async () => {
  const result = await runMain(["--help"]);
  assertEquals(result.code, 0);
  assertEquals(result.stdout.includes("Usage:"), true);
  assertEquals(result.stdout.includes("--config"), true);
  assertEquals(result.stdout.includes("--profile"), true);
  assertEquals(result.stdout.includes("/<profile>"), true);
});

Deno.test("L5 invalid command exits 1", async () => {
  const result = await runMain([]);
  assertEquals(result.code, 1);
  assertEquals(result.stderr.includes("Invalid command"), true);
});

Deno.test("L5 generate prints JSON with outbounds", async () => {
  const { config } = await withFixtures();
  const result = await runMain([
    "generate",
    "-c",
    config,
    "-n",
    "lab",
  ]);

  assertEquals(result.code, 0);
  const generated = JSON.parse(result.stdout);
  const tags = generated.outbounds.map((o: { tag: string }) => o.tag);
  assertFixtureOutbounds(tags);
});

function spawnServer(args: string[]) {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const command = new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-read",
      "--allow-net",
      main,
      "server",
      "-p",
      String(port),
      "-l",
      "127.0.0.1",
      ...args,
    ],
    stdout: "null",
    stderr: "null",
  });
  return { port, child: command.spawn() };
}

async function fetchReady(url: string): Promise<Response> {
  const deadline = Date.now() + 8000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await fetch(url);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw new Error(`server did not start for ${url}: ${lastError}`);
}

Deno.test("L5 server --profile is rejected", async () => {
  const result = await runMain(["server", "-n", "lab"]);
  assertEquals(result.code, 1);
  assertEquals(result.stderr.includes("--profile"), true);
});

Deno.test("L5 server returns the profile named by the path", async () => {
  const { config } = await withFixtures();
  const { port, child } = spawnServer(["-c", config]);

  try {
    const res = await fetchReady(`http://127.0.0.1:${port}/lab?flag=meta`);
    assertEquals(res.status, 200);
    assertEquals(
      res.headers.get("content-type")?.includes("application/json"),
      true,
    );
    const generated = await res.json();
    const tags = generated.outbounds.map((o: { tag: string }) => o.tag);
    assertFixtureOutbounds(tags);

    const missing = await fetch(`http://127.0.0.1:${port}/`);
    assertEquals(missing.status, 404);
    assertEquals((await missing.text()).includes("lab"), true);
  } finally {
    child.kill("SIGTERM");
    await child.status;
  }
});

Deno.test("L5 server routes each profile by path", async () => {
  const dir = await Deno.makeTempDir();
  const subscription = await writeJsonFixture(dir, "nodes.json", sampleNodes());
  const alphaTemplate = await writeJsonFixture(dir, "alpha.json", {
    ...sampleTemplate(),
    inbounds: [{ tag: "alpha-in", type: "mixed" }],
  });
  const betaTemplate = await writeJsonFixture(dir, "beta.json", {
    ...sampleTemplate(),
    inbounds: [{ tag: "beta-in", type: "mixed" }],
  });
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      providers: {
        src: {
          prefix: "Region",
          type: "json",
          upstream: subscription,
        },
      },
      alpha: { template: alphaTemplate },
      beta: { template: betaTemplate },
    }),
  );
  const { port, child } = spawnServer(["-c", config]);

  try {
    const alpha = await fetchReady(`http://127.0.0.1:${port}/alpha/`);
    const beta = await fetch(`http://127.0.0.1:${port}/beta`);
    const missing = await fetch(`http://127.0.0.1:${port}/lab`);
    assertEquals(alpha.status, 200);
    assertEquals(beta.status, 200);
    assertEquals(missing.status, 404);
    assertEquals((await alpha.json()).inbounds[0].tag, "alpha-in");
    assertEquals((await beta.json()).inbounds[0].tag, "beta-in");
    assertEquals((await missing.text()).includes("alpha"), true);
  } finally {
    child.kill("SIGTERM");
    await child.status;
  }
});
