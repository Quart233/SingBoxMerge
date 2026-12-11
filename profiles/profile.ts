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
// 远程规则集的下载方式由 target 决定。1.12 写 download_detour；1.14 和 1.16 走 HTTP 客户端。
const remoteRuleSetType = "remote";
const ruleSetHttpClientTag = "rule-set";

export interface RuleSetConfig {
  tag: string;
  type: string;
  format: string;
  url: string;
}

// geosite/geoip 路由。只匹配 rule_set，动作是 outbound 名。
export interface RuleSetRoute {
  rule_set: string[];
  outbound: string;
}

interface ProfileConfig {
  template: string;
  policies?: PolicyConfig[];
  providers: Promise<Provider>[];
  outbounds?: EndpointConfig[];
  rule_set?: RuleSetConfig[];
  rules?: RuleSetRoute[];
  dnsHijack?: boolean;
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
  private dnsHijack: boolean;
  private cachedConfigs = new Map<SingBoxTarget, Template>();

  private constructor(
    template: Template,
    policies: PolicyConfig[],
    providers: Provider[],
    ruleSets: RuleSetConfig[],
    dnsHijack: boolean,
    outbounds: EndpointConfig[],
    rules: RuleSetRoute[],
  ) {
    this.template = Profile.templateWithoutOutbounds(template);
    this.policies = policies.map((config) => new Policy(config));
    this.endpoints = outbounds.map((config) => new Endpoint(config));
    this.providers = providers;
    this.ruleSets = ruleSets;
    this.dnsHijack = dnsHijack;
    // 模板的 rule_set 路由不采用。profile 的规则接在剩下的模板规则后面。
    this.rules = [
      ...withLogicalActions(
        withoutRuleSetRoutes(template.route.rules ?? []),
        dnsHijack,
      ),
      ...rules.map((rule): Rule => ({
        rule_set: rule.rule_set,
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
      config.policies ?? seedPolicies,
      providers,
      config.rule_set ?? [],
      config.dnsHijack ?? false,
      config.outbounds ?? [],
      config.rules ?? [],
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

  // 路由里的 rule_set 名必须是 profile 要下载的那些。DNS 规则不在这里。
  private validateRuleSetRefs(): void {
    const tags = new Set(this.ruleSets.map((ruleSet) => ruleSet.tag));
    this.rules.forEach((rule, index) => {
      ruleSetNames(rule.rule_set).forEach((name) => {
        if (tags.has(name)) return;
        throw new Error(
          `Dangling rule_set reference: rule #${index} missing rule_set "${name}"`,
        );
      });
    });
  }

  // dns-hijack 关闭时，proxyDns 和引用它的 DNS 规则一起去掉。
  private dnsConfig(): unknown {
    const dns = this.template.dns;
    if (
      this.dnsHijack || dns == null || typeof dns !== "object" ||
      Array.isArray(dns)
    ) {
      return dns;
    }
    const record = { ...(dns as Record<string, unknown>) };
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
    return record;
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

function withoutRuleSetRoutes(rules: Rule[]): Rule[] {
  return rules.filter((rule) => rule.rule_set == null);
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

function selectsServer(value: unknown, server: string): boolean {
  return typeof value === "object" && value != null &&
    (value as { server?: unknown }).server === server;
}
