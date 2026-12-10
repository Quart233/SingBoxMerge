import { assertEquals, assertThrows } from "jsr:@std/assert";

import {
  asTarget,
  fallbackTarget,
  SingBoxTarget,
  targetForUserAgent,
} from "../profiles/target.ts";

Deno.test("L4 targetForUserAgent: official clients map by sing-box version", () => {
  assertEquals(
    targetForUserAgent("SFA (sing-box 1.14.4; language zh_CN)"),
    SingBoxTarget.V1_14_0,
  );
  assertEquals(
    targetForUserAgent("SFI (sing-box 1.12.8; language en_US)"),
    SingBoxTarget.V1_12_0,
  );
  assertEquals(
    targetForUserAgent("SFM (sing-box 1.13.0; language en_US)"),
    SingBoxTarget.V1_12_0,
  );
  assertEquals(
    targetForUserAgent("SFT (sing-box 1.15.2; language en_US)"),
    SingBoxTarget.V1_14_0,
  );
  assertEquals(
    targetForUserAgent("SFW (sing-box 1.16.0; language zh_CN)"),
    SingBoxTarget.V1_16_0,
  );
  assertEquals(
    targetForUserAgent("SFL (sing-box 1.16.1; language zh_Hans_CN)"),
    SingBoxTarget.V1_16_0,
  );
  assertEquals(
    targetForUserAgent("SFA (sing-box 1.14.0-rc.3; language zh_Hans_CN)"),
    SingBoxTarget.V1_14_0,
  );
  assertEquals(
    targetForUserAgent("SFA (sing-box 1.16.0-beta.1; language zh_CN)"),
    SingBoxTarget.V1_16_0,
  );
  assertEquals(
    targetForUserAgent("SFA (sing-box 1.14.0-alpha.1; language zh_CN)"),
    SingBoxTarget.V1_14_0,
  );
});

Deno.test("L4 targetForUserAgent: non-official clients fall back", () => {
  assertEquals(targetForUserAgent(null), fallbackTarget);
  assertEquals(targetForUserAgent(""), fallbackTarget);
  assertEquals(targetForUserAgent("curl/8.6.0"), fallbackTarget);
  assertEquals(
    targetForUserAgent("sing-box 1.16.0"),
    fallbackTarget,
  );
  assertEquals(
    targetForUserAgent("SFA (sing-box 1.14.4; language zh_CN) extra"),
    fallbackTarget,
  );
  assertEquals(targetForUserAgent("sfa (sing-box 1.16.0; language zh_CN)"), fallbackTarget);
});

Deno.test("L4 asTarget rejects versions outside the three targets", () => {
  assertEquals(asTarget("1.12.0"), SingBoxTarget.V1_12_0);
  assertEquals(asTarget("1.14.0"), SingBoxTarget.V1_14_0);
  assertEquals(asTarget("1.16.0"), SingBoxTarget.V1_16_0);
  assertThrows(
    () => asTarget("1.13.0"),
    Error,
    "Invalid target: 1.13.0. Expected 1.12.0, 1.14.0, 1.16.0",
  );
});
