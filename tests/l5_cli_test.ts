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
  assertEquals(result.stdout.includes("--target"), true);
  assertEquals(result.stdout.includes("1.12.0"), true);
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

function spawnServer(args: string[], stderr: "null" | "piped" = "null") {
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
    stderr,
  });
  return { port, child: command.spawn() };
}

async function readStderr(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const pump = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      text += decoder.decode(value);
    }
  })();
  return {
    text: () => text,
    stop: () => pump,
  };
}

async function fetchReady(url: string, init?: RequestInit): Promise<Response> {
  const deadline = Date.now() + 8000;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      return await fetch(url, init);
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

Deno.test("L5 server --target is rejected", async () => {
  const result = await runMain(["server", "--target", "1.14.0"]);
  assertEquals(result.code, 1);
  assertEquals(result.stderr.includes("--target"), true);
});

Deno.test("L5 generate --target selects rule-set download", async () => {
  const dir = await Deno.makeTempDir();
  const subscription = await writeJsonFixture(dir, "nodes.json", sampleNodes());
  const template = await writeJsonFixture(dir, "tpl.json", sampleTemplate());
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      providers: {
        src: { prefix: "Region", type: "json", upstream: subscription },
      },
      rule_set: [{
        tag: "geosite-cn",
        type: "remote",
        format: "binary",
        url: "https://example/cn.srs",
      }],
      lab: { template },
    }),
  );

  const legacy = await runMain(["generate", "-c", config, "-n", "lab"]);
  assertEquals(legacy.code, 0);
  const legacyConfig = JSON.parse(legacy.stdout);
  assertEquals(legacyConfig.route.rule_set[0].download_detour, "default");
  assertEquals("http_clients" in legacyConfig, false);

  const current = await runMain([
    "generate",
    "-c",
    config,
    "-n",
    "lab",
    "--target",
    "1.16.0",
  ]);
  assertEquals(current.code, 0);
  const currentConfig = JSON.parse(current.stdout);
  assertEquals(currentConfig.route.rule_set[0].http_client, "rule-set");
  assertEquals(currentConfig.route.default_http_client, "rule-set");

  const invalid = await runMain([
    "generate",
    "-c",
    config,
    "--target",
    "1.13.0",
  ]);
  assertEquals(invalid.code, 1);
  assertEquals(invalid.stderr.includes("Invalid target"), true);
});

Deno.test("L5 server selects target from official User-Agent", async () => {
  const dir = await Deno.makeTempDir();
  const subscription = await writeJsonFixture(dir, "nodes.json", sampleNodes());
  const template = await writeJsonFixture(dir, "tpl.json", sampleTemplate());
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      providers: {
        src: { prefix: "Region", type: "json", upstream: subscription },
      },
      rule_set: [{
        tag: "geosite-cn",
        type: "remote",
        format: "binary",
        url: "https://example/cn.srs",
      }],
      lab: { template },
    }),
  );
  const { port, child } = spawnServer(["-c", config]);

  try {
    const official = await fetchReady(`http://127.0.0.1:${port}/lab`, {
      headers: { "user-agent": "SFA (sing-box 1.14.4; language zh_CN)" },
    });
    const plain = await fetch(`http://127.0.0.1:${port}/lab`, {
      headers: { "user-agent": "curl/8.6.0" },
    });
    assertEquals(official.status, 200);
    assertEquals(plain.status, 200);
    assertEquals((await official.json()).route.rule_set[0].http_client, "rule-set");
    const legacy = await plain.json();
    assertEquals(legacy.route.rule_set[0].download_detour, "default");
    assertEquals("http_clients" in legacy, false);
  } finally {
    child.kill("SIGTERM");
    await child.status;
  }
});

Deno.test("L5 server logs client IP, headers, and User-Agent", async () => {
  const { config } = await withFixtures();
  const { port, child } = spawnServer(["-c", config], "piped");
  const stderr = child.stderr;
  if (!stderr) throw new Error("stderr was not piped");
  const log = await readStderr(stderr);
  const ua = "SFA (sing-box 1.14.4; language zh_CN)";

  try {
    const res = await fetchReady(`http://127.0.0.1:${port}/lab?flag=meta`, {
      headers: { "user-agent": ua },
    });
    assertEquals(res.status, 200);
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !log.text().includes(ua)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assertEquals(
      log.text().includes(`127.0.0.1 GET /lab?flag=meta "${ua}" 200`),
      true,
    );
  } finally {
    child.kill("SIGTERM");
    await child.status;
    await log.stop();
  }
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
