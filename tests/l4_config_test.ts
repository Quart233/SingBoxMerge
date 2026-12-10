import { Buffer } from "node:buffer";
import { pathToFileURL } from "node:url";

import { assertEquals, assertThrows } from "jsr:@std/assert";
import { stringify } from "jsr:@std/yaml";

import { loadProfile, parseProfile } from "../profiles/config.ts";
import { Strategy, UpstreamType } from "../providers/mod.ts";
import { sampleNodes, sampleTemplate, writeJsonFixture } from "./helpers.ts";

Deno.test("L4 parseProfile: strategies, types, and template outbounds", async () => {
  const text = await Deno.readTextFile(
    new URL("../profile.yaml", import.meta.url),
  );
  const spec = parseProfile(text);

  assertEquals(spec.name, "tproxy");
  assertEquals(spec.template, "tproxy.json");
  assertEquals(spec.dnsHijack, true);
  assertEquals(spec.outbounds[0]?.tag, "localhost");
  assertEquals(spec.rule_set.length, 13);
  assertEquals(spec.rule_set[0]?.tag, "geosite-bybit");
  assertEquals(spec.rule_set.at(-1)?.tag, "geoip-cn");
  assertEquals(
    spec.rule_set.every((ruleSet) => !("download_detour" in ruleSet)),
    true,
  );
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
      "file:///home/[username]/subscriptions/example.base64",
      "file:///home/[username]/subscriptions/example.base64",
    ],
  );
});

Deno.test("L4 parseProfile: unknown strategy and missing name", () => {
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  providers:
    src:
      prefix: Prefix
      type: json
      upstream: file:///tmp/nodes.json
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
lab:
  template: tproxy.json
  outbounds:
    - type: selector
      tag: proxy
`),
    Error,
    "unknown type selector",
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
      upstream: /tmp/nodes.json
`),
    Error,
    "upstream is not a URL",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  rule_set:
    - type: remote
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
      lab: {
        template,
        "dns-hijack": false,
        outbounds: [{ tag: "Localhost", type: "vmess", server: "127.0.0.1" }],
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
      },
    }),
  );

  const profile = await loadProfile(config);
  const generated = profile.generateConfig();
  const tags = (generated.outbounds as Array<{ tag: string }>)
    .map((outbound) => outbound.tag);
  assertEquals(generated.route.final, "default");
  assertEquals(generated.route.rule_set, [{
    tag: "geosite-cn",
    type: "remote",
    format: "binary",
    url: "https://example/cn.srs",
    download_detour: "default",
  }]);

  assertEquals(tags.includes("Localhost"), true);
  assertEquals(tags.includes("direct"), true);
  assertEquals(tags.includes("block"), true);
  assertEquals(tags.includes("daniu misc"), true);
  assertEquals(tags.includes("vl-1"), true);
  assertEquals(tags.includes("facmeta Japan"), true);
  assertEquals(tags.includes("Japan | tokyo"), true);
  assertEquals(tags.includes("facmeta"), true);
  assertEquals(tags.includes("daniu"), true);
});
