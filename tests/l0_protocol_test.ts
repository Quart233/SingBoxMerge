import { Buffer } from "node:buffer";
import { assertEquals, assertExists, assertThrows } from "jsr:@std/assert";

import {
  Endpoint,
  EndpointType,
  outboundTag,
  Policy,
  PolicyType,
} from "../outbounds/mod.ts";
import { shadowsocks } from "../parsers/shadowsocks.ts";
import { vmess } from "../parsers/vmess.ts";
import { vless } from "../parsers/vless.ts";
import { trojan } from "../parsers/trojan.ts";

Deno.test("L0 Endpoint: missing type or tag throws", () => {
  assertThrows(
    () => new Endpoint({ type: EndpointType.Vless, tag: outboundTag("") }),
    Error,
    "missing required fields",
  );
});

Deno.test("L0 Endpoint: toConfig returns the protocol config", () => {
  const node = new Endpoint({
    type: EndpointType.Vless,
    tag: outboundTag("n1"),
  });
  assertEquals(node.toConfig(), { type: EndpointType.Vless, tag: "n1" });
});

Deno.test("L0 Policy: selector members are tags", () => {
  const group = new Policy({
    type: PolicyType.Selector,
    tag: outboundTag("g"),
  }, [outboundTag("n1")]);
  assertEquals(group.toConfig(), {
    type: PolicyType.Selector,
    tag: "g",
    outbounds: ["n1"],
  });
});

Deno.test("L0 Policy: direct keeps extra fields and has no members", () => {
  const direct = new Policy({
    type: PolicyType.Direct,
    tag: outboundTag("DoH"),
    domain_resolver: "DNSPod",
  });
  assertEquals(direct.toConfig(), {
    type: PolicyType.Direct,
    tag: "DoH",
    domain_resolver: "DNSPod",
  });
});

Deno.test("L0 Shadowsocks: fromURI", () => {
  const user = Buffer.from("aes-256-gcm:secret").toString("base64");
  const uri = `ss://${user}@example.com:8388#${
    encodeURIComponent("Japan | ss")
  }`;

  assertEquals(shadowsocks(uri).toConfig(), {
    type: EndpointType.Shadowsocks,
    tag: "Japan | ss",
    method: "aes-256-gcm",
    password: "secret",
    server: "example.com",
    server_port: 8388,
  });
});

Deno.test("L0 Vmess: fromURI", () => {
  const payload = {
    add: "1.2.3.4",
    ps: "vmess-1",
    id: "11111111-1111-1111-1111-111111111111",
    scy: "auto",
    aid: 0,
    port: 443,
  };
  const uri = `vmess://${
    Buffer.from(JSON.stringify(payload)).toString("base64")
  }`;
  const fromUri = vmess(uri).toConfig();

  assertEquals(fromUri.tag, "vmess-1");
  assertEquals(fromUri.type, EndpointType.Vmess);
  assertEquals(fromUri.server, "1.2.3.4");
  assertEquals(fromUri.server_port, 443);
  assertEquals(fromUri.uuid, payload.id);
  assertEquals(fromUri.security, "auto");
  assertEquals(fromUri.alter_id, 0);
  assertEquals(fromUri.transport, {});
});

Deno.test("L0 Vmess: missing server throws", () => {
  const payload = {
    add: "",
    ps: "bad",
    id: "id",
    scy: "auto",
    aid: 0,
    port: 443,
  };
  const uri = `vmess://${
    Buffer.from(JSON.stringify(payload)).toString("base64")
  }`;
  assertThrows(
    () => vmess(uri),
    Error,
    "missing required fields",
  );
});

Deno.test("L0 Vless: fromURI", () => {
  const uri =
    "vless://u-1@vless.example:443?flow=xtls-rprx-vision&sni=sni.example&fp=firefox&pbk=PUB&sid=abcd#node";
  const endpoint = vless(uri);
  assertExists(endpoint);
  const fromUri = endpoint.toConfig();
  const tls = fromUri.tls as Record<string, unknown>;

  assertEquals(fromUri.tag, "node");
  assertEquals(fromUri.type, EndpointType.Vless);
  assertEquals(fromUri.server, "vless.example");
  assertEquals(fromUri.server_port, 443);
  assertEquals(fromUri.uuid, "u-1");
  assertEquals(fromUri.flow, "xtls-rprx-vision");
  assertEquals(tls.enabled, true);
  assertEquals(tls.server_name, "sni.example");
  assertEquals((tls.utls as Record<string, unknown>).fingerprint, "firefox");
  assertEquals((tls.reality as Record<string, unknown>).public_key, "PUB");
});

Deno.test("L0 Vless: security=tls omits reality", () => {
  const uri = "vless://u-1@vless.example:443?security=tls&sni=sni.example#node";
  const endpoint = vless(uri);
  assertExists(endpoint);
  assertEquals(endpoint.toConfig().tls, {
    enabled: true,
    server_name: "sni.example",
  });
});

Deno.test("L0 Vless: omitted security and fields write no tls", () => {
  const endpoint = vless("vless://u-1@vless.example:443#node");
  assertExists(endpoint);
  assertEquals(endpoint.toConfig().tls, undefined);
});

Deno.test("L0 Vless: incomplete reality is dropped", () => {
  const uri =
    "vless://u-1@vless.example:443?security=reality&sni=sni.example&fp=firefox#node";
  assertEquals(vless(uri), undefined);
});

Deno.test("L0 Vless: missing tag or port is dropped", () => {
  assertEquals(vless("vless://u-1@vless.example:443"), undefined);
  assertEquals(vless("vless://u-1@vless.example#node"), undefined);
});

Deno.test("L0 Trojan: fromURI", () => {
  const uri =
    "trojan://secret@trojan.example:443?sni=sni.example&allowInsecure=1#tj";
  const fromUri = trojan(uri).toConfig();
  const tls = fromUri.tls as Record<string, unknown>;

  assertEquals(fromUri, {
    type: EndpointType.Trojan,
    tag: "tj",
    password: "secret",
    server: "trojan.example",
    server_port: 443,
    network: "tcp",
    tls: {
      enabled: true,
      insecure: true,
      server_name: "sni.example",
    },
  });
  assertEquals(tls.insecure, true);
});
