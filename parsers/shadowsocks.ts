import { Buffer } from "node:buffer";
import { Endpoint, EndpointType, outboundTag } from "../outbounds/mod.ts";

export class Shadowsocks {
  static fromURI(uri: string): Endpoint {
    const url = new URL(uri);
    const encrytption = Buffer.from(url.username, "base64").toString("utf8")
      .split(":");

    return new Endpoint({
      type: EndpointType.Shadowsocks,
      tag: outboundTag(decodeURIComponent(url.hash.slice(1))),
      method: encrytption[0],
      password: encrytption[1],
      server: url.hostname,
      server_port: Number(url.port),
    });
  }
}
