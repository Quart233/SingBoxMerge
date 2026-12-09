import { Endpoint, EndpointType, outboundTag } from "../outbounds/mod.ts";

const VlessSecurity = {
  Reality: "reality",
  Tls: "tls",
  None: "none",
} as const;

type VlessSecurity =
  | {
    security: typeof VlessSecurity.Reality;
    serverName: string;
    fingerprint: string;
    publicKey: string;
    shortId: string;
  }
  | {
    security: typeof VlessSecurity.Tls;
    serverName?: string;
  }
  | { security: typeof VlessSecurity.None };

function present(value: string | null): string | undefined {
  if (value == null || value === "") return undefined;
  return value;
}

function inferred(
  params: URLSearchParams,
): typeof VlessSecurity[keyof typeof VlessSecurity] {
  if (present(params.get("pbk")) && present(params.get("sid"))) {
    return VlessSecurity.Reality;
  }
  if (present(params.get("sni"))) return VlessSecurity.Tls;
  return VlessSecurity.None;
}

function securityFrom(params: URLSearchParams): VlessSecurity | undefined {
  switch (present(params.get("security")) ?? inferred(params)) {
    case VlessSecurity.Reality: {
      const serverName = present(params.get("sni"));
      const fingerprint = present(params.get("fp"));
      const publicKey = present(params.get("pbk"));
      const shortId = present(params.get("sid"));
      if (!serverName || !fingerprint || !publicKey || !shortId) {
        return undefined;
      }
      return {
        security: VlessSecurity.Reality,
        serverName,
        fingerprint,
        publicKey,
        shortId,
      };
    }
    case VlessSecurity.Tls:
      return {
        security: VlessSecurity.Tls,
        serverName: present(params.get("sni")),
      };
    case VlessSecurity.None:
      return { security: VlessSecurity.None };
    default:
      return undefined;
  }
}

function tlsFrom(security: VlessSecurity) {
  switch (security.security) {
    case VlessSecurity.None:
      return undefined;
    case VlessSecurity.Tls:
      return {
        enabled: true,
        ...(security.serverName ? { server_name: security.serverName } : {}),
      };
    case VlessSecurity.Reality:
      return {
        enabled: true,
        server_name: security.serverName,
        utls: {
          enabled: true,
          fingerprint: security.fingerprint,
        },
        reality: {
          enabled: true,
          short_id: security.shortId,
          public_key: security.publicKey,
        },
      };
  }
}

function tagFrom(hash: string): string | undefined {
  if (!hash) return undefined;
  try {
    return present(decodeURIComponent(hash.slice(1)));
  } catch {
    return undefined;
  }
}

export function vless(uri: string): Endpoint | undefined {
  const url = new URL(uri);
  const tag = tagFrom(url.hash);
  const serverPort = Number(url.port);
  if (
    !tag || !url.hostname || !Number.isInteger(serverPort) || serverPort <= 0
  ) {
    return undefined;
  }

  const security = securityFrom(url.searchParams);
  if (!security) return undefined;

  const flow = present(url.searchParams.get("flow"));
  const tls = tlsFrom(security);
  return new Endpoint({
    type: EndpointType.Vless,
    tag: outboundTag(tag),
    server: url.hostname,
    server_port: serverPort,
    uuid: url.username,
    ...(flow ? { flow } : {}),
    ...(tls ? { tls } : {}),
  });
}
