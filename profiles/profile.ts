import {
  type EndpointConfig,
  type OutboundTag,
  outboundTag,
  Policy,
  type PolicyConfig,
  PolicyType,
} from "../outbounds/mod.ts";
import { Provider } from "../providers/mod.ts";
import { loadData } from "../utils/file.ts";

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

export interface RuleSetConfig {
  tag: string;
  type: string;
  format: string;
  url: string;
}

interface ProfileConfig {
  template: string;
  policies?: PolicyConfig[];
  providers: Promise<Provider>[];
  outbounds?: EndpointConfig[];
  rule_set?: RuleSetConfig[];
  dnsHijack?: boolean;
}

type OutboundConfig = EndpointConfig | PolicyConfig | {
  tag?: string;
  [key: string]: unknown;
};

interface Template {
  route: { rules: Rule[]; [key: string]: unknown };
  outbounds?: OutboundConfig[];
  [key: string]: unknown;
}

export class Profile {
  private template: Template;
  private rules: Rule[];
  private policies: Policy[];
  private providers: Provider[];
  private ruleSets: RuleSetConfig[];
  private dnsHijack: boolean;
  private cachedConfig: Template | null = null;

  private constructor(
    template: Template,
    policies: PolicyConfig[],
    providers: Provider[],
    ruleSets: RuleSetConfig[],
    dnsHijack: boolean,
  ) {
    this.template = template;
    this.policies = policies.map((config) => new Policy(config));
    this.providers = providers;
    this.ruleSets = ruleSets;
    this.dnsHijack = dnsHijack;
    this.rules = withLogicalActions(
      template.route.rules ?? [],
      dnsHijack,
    );
    this.validateRules();
  }

  static fromResolved(
    template: Template,
    policies: PolicyConfig[],
    providers: Provider[],
    ruleSets: RuleSetConfig[] = [],
    dnsHijack = false,
  ) {
    if (!template?.route) {
      throw new Error("Invalid template: missing route");
    }

    return new Profile(template, policies, providers, ruleSets, dnsHijack);
  }

  static async create(config: ProfileConfig) {
    const fileContent = await loadData(config.template);
    const template = JSON.parse(fileContent) as Template;
    const extra = config.outbounds ?? [];
    if (extra.length > 0) {
      template.outbounds = [...(template.outbounds ?? []), ...extra];
    }
    const providers = await Promise.all(config.providers);
    return Profile.fromResolved(
      template,
      config.policies ?? seedPolicies,
      providers,
      config.rule_set ?? [],
      config.dnsHijack ?? false,
    );
  }

  // sing-box 1.11+ action rules do not use outbound.
  private validateRules(): void {
    this.rules.forEach((rule, index) => {
      if (rule.action || rule.outbound) return;
      console.warn(`Invalid rule at index ${index}: missing outbound`);
    });
  }

  private templateTags(): Set<string> {
    return new Set(
      (this.template.outbounds ?? []).flatMap((outbound) =>
        outbound?.tag ? [outbound.tag] : []
      ),
    );
  }

  // 这些名字已经有对应的出站，后面不再生成同名策略。
  // 来源是模板里已有的出站、种子策略，以及调用方传入的地区组。
  // 写入时要不要丢掉同名项，另外看 `taken`。
  private reservedTags(extra: Set<OutboundTag>): Set<OutboundTag> {
    return new Set([
      ...[...this.templateTags()].map(outboundTag),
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
          provider.endpoints.map((endpoint) => endpoint.config.tag),
        )
      );
  }

  // Graph validation: fail at generation time instead of sing-box startup.
  // Nodes are outbound tags; edges live in declarative fields (group members,
  // detour chains, inbound detour, route/rule references).
  private validateOutboundGraph(
    outbounds: OutboundConfig[],
    route: { final?: unknown; rule_set?: unknown },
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
        for (const member of members) {
          if (typeof member === "string") {
            addEdge(from, member, "member");
          }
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
    if (Array.isArray(route.rule_set)) {
      for (const ruleSet of route.rule_set) {
        if (typeof ruleSet !== "object" || ruleSet == null) continue;
        const detour =
          (ruleSet as { download_detour?: unknown }).download_detour;
        if (typeof detour !== "string") continue;
        if (!tags.has(detour)) {
          const tag = (ruleSet as { tag?: unknown }).tag;
          throw new Error(
            `Dangling outbound reference: rule_set "${
              typeof tag === "string" ? tag : "?"
            }" download_detour missing outbound "${detour}"`,
          );
        }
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

  // Template outbounds stay. Missing policies and subscription endpoints are appended by tag.
  generateConfig() {
    if (this.cachedConfig) {
      return this.cachedConfig;
    }

    const templateOutbounds = this.template.outbounds ?? [];
    const countryGroups = this.providers.flatMap((provider) =>
      provider.groups()
    );
    const reserved = this.reservedTags(
      new Set(countryGroups.map((group) => group.config.tag)),
    );
    const countryTags = countryGroups.map((group) => group.config.tag);
    const defaultPolicy = this.generateDefaultPolicy(countryTags, reserved);
    if (defaultPolicy) reserved.add(defaultPolicy.config.tag);
    const urltests = this.generateUrlTestPolicies(reserved);
    for (const policy of urltests) reserved.add(policy.config.tag);

    const generated = [
      defaultPolicy,
      ...this.generateRulePolicies(countryTags, reserved),
      ...countryGroups,
      ...urltests,
    ].filter((policy): policy is Policy => policy !== undefined);

    const taken = this.templateTags();
    const extras: OutboundConfig[] = [];
    for (const policy of [...this.policies, ...generated]) {
      if (taken.has(policy.config.tag)) continue;
      taken.add(policy.config.tag);
      extras.push(policy.toConfig());
    }
    for (
      const endpoint of this.providers.flatMap((provider) => provider.endpoints)
    ) {
      if (taken.has(endpoint.config.tag)) continue;
      taken.add(endpoint.config.tag);
      extras.push(endpoint.toConfig());
    }

    const finalOutbounds = [...templateOutbounds, ...extras];
    // 模板的 final / rule_set 不采用：final 固定为默认出口，rule_set 来自 profile。
    const route = {
      ...this.template.route,
      rules: this.rules,
      final: defaultOutboundTag,
      rule_set: this.ruleSets.map((ruleSet) => ({
        ...ruleSet,
        download_detour: defaultOutboundTag,
      })),
    };
    this.validateOutboundGraph(finalOutbounds, route);

    this.cachedConfig = {
      ...this.template,
      dns: this.dnsConfig(),
      outbounds: finalOutbounds,
      route,
    };
    return this.cachedConfig;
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
    this.cachedConfig = null;
  }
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
