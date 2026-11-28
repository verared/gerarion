# @verared/gerarion-time

Núcleo temporal determinista de Gerarion (GUS/TCJ) y verificador offline de
recibos GST v2, empaquetado para npm. **100% Web-API puro**: cero imports
`node:*` en `src/` y `dist/` — ejecuta en Node >= 20.19 (verificado en CI con
Node 24; `@noble/post-quantum@0.7.1` requiere Node >= 20.19), Deno y
Cloudflare Workers (workerd sin `nodejs_compat`).

**Estado: `0.1.0-alpha.1` (experimental).** Sin auditoría independiente;
no usar en producción sin revisar los Honest Limits.

## Instalación

```bash
npm install @verared/gerarion-time
```

## Uso

### Núcleo determinista (calendario GUS/TCJ)

El paquete re-exporta de forma tipada el núcleo determinista de
`web/engine/core.mjs` (fuente única de verdad, embebido verbatim en el
build):

```js
import { parse, quickVerify, instantFromParts, canonicalOf } from "@verared/gerarion-time";

quickVerify("2031DY-03-08-T-09:30:00-SC-TCJ+0"); // true
const d = parse("2031DY-03-08-T-09:30:00-SC-TCJ+0");
canonicalOf(d); // forma canónica
```

### Verificador offline de recibos GST v2 (fail-closed)

```js
import { verifyGstV2Offline } from "@verared/gerarion-time";

const result = await verifyGstV2Offline(envelope, "sha256:<digest-del-artefacto>", {
  trustedIssuers: {
    "emisor-autorizado": {
      ed25519: "<hex pub Ed25519 autorizada>",
      mldsa: "<hex pub ML-DSA autorizada>",
    },
  },
});
// { verdict: "sealed" | "invalid" | "unsupported", sealed, code, reason,
//   anchored: false, overall_trusted: false, clock_state: "UNKNOWN" }
```

- `sealed`: **política explícita de emisores autorizados** con llaves que
  coinciden exactamente con las del sobre (las llaves embebidas solas NO
  bastan; sin `trustedIssuers` → `invalid`/`MISSING_ISSUER_POLICY`),
  coherencia temporal interna ts/ins/nanos verificada con el núcleo GUS,
  `event_hash` exacto, tamaño dentro del límite (bytes UTF-8 reales,
  64 KiB por defecto) y doble firma híbrida Ed25519 + ML-DSA válida sobre
  `GUS3-GST-V2\x00 + JCS(payload)`.
- `invalid`: firma, digest, JCS, llave, escala, versión, emisor no
  autorizado (`UNAUTHORIZED_ISSUER` / `KEY_NOT_AUTHORIZED`), incoherencia
  temporal (`TEMPORAL_FIELD_MISMATCH`) o tamaño excedido
  (`ENVELOPE_TOO_LARGE`) inválidos.
- `unsupported`: backend ML-DSA ausente (`ml_dsa_unavailable`) o
   algoritmo/perfil no soportado.

También se aceptan texto JSON y bytes `Uint8Array` UTF-8: se rechazan BOM,
claves duplicadas (incluidas claves escapadas equivalentes), UTF-8 inválido,
surrogates aislados y enteros Number fuera del rango seguro. Los objetos se
copian antes de cualquier `await`, sin ejecutar getters/toJSON. Los objetos
planos congelados son válidos; ciclos/prototipos ajenos a JSON no lo son.
Para datos de red usa texto/bytes: un objeto ya parseado no conserva evidencia
de claves duplicadas. Todo fallo devuelve un resultado estructurado.

El perfil formal [gst-v2-jcs-sha256/1](../../docs/en/profiles/gst-v2-jcs-sha256-1.md)
define la preimagen de P2-B: `SHA-256(UTF8(JCS(GST completo, incluidas sigs,
sin sidecar externo)))`, exactamente 32 bytes. No es el mensaje de firma GST,
que sigue excluyendo `sigs`. El documento incluye esquema, límites, diferencias
defensivas frente al validador Python e inventario de códigos de error.

## Honest Limits

- **Experimental**: versión `0.1.0-alpha.1`, sujeta a cambios sin aviso.
- **ML-DSA sin auditoría independiente**: la rama post-cuántica usa
  `@noble/post-quantum`, que no ha sido auditada por terceros.
- **Sin anclas externas**: `0.1.0-alpha.1` cubre verificación offline
  (`sealed`). Los testigos/anclaje GTS en red (raíz de testigo verificada,
  política de anclaje, tabla TCJ fijada) quedan para **P2-B**: un recibo sin
  ancla externa verificada JAMÁS devuelve `anchored`.
- **Sin puente TCJ ↔ UTC** en este paquete: P2-A no verifica testigos,
  no emite nonces/anclas y nunca eleva UNKNOWN a VERIFIED.
- **Admisión anti-replay atómica**: responsabilidad del host. Este contrato
  es puro y sin estado mutable oculto; la deduplicación de nonces/seq
  (p. ej. contra un `ReplayStore` transaccional) debe implementarla el
  llamador como operación atómica.
- **Límite de tamaño**: por defecto los sobres superiores a 64 KiB se
  rechazan (`ENVELOPE_TOO_LARGE`), configurable con `maxBytes` hasta 1 MiB.
  La profundidad por defecto es 32 (`maxDepth`, máximo 64). Ambos límites
  deben ser enteros seguros positivos; no se permiten Infinity ni límites
  ilimitados. Las firmas/llaves GST son hex estricto, no base64.

`npm run check:pure` comprueba src/dist y los grafos transitivos Node/browser,
incluido el import dinámico ML-DSA: builtins Node con o sin `node:` provocan
salida no cero. Los tests verifican también el tarball instalado y sus tipos
reales con `tsc --noEmit`; los drivers de tooling pueden usar Node.

## Licencia

Apache-2.0. Ver `LICENSE` y `NOTICE`.
