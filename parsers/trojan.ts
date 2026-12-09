import {
  Endpoint,
  EndpointType,
  outboundTag,
  type TLSConfig,
} from "../outbounds/mod.ts";

export interface TrojanTLS {
  allowInsecure: string;
  udp: string;
  peer: string;
  sni: string;
}

export class Trojan {
  static fromURI(uri: string): Endpoint {
    const url = new URL(uri);

    const params: Partial<TrojanTLS> = url.search.slice(1).split("&").reduce(
      (hashMap: { [key: string]: string }, str) => {
        const kv = str.split("=");
        const k = kv[0];
        const v = kv[1];

        hashMap[k] = v;

        return hashMap;
      },
      {},
    );

    const tls: Partial<TLSConfig> = {
      enabled: true,
      insecure: params.allowInsecure === "1",
      server_name: params.sni,
    };

    return new Endpoint({
      type: EndpointType.Trojan,
      tag: outboundTag(decodeURIComponent(url.hash.slice(1))),
      password: url.username,
      server: url.hostname,
      server_port: Number(url.port),
      network: "tcp",
      tls,
    });
  }
}
