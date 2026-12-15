import { Buffer } from "node:buffer";
import { pathToFileURL } from "node:url";

import { assertEquals, assertThrows } from "jsr:@std/assert";
import { parse, stringify } from "jsr:@std/yaml";
import { Ajv } from "npm:ajv@8";

import {
  loadProfile,
  loadProfiles,
  parseProfile,
  parseProfiles,
} from "../profiles/config.ts";
import { DnsServerType } from "../profiles/profile.ts";
import { outboundTag, PolicyType } from "../outbounds/mod.ts";
import { SingBoxTarget } from "../profiles/target.ts";
import { Strategy, UpstreamType } from "../providers/mod.ts";
import { sampleNodes, sampleTemplate, writeJsonFixture } from "./helpers.ts";

function profileSchema() {
  const schema = parse(
    Deno.readTextFileSync(new URL("../profile.schema.yaml", import.meta.url)),
  );
  const ajv = new Ajv({ allErrors: true, strict: false });
  ajv.addFormat("uri", {
    type: "string",
    validate: (value: string) => URL.canParse(value),
  });
  return ajv.compile(schema as object);
}

Deno.test("L4 profile.yaml matches profile.schema.yaml", () => {
  const validate = profileSchema();
  const document = parse(
    Deno.readTextFileSync(new URL("../profile.yaml", import.meta.url)),
  );
  assertEquals(validate(document), true, JSON.stringify(validate.errors));
  assertEquals(
    validate({ lab: { template: "a.json", "local-dns": "udp://223.5.5.5" } }),
    true,
    JSON.stringify(validate.errors),
  );
  assertEquals(
    validate({
      lab: { template: "a.json", "local-dns": "https://223.5.5.5/dns-query" },
    }),
    true,
    JSON.stringify(validate.errors),
  );
  assertEquals(
    validate({ lab: { template: "a.json", "local-dns": "223.5.5.5" } }),
    false,
  );
  assertEquals(
    validate({ lab: { template: "a.json", "local-dns": "" } }),
    false,
  );
  assertEquals(
    validate({ lab: { template: "a.json", outbounds: [] } }),
    false,
  );
});

Deno.test("L4 parseProfile: strategies, types, and profile outbounds", async () => {
  const text = await Deno.readTextFile(
    new URL("../profile.yaml", import.meta.url),
  );
  const spec = parseProfile(text, "tproxy");

  assertEquals(spec.name, "tproxy");
  assertEquals(spec.template, "tproxy.json");
  assertEquals(spec.dnsHijack, true);
  assertEquals(spec.localDns, undefined);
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
  assertEquals(
    spec.rules.some((rule) => rule.rule_set?.includes("geosite-bybit")),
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
      "file:///home/lin/subscriptions/daniu.txt",
      "file:///home/lin/subscriptions/facmeta.txt",
    ],
  );

  const socks5 = parseProfile(text, "socks5");
  assertEquals(socks5.template, "socks5.json");
  assertEquals(socks5.dnsHijack, false);
  assertEquals(socks5.policies, [{
    type: PolicyType.Direct,
    tag: outboundTag("DoH"),
    domain_resolver: "DNSPod",
  }]);
  assertEquals(socks5.outbounds[0]?.tag, "localhost");
  assertEquals(socks5.rules[0], {
    rule_set: ["geosite-cn", "geosite-apple"],
    outbound: "DoH",
  });
  assertEquals(
    socks5.rules.some((rule) => rule.rule_set?.includes("geoip-cn")),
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
  local-dns: 1
`),
    Error,
    "Invalid local-dns: expected a non-empty string",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  local-dns: ""
`),
    Error,
    "Invalid local-dns: expected a non-empty string",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  rules:
    - rule_set: geosite-cn
      ip_cidr: [1.1.1.1]
      outbound: direct
`),
    Error,
    "only rule_set, domain_suffix, and outbound are allowed",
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
    "missing rule_set or domain_suffix",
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
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  dns-rules:
    - rule_set: geosite-cn
      outbound: direct
`),
    Error,
    "only rule_set, domain_suffix, and server are allowed",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  dns-rules:
    - rule_set: geosite-cn
`),
    Error,
    "missing server",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  dns-rules: geosite-cn
`),
    Error,
    "Invalid dns-rules: expected an array",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  policies:
    - type: selector
      tag: DoH
`),
    Error,
    "only direct and block are allowed",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  policies:
    - type: direct
      tag: DoH
      outbounds: [direct]
`),
    Error,
    "members are not dial fields",
  );
});

Deno.test("L4 parseProfile: local-dns scheme is the type", () => {
  const udp = parseProfile(`
lab:
  template: tproxy.json
  local-dns: udp://223.5.5.5
`);
  assertEquals(udp.localDns, {
    type: DnsServerType.Udp,
    server: "223.5.5.5",
  });

  const https = parseProfile(`
lab:
  template: tproxy.json
  local-dns: https://223.5.5.5:8443/dns-query
`);
  assertEquals(https.localDns, {
    type: DnsServerType.Https,
    server: "223.5.5.5",
    serverPort: 8443,
    path: "/dns-query",
  });

  const ipv6 = parseProfile(`
lab:
  template: tproxy.json
  local-dns: "udp://[2001:db8::1]:53"
`);
  assertEquals(ipv6.localDns, {
    type: DnsServerType.Udp,
    server: "2001:db8::1",
    serverPort: 53,
  });
});

Deno.test("L4 parseProfile: local-dns rejects an untyped address", () => {
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  local-dns: 223.5.5.5
`),
    Error,
    "expected a typed address",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  local-dns: foo://1.2.3.4
`),
    Error,
    "unknown type foo",
  );
  assertThrows(
    () =>
      parseProfile(`
lab:
  template: tproxy.json
  local-dns: udp://1.2.3.4/dns-query
`),
    Error,
    "udp has no path",
  );
});

Deno.test("L4 parseProfile: dns-rules are rule_set and server", () => {
  const spec = parseProfile(`
lab:
  template: tproxy.json
  dns-rules:
    - rule_set: geosite-openai
      server: proxyDns
`);
  assertEquals(spec.dnsRules, [{
    rule_set: ["geosite-openai"],
    server: "proxyDns",
  }]);
});

Deno.test("L4 parseProfile: domain_suffix is a matcher", () => {
  const spec = parseProfile(`
lab:
  template: tproxy.json
  rules:
    - domain_suffix: deepseek.com
      outbound: direct
    - rule_set: [geosite-cn]
      domain_suffix: [apple.com]
      outbound: Cn
  dns-rules:
    - domain_suffix: [example.com]
      server: localDns
`);
  assertEquals(spec.rules, [
    { domain_suffix: ["deepseek.com"], outbound: "direct" },
    {
      rule_set: ["geosite-cn"],
      domain_suffix: ["apple.com"],
      outbound: "Cn",
    },
  ]);
  assertEquals(spec.dnsRules, [{
    domain_suffix: ["example.com"],
    server: "localDns",
  }]);
});

Deno.test("L4 loadProfile keeps DoH as a dial policy", async () => {
  const dir = await Deno.makeTempDir();
  const template = await writeJsonFixture(dir, "tpl.json", sampleTemplate());
  const config = `${dir}/profile.yaml`;
  await Deno.writeTextFile(
    config,
    stringify({
      lab: {
        template,
        policies: [{
          type: "direct",
          tag: "DoH",
          domain_resolver: "DNSPod",
        }],
        rules: [{ domain_suffix: ["deno.com"], outbound: "DoH" }],
      },
    }),
  );

  const generated = (await loadProfile(config)).generateConfig();
  const outbounds = generated.outbounds as Array<Record<string, unknown>>;
  assertEquals(
    outbounds.find((outbound) => outbound.tag === "DoH"),
    {
      type: PolicyType.Direct,
      tag: "DoH",
      domain_resolver: "DNSPod",
    },
  );
  assertEquals(outbounds.some((outbound) => outbound.tag === "direct"), true);
  assertEquals(outbounds.some((outbound) => outbound.tag === "block"), true);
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
