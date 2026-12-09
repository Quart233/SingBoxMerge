import { Buffer } from "node:buffer";
import { Endpoint, EndpointType, outboundTag } from "../outbounds/mod.ts";

export interface VmessConfig {
  add: string;
  ps: string;
  id: string;
  scy: string;
  aid: number;
  port: number;
}

export class Vmess {
  static fromURI(uri: string): Endpoint {
    const base64 = uri.slice(8);
    const decoded = Buffer.from(base64, "base64").toString("utf8");
    const config: VmessConfig = JSON.parse(decoded);
    const server = config.add;
    const serverPort = Number(config.port);

    if (!server || !serverPort) {
      throw new Error("Invalid vmess configuration: missing required fields");
    }

    return new Endpoint({
      tag: outboundTag(config.ps),
      type: EndpointType.Vmess,
      security: config.scy,
      uuid: config.id,
      server,
      alter_id: Number(config.aid),
      server_port: serverPort,
      transport: {},
    });
  }
}
