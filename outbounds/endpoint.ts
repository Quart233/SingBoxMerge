export const EndpointType = {
  Vmess: "vmess",
  Vless: "vless",
  Trojan: "trojan",
  Shadowsocks: "shadowsocks",
} as const;

export type EndpointType = (typeof EndpointType)[keyof typeof EndpointType];

export interface EndpointConfig {
  type: EndpointType;
  tag: string;
  [key: string]: unknown;
}

const ENDPOINT_TYPES = new Set<string>(Object.values(EndpointType));

export function isEndpointType(type: string): type is EndpointType {
  return ENDPOINT_TYPES.has(type);
}

// Remote endpoint. Protocol fields stay on config; it never references other tags.
export class Endpoint {
  readonly config: EndpointConfig;

  constructor(config: EndpointConfig) {
    if (!config?.type || !config.tag) {
      throw new Error(
        "Invalid endpoint configuration: missing required fields",
      );
    }
    if (!isEndpointType(config.type)) {
      throw new Error(
        `Invalid endpoint configuration: unsupported type ${config.type}`,
      );
    }
    this.config = config;
  }

  toConfig(): EndpointConfig {
    return this.config;
  }
}
