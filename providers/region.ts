import { getNames } from "npm:country-list@2.3.0";

import { miscRegion, Provider } from "./base.ts";
import { Fields } from "./mod.ts";
import { loadData } from "../utils/file.ts";
import { parseBase64, parseJson } from "../parsers/mod.ts";

export class Region extends Provider {
  override prefix(t: string) {
    const keyword = t.split("|")[0].trim();
    const match = getNames().includes(keyword); // Keywords
    return match ? keyword : miscRegion;
  }

  static async base64(f: Fields) {
    const instance = new Region(f.name);
    const base64 = await loadData(f.url);
    instance.endpoints = parseBase64(base64);
    return instance;
  }

  static async json(f: Fields) {
    const instance = new Region(f.name);
    const json = await loadData(f.url);
    instance.endpoints = parseJson(json);
    return instance;
  }
}
