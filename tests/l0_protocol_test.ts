import { Buffer } from "node:buffer";
import { assertEquals, assertThrows } from "jsr:@std/assert";

import {
  Endpoint,
  EndpointType,
  Policy,
  PolicyType,
} from "../outbounds/mod.ts";
import { Shadowsocks } from "../parsers/shadowsocks.ts";
import { Vmess } from "../parsers/vmess.ts";
import { Vless } from "../parsers/vless.ts";
import { Trojan } from "../parsers/trojan.ts";

Deno.test("L0 Endpoint: missing type or tag throws", () => {
  assertThrows(
    () => new Endpoint({ type: EndpointType.Vless, tag: "" }),
    Error,
    "missing required fields",
  );
});

Deno.test("L0 Endpoint: toConfig returns the protocol config", () => {
  const node = new Endpoint({ type: EndpointType.Vless, tag: "n1" });
  assertEquals(node.toConfig(), { type: EndpointType.Vless, tag: "n1" });
});

Deno.test("L0 Policy: selector members are tags", () => {
  const group = new Policy({ type: PolicyType.Selector, tag: "g" }, ["n1"]);
  assertEquals(group.toConfig(), {
    type: PolicyType.Selector,
    tag: "g",
    outbounds: ["n1"],
  });
});

Deno.test("L0 Policy: direct keeps extra fields and has no members", () => {
  const direct = new Policy({
    type: PolicyType.Direct,
    tag: "DoH",
    domain_resolver: "DNSPod",
  });
  assertEquals(direct.toConfig(), {
    type: PolicyType.Direct,
    tag: "DoH",
    domain_resolver: "DNSPod",
  });
});

Deno.test("L0 Policy: endpoint type is rejected", () => {
  assertThrows(
    () => new Policy({ type: EndpointType.Vless, tag: "n1" }),
    Error,
    "endpoint type",
  );
});

Deno.test("L0 Shadowsocks: fromURI", () => {
  const user = Buffer.from("aes-256-gcm:secret").toString("base64");
  const uri = `ss://${user}@example.com:8388#${
    encodeURIComponent("Japan | ss")
  }`;

  assertEquals(Shadowsocks.fromURI(uri).toConfig(), {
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
  const fromUri = Vmess.fromURI(uri).toConfig();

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
    () => Vmess.fromURI(uri),
    Error,
    "missing required fields",
  );
});

Deno.test("L0 Vless: fromURI", () => {
  const uri =
    "vless://u-1@vless.example:443?flow=xtls-rprx-vision&sni=sni.example&fp=firefox&pbk=PUB&sid=abcd#node";
  const fromUri = Vless.fromURI(uri).toConfig();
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

Deno.test("L0 Trojan: fromURI", () => {
  const uri =
    "trojan://secret@trojan.example:443?sni=sni.example&allowInsecure=1#tj";
  const fromUri = Trojan.fromURI(uri).toConfig();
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
