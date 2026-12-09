import { Buffer } from "node:buffer";

import {
  Endpoint,
  EndpointType,
  outboundTag,
} from "../outbounds/mod.ts";
import { Shadowsocks } from "./shadowsocks.ts";
import { Vmess } from "./vmess.ts";
import { Vless } from "./vless.ts";
import { Trojan } from "./trojan.ts";

export { Shadowsocks } from "./shadowsocks.ts";
export { Vmess } from "./vmess.ts";
export { Vless } from "./vless.ts";
export { Trojan } from "./trojan.ts";

export enum URI {
  Vmess = "vmess",
  Vless = "vless",
  Trojan = "trojan",
  Shadowsocks = "ss",
}

const URISchemaFactory = {
  [URI.Shadowsocks]: Shadowsocks,
  [URI.Vmess]: Vmess,
  [URI.Vless]: Vless,
  [URI.Trojan]: Trojan,
} as const;

function fromUri(uri: string): Endpoint | undefined {
  const schema = uri.split("://")[0] as URI;
  const Ctor = URISchemaFactory[schema];

  if (!Ctor) {
    console.warn(`[Parser] 不支持的协议类型: ${schema}`);
    return undefined;
  }

  return Ctor.fromURI(uri);
}

function endpointFromJson(json: {
  type?: string;
  tag?: string;
  [key: string]: unknown;
}): Endpoint | undefined {
  switch (json?.type) {
    case EndpointType.Vmess:
    case EndpointType.Vless:
    case EndpointType.Trojan:
    case EndpointType.Shadowsocks: {
      const tag = json.tag;
      if (!tag) {
        console.warn(`[Parser] 端点缺少 tag: ${json.type}`);
        return undefined;
      }
      return new Endpoint({ ...json, type: json.type, tag: outboundTag(tag) });
    }
    default:
      console.warn(`[Parser] 不支持的协议类型: ${json?.type}`);
      return undefined;
  }
}

export function parseBase64(text: string) {
  const decoded = Buffer.from(text, "base64")
    .toString("utf8")
    .split("\n")
    .map((uri: string) => uri.trim())
    .filter((uri: string) => uri != null && uri.includes("://"));

  const endpoints: Endpoint[] = [];
  for (const uri of decoded) {
    const endpoint = fromUri(uri);
    if (endpoint) endpoints.push(endpoint);
  }
  return endpoints;
}

export function parseJson(raw: string | object): Endpoint[] {
  const json = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!json?.outbounds || !Array.isArray(json.outbounds)) {
    return [];
  }

  const endpoints: Endpoint[] = [];
  for (const item of json.outbounds) {
    const endpoint = endpointFromJson(item);
    if (endpoint) endpoints.push(endpoint);
  }
  return endpoints;
}
