import {
  assertEquals,
  assertStrictEquals,
  assertThrows,
} from "jsr:@std/assert";

import {
  Endpoint,
  EndpointType,
  outboundTag,
  PolicyType,
} from "../outbounds/mod.ts";
import { DnsServerType, Profile } from "../profiles/profile.ts";
import { SingBoxTarget } from "../profiles/target.ts";
import { Region } from "../providers/region.ts";
import {
  leaf,
  policies,
  sampleTemplate,
  StubProvider,
  withWarnCapture,
} from "./helpers.ts";

function makeProfile() {
  const provider = new StubProvider("src", [
    leaf("Japan | tokyo"),
    leaf("misc-node"),
  ]);
  return {
    provider,
    profile: Profile.fromResolved(sampleTemplate(), policies, [
      provider,
    ]),
  };
}

Deno.test("L4 fromResolved: missing route throws", () => {
  assertThrows(
    () => Profile.fromResolved({} as never, policies, []),
    Error,
    "missing route",
  );
});

Deno.test("L4 validateRules warns only for rules missing outbound and action", async () => {
  const missing = { domain_suffix: ["broken.example"] };
  const rules = [
    { ip_cidr: ["127.0.0.1"], outbound: "direct" },
    { action: "sniff" },
    missing,
    { action: "hijack-dns" },
  ];

  const { warnings } = await withWarnCapture(() =>
    Profile.fromResolved({ route: { rules } }, policies, [])
  );
  const warned = warnings.map((warning) => {
    const match = warning.match(/index (\d+)/);
    if (!match) throw new Error(`unexpected warning: ${warning}`);
    return rules[Number(match[1])];
  });

  assertEquals(warned, [missing]);
});

Deno.test("L4 generateConfig: outbound order, policy skip, template kept", async () => {
  const { value: { profile } } = await withWarnCapture(() => makeProfile());
  const template = sampleTemplate();
  const config = profile.generateConfig();
  const outbounds = config.outbounds as unknown as Array<
    Record<string, unknown>
  >;
  const tags = outbounds.map((o) => o.tag);

  assertEquals(tags, [
    "DoH",
    "direct",
    "block",
    "default",
    "Youtube",
    "Japan",
    "misc",
    "src",
    "src | tokyo",
    "src misc-node",
  ]);

  const byTag = Object.fromEntries(outbounds.map((o) => [o.tag, o]));

  assertEquals(config.route.final, "default");
  assertEquals(config.route.rule_set, []);
  assertEquals("http_clients" in config, false);
  assertEquals("default_http_client" in config.route, false);
  assertEquals(byTag.default, {
    tag: "default",
    type: PolicyType.Selector,
    outbounds: ["Japan", "misc"],
  });
  assertEquals(byTag.Youtube.outbounds, ["default", "Japan", "misc"]);
  assertEquals(byTag.src, {
    tag: "src",
    type: PolicyType.URLTest,
    outbounds: ["src | tokyo", "src misc-node"],
  });
  assertEquals(byTag.DoH.domain_resolver, "DNSPod");
  assertEquals(config.log, template.log);
  assertEquals(config.dns, template.dns);
  assertEquals(config.inbounds, template.inbounds);
  assertEquals(config.route.rules, template.route.rules);
});

Deno.test("L4 generateConfig keeps profile endpoints and does not duplicate tags", async () => {
  const provider = new StubProvider("src", [
    leaf("Japan | tokyo"),
    leaf("misc-node"),
  ]);
  const template = sampleTemplate();
  const kept = {
    type: EndpointType.Vless,
    tag: outboundTag("src | tokyo"),
    server: "9.9.9.9",
    server_port: 443,
    uuid: "keep",
  };

  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(template, policies, [provider], [], false, [kept])
  );
  const config = profile.generateConfig();
  const outbounds = config.outbounds as unknown as Array<
    Record<string, unknown>
  >;

  assertEquals(config === template, false);
  assertEquals(template, sampleTemplate());
  assertEquals(outbounds[0], kept);
  assertEquals(config.route.final, "default");
  assertEquals(
    outbounds.find((outbound) => outbound.tag === "default")?.outbounds,
    ["src | tokyo", "Japan", "misc"],
  );
  assertEquals(
    outbounds.find((outbound) => outbound.tag === "Youtube")?.outbounds,
    ["default", "Japan", "misc"],
  );
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "default").length,
    1,
  );
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "direct").length,
    1,
  );
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "src | tokyo"),
    [kept],
  );
  assertEquals(outbounds.some((outbound) => outbound.tag === "block"), true);
  assertEquals(outbounds.some((outbound) => outbound.tag === "Youtube"), true);
  assertEquals(
    outbounds.some((outbound) => outbound.tag === "src misc-node"),
    true,
  );
});

Deno.test("L4 generateConfig puts profile endpoints first in default", async () => {
  const provider = new StubProvider("src", [
    leaf("Japan | tokyo"),
    leaf("misc-node"),
  ]);
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), policies, [provider], [], false, [
      {
        type: EndpointType.Vmess,
        tag: outboundTag("localhost"),
        server: "127.0.0.1",
      },
      {
        type: EndpointType.Vmess,
        tag: outboundTag("Japan"),
        server: "10.0.0.1",
      },
    ])
  );
  const config = profile.generateConfig();
  const outbounds = config.outbounds as unknown as Array<
    Record<string, unknown>
  >;
  const byTag = Object.fromEntries(outbounds.map((outbound) => [
    outbound.tag,
    outbound,
  ]));

  assertEquals(byTag.default.outbounds, [
    "localhost",
    "Japan",
    "misc",
  ]);
  assertEquals(byTag.Youtube.outbounds, ["default", "Japan", "misc"]);
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "Japan").length,
    1,
  );
});

Deno.test("L4 generateConfig merges providers into fixed region groups", async () => {
  const daniu = new StubProvider("daniu", [
    leaf("Japan | tokyo"),
    leaf("misc-node"),
  ]);
  const facmeta = new StubProvider("facmeta", [
    leaf("Japan | osaka"),
    leaf("plain"),
  ]);
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), policies, [daniu, facmeta])
  );
  const config = profile.generateConfig();
  const outbounds = config.outbounds as unknown as Array<
    Record<string, unknown>
  >;
  const byTag = Object.fromEntries(outbounds.map((outbound) => [
    outbound.tag,
    outbound,
  ]));

  assertEquals(byTag.Japan.outbounds, ["daniu | tokyo", "facmeta | osaka"]);
  assertEquals(byTag.misc.outbounds, ["daniu misc-node", "facmeta plain"]);
  assertEquals(byTag.Youtube.outbounds, ["default", "Japan", "misc"]);
  assertEquals(byTag.default.outbounds, ["Japan", "misc"]);
  assertEquals(byTag.Japan.outbounds.includes("default"), false);
  assertEquals(byTag.misc.outbounds.includes("default"), false);
  assertEquals(byTag.daniu.outbounds, ["daniu | tokyo", "daniu misc-node"]);
  assertEquals(byTag.facmeta.outbounds, [
    "facmeta | osaka",
    "facmeta plain",
  ]);
});

Deno.test("L4 fromResolved rejects template outbounds", () => {
  const template = {
    ...sampleTemplate(),
    outbounds: [{ type: "direct", tag: "direct" }],
  };
  assertThrows(
    () => Profile.fromResolved(template, policies, []),
    Error,
    "Template outbounds are not used",
  );
});

Deno.test("L4 generateConfig keeps collided region suffixes distinct", async () => {
  const provider = new Region("westdata");
  provider.endpoints = [
    leaf("Hong Kong | 01"),
    leaf("Singapore | 01"),
  ];
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), policies, [provider])
  );
  const config = profile.generateConfig();
  const outbounds = config.outbounds as unknown as Array<
    Record<string, unknown>
  >;
  const urltest = outbounds.find((outbound) => outbound.tag === "westdata");
  assertEquals(urltest?.outbounds, [
    "westdata Hong Kong | 01",
    "westdata Singapore | 01",
  ]);
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "westdata Hong Kong | 01")
      .length,
    1,
  );
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "westdata Singapore | 01")
      .length,
    1,
  );
});

Deno.test("L4 validateOutboundGraph: duplicate group member throws", async () => {
  class DupNodes extends StubProvider {
    override nodes(): Endpoint[] {
      const once = super.nodes();
      return [...once, ...once];
    }
  }
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), policies, [
      new DupNodes("src", [leaf("Japan | tokyo")]),
    ])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    'Duplicate member tag: "src" lists "src | tokyo" more than once',
  );
});

Deno.test("L4 validateOutboundGraph: duplicate profile tag throws", async () => {
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), policies, [], [], false, [
      {
        type: EndpointType.Vmess,
        tag: outboundTag("direct"),
        server: "1.1.1.1",
      },
      {
        type: EndpointType.Vmess,
        tag: outboundTag("direct"),
        server: "2.2.2.2",
      },
    ])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    "Duplicate outbound tag: direct",
  );
});

Deno.test("L4 validateOutboundGraph: dangling group member throws", async () => {
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), [
      ...policies,
      {
        type: PolicyType.Selector,
        tag: outboundTag("manual-group"),
        outbounds: [outboundTag("no-such-tag")],
      },
    ], [])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    'member missing outbound "no-such-tag"',
  );
});

Deno.test("L4 generateConfig drops template rule_set routes and appends profile rules", async () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    dns: {
      ...template.dns,
      rules: [{ rule_set: "geosite-cn", server: "localDns" }],
    },
    route: {
      ...template.route,
      rules: [
        { action: "sniff" },
        { rule_set: ["geosite-youtube"], outbound: "Old" },
        { ip_cidr: ["127.0.0.1"], outbound: "direct" },
        { domain_suffix: ["youtube.com"], outbound: "Youtube" },
      ],
    },
  };
  const rules = [
    { rule_set: ["geoip-cn"], outbound: "direct" },
    { rule_set: ["geosite-cn", "geosite-apple"], outbound: "Cn" },
  ];
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(
      source,
      policies,
      [],
      [
        {
          tag: "geoip-cn",
          type: "remote",
          format: "binary",
          url: "https://example/geoip-cn.srs",
        },
        {
          tag: "geosite-cn",
          type: "remote",
          format: "binary",
          url: "https://example/geosite-cn.srs",
        },
        {
          tag: "geosite-apple",
          type: "remote",
          format: "binary",
          url: "https://example/apple.srs",
        },
      ],
      true,
      [],
      rules,
    )
  );
  const config = profile.generateConfig();
  const tags = (config.outbounds as Array<{ tag: string }>).map((outbound) =>
    outbound.tag
  );

  assertEquals(config.route.rules, [
    { action: "sniff" },
    {
      type: "logical",
      mode: "or",
      rules: [{ port: 53 }, { protocol: "dns" }],
      action: "hijack-dns",
    },
    { ip_cidr: ["127.0.0.1"], outbound: "direct" },
    { domain_suffix: ["youtube.com"], outbound: "Youtube" },
    ...rules,
  ]);
  assertEquals(config.dns, source.dns);
  assertEquals(tags.includes("Old"), false);
  assertEquals(tags.includes("Cn"), true);
  assertEquals(tags.includes("Youtube"), true);
  assertEquals(source.route.rules[1]?.outbound, "Old");
});

Deno.test("L4 generateConfig: dangling profile rule_set throws", async () => {
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(
      sampleTemplate(),
      policies,
      [],
      [],
      false,
      [],
      [{ rule_set: ["geosite-missing"], outbound: "Missing" }],
    )
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    'rule #3 missing rule_set "geosite-missing"',
  );
});

Deno.test("L4 generateConfig overwrites template final and rule_set", async () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    route: {
      ...template.route,
      final: "no-such-final",
      rule_set: [{ tag: "stale", download_detour: "proxy" }],
    },
  };
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(source, policies, [], [
      {
        tag: "geosite-cn",
        type: "remote",
        format: "binary",
        url: "https://example/cn.srs",
      },
    ])
  );
  const config = profile.generateConfig(SingBoxTarget.V1_14_0);

  assertEquals(config.route.final, "default");
  assertEquals(config.http_clients, [{
    tag: "rule-set",
    detour: "default",
  }]);
  assertEquals(config.route.default_http_client, "rule-set");
  assertEquals(config.route.rule_set, [{
    tag: "geosite-cn",
    type: "remote",
    format: "binary",
    url: "https://example/cn.srs",
    http_client: "rule-set",
  }]);
  assertEquals(source.route.final, "no-such-final");
  assertEquals(source.route.rule_set, [
    { tag: "stale", download_detour: "proxy" },
  ]);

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
  const newest = profile.generateConfig(SingBoxTarget.V1_16_0);
  assertEquals(newest.http_clients, config.http_clients);
  assertEquals(newest.route.rule_set, config.route.rule_set);
  assertEquals(
    newest.route.default_http_client,
    config.route.default_http_client,
  );
  assertEquals(newest === config, false);
});

Deno.test("L4 generateConfig: dns-hijack keeps or drops the proxyDns pair", async () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    dns: {
      servers: [
        { tag: "localDns", type: "local" },
        {
          tag: "proxyDns",
          type: "https",
          server: "1.1.1.1",
          detour: "default",
        },
      ],
      rules: [
        { clash_mode: "direct", server: "localDns" },
        { clash_mode: "global", server: "proxyDns" },
      ],
      final: "proxyDns",
    },
    route: {
      ...template.route,
      rules: [
        { action: "sniff" },
        {
          type: "logical",
          mode: "and",
          rules: [{ port: 1 }],
          action: "hijack-dns",
        },
        ...template.route.rules,
      ],
    },
  };
  const generated = {
    type: "logical",
    mode: "or",
    rules: [{ port: 53 }, { protocol: "dns" }],
    action: "hijack-dns",
  };

  const off = Profile.fromResolved(source, policies, [], [], false)
    .generateConfig();
  assertEquals(
    off.route.rules.some((rule) => rule.action === "hijack-dns"),
    false,
  );
  assertEquals(off.route.rules[0], { action: "sniff" });
  assertEquals(off.dns, {
    servers: [{ tag: "localDns", type: "local" }],
    rules: [{ clash_mode: "direct", server: "localDns" }],
    final: "localDns",
  });

  const on = Profile.fromResolved(source, policies, [], [], true)
    .generateConfig();
  assertEquals(on.route.rules[0], { action: "sniff" });
  assertEquals(on.route.rules[1], generated);
  assertEquals(
    on.route.rules.filter((rule) => rule.type === "logical"),
    [generated],
  );
  assertEquals(on.dns, source.dns);
  assertEquals(source.route.rules[1]?.action, "hijack-dns");
  assertEquals(source.dns.final, "proxyDns");
});

Deno.test("L4 generateConfig appends profile dns-rules after template dns rules", () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    dns: {
      servers: [
        { tag: "localDns", type: "local" },
        {
          tag: "proxyDns",
          type: "https",
          server: "1.1.1.1",
          detour: "default",
        },
      ],
      rules: [
        { clash_mode: "direct", server: "localDns" },
        { clash_mode: "global", server: "proxyDns" },
        { rule_set: "geosite-cn", server: "localDns" },
      ],
      final: "proxyDns",
    },
  };
  const dnsRules = [
    { rule_set: ["geosite-openai"], server: "proxyDns" },
    { rule_set: ["geosite-apple"], server: "localDns" },
  ];
  const ruleSets = [
    {
      tag: "geosite-openai",
      type: "remote",
      format: "binary",
      url: "https://example/openai.srs",
    },
    {
      tag: "geosite-apple",
      type: "remote",
      format: "binary",
      url: "https://example/apple.srs",
    },
  ];

  const on = Profile.fromResolved(
    source,
    policies,
    [],
    ruleSets,
    true,
    [],
    [],
    dnsRules,
  ).generateConfig();
  assertEquals(on.dns, {
    servers: source.dns.servers,
    rules: [
      { clash_mode: "direct", server: "localDns" },
      { clash_mode: "global", server: "proxyDns" },
      { rule_set: "geosite-cn", server: "localDns" },
      ...dnsRules,
    ],
    final: "proxyDns",
  });
  assertEquals(source.dns.rules.length, 3);
  assertEquals(source.dns.final, "proxyDns");

  const off = Profile.fromResolved(
    source,
    policies,
    [],
    ruleSets,
    false,
    [],
    [],
    dnsRules,
  ).generateConfig();
  assertEquals(off.dns, {
    servers: [{ tag: "localDns", type: "local" }],
    rules: [
      { clash_mode: "direct", server: "localDns" },
      { rule_set: "geosite-cn", server: "localDns" },
      { rule_set: ["geosite-apple"], server: "localDns" },
    ],
    final: "localDns",
  });
});

Deno.test("L4 generateConfig appends domain_suffix rules from the profile", () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    dns: {
      servers: [{ tag: "localDns", type: "local" }],
      rules: [{ clash_mode: "direct", server: "localDns" }],
    },
  };
  const rules = [
    { domain_suffix: ["deepseek.com"], outbound: "direct" },
    {
      rule_set: ["geosite-cn"],
      domain_suffix: ["apple.com"],
      outbound: "Cn",
    },
  ];
  const config = Profile.fromResolved(
    source,
    policies,
    [],
    [{
      tag: "geosite-cn",
      type: "remote",
      format: "binary",
      url: "https://example/cn.srs",
    }],
    true,
    [],
    rules,
    [{ domain_suffix: ["example.com"], server: "localDns" }],
  ).generateConfig();
  const tags = (config.outbounds as Array<{ tag: string }>).map((outbound) =>
    outbound.tag
  );

  assertEquals(config.route.rules.slice(-2), rules);
  assertEquals(config.dns, {
    servers: source.dns.servers,
    rules: [
      { clash_mode: "direct", server: "localDns" },
      { domain_suffix: ["example.com"], server: "localDns" },
    ],
  });
  assertEquals(tags.includes("Cn"), true);
  assertEquals(source.dns.rules.length, 1);
});

Deno.test("L4 generateConfig: local-dns scheme sets type, not the template", () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    dns: {
      servers: [
        {
          tag: "localDns",
          type: "https",
          server: "120.53.53.53",
          server_port: 443,
          path: "/dns-query",
          headers: { accept: "application/dns-json" },
          tls: { server_name: "doh.pub" },
          detour: "direct",
        },
        {
          tag: "proxyDns",
          type: "https",
          server: "1.1.1.1",
          detour: "default",
        },
      ],
      rules: [
        { clash_mode: "direct", server: "localDns" },
        { rule_set: "geosite-cn", server: "localDns" },
      ],
      final: "proxyDns",
      strategy: "ipv4_only",
    },
    route: {
      ...template.route,
      default_domain_resolver: "localDns",
    },
  };
  const udp = Profile.fromResolved(
    source,
    policies,
    [],
    [],
    true,
    [],
    [],
    [],
    { type: DnsServerType.Udp, server: "223.5.5.5" },
  ).generateConfig();

  assertEquals(udp.dns, {
    servers: [
      {
        tag: "localDns",
        detour: "direct",
        type: "udp",
        server: "223.5.5.5",
      },
      {
        tag: "proxyDns",
        type: "https",
        server: "1.1.1.1",
        detour: "default",
      },
    ],
    rules: source.dns.rules,
    final: "proxyDns",
    strategy: "ipv4_only",
  });
  assertEquals(udp.route.default_domain_resolver, "localDns");
  assertEquals(source.dns.servers[0]?.type, "https");
  assertEquals(source.dns.servers[0]?.server, "120.53.53.53");

  const https = Profile.fromResolved(
    source,
    policies,
    [],
    [],
    true,
    [],
    [],
    [],
    {
      type: DnsServerType.Https,
      server: "223.5.5.5",
      serverPort: 8443,
      path: "/dns-query",
    },
  ).generateConfig();
  assertEquals(
    (https.dns as { servers: unknown[] }).servers[0],
    {
      tag: "localDns",
      detour: "direct",
      type: "https",
      server: "223.5.5.5",
      server_port: 8443,
      path: "/dns-query",
    },
  );
});

Deno.test("L4 generateConfig: local-dns still applies when dns-hijack is off", () => {
  const template = sampleTemplate();
  const source = {
    ...template,
    dns: {
      servers: [
        { tag: "localDns", type: "https", server: "120.53.53.53" },
        {
          tag: "proxyDns",
          type: "https",
          server: "1.1.1.1",
          detour: "default",
        },
      ],
      rules: [
        { clash_mode: "direct", server: "localDns" },
        { clash_mode: "global", server: "proxyDns" },
      ],
      final: "proxyDns",
    },
  };
  const config = Profile.fromResolved(
    source,
    policies,
    [],
    [],
    false,
    [],
    [],
    [{ domain_suffix: ["example.com"], server: "localDns" }],
    { type: DnsServerType.Udp, server: "223.5.5.5" },
  ).generateConfig();

  assertEquals(config.dns, {
    servers: [{ tag: "localDns", type: "udp", server: "223.5.5.5" }],
    rules: [
      { clash_mode: "direct", server: "localDns" },
      { domain_suffix: ["example.com"], server: "localDns" },
    ],
    final: "localDns",
  });
  assertEquals(source.dns.servers[0]?.server, "120.53.53.53");
});

Deno.test("L4 generateConfig: local-dns requires the localDns tag", () => {
  const missing = Profile.fromResolved(
    {
      ...sampleTemplate(),
      dns: { servers: [{ tag: "proxyDns", server: "1.1.1.1" }] },
    },
    policies,
    [],
    [],
    true,
    [],
    [],
    [],
    { type: DnsServerType.Udp, server: "223.5.5.5" },
  );
  assertThrows(
    () => missing.generateConfig(),
    Error,
    "local-dns requires localDns",
  );

  const local = Profile.fromResolved(
    sampleTemplate(),
    policies,
    [],
    [],
    true,
    [],
    [],
    [],
    { type: DnsServerType.Udp, server: "223.5.5.5" },
  ).generateConfig();
  assertEquals(
    (local.dns as { servers: unknown[] }).servers,
    [{ tag: "localDns", type: "udp", server: "223.5.5.5" }],
  );

  const { dns: _dns, ...withoutDns } = sampleTemplate();
  const noDns = Profile.fromResolved(
    withoutDns,
    policies,
    [],
    [],
    false,
    [],
    [],
    [],
    { type: DnsServerType.Udp, server: "223.5.5.5" },
  );
  assertThrows(
    () => noDns.generateConfig(),
    Error,
    "local-dns requires dns",
  );
});

Deno.test("L4 generateConfig: dangling profile dns-rule throws", () => {
  const ruleSet = {
    tag: "geosite-cn",
    type: "remote",
    format: "binary",
    url: "https://example/cn.srs",
  };
  const missingSet = Profile.fromResolved(
    sampleTemplate(),
    policies,
    [],
    [],
    true,
    [],
    [],
    [{ rule_set: ["geosite-missing"], server: "localDns" }],
  );
  assertThrows(
    () => missingSet.generateConfig(),
    Error,
    'dns-rule #0 missing rule_set "geosite-missing"',
  );

  const missingServer = Profile.fromResolved(
    sampleTemplate(),
    policies,
    [],
    [ruleSet],
    true,
    [],
    [],
    [{ rule_set: ["geosite-cn"], server: "nope" }],
  );
  assertThrows(
    () => missingServer.generateConfig(),
    Error,
    'dns-rule #0 missing server "nope"',
  );

  const { dns: _dns, ...withoutDns } = sampleTemplate();
  const missingDns = Profile.fromResolved(
    withoutDns,
    policies,
    [],
    [ruleSet],
    false,
    [],
    [],
    [{ rule_set: ["geosite-cn"], server: "proxyDns" }],
  );
  assertThrows(
    () => missingDns.generateConfig(),
    Error,
    "dns-rules require dns",
  );
});

Deno.test("L4 validateOutboundGraph: dangling inbound detour throws", async () => {
  const template = sampleTemplate();
  template.inbounds = [{ tag: "mixed-in", type: "mixed", detour: "ghost" }];
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(template, policies, [])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    'inbound "mixed-in" detour missing outbound "ghost"',
  );
});

Deno.test("L4 validateOutboundGraph: detour cycle throws", async () => {
  const provider = new StubProvider("src", [
    new Endpoint({
      tag: outboundTag("a"),
      type: EndpointType.Vless,
      detour: "b",
    }),
    new Endpoint({
      tag: outboundTag("b"),
      type: EndpointType.Vless,
      detour: "a",
    }),
  ]);
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), policies, [provider])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    "Outbound reference cycle: src a -> src b -> src a",
  );
});

Deno.test("L4 validateOutboundGraph: group self-reference throws", async () => {
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(sampleTemplate(), [
      ...policies,
      {
        type: PolicyType.Selector,
        tag: outboundTag("self-loop"),
        outbounds: [outboundTag("self-loop")],
      },
    ], [])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    "Outbound reference cycle: self-loop -> self-loop",
  );
});

Deno.test("L4 generateConfig caches without mutating the template", async () => {
  const template = sampleTemplate();
  const provider = new StubProvider("src", [leaf("Japan | tokyo")]);
  const profile = Profile.fromResolved(template, policies, [provider]);
  const first = profile.generateConfig();
  const second = profile.generateConfig();

  assertStrictEquals(first, second);
  assertEquals(first === template, false);
  assertEquals(template, sampleTemplate());

  profile.resetCache();
  const third = profile.generateConfig();
  assertEquals(third === first, false);
  assertEquals(third.outbounds, first.outbounds);
  assertEquals(third.outbounds === first.outbounds, false);
});
