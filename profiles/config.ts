import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { parse } from "jsr:@std/yaml";

import {
  type EndpointConfig,
  EndpointType,
  outboundTag,
} from "../outbounds/mod.ts";
import {
  Profile,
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
  dnsHijack: boolean;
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

function asRuleSetNames(value: unknown, index: number): string[] {
  const names = typeof value === "string" ? [value] : value;
  if (!Array.isArray(names) || names.length === 0) {
    throw new Error(`Invalid rule at index ${index}: missing rule_set`);
  }
  return names.map((name) => {
    if (typeof name !== "string" || name === "") {
      throw new Error(`Invalid rule at index ${index}: missing rule_set`);
    }
    return name;
  });
}

function asRules(raw: unknown): RuleSetRoute[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new Error("Invalid rules: expected an array");
  }
  return raw.map((item, index) => {
    const record = asRecord(item, `Invalid rule at index ${index}`);
    const extra = Object.keys(record).filter((key) =>
      key !== "rule_set" && key !== "outbound"
    );
    if (extra.length > 0) {
      throw new Error(
        `Invalid rule at index ${index}: only rule_set and outbound are allowed`,
      );
    }
    const outbound = record.outbound;
    if (typeof outbound !== "string" || outbound === "") {
      throw new Error(`Invalid rule at index ${index}: missing outbound`);
    }
    return {
      rule_set: asRuleSetNames(record.rule_set, index),
      outbound,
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

export function parseProfile(text: string, name?: string): ProfileSpec {
  const parsed = parse(text);
  const document = asRecord(
    parsed,
    "Invalid profile file: expected a map of profiles",
  );
  const names = profileNames(document);
  if (names.length === 0) {
    throw new Error("Profile file has no profiles");
  }
  const selected = name || (names.length === 1 ? names[0] : undefined);
  if (!selected) {
    throw new Error(`Multiple profiles, pass --profile: ${names.join(", ")}`);
  }
  if (!names.includes(selected)) {
    throw new Error(`Unknown profile: ${selected}`);
  }
  const profile = asRecord(document[selected], `Invalid profile: ${selected}`);
  if (
    "rule_set" in profile || "providers" in profile ||
    "outbounds" in profile
  ) {
    throw new Error(
      `Invalid profile ${selected}: outbounds, rule_set, and providers are file-level`,
    );
  }
  if (typeof profile.template !== "string" || profile.template === "") {
    throw new Error(`Invalid profile ${selected}: missing template`);
  }
  return {
    name: selected,
    template: profile.template,
    outbounds: asOutbounds(document.outbounds),
    rule_set: asRuleSets(document.rule_set),
    rules: asRules(profile.rules),
    dnsHijack: asDnsHijack(profile["dns-hijack"]),
    providers: asProviders(document.providers),
  };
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

export async function loadProfile(
  config: string,
  name?: string,
): Promise<Profile> {
  const configUrl = asConfigUrl(config);
  const spec = parseProfile(await loadData(configUrl), name);
  return await Profile.create({
    template: resolveTemplate(spec.template, configUrl),
    outbounds: spec.outbounds,
    rule_set: spec.rule_set,
    rules: spec.rules,
    dnsHijack: spec.dnsHijack,
    providers: spec.providers.map(assembleProvider),
  });
}
