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

// Remote endpoint. Protocol fields stay on config; it never references other tags.
export class Endpoint {
  readonly config: EndpointConfig;

  constructor(config: EndpointConfig) {
    if (!config?.type || !config.tag) {
      throw new Error(
        "Invalid endpoint configuration: missing required fields",
      );
    }
    this.config = config;
  }

  toConfig(): EndpointConfig {
    return this.config;
  }
}
