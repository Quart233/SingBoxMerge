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
import { Profile } from "../profiles/profile.ts";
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
    "src Japan",
    "src misc",
    "src",
    "Japan | tokyo",
    "misc-node",
  ]);

  const byTag = Object.fromEntries(outbounds.map((o) => [o.tag, o]));

  assertEquals(config.route.final, "default");
  assertEquals(config.route.rule_set, []);
  assertEquals(byTag.default, {
    tag: "default",
    type: PolicyType.Selector,
    outbounds: ["src Japan", "src misc"],
  });
  assertEquals(byTag.Youtube.outbounds, ["src Japan", "src misc"]);
  assertEquals(byTag.src, {
    tag: "src",
    type: PolicyType.URLTest,
    outbounds: ["Japan | tokyo", "misc-node"],
  });
  assertEquals(byTag.DoH.domain_resolver, "DNSPod");
  assertEquals(config.log, template.log);
  assertEquals(config.dns, template.dns);
  assertEquals(config.inbounds, template.inbounds);
  assertEquals(config.route.rules, template.route.rules);
});

Deno.test("L4 generateConfig keeps template outbounds and does not duplicate tags", async () => {
  const provider = new StubProvider("src", [
    leaf("Japan | tokyo"),
    leaf("misc-node"),
  ]);
  const template = sampleTemplate();
  template.outbounds = [
    { type: "direct", tag: "direct", domain_resolver: "localDns" },
    { type: "selector", tag: "default", outbounds: ["direct"] },
    {
      type: "vless",
      tag: "Japan | tokyo",
      server: "9.9.9.9",
      server_port: 443,
      uuid: "keep",
    },
  ];

  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(template, policies, [provider])
  );
  const config = profile.generateConfig();
  const outbounds = config.outbounds as unknown as Array<
    Record<string, unknown>
  >;

  assertEquals(config === template, false);
  assertEquals(template.outbounds.length, 3);
  assertEquals(outbounds[0], template.outbounds[0]);
  assertEquals(outbounds[1].outbounds, ["direct"]);
  assertEquals(config.route.final, "default");
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "default").length,
    1,
  );
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "direct").length,
    1,
  );
  assertEquals(
    outbounds.filter((outbound) => outbound.tag === "Japan | tokyo"),
    [template.outbounds[2]],
  );
  assertEquals(outbounds.some((outbound) => outbound.tag === "block"), true);
  assertEquals(outbounds.some((outbound) => outbound.tag === "Youtube"), true);
  assertEquals(
    outbounds.some((outbound) => outbound.tag === "misc-node"),
    true,
  );
});

Deno.test("L4 validateOutboundGraph: duplicate template tag throws", async () => {
  const template = sampleTemplate();
  template.outbounds = [
    { type: "direct", tag: "direct" },
    { type: "block", tag: "direct" },
  ];
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(template, policies, [])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    "Duplicate outbound tag: direct",
  );
});

Deno.test("L4 validateOutboundGraph: dangling group member throws", async () => {
  const template = sampleTemplate();
  template.outbounds = [
    { type: "selector", tag: "manual-group", outbounds: ["no-such-tag"] },
  ];
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(template, policies, [])
  );
  assertThrows(
    () => profile.generateConfig(),
    Error,
    'member missing outbound "no-such-tag"',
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
  const config = profile.generateConfig();

  assertEquals(config.route.final, "default");
  assertEquals(config.route.rule_set, [{
    tag: "geosite-cn",
    type: "remote",
    format: "binary",
    url: "https://example/cn.srs",
    download_detour: "default",
  }]);
  assertEquals(source.route.final, "no-such-final");
  assertEquals(source.route.rule_set, [
    { tag: "stale", download_detour: "proxy" },
  ]);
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
    "Outbound reference cycle: a -> b -> a",
  );
});

Deno.test("L4 validateOutboundGraph: group self-reference throws", async () => {
  const template = sampleTemplate();
  template.outbounds = [
    { type: "selector", tag: "self-loop", outbounds: ["self-loop"] },
  ];
  const { value: profile } = await withWarnCapture(() =>
    Profile.fromResolved(template, policies, [])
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
  assertEquals(template.outbounds, []);

  profile.resetCache();
  const third = profile.generateConfig();
  assertEquals(third === first, false);
  assertEquals(third.outbounds, first.outbounds);
  assertEquals(third.outbounds === first.outbounds, false);
});
