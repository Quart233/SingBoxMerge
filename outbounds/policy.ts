import { isEndpointType } from "./endpoint.ts";

export const PolicyType = {
  Selector: "selector",
  URLTest: "urltest",
  Direct: "direct",
  Block: "block",
} as const;

export type PolicyType = (typeof PolicyType)[keyof typeof PolicyType];

export interface PolicyConfig {
  type: string;
  tag: string;
  outbounds?: string[];
  [key: string]: unknown;
}

const GROUP_TYPES = new Set<string>([
  PolicyType.Selector,
  PolicyType.URLTest,
]);

export function isGroupPolicy(type: string): boolean {
  return GROUP_TYPES.has(type);
}

// Routing policy. Group members are tags, never endpoint objects.
export class Policy {
  readonly config: PolicyConfig;
  readonly members: string[];

  constructor(config: PolicyConfig, members?: string[]) {
    if (!config?.type || !config.tag) {
      throw new Error("Invalid policy configuration: missing required fields");
    }
    if (isEndpointType(config.type)) {
      throw new Error(
        `Invalid policy configuration: endpoint type ${config.type}`,
      );
    }
    this.config = config;
    this.members = members ?? config.outbounds ?? [];
  }

  toConfig(): PolicyConfig {
    if (isGroupPolicy(this.config.type)) {
      return { ...this.config, outbounds: [...this.members] };
    }
    const { outbounds: _members, ...rest } = this.config;
    return rest;
  }
}
