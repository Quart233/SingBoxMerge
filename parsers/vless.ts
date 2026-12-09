import { Endpoint, EndpointType, outboundTag } from "../outbounds/mod.ts";

interface VlessExtraConfig {
  type: string;
  encryption: string;
  host: string;
  path: string;
  headerType: string;
  quicSecurity: string;
  serviceName: string;
  security: string;
  flow: string;
  fp: string;
  sni: string;
  pbk: string;
  sid: string;
}

export class Vless {
  static fromURI(uri: string): Endpoint {
    const url = new URL(uri);

    const params: Partial<VlessExtraConfig> = url.search
      .slice(1)
      .split("&")
      .reduce((hashMap: { [key: string]: string }, str) => {
        const kv = str.split("=");
        const k = kv[0];
        const v = kv[1];

        hashMap[k] = v;

        return hashMap;
      }, {});

    return new Endpoint({
      type: EndpointType.Vless,
      tag: outboundTag(decodeURIComponent(url.hash.slice(1))),
      server: url.hostname,
      server_port: Number(url.port),
      uuid: url.username,
      flow: params.flow,
      tls: {
        enabled: true,
        server_name: params.sni as string,
        utls: {
          enabled: true,
          fingerprint: params.fp as string,
        },
        reality: {
          enabled: true,
          short_id: params.sid as string,
          public_key: params.pbk as string,
        },
      },
    });
  }
}
