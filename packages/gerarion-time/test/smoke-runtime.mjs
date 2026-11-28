// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 verared contributors
// Smoke multi-runtime del paquete: verifica un recibo GST v2 real con el
// núcleo embebido + verificador híbrido. 100% Web-API puro (sin node:*),
// así que corre igual en Node, Deno y Cloudflare Workers (workerd).
import { verifyGstV2Offline, quickVerify } from "../dist/index.js";
import { envelope, eventHash, trustedIssuers } from "./fixtures/gst-v2-receipt.mjs";

export async function runSmoke() {
  if (!quickVerify("2031DY-03-08-T-09:30:00-SC-TCJ+0")) {
    throw new Error("núcleo embebido: quickVerify falló");
  }
  const result = await verifyGstV2Offline(envelope, eventHash, { trustedIssuers });
  if (result.verdict !== "sealed" || !result.sealed) {
    throw new Error(`verificación GST v2 inesperada: ${result.code} ${result.reason}`);
  }
  if (result.anchored !== false || result.overall_trusted !== false || result.clock_state !== "UNKNOWN") {
    throw new Error("offline verification cannot promote temporal trust");
  }
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  if (!(await verifyGstV2Offline(bytes, eventHash, { trustedIssuers })).sealed) throw new Error("UTF-8 receipt failed");
  for (const input of [new Uint8Array([0xc3, 0x28]), '\ufeff{}', '{"seq":0,"\\u0073eq":1}', { ...envelope, seq: -1 }]) {
    const rejected = await verifyGstV2Offline(input, eventHash, { trustedIssuers });
    if (rejected.sealed || rejected.anchored || rejected.overall_trusted || rejected.clock_state !== "UNKNOWN") throw new Error("hostile input was promoted");
  }
  return result;
}
