import {
  Endpoint,
  type EndpointConfig,
  type OutboundTag,
  outboundTag,
  Policy,
  type PolicyConfig,
  PolicyType,
} from "../outbounds/mod.ts";
import { Provider } from "../providers/mod.ts";
import { loadData } from "../utils/file.ts";
import { fallbackTarget, SingBoxTarget } from "./target.ts";

interface Rule {
  outbound?: string;
  // sing-box 1.11+ route action (sniff, hijack-dns, ...); no outbound
  action?: string;
  [key: string]: unknown;
}

const seedPolicies: PolicyConfig[] = [
  { type: PolicyType.Direct, tag: outboundTag("direct") },
  { type: PolicyType.Block, tag: outboundTag("block") },
];

// route.final 是默认出口。模板里的 final 会在生成时覆盖成这个 tag。
const defaultOutboundTag = outboundTag("default");
// hijack-dns 和 proxyDns 成对出现，由 profile 的 dns-hijack 决定留不留。
// logical route action 不读模板，打开时由程序生成。
const hijackDnsAction = "hijack-dns";
const logicalRuleType = "logical";
const proxyDnsTag = "proxyDns";
const localDnsTag = "localDns";
// local-dns 的 scheme 就是这项的 type。字面量只写在这里。
export const DnsServerType = {
  Udp: "udp",
  Tcp: "tcp",
  Tls: "tls",
  Quic: "quic",
  Https: "https",
  H3: "h3",
} as const;

export type DnsServerType = (typeof DnsServerType)[keyof typeof DnsServerType];

export interface LocalDns {
  type: DnsServerType;
  server: string;
  serverPort?: number;
  path?: string;
}

// 远程规则集的下载方式由 target 决定。1.12 写 download_detour；1.14 和 1.16 走 HTTP 客户端。
const remoteRuleSetType = "remote";
const ruleSetHttpClientTag = "rule-set";

export interface RuleSetConfig {
  tag: string;
  type: string;
  format: string;
  url: string;
}

// profile 路由。匹配 rule_set 和/或 domain_suffix，动作是 outbound 名。
export interface RuleSetRoute {
  rule_set?: string[];
  domain_suffix?: string[];
  outbound: string;
}

// DNS 分流。匹配 rule_set 和/或 domain_suffix，动作是 server tag。
// 接在模板 dns.rules 后面。
export interface DnsRule {
  rule_set?: string[];
  domain_suffix?: string[];
  server: string;
}

interface ProfileConfig {
  template: string;
  policies?: PolicyConfig[];
  providers: Promise<Provider>[];
  outbounds?: EndpointConfig[];
  rule_set?: RuleSetConfig[];
  rules?: RuleSetRoute[];
  dnsRules?: DnsRule[];
  dnsHijack?: boolean;
  // scheme 指定 type 和 server。detour 留在模板。
  localDns?: LocalDns;
}

type OutboundConfig = EndpointConfig | PolicyConfig | {
  tag?: string;
  [key: string]: unknown;
};

interface Template {
  route: { rules: Rule[]; [key: string]: unknown };
  [key: string]: unknown;
}

export class Profile {
  private template: Template;
  private rules: Rule[];
  private policies: Policy[];
  private endpoints: Endpoint[];
  private providers: Provider[];
  private ruleSets: RuleSetConfig[];
  private dnsRules: DnsRule[];
  private dnsHijack: boolean;
  private localDns?: LocalDns;
  private cachedConfigs = new Map<SingBoxTarget, Template>();

  private constructor(
    template: Template,
    policies: PolicyConfig[],
    providers: Provider[],
    ruleSets: RuleSetConfig[],
    dnsHijack: boolean,
    outbounds: EndpointConfig[],
    rules: RuleSetRoute[],
    dnsRules: DnsRule[],
    localDns?: LocalDns,
  ) {
    this.template = Profile.templateWithoutOutbounds(template);
    this.policies = policies.map((config) => new Policy(config));
    this.endpoints = outbounds.map((config) => new Endpoint(config));
    this.providers = providers;
    this.ruleSets = ruleSets;
    this.dnsRules = dnsRules.map((rule) => ({
      ...matchFields(rule),
      server: rule.server,
    }));
    this.dnsHijack = dnsHijack;
    this.localDns = localDns;
    // 模板的 rule_set 路由不采用。profile 的规则接在剩下的模板规则后面。
    this.rules = [
      ...withLogicalActions(
        withoutRuleSetRoutes(template.route.rules ?? []),
        dnsHijack,
      ),
      ...rules.map((rule): Rule => ({
        ...matchFields(rule),
        outbound: rule.outbound,
      })),
    ];
    this.validateRules();
  }

  static fromResolved(
    template: Template,
    policies: PolicyConfig[],
    providers: Provider[],
    ruleSets: RuleSetConfig[] = [],
    dnsHijack = false,
    outbounds: EndpointConfig[] = [],
    rules: RuleSetRoute[] = [],
    dnsRules: DnsRule[] = [],
    localDns?: LocalDns,
  ) {
    if (!template?.route) {
      throw new Error("Invalid template: missing route");
    }

    return new Profile(
      template,
      policies,
      providers,
      ruleSets,
      dnsHijack,
      outbounds,
      rules,
      dnsRules,
      localDns,
    );
  }

  // 出站只从 profile 进。模板里的 outbounds 不保留；空数组可以省略。
  private static templateWithoutOutbounds(template: Template): Template {
    const parsed = template as Template & { outbounds?: unknown };
    if (parsed.outbounds == null) return template;
    if (!Array.isArray(parsed.outbounds)) {
      throw new Error("Invalid template: outbounds must be an array");
    }
    if (parsed.outbounds.length > 0) {
      throw new Error(
        "Template outbounds are not used; configure them in profile outbounds",
      );
    }
    const { outbounds: _empty, ...rest } = parsed;
    return rest;
  }

  static async create(config: ProfileConfig) {
    const fileContent = await loadData(config.template);
    const template = JSON.parse(fileContent) as Template;
    const providers = await Promise.all(config.providers);
    return Profile.fromResolved(
      template,
      withSeedPolicies(config.policies ?? []),
      providers,
      config.rule_set ?? [],
      config.dnsHijack ?? false,
      config.outbounds ?? [],
      config.rules ?? [],
      config.dnsRules ?? [],
      config.localDns,
    );
  }

  // sing-box 1.11+ action rules do not use outbound.
  private validateRules(): void {
    this.rules.forEach((rule, index) => {
      if (rule.action || rule.outbound) return;
      console.warn(`Invalid rule at index ${index}: missing outbound`);
    });
  }

  // 这些名字已经有对应的出站，后面不再生成同名策略。
  // 来源是 profile 端点、种子策略，以及调用方传入的地区组。
  // 写入时要不要丢掉同名项，另外看 `taken`。
  private reservedTags(extra: Set<OutboundTag>): Set<OutboundTag> {
    return new Set([
      ...this.endpoints.map((endpoint) => endpoint.config.tag),
      ...this.policies.map((policy) => policy.config.tag),
      ...extra,
    ]);
  }

  public generateRulePolicies(
    members: OutboundTag[],
    reserved: Set<OutboundTag>,
  ): Policy[] {
    const seen = new Set<OutboundTag>();
    return this.rules
      .filter((rule): rule is Rule & { outbound: string } =>
        Boolean(rule.outbound)
      )
      .filter((rule) => {
        const tag = outboundTag(rule.outbound);
        if (reserved.has(tag) || seen.has(tag)) {
          return false;
        }
        seen.add(tag);
        return true;
      })
      .map((rule) =>
        new Policy(
          { tag: outboundTag(rule.outbound), type: PolicyType.Selector },
          members,
        )
      );
  }

  public generateDefaultPolicy(
    members: OutboundTag[],
    reserved: Set<OutboundTag>,
  ): Policy | undefined {
    if (reserved.has(defaultOutboundTag)) return undefined;
    return new Policy(
      { tag: defaultOutboundTag, type: PolicyType.Selector },
      members,
    );
  }

  public generateUrlTestPolicies(reserved: Set<OutboundTag>): Policy[] {
    return this.providers
      .filter((provider) => !reserved.has(outboundTag(provider.name)))
      .map((provider) =>
        new Policy(
          { tag: outboundTag(provider.name), type: PolicyType.URLTest },
          provider.nodes().map((endpoint) => endpoint.config.tag),
        )
      );
  }

  // Graph validation: fail at generation time instead of sing-box startup.
  // Nodes are outbound tags; edges live in declarative fields (group members,
  // detour chains, inbound detour, route/rule references).
  private validateOutboundGraph(
    outbounds: OutboundConfig[],
    route: {
      final?: unknown;
      rule_set?: unknown;
      default_http_client?: unknown;
    },
    httpClients: HttpClientConfig[],
  ): void {
    const tags = new Set<string>();
    for (const outbound of outbounds) {
      const tag = outbound?.tag as string | undefined;
      if (!tag) continue;
      if (tags.has(tag)) {
        throw new Error(`Duplicate outbound tag: ${tag}`);
      }
      tags.add(tag);
    }

    // Edges between outbounds: group membership and detour chains.
    const edges = new Map<string, string[]>();
    const addEdge = (from: string, to: string, via: string): void => {
      if (!tags.has(to)) {
        throw new Error(
          `Dangling outbound reference: "${from}" ${via} missing outbound "${to}"`,
        );
      }
      const list = edges.get(from) ?? [];
      list.push(to);
      edges.set(from, list);
    };

    for (const outbound of outbounds) {
      const from = outbound?.tag as string | undefined;
      if (!from) continue;
      const members = (outbound as { outbounds?: unknown }).outbounds;
      if (Array.isArray(members)) {
        const seenMembers = new Set<string>();
        for (const member of members) {
          if (typeof member !== "string") continue;
          if (seenMembers.has(member)) {
            throw new Error(
              `Duplicate member tag: "${from}" lists "${member}" more than once`,
            );
          }
          seenMembers.add(member);
          addEdge(from, member, "member");
        }
      }
      const detour = (outbound as { detour?: unknown }).detour;
      if (typeof detour === "string") {
        addEdge(from, detour, "detour");
      }
    }

    // Inbounds dial out through an outbound tag.
    const inbounds = this.template.inbounds as
      | Array<{ tag?: unknown; detour?: unknown }>
      | undefined;
    for (const inbound of inbounds ?? []) {
      if (typeof inbound?.detour !== "string") continue;
      if (!tags.has(inbound.detour)) {
        throw new Error(
          `Dangling outbound reference: inbound "${
            inbound.tag ?? "?"
          }" detour missing outbound "${inbound.detour}"`,
        );
      }
    }

    // Route namespace references. final is the generated default, not the template value.
    if (typeof route.final === "string" && !tags.has(route.final)) {
      throw new Error(
        `Dangling outbound reference: route final missing outbound "${route.final}"`,
      );
    }
    const clientTags = new Set<string>();
    for (const client of httpClients) {
      if (clientTags.has(client.tag)) {
        throw new Error(`Duplicate http client tag: ${client.tag}`);
      }
      clientTags.add(client.tag);
      if (tags.has(client.detour)) continue;
      throw new Error(
        `Dangling outbound reference: http client "${client.tag}" detour missing outbound "${client.detour}"`,
      );
    }
    if (
      typeof route.default_http_client === "string" &&
      !clientTags.has(route.default_http_client)
    ) {
      throw new Error(
        `Dangling http client reference: route default_http_client missing http client "${route.default_http_client}"`,
      );
    }
    if (Array.isArray(route.rule_set)) {
      for (const ruleSet of route.rule_set) {
        if (typeof ruleSet !== "object" || ruleSet == null) continue;
        const record = ruleSet as {
          tag?: unknown;
          http_client?: unknown;
          download_detour?: unknown;
        };
        const tag = typeof record.tag === "string" ? record.tag : "?";
        if (
          typeof record.download_detour === "string" &&
          !tags.has(record.download_detour)
        ) {
          throw new Error(
            `Dangling outbound reference: rule_set "${tag}" download_detour missing outbound "${record.download_detour}"`,
          );
        }
        if (
          typeof record.http_client !== "string" ||
          clientTags.has(record.http_client)
        ) {
          continue;
        }
        throw new Error(
          `Dangling http client reference: rule_set "${tag}" http_client missing http client "${record.http_client}"`,
        );
      }
    }
    this.rules.forEach((rule, index) => {
      if (typeof rule.outbound === "string" && !tags.has(rule.outbound)) {
        throw new Error(
          `Dangling outbound reference: rule #${index} missing outbound "${rule.outbound}"`,
        );
      }
    });

    // Cycle detection over member + detour edges (iterative DFS, three-color).
    const GREY = 1;
    const BLACK = 2;
    const state = new Map<string, number>();
    const visit = (tag: string, stack: string[]): void => {
      const color = state.get(tag);
      if (color === BLACK) return;
      if (color === GREY) {
        const cycle = [...stack.slice(stack.indexOf(tag)), tag];
        throw new Error(`Outbound reference cycle: ${cycle.join(" -> ")}`);
      }
      state.set(tag, GREY);
      stack.push(tag);
      for (const next of edges.get(tag) ?? []) visit(next, stack);
      stack.pop();
      state.set(tag, BLACK);
    };
    for (const tag of tags) visit(tag, []);
  }

  // Profile endpoints stay. Missing policies and subscription endpoints are appended by tag.
  // 省略 target 时用最老的一份，和非官方客户端的回退一致。
  generateConfig(target: SingBoxTarget = fallbackTarget): Template {
    const cached = this.cachedConfigs.get(target);
    if (cached) return cached;

    const profileOutbounds = this.endpoints.map((endpoint) =>
      endpoint.toConfig()
    );
    const countryGroups = mergeRegionGroups(
      this.providers.flatMap((provider) => provider.groups()),
    );
    const reserved = this.reservedTags(
      new Set(countryGroups.map((group) => group.config.tag)),
    );
    const countryTags = countryGroups.map((group) => group.config.tag);
    // 顶层端点先进入 default，再接地区组。
    // rule_set 组首选 default，再接地区组。default 不含这些组。
    // 地区组不能带 default，否则 default → 地区组 → default。
    const defaultPolicy = this.generateDefaultPolicy(
      uniqueTags([
        ...this.endpoints.map((endpoint) => endpoint.config.tag),
        ...countryTags,
      ]),
      reserved,
    );
    if (defaultPolicy) reserved.add(defaultPolicy.config.tag);
    const urltests = this.generateUrlTestPolicies(reserved);
    for (const policy of urltests) reserved.add(policy.config.tag);

    const generated = [
      defaultPolicy,
      ...this.generateRulePolicies(
        uniqueTags([defaultOutboundTag, ...countryTags]),
        reserved,
      ),
      ...countryGroups,
      ...urltests,
    ].filter((policy): policy is Policy => policy !== undefined);

    const taken = new Set<string>(
      this.endpoints.map((endpoint) => endpoint.config.tag),
    );
    const extras: OutboundConfig[] = [];
    for (const policy of [...this.policies, ...generated]) {
      if (taken.has(policy.config.tag)) continue;
      taken.add(policy.config.tag);
      extras.push(policy.toConfig());
    }
    for (
      const endpoint of this.providers.flatMap((provider) => provider.nodes())
    ) {
      if (taken.has(endpoint.config.tag)) continue;
      taken.add(endpoint.config.tag);
      extras.push(endpoint.toConfig());
    }

    const finalOutbounds = [...profileOutbounds, ...extras];
    // 模板的 final / rule_set 不采用：final 固定为默认出口，rule_set 来自配置文件顶层。
    const download = ruleSetDownload(target, this.ruleSets);
    const route = {
      ...this.template.route,
      rules: this.rules,
      final: defaultOutboundTag,
      ...download.routeFields,
    };
    this.validateRuleSetRefs();
    this.validateOutboundGraph(finalOutbounds, route, download.httpClients);

    const { outbounds: _templateOutbounds, ...template } = this
      .template as Template & { outbounds?: unknown };
    const config = {
      ...template,
      dns: this.dnsConfig(),
      ...(download.httpClients.length > 0
        ? { http_clients: download.httpClients }
        : {}),
      outbounds: finalOutbounds,
      route,
    };
    this.cachedConfigs.set(target, config);
    return config;
  }

  // 路由和 profile 的 dns-rules 里的 rule_set 名必须是要下载的那些。
  // 模板 DNS 规则不在这里。
  private validateRuleSetRefs(): void {
    const tags = new Set(this.ruleSets.map((ruleSet) => ruleSet.tag));
    const check = (names: unknown, label: string) => {
      ruleSetNames(names).forEach((name) => {
        if (tags.has(name)) return;
        throw new Error(
          `Dangling rule_set reference: ${label} missing rule_set "${name}"`,
        );
      });
    };
    this.rules.forEach((rule, index) => {
      check(rule.rule_set, `rule #${index}`);
    });
    this.dnsRules.forEach((rule, index) => {
      check(rule.rule_set, `dns-rule #${index}`);
    });
  }

  // 模板 dns.rules 保留。profile 的 dns-rules 接在后面。
  // dns-hijack 关闭时，proxyDns 和引用它的 DNS 规则一起去掉，追加项同样丢掉。
  // local-dns 写入 type 和 server，不沿用模板的 type。detour 留在模板。
  private dnsConfig(): unknown {
    const dns = this.template.dns;
    if (dns == null || typeof dns !== "object" || Array.isArray(dns)) {
      if (this.localDns != null) {
        throw new Error("Invalid template: local-dns requires dns");
      }
      if (this.dnsRules.length === 0) return dns;
      throw new Error("Invalid template: dns-rules require dns");
    }
    const extra = this.keptDnsRules();
    if (this.dnsHijack && extra.length === 0 && this.localDns == null) {
      return dns;
    }

    const record = { ...(dns as Record<string, unknown>) };
    if (this.localDns != null) {
      record.servers = withLocalDns(record.servers, this.localDns);
    }
    if (!this.dnsHijack) {
      if (Array.isArray(record.servers)) {
        record.servers = record.servers.filter((server) =>
          !hasTag(server, proxyDnsTag)
        );
      }
      if (Array.isArray(record.rules)) {
        record.rules = record.rules.filter((rule) =>
          !selectsServer(rule, proxyDnsTag)
        );
      }
      if (record.final === proxyDnsTag) record.final = localDnsTag;
    }
    if (extra.length > 0) {
      if (record.rules != null && !Array.isArray(record.rules)) {
        throw new Error("Invalid template: dns.rules must be an array");
      }
      const rules = Array.isArray(record.rules) ? record.rules : [];
      record.rules = [
        ...rules,
        ...extra.map((rule) => ({
          ...matchFields(rule),
          server: rule.server,
        })),
      ];
    }
    this.validateDnsServers(record);
    return record;
  }

  private keptDnsRules(): DnsRule[] {
    if (this.dnsHijack) return this.dnsRules;
    return this.dnsRules.filter((rule) => !selectsServer(rule, proxyDnsTag));
  }

  private validateDnsServers(dns: Record<string, unknown>): void {
    const tags = dnsServerTags(dns);
    this.dnsRules.forEach((rule, index) => {
      if (!this.dnsHijack && rule.server === proxyDnsTag) return;
      if (tags.has(rule.server)) return;
      throw new Error(
        `Dangling DNS server: dns-rule #${index} missing server "${rule.server}"`,
      );
    });
  }

  public resetCache(): void {
    this.cachedConfigs.clear();
  }
}

// 同一地区的多个订阅源并成一个组。成员只是改写后的节点 tag。
// 不加 default：default 的成员已经是这些地区组。
function mergeRegionGroups(groups: Policy[]): Policy[] {
  const merged = groups.reduce((acc, group) => {
    const tag = group.config.tag;
    acc.set(tag, uniqueTags([...(acc.get(tag) ?? []), ...group.members]));
    return acc;
  }, new Map<OutboundTag, OutboundTag[]>());
  return [...merged].map(([tag, members]) =>
    new Policy({ tag, type: PolicyType.Selector }, members)
  );
}

function uniqueTags(tags: OutboundTag[]): OutboundTag[] {
  const seen = new Set<OutboundTag>();
  return tags.filter((tag) => {
    if (seen.has(tag)) return false;
    seen.add(tag);
    return true;
  });
}

interface HttpClientConfig {
  tag: string;
  detour: OutboundTag;
}

function remoteHttpClients(ruleSets: RuleSetConfig[]): HttpClientConfig[] {
  if (!ruleSets.some((ruleSet) => ruleSet.type === remoteRuleSetType)) {
    return [];
  }
  return [{ tag: ruleSetHttpClientTag, detour: defaultOutboundTag }];
}

function ruleSetDownload(target: SingBoxTarget, ruleSets: RuleSetConfig[]) {
  switch (target) {
    case SingBoxTarget.V1_12_0:
      return {
        httpClients: [] as HttpClientConfig[],
        routeFields: { rule_set: withDownloadDetour(ruleSets) },
      };
    case SingBoxTarget.V1_14_0:
    case SingBoxTarget.V1_16_0: {
      const httpClients = remoteHttpClients(ruleSets);
      return {
        httpClients,
        routeFields: {
          ...defaultHttpClient(httpClients),
          rule_set: withHttpClient(ruleSets),
        },
      };
    }
  }
}

function withDownloadDetour(ruleSets: RuleSetConfig[]) {
  return ruleSets.map(({ tag, type, format, url }) =>
    type === remoteRuleSetType
      ? { tag, type, format, url, download_detour: defaultOutboundTag }
      : { tag, type, format, url }
  );
}

function withHttpClient(ruleSets: RuleSetConfig[]) {
  return ruleSets.map(({ tag, type, format, url }) =>
    type === remoteRuleSetType
      ? { tag, type, format, url, http_client: ruleSetHttpClientTag }
      : { tag, type, format, url }
  );
}

function defaultHttpClient(
  clients: HttpClientConfig[],
): { default_http_client: string } | Record<string, never> {
  const tag = clients[0]?.tag;
  return tag == null ? {} : { default_http_client: tag };
}

function withSeedPolicies(policies: PolicyConfig[]): PolicyConfig[] {
  const tags = new Set(policies.map((policy) => policy.tag));
  return [
    ...policies,
    ...seedPolicies.filter((seed) => !tags.has(seed.tag)),
  ];
}

function withoutRuleSetRoutes(rules: Rule[]): Rule[] {
  return rules.filter((rule) => rule.rule_set == null);
}

function matchFields(rule: {
  rule_set?: string[];
  domain_suffix?: string[];
}): { rule_set?: string[]; domain_suffix?: string[] } {
  return {
    ...(rule.rule_set == null ? {} : { rule_set: rule.rule_set }),
    ...(rule.domain_suffix == null ? {} : { domain_suffix: rule.domain_suffix }),
  };
}

function ruleSetNames(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((name): name is string => typeof name === "string");
}

function logicalActions(dnsHijack: boolean): Rule[] {
  if (!dnsHijack) return [];
  return [{
    type: logicalRuleType,
    mode: "or",
    rules: [{ port: 53 }, { protocol: "dns" }],
    action: hijackDnsAction,
  }];
}

// 丢掉模板里的 logical action，插到开头的 sniff 等 action 规则之后。
function withLogicalActions(rules: Rule[], dnsHijack: boolean): Rule[] {
  const source = rules.filter((rule) => rule.type !== logicalRuleType);
  const splitAt = source.findIndex((rule) => !rule.action || rule.outbound);
  const head = splitAt === -1 ? source : source.slice(0, splitAt);
  const tail = splitAt === -1 ? [] : source.slice(splitAt);
  return [...head, ...logicalActions(dnsHijack), ...tail];
}

function hasTag(value: unknown, tag: string): boolean {
  return typeof value === "object" && value != null &&
    (value as { tag?: unknown }).tag === tag;
}

// scheme 已经收窄成 type。这里只写到 localDns 上，不再解 URL。
export function parseLocalDns(value: string): LocalDns {
  if (!URL.canParse(value)) {
    throw new Error("Invalid local-dns: expected a typed address");
  }
  const url = new URL(value);
  if (
    url.username !== "" || url.password !== "" || url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error("Invalid local-dns: expected a typed address");
  }
  const type = asDnsServerType(url.protocol.slice(0, -1));
  const server = dnsServerHost(url.hostname);
  if (server === "") {
    throw new Error("Invalid local-dns: missing server");
  }
  const path = dnsPath(url.pathname, type);
  const serverPort = dnsServerPort(url.port);
  return {
    type,
    server,
    ...(serverPort == null ? {} : { serverPort }),
    ...(path == null ? {} : { path }),
  };
}

function asDnsServerType(scheme: string): DnsServerType {
  switch (scheme) {
    case DnsServerType.Udp:
    case DnsServerType.Tcp:
    case DnsServerType.Tls:
    case DnsServerType.Quic:
    case DnsServerType.Https:
    case DnsServerType.H3:
      return scheme;
    default:
      throw new Error(`Invalid local-dns: unknown type ${scheme}`);
  }
}

function dnsServerHost(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function dnsServerPort(port: string): number | undefined {
  if (port === "") return undefined;
  const parsed = Number(port);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error("Invalid local-dns: invalid port");
  }
  return parsed;
}

function dnsUsesHttp(type: DnsServerType): boolean {
  switch (type) {
    case DnsServerType.Https:
    case DnsServerType.H3:
      return true;
    case DnsServerType.Udp:
    case DnsServerType.Tcp:
    case DnsServerType.Tls:
    case DnsServerType.Quic:
      return false;
  }
}

function dnsPath(pathname: string, type: DnsServerType): string | undefined {
  if (pathname === "" || pathname === "/") return undefined;
  if (dnsUsesHttp(type)) return pathname;
  throw new Error(`Invalid local-dns: ${type} has no path`);
}

// 换成 local-dns 的 type 和 server。没有 localDns 这项就不能改。
// tls、headers、旧端口和旧 path 属于模板里的旧 type，不保留。
const replacedDnsFields = new Set([
  "type",
  "server",
  "server_port",
  "path",
  "tls",
  "headers",
]);

function withLocalDns(servers: unknown, localDns: LocalDns): unknown[] {
  if (!Array.isArray(servers)) {
    throw new Error("Invalid template: local-dns requires localDns");
  }
  let found = false;
  const next = servers.map((server) => {
    if (!hasTag(server, localDnsTag)) return server;
    found = true;
    return applyLocalDns(server as Record<string, unknown>, localDns);
  });
  if (!found) {
    throw new Error("Invalid template: local-dns requires localDns");
  }
  return next;
}

function applyLocalDns(
  record: Record<string, unknown>,
  localDns: LocalDns,
): Record<string, unknown> {
  const kept = Object.fromEntries(
    Object.entries(record).filter(([key]) => !replacedDnsFields.has(key)),
  );
  return {
    ...kept,
    tag: localDnsTag,
    type: localDns.type,
    server: localDns.server,
    ...(localDns.serverPort == null ? {} : { server_port: localDns.serverPort }),
    ...(localDns.path == null ? {} : { path: localDns.path }),
  };
}

function selectsServer(value: unknown, server: string): boolean {
  return typeof value === "object" && value != null &&
    (value as { server?: unknown }).server === server;
}

function dnsServerTags(dns: Record<string, unknown>): Set<string> {
  if (!Array.isArray(dns.servers)) return new Set();
  return new Set(
    dns.servers.flatMap((server) => {
      if (typeof server !== "object" || server == null) return [];
      const tag = (server as { tag?: unknown }).tag;
      return typeof tag === "string" && tag !== "" ? [tag] : [];
    }),
  );
}
