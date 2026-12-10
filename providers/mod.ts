import { RegExp } from "./regex.ts";
import { Region } from "./region.ts";
import { miscRegion, Provider } from "./base.ts";

export interface Fields {
  name: string;
  url: URL;
}

export const Strategy = {
  RegExp: "RegExp",
  Region: "Region",
} as const;

export type Strategy = (typeof Strategy)[keyof typeof Strategy];

export const UpstreamType = {
  Base64: "base64",
  Json: "json",
} as const;

export type UpstreamType = (typeof UpstreamType)[keyof typeof UpstreamType];

export interface ProviderSpec {
  name: string;
  prefix: Strategy;
  type: UpstreamType;
  upstream: URL;
}

type Load = (fields: Fields) => Promise<Provider>;

const strategies: Record<Strategy, Record<UpstreamType, Load>> = {
  [Strategy.RegExp]: {
    [UpstreamType.Base64]: (fields) => RegExp.base64(fields),
    [UpstreamType.Json]: (fields) => RegExp.json(fields),
  },
  [Strategy.Region]: {
    [UpstreamType.Base64]: (fields) => Region.base64(fields),
    [UpstreamType.Json]: (fields) => Region.json(fields),
  },
};

export function assembleProvider(spec: ProviderSpec): Promise<Provider> {
  return strategies[spec.prefix][spec.type]({
    name: spec.name,
    url: spec.upstream,
  });
}

export { miscRegion, Provider, RegExp, Region };
