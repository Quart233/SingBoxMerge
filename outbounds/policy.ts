import { outboundTag, type OutboundTag } from "./tag.ts";

export const PolicyType = {
  Selector: "selector",
  URLTest: "urltest",
  Direct: "direct",
  Block: "block",
} as const;

export type PolicyType = (typeof PolicyType)[keyof typeof PolicyType];

export interface PolicyConfig {
  type: PolicyType;
  tag: OutboundTag;
  outbounds?: OutboundTag[];
  [key: string]: unknown;
}

export type PolicyJson = Omit<PolicyConfig, "tag" | "outbounds"> & {
  tag: string;
  outbounds?: string[];
};

const GROUP_TYPES = new Set<string>([
  PolicyType.Selector,
  PolicyType.URLTest,
]);

export function isGroupPolicy(type: PolicyType): boolean {
  return GROUP_TYPES.has(type);
}

// Routing policy. Group members are tags, never endpoint objects.
export class Policy {
  readonly config: PolicyConfig;
  readonly members: OutboundTag[];

  constructor(config: PolicyConfig, members?: OutboundTag[]) {
    if (!config?.type || !config.tag) {
      throw new Error("Invalid policy configuration: missing required fields");
    }
    this.config = {
      ...config,
      tag: outboundTag(config.tag),
      outbounds: config.outbounds?.map(outboundTag),
    };
    this.members = (members ?? config.outbounds ?? []).map(outboundTag);
  }

  toConfig(): PolicyJson {
    if (isGroupPolicy(this.config.type)) {
      return { ...this.config, outbounds: [...this.members] };
    }
    const { outbounds: _members, ...rest } = this.config;
    return rest;
  }
}
