import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { parse } from "jsr:@std/yaml";

import {
  type EndpointConfig,
  EndpointType,
  outboundTag,
  type PolicyConfig,
  PolicyType,
} from "../outbounds/mod.ts";
import {
  Profile,
  type DnsRule,
  type LocalDns,
  parseLocalDns,
  type RuleSetConfig,
  type RuleSetRoute,
} from "./profile.ts";
import {
  assembleProvider,
  type ProviderSpec,
  Strategy,
  UpstreamType,
} from "../providers/mod.ts";
import { loadData } from "../utils/file.ts";

export interface ProfileSpec {
  name: string;
  template: string;
  outbounds: EndpointConfig[];
  rule_set: RuleSetConfig[];
  rules: RuleSetRoute[];
  dnsRules: DnsRule[];
  dnsHijack: boolean;
  localDns?: LocalDns;
  policies: PolicyConfig[];
  providers: ProviderSpec[];
}

const templatesUrl = new URL("../templates/", import.meta.url);
const sharedKeys = new Set(["providers", "rule_set", "outbounds"]);

function profileNames(document: Record<string, unknown>): string[] {
  return Object.keys(document).filter((key) => !sharedKeys.has(key));
}

function asStrategy(value: string): Strategy {
  switch (value) {
    case Strategy.RegExp:
    case Strategy.Region:
      return value;
    default:
      throw new Error(`Unknown provider prefix: ${value}`);
  }
}

function asUpstreamType(value: string, name: string): UpstreamType {
  switch (value) {
    case UpstreamType.Base64:
    case UpstreamType.Json:
      return value;
    default:
      throw new Error(`Unknown provider type for ${name}: ${value}`);
  }
}

function asUrl(value: string, name: string): URL {
  if (!URL.canParse(value)) {
    throw new Error(`Invalid provider ${name}: upstream is not a URL`);
  }
  return new URL(value);
}

function asRecord(value: unknown, message: string): Record<string, unknown> {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    throw new Error(message);
  }
  return value as Record<string, unknown>;
}

function asEndpointType(value: unknown, index: number): EndpointType {
  switch (value) {
    case EndpointType.Vmess:
    case EndpointType.Vless:
    case EndpointType.Trojan:
    case EndpointType.Shadowsocks:
      return value;
    default:
      throw new Error(
        `Invalid outbound at index ${index}: unknown type ${String(value)}`,
      );
  }
}

function asPolicyType(value: unknown, index: number): PolicyType {
  switch (value) {
    case PolicyType.Direct:
    case PolicyType.Block:
      return value;
    default:
      throw new Error(
        `Invalid policy at index ${index}: only direct and block are allowed`,
      );
  }
}

function asPolicies(raw: unknown): PolicyConfig[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Invalid policies: expected an array");
  }
  const policies = raw.map((item, index) => {
    const record = asRecord(item, `Invalid policy at index ${index}`);
    if ("outbounds" in record) {
      throw new Error(
        `Invalid policy at index ${index}: members are not dial fields`,
      );
    }
    const tag = record.tag;
    if (typeof tag !== "string" || tag === "") {
      throw new Error(`Invalid policy at index ${index}: missing tag`);
    }
    return {
      ...record,
      type: asPolicyType(record.type, index),
      tag: outboundTag(tag),
    };
  });
  const duplicate = policies.map((policy) => policy.tag).find((tag, index, tags) =>
    tags.indexOf(tag) !== index
  );
  if (duplicate) {
    throw new Error(`Invalid policies: duplicate tag ${duplicate}`);
  }
  return policies;
}

function asOutbounds(raw: unknown): EndpointConfig[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Invalid outbounds: expected an array");
  }
  return raw.map((item, index) => {
    const record = asRecord(item, `Invalid outbound at index ${index}`);
    const tag = record.tag;
    if (typeof tag !== "string" || tag === "") {
      throw new Error(`Invalid outbound at index ${index}: missing tag`);
    }
    return {
      ...record,
      type: asEndpointType(record.type, index),
      tag: outboundTag(tag),
    };
  });
}

function asRuleSets(raw: unknown): RuleSetConfig[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Invalid rule_set: expected an array");
  }
  return raw.map((item, index) => {
    const record = asRecord(item, `Invalid rule_set at index ${index}`);
    const { tag, type, format, url } = record;
    if (typeof tag !== "string" || tag === "") {
      throw new Error(`Invalid rule_set at index ${index}: missing tag`);
    }
    if (
      typeof type !== "string" || type === "" ||
      typeof format !== "string" || format === "" ||
      typeof url !== "string" || url === ""
    ) {
      throw new Error(
        `Invalid rule_set at index ${index}: missing type, format, or url`,
      );
    }
    return { tag, type, format, url };
  });
}

function asStringList(
  value: unknown,
  index: number,
  kind: string,
  field: string,
): string[] {
  const names = typeof value === "string" ? [value] : value;
  if (!Array.isArray(names) || names.length === 0) {
    throw new Error(`Invalid ${kind} at index ${index}: missing ${field}`);
  }
  return names.map((name) => {
    if (typeof name !== "string" || name === "") {
      throw new Error(`Invalid ${kind} at index ${index}: missing ${field}`);
    }
    return name;
  });
}

function optionalList(
  value: unknown,
  index: number,
  kind: string,
  field: string,
): string[] | undefined {
  if (value == null) return undefined;
  return asStringList(value, index, kind, field);
}

function asMatch(
  record: Record<string, unknown>,
  index: number,
  kind: string,
): { rule_set?: string[]; domain_suffix?: string[] } {
  const rule_set = optionalList(record.rule_set, index, kind, "rule_set");
  const domain_suffix = optionalList(
    record.domain_suffix,
    index,
    kind,
    "domain_suffix",
  );
  if (rule_set == null && domain_suffix == null) {
    throw new Error(
      `Invalid ${kind} at index ${index}: missing rule_set or domain_suffix`,
    );
  }
  return {
    ...(rule_set == null ? {} : { rule_set }),
    ...(domain_suffix == null ? {} : { domain_suffix }),
  };
}

function asRules(raw: unknown): RuleSetRoute[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Invalid rules: expected an array");
  }
  return raw.map((item, index) => {
    const record = asRecord(item, `Invalid rule at index ${index}`);
    const extra = Object.keys(record).filter((key) =>
      key !== "rule_set" && key !== "domain_suffix" && key !== "outbound"
    );
    if (extra.length > 0) {
      throw new Error(
        `Invalid rule at index ${index}: only rule_set, domain_suffix, and outbound are allowed`,
      );
    }
    const outbound = record.outbound;
    if (typeof outbound !== "string" || outbound === "") {
      throw new Error(`Invalid rule at index ${index}: missing outbound`);
    }
    return {
      ...asMatch(record, index, "rule"),
      outbound,
    };
  });
}

function asDnsRules(raw: unknown): DnsRule[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Invalid dns-rules: expected an array");
  }
  return raw.map((item, index) => {
    const record = asRecord(item, `Invalid dns-rule at index ${index}`);
    const extra = Object.keys(record).filter((key) =>
      key !== "rule_set" && key !== "domain_suffix" && key !== "server"
    );
    if (extra.length > 0) {
      throw new Error(
        `Invalid dns-rule at index ${index}: only rule_set, domain_suffix, and server are allowed`,
      );
    }
    const server = record.server;
    if (typeof server !== "string" || server === "") {
      throw new Error(`Invalid dns-rule at index ${index}: missing server`);
    }
    return {
      ...asMatch(record, index, "dns-rule"),
      server,
    };
  });
}

function asDnsHijack(value: unknown): boolean {
  if (value == null) return false;
  if (typeof value !== "boolean") {
    throw new Error("Invalid dns-hijack: expected a boolean");
  }
  return value;
}

function asLocalDns(value: unknown): LocalDns | undefined {
  if (value == null) return undefined;
  if (typeof value !== "string" || value === "") {
    throw new Error("Invalid local-dns: expected a non-empty string");
  }
  return parseLocalDns(value);
}

function asProviders(raw: unknown): ProviderSpec[] {
  if (raw == null) return [];
  const providers = asRecord(raw, "Invalid providers: expected a name map");
  return Object.entries(providers).map(([name, value]) => {
    const spec = asRecord(value, `Invalid provider: ${name}`);
    const { prefix, type, upstream } = spec;
    if (
      typeof prefix !== "string" || typeof type !== "string" ||
      typeof upstream !== "string"
    ) {
      throw new Error(
        `Invalid provider ${name}: missing prefix, type, or upstream`,
      );
    }
    return {
      name,
      prefix: asStrategy(prefix),
      type: asUpstreamType(type, name),
      upstream: asUrl(upstream, name),
    };
  });
}

function profileSpec(
  document: Record<string, unknown>,
  name: string,
): ProfileSpec {
  const profile = asRecord(document[name], `Invalid profile: ${name}`);
  if (
    "rule_set" in profile || "providers" in profile ||
    "outbounds" in profile
  ) {
    throw new Error(
      `Invalid profile ${name}: outbounds, rule_set, and providers are file-level`,
    );
  }
  if (typeof profile.template !== "string" || profile.template === "") {
    throw new Error(`Invalid profile ${name}: missing template`);
  }
  return {
    name,
    template: profile.template,
    outbounds: asOutbounds(document.outbounds),
    rule_set: asRuleSets(document.rule_set),
    rules: asRules(profile.rules),
    dnsRules: asDnsRules(profile["dns-rules"]),
    dnsHijack: asDnsHijack(profile["dns-hijack"]),
    localDns: asLocalDns(profile["local-dns"]),
    policies: asPolicies(profile.policies),
    providers: asProviders(document.providers),
  };
}

function parseDocument(text: string): Record<string, unknown> {
  const document = asRecord(
    parse(text),
    "Invalid profile file: expected a map of profiles",
  );
  if (profileNames(document).length === 0) {
    throw new Error("Profile file has no profiles");
  }
  return document;
}

export function parseProfiles(text: string): ProfileSpec[] {
  const document = parseDocument(text);
  return profileNames(document).map((name) => profileSpec(document, name));
}

export function parseProfile(text: string, name?: string): ProfileSpec {
  const specs = parseProfiles(text);
  const selected = name || (specs.length === 1 ? specs[0].name : undefined);
  if (!selected) {
    throw new Error(
      `Multiple profiles, pass --profile: ${
        specs.map((spec) => spec.name).join(", ")
      }`,
    );
  }
  const spec = specs.find((item) => item.name === selected);
  if (!spec) {
    throw new Error(`Unknown profile: ${selected}`);
  }
  return spec;
}

export function resolveTemplate(template: string, configUrl: string): string {
  if (template.includes("://")) return template;
  if (template.startsWith("/")) return pathToFileURL(template).href;
  if (template.startsWith(".") || template.includes("/")) {
    return new URL(template, configUrl).href;
  }
  return new URL(template, templatesUrl).href;
}

function asConfigUrl(value: string): string {
  if (value.includes("://")) return value;
  return pathToFileURL(resolve(value)).href;
}

function createProfile(
  spec: ProfileSpec,
  configUrl: string,
  providers: ReturnType<typeof assembleProvider>[],
): Promise<Profile> {
  return Profile.create({
    template: resolveTemplate(spec.template, configUrl),
    outbounds: spec.outbounds,
    rule_set: spec.rule_set,
    rules: spec.rules,
    dnsRules: spec.dnsRules,
    dnsHijack: spec.dnsHijack,
    localDns: spec.localDns,
    policies: spec.policies,
    providers,
  });
}

export async function loadProfile(
  config: string,
  name?: string,
): Promise<Profile> {
  const configUrl = asConfigUrl(config);
  const spec = parseProfile(await loadData(configUrl), name);
  return await createProfile(
    spec,
    configUrl,
    spec.providers.map(assembleProvider),
  );
}

export async function loadProfiles(
  config: string,
): Promise<Map<string, Profile>> {
  const configUrl = asConfigUrl(config);
  const specs = parseProfiles(await loadData(configUrl));
  const shared = specs[0];
  if (!shared) {
    throw new Error("Profile file has no profiles");
  }
  // 各 profile 共用同一批订阅请求，启动时只拉一次。
  const providers = shared.providers.map(assembleProvider);
  const entries = await Promise.all(
    specs.map(async (spec) =>
      [spec.name, await createProfile(spec, configUrl, providers)] as const
    ),
  );
  return new Map(entries);
}
