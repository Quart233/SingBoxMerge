import {
  Endpoint,
  type OutboundTag,
  outboundTag,
  Policy,
  PolicyType,
} from "../outbounds/mod.ts";

export const miscRegion = "misc";

export abstract class Provider {
  name: string;
  endpoints: Endpoint[];

  constructor(name: string) {
    this.name = name;
    this.endpoints = [];
  }

  protected abstract prefix(tag: string): string;

  // 地区标记换成订阅源名。没有标记的，订阅源名加在前面。
  protected retag(tag: string): string {
    const region = this.prefix(tag);
    const start = region === miscRegion ? -1 : tag.indexOf(region);
    if (start < 0) return `${this.name} ${tag}`;
    return `${tag.slice(0, start)}${this.name}${
      tag.slice(start + region.length)
    }`;
  }

  // 换完同名时保留原来的节点名，避免不同地区的相同后缀撞进一个 tag。
  // 也不占订阅源名和地区组名：前者是 urltest，后者是 selector。
  private displayTags(): OutboundTag[] {
    const preferred = this.endpoints.map((endpoint) =>
      this.retag(endpoint.config.tag)
    );
    const counts = preferred.reduce((acc, tag) => {
      acc.set(tag, (acc.get(tag) ?? 0) + 1);
      return acc;
    }, new Map<string, number>());
    const candidates = this.endpoints.map((endpoint, index) => {
      const tag = preferred[index];
      return (counts.get(tag) ?? 0) > 1
        ? `${this.name} ${endpoint.config.tag}`
        : tag;
    });
    const reserved = new Set<string>([
      this.name,
      ...this.endpoints.map((endpoint) => this.prefix(endpoint.config.tag)),
    ]);
    return assignUnique(candidates, reserved).map(outboundTag);
  }

  nodes(): Endpoint[] {
    const tags = this.displayTags();
    const renamed = new Map<string, OutboundTag>(
      this.endpoints.map((endpoint, index) => [
        endpoint.config.tag,
        tags[index],
      ]),
    );
    return this.endpoints.map((endpoint, index) => {
      const detour = endpoint.config.detour;
      return new Endpoint({
        ...endpoint.config,
        tag: tags[index],
        ...(typeof detour === "string"
          ? { detour: renamed.get(detour) ?? detour }
          : {}),
      });
    });
  }

  groups(): Policy[] {
    const tags = this.displayTags();
    const countries = this.endpoints.reduce(
      (hashMap: { [key: string]: OutboundTag[] }, endpoint, index) => {
        const region = this.prefix(endpoint.config.tag);
        hashMap[region] = hashMap[region] || [];
        hashMap[region].push(tags[index]);
        return hashMap;
      },
      {},
    );

    return Object.keys(countries).map((region) =>
      new Policy(
        {
          tag: outboundTag(region),
          type: PolicyType.Selector,
        },
        countries[region],
      )
    );
  }

  toConfig() {
    return this.endpoints.map((endpoint) => endpoint.toConfig());
  }
}

function assignUnique(candidates: string[], reserved: Set<string>): string[] {
  const used = new Set(reserved);
  return candidates.map((candidate) => {
    const tag = firstFree(candidate, used);
    used.add(tag);
    return tag;
  });
}

function firstFree(candidate: string, used: Set<string>, n = 1): string {
  const tag = n === 1 ? candidate : `${candidate} ${n}`;
  return used.has(tag) ? firstFree(candidate, used, n + 1) : tag;
}
