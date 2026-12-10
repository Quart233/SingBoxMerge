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

  nodes(): Endpoint[] {
    const renamed = new Map<string, OutboundTag>(
      this.endpoints.map((endpoint) => [
        endpoint.config.tag,
        outboundTag(this.retag(endpoint.config.tag)),
      ]),
    );
    return this.endpoints.map((endpoint) => {
      const detour = endpoint.config.detour;
      return new Endpoint({
        ...endpoint.config,
        tag: renamed.get(endpoint.config.tag) ??
          outboundTag(this.retag(endpoint.config.tag)),
        ...(typeof detour === "string"
          ? { detour: renamed.get(detour) ?? detour }
          : {}),
      });
    });
  }

  groups(): Policy[] {
    const countries = this.endpoints.reduce(
      (hashMap: { [key: string]: OutboundTag[] }, endpoint) => {
        const region = this.prefix(endpoint.config.tag);
        hashMap[region] = hashMap[region] || [];
        hashMap[region].push(outboundTag(this.retag(endpoint.config.tag)));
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
