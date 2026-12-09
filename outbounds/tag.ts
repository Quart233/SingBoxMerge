declare const outboundTagBrand: unique symbol;

export type OutboundTag = string & { readonly [outboundTagBrand]: never };

export function outboundTag(tag: string): OutboundTag {
  return tag as OutboundTag;
}
