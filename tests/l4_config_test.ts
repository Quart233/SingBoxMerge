import { Buffer } from "node:buffer";
import { pathToFileURL } from "node:url";

import { assertEquals, assertThrows } from "jsr:@std/assert";
import { stringify } from "jsr:@std/yaml";

import {
  loadProfile,
  loadProfiles,
  parseProfile,
  parseProfiles,
} from "../profiles/config.ts";
import { SingBoxTarget } from "../profiles/target.ts";
import { Strategy, UpstreamType } from "../providers/mod.ts";
import { sampleNodes, sampleTemplate, writeJsonFixture } from "./helpers.ts";

Deno.test("L4 parseProfile: strategies, types, and profile outbounds", async () => {
  const text = await Deno.readTextFile(
    new URL("../profile.yaml", import.meta.url),
  );
  const spec = parseProfile(text, "tproxy");

  assertEquals(spec.name, "tproxy");
  assertEquals(spec.template, "tproxy.json");
  assertEquals(spec.dnsHijack, true);
  assertEquals(spec.outbounds[0]?.tag, "localhost");
  assertEquals(spec.rule_set.length, 14);
  assertEquals(
    spec.rule_set.some((ruleSet) => ruleSet.tag === "geosite-geolocation-!cn"),
    true,
  );
  assertEquals(spec.rule_set[0]?.tag, "geosite-bybit");
  assertEquals(spec.rule_set.at(-1)?.tag, "geoip-cn");
  assertEquals(
    spec.rule_set.every((ruleSet) => !("download_detour" in ruleSet)),
    true,
  );
  assertEquals(spec.rules[0], {
    rule_set: ["geoip-cn"],
    outbound: "direct",
  });
  assertEquals(spec.rules.at(-1), {
    rule_set: ["geosite-bybit"],
    outbound: "Bybit",
  });
  assertEquals(
    spec.providers.map((provider) => provider.name),
    ["daniu", "facmeta"],
  );
  assertEquals(
    spec.providers.map((provider) => provider.prefix),
    [Strategy.Region, Strategy.RegExp],
  );
  assertEquals(
    spec.providers.map((provider) => provider.type),
    [UpstreamType.Base64, UpstreamType.Base64],
  );
  assertEquals(
    spec.providers.map((provider) => provider.upstream.href),
    [
      "file:///home/lin/subscriptions/daniu.txt",
      "file:///home/lin/subscriptions/facmeta.txt",
    ],
  );

  const socks5 = parseProfile(text, "socks5");
  assertEquals(socks5.template, "socks5.json");
  assertEquals(socks5.dnsHijack, false);
  assertEquals(socks5.outbounds[0]?.tag, "localhost");
  assertEquals(socks5.rules[0], {
    rule_set: ["geosite-cn", "geosite-apple"],
    outbound: "DoH",
  });
  assertEquals(
    socks5.rules.some((rule) => rule.rule_set.includes("geoip-cn")),
    false,
  );

  const mobile = parseProfile(text, "mobile");
  assertEquals(mobile.template, "mobile.json");
  assertEquals(mobile.dnsHijack, true);
  assertEquals(mobile.rules[0]?.outbound, "Spotify");
  assertEquals(
    mobile.rules.some((rule) => rule.outbound === "direct"),
    false,
  );
  assertEquals(
    mobile.rule_set.some((ruleSet) => ruleSet.tag === "geosite-cn"),
    true,
  );
});

Deno.test("L4 parseProfiles returns every profile", async () => {
  const text = await Deno.readTextFile(
    new URL("../profile.yaml", import.meta.url),
  );
  const specs = parseProfiles(text);
  assertEquals(
    specs.map((spec) => spec.name),
    ["tproxy", "socks5", "mobile"],
  );
  assertEquals(specs.every((spec) => spec.providers.length === 2), true);
});

Deno.test("L4 parseProfile: unknown strategy and missing name", () => {
  assertThrows(
    () =>
      parseProfile(`
providers:
  src:
    prefix: Prefix
    type: json
    upstream: file:///tmp/nodes.json
lab:
  template: tproxy.json
`),
    Error,
    "Unknown provider prefix: Prefix",
  );
  assertThrows(
    () =>
      parseProfile(`
one:
  template: a.json
two:
  template: b.json
`),
    Error,
    "Multiple profiles",
  );
  assertThrows(
    () =>
      parseProfile(`
outbounds:
  - type: selector
    tag: proxy
lab:
  template: tproxy.json
`),
    Error,
    "unknown type selector",
  );
  assertThrows(
    () =>
      parseProfile(`
providers:
  src:
    prefix: Region
    type: json
    upstream: /tmp/nodes.json
lab:
  template: tproxy.json
`),
    Error,
    "upstream is not a URL",
  );
  assertThrows(
    () =>
      parseProfile(`
rule_set:
  - type: remote
lab:
  template: tproxy.json
`),
    Error,
    "missing tag",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  dns-hijack: yes
`),
    Error,
    "Invalid dns-hijack: expected a boolean",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  rules:
    - rule_set: geosite-cn
      domain_suffix: [example.com]
      outbound: direct
`),
    Error,
    "only rule_set and outbound are allowed",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  rules:
    - outbound: direct
`),
    Error,
    "missing rule_set",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  providers:
    src:
      prefix: Region
      type: json
      upstream: file:///tmp/nodes.json
`),
    Error,
    "outbounds, rule_set, and providers are file-level",
  );
});

Deno.test("L4 loadProfile: assembles providers by strategy and type", async () => {
  const dir = await Deno.makeTempDir();
  const nodes = await writeJsonFixture(dir, "nodes.json", sampleNodes());
  const template = await writeJsonFixture(dir, "tpl.json", sampleTemplate());
  const uri = "vless://u-1@vless.example:443#vl-1";
  const subscription = `${dir}/sub.txt`;
  await Deno.writeTextFile(
    subscription,
    Buffer.from(uri).toString("base64"),
  );
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      rule_set: [{
        tag: "geosite-cn",
        type: "remote",
        format: "binary",
        url: "https://example/cn.srs",
        download_detour: "proxy",
      }],
      providers: {
        daniu: {
          prefix: "RegExp",
          type: "base64",
          upstream: pathToFileURL(subscription).href,
        },
        facmeta: {
          prefix: "Region",
          type: "json",
          upstream: nodes,
        },
      },
      outbounds: [{ tag: "Localhost", type: "vmess", server: "127.0.0.1" }],
      lab: {
        template,
        "dns-hijack": false,
        rules: [{
          rule_set: "geosite-cn",
          outbound: "Cn",
        }],
      },
    }),
  );

  const profile = await loadProfile(config);
  const legacy = profile.generateConfig();
  assertEquals("http_clients" in legacy, false);
  assertEquals(legacy.route.default_http_client, undefined);
  assertEquals(legacy.route.rule_set, [{
    tag: "geosite-cn",
    type: "remote",
    format: "binary",
    url: "https://example/cn.srs",
    download_detour: "default",
  }]);
  const generated = profile.generateConfig(SingBoxTarget.V1_14_0);
  const tags = (generated.outbounds as Array<{ tag: string }>)
    .map((outbound) => outbound.tag);
  assertEquals(generated.route.final, "default");
  assertEquals(generated.http_clients, [{
    tag: "rule-set",
    detour: "default",
  }]);
  assertEquals(generated.route.default_http_client, "rule-set");
  assertEquals(generated.route.rule_set, [{
    tag: "geosite-cn",
    type: "remote",
    format: "binary",
    url: "https://example/cn.srs",
    http_client: "rule-set",
  }]);
  assertEquals(generated.route.rules.at(-1), {
    rule_set: ["geosite-cn"],
    outbound: "Cn",
  });
  assertEquals(tags.includes("Cn"), true);

  assertEquals(tags.includes("Localhost"), true);
  assertEquals(tags.includes("direct"), true);
  assertEquals(tags.includes("block"), true);
  assertEquals(tags.includes("misc"), true);
  assertEquals(tags.includes("daniu vl-1"), true);
  assertEquals(tags.includes("Japan"), true);
  assertEquals(tags.includes("facmeta | tokyo"), true);
  assertEquals(tags.includes("daniu misc"), false);
  assertEquals(tags.includes("vl-1"), false);
  assertEquals(tags.includes("facmeta Japan"), false);
  assertEquals(tags.includes("Japan | tokyo"), false);
  assertEquals(tags.includes("facmeta"), true);
  assertEquals(tags.includes("daniu"), true);
});

Deno.test("L4 loadProfiles shares one upstream fetch", async () => {
  let hits = 0;
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0 }, () => {
    hits += 1;
    return new Response(JSON.stringify(sampleNodes()));
  });
  const addr = server.addr as Deno.NetAddr;
  const dir = await Deno.makeTempDir();
  const template = await writeJsonFixture(dir, "tpl.json", sampleTemplate());
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      providers: {
        src: {
          prefix: "Region",
          type: "json",
          upstream: `http://127.0.0.1:${addr.port}/nodes.json`,
        },
      },
      alpha: { template },
      beta: { template, "dns-hijack": true },
    }),
  );

  try {
    const profiles = await loadProfiles(config);
    assertEquals([...profiles.keys()], ["alpha", "beta"]);
    profiles.get("alpha")?.generateConfig();
    profiles.get("beta")?.generateConfig();
    assertEquals(hits, 1);
  } finally {
    await server.shutdown();
  }
});
