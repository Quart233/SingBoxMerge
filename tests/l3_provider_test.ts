import { assertEquals } from "jsr:@std/assert";

import { EndpointType, PolicyType } from "../outbounds/mod.ts";
import { Region } from "../providers/region.ts";
import { RegExp } from "../providers/regex.ts";
import { leaf } from "./helpers.ts";

function groupTags(provider: Region | RegExp) {
  return provider.groups().map((g) => g.config.tag);
}

Deno.test("L3 Region.prefix: country name vs misc", () => {
  const provider = new Region("auska");
  provider.endpoints = [
    leaf("Japan | tokyo"),
    leaf("🇺🇸 BWH"),
    leaf("not-a-country"),
  ];
  assertEquals(groupTags(provider), ["Japan", "misc"]);
  assertEquals(
    provider.groups().map((group) => group.toConfig().outbounds),
    [
      ["auska | tokyo"],
      ["auska 🇺🇸 BWH", "auska not-a-country"],
    ],
  );
});

Deno.test("L3 RegExp.prefix: flag emoji vs misc", () => {
  const provider = new RegExp("auska");
  provider.endpoints = [leaf("🇺🇸 BWH"), leaf("Japan | tokyo")];
  assertEquals(groupTags(provider), ["🇺🇸", "misc"]);
  assertEquals(
    provider.groups().map((group) => group.toConfig().outbounds),
    [["auska BWH"], ["auska Japan | tokyo"]],
  );
});

Deno.test("L3 groups: same prefix share a selector tag", () => {
  const provider = new Region("auska");
  provider.endpoints = [
    leaf("Japan | a"),
    leaf("Japan | b"),
    leaf("misc-node"),
  ];

  const groups = provider.groups();
  assertEquals(
    groups.map((g) => g.config.tag),
    ["Japan", "misc"],
  );
  assertEquals(
    groups.map((g) => g.toConfig()),
    [
      {
        type: PolicyType.Selector,
        tag: "Japan",
        outbounds: ["auska | a", "auska | b"],
      },
      {
        type: PolicyType.Selector,
        tag: "misc",
        outbounds: ["auska misc-node"],
      },
    ],
  );
});

Deno.test("L3 Region: same suffix across countries keeps distinct tags", () => {
  const provider = new Region("westdata");
  provider.endpoints = [
    leaf("Hong Kong | 01"),
    leaf("Singapore | 01"),
    leaf("Japan | tokyo"),
  ];
  assertEquals(
    provider.nodes().map((endpoint) => endpoint.config.tag),
    [
      "westdata Hong Kong | 01",
      "westdata Singapore | 01",
      "westdata | tokyo",
    ],
  );
  assertEquals(
    provider.groups().map((group) => group.toConfig().outbounds),
    [
      ["westdata Hong Kong | 01"],
      ["westdata Singapore | 01"],
      ["westdata | tokyo"],
    ],
  );
});

Deno.test("L3 Region: node tag does not reuse the provider name", () => {
  const provider = new Region("Japan");
  provider.endpoints = [leaf("Singapore")];
  assertEquals(provider.nodes().map((endpoint) => endpoint.config.tag), [
    "Japan 2",
  ]);
});

Deno.test("L3 Region: duplicate node names get a suffix", () => {
  const provider = new Region("src");
  provider.endpoints = [leaf("Japan | 01"), leaf("Japan | 01")];
  assertEquals(provider.nodes().map((endpoint) => endpoint.config.tag), [
    "src Japan | 01",
    "src Japan | 01 2",
  ]);
});

Deno.test("L3 toConfig: leaf endpoints only", () => {
  const provider = new Region("auska");
  provider.endpoints = [leaf("Japan | a"), leaf("misc-node")];
  assertEquals(provider.toConfig(), [
    { type: EndpointType.Vless, tag: "Japan | a" },
    { type: EndpointType.Vless, tag: "misc-node" },
  ]);
});
