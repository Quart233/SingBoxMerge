import { Buffer } from "node:buffer";

import { Endpoint, EndpointType, outboundTag } from "../outbounds/mod.ts";
import { shadowsocks } from "./shadowsocks.ts";
import { vmess } from "./vmess.ts";
import { vless } from "./vless.ts";
import { trojan } from "./trojan.ts";

export { shadowsocks } from "./shadowsocks.ts";
export { vmess } from "./vmess.ts";
export { vless } from "./vless.ts";
export { trojan } from "./trojan.ts";

export enum URI {
  Vmess = "vmess",
  Vless = "vless",
  Trojan = "trojan",
  Shadowsocks = "ss",
}

type FromURI = (uri: string) => Endpoint | undefined;

const fromURI: Record<URI, FromURI> = {
  [URI.Shadowsocks]: shadowsocks,
  [URI.Vmess]: vmess,
  [URI.Vless]: vless,
  [URI.Trojan]: trojan,
};

function fromUri(uri: string): Endpoint | undefined {
  const schema = uri.split("://")[0];
  switch (schema) {
    case URI.Shadowsocks:
    case URI.Vmess:
    case URI.Vless:
    case URI.Trojan:
      return fromURI[schema](uri);
    default:
      console.warn(`[Parser] 不支持的协议类型: ${schema}`);
      return undefined;
  }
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
  return Buffer.from(text, "base64")
    .toString("utf8")
    .split("\n")
    .map((uri: string) => uri.trim())
    .filter((uri: string) => uri != null && uri.includes("://"))
    .map(fromUri)
    .filter((endpoint): endpoint is Endpoint => endpoint !== undefined);
}

export function parseJson(raw: string | object): Endpoint[] {
  const json = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!json?.outbounds || !Array.isArray(json.outbounds)) {
    return [];
  }

  const outbounds = json.outbounds as Array<{
    type?: string;
    tag?: string;
    [key: string]: unknown;
  }>;
  return outbounds
    .map(endpointFromJson)
    .filter((endpoint): endpoint is Endpoint => endpoint !== undefined);
}
