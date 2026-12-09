import {
  Endpoint,
  outboundTag,
  Policy,
  PolicyType,
} from "../outbounds/mod.ts";

export abstract class Provider {
  name: string;
  endpoints: Endpoint[];

  constructor(name: string) {
    this.name = name;
    this.endpoints = [];
  }

  protected abstract prefix(tag: string): string;

  groups(): Policy[] {
    const countries = this.endpoints.reduce(
      (hashMap: { [key: string]: Endpoint[] }, endpoint) => {
        const flag = this.prefix(endpoint.config.tag);

        hashMap[flag] = hashMap[flag] || [];
        hashMap[flag].push(endpoint);

        return hashMap;
      },
      {},
    );

    return Object.keys(countries).map((flag) => {
      const members: Array<Endpoint["config"]["tag"]> = countries[flag].map(
        (endpoint) => endpoint.config.tag,
      );
      return new Policy(
        {
          tag: outboundTag(`${this.name} ${flag}`),
          type: PolicyType.Selector,
        },
        members,
      );
    });
  }

  toConfig() {
    return this.endpoints.map((endpoint) => endpoint.toConfig());
  }
}
