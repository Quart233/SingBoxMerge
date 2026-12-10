import { miscRegion, Provider } from "./base.ts";
import { Fields } from "./mod.ts";

import { parseBase64, parseJson } from "../parsers/mod.ts";
import { loadData } from "../utils/file.ts";

export class RegExp extends Provider {
  prefix(t: string) {
    const match = t.match(/[\u{1F1E6}-\u{1F1FF}]{2}/u); // Emoji flags
    return match ? match.toString() : miscRegion;
  }

  static async base64(f: Fields) {
    const instance = new RegExp(f.name);
    const base64 = await loadData(f.url);
    instance.endpoints = parseBase64(base64);
    return instance;
  }

  static async json(f: Fields) {
    const instance = new RegExp(f.name);
    const json = await loadData(f.url);
    instance.endpoints = parseJson(json);
    return instance;
  }
}
