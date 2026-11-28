<!-- SPDX-License-Identifier: CC-BY-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 verared contributors -->

# GST anchor binding profile: `gst-v2-jcs-sha256/1`

Status: binding and validation contract for P2-B. P2-A does not implement
anchor verification, witness acquisition, nonce emission, or TCJ ↔ UTC conversion.
This document changes neither the GST v2 wire format nor the frozen Python/C core.
The npm package remains experimental `0.1.0-alpha.1`; this PR does not publish it.

## 1. Distinct commitments

1. `expectedEventHash` identifies the caller's expected artifact bytes. Its
   syntax is `sha256:<64 lowercase hex>` or `sha512:<128 lowercase hex>`.
   It MUST be computed independently, not copied from the untrusted receipt.
2. The GST signature message remains exactly
   `UTF8("GUS3-GST-V2\u0000") || UTF8(JCS(payload_without_sigs))`.
3. The anchor nonce commits the **complete sealed GST**, including its signature
   descriptor and both signatures, not just the artifact hash or unsigned payload:

   ```text
   bundle_bytes = UTF8(JCS(complete_GST))
   expectedNonce = SHA-256(bundle_bytes)
   ```

`expectedNonce` is exactly 32 raw bytes. No hex/base64 text, prefix, newline,
BOM, extra domain string or length field is added to this SHA-256 preimage.
The enclosing policy MUST identify this binding profile explicitly.

## 2. Exact bundle boundary

`complete_GST` is the GST JSON object itself, including `sigs.alg`,
`sigs.sigs.ed25519`, `sigs.sigs.mldsa`, and every signed payload extension.
The external sidecar is NOT a member of this object. For transport wrappers
such as `{gst: <receipt>, anchor: <external proof>}`, hash only the parsed GST,
never the wrapper. This profile forbids an embedded top-level `anchor` member
in its input GST to prevent circular or ambiguous binding. Reject such binding
inputs; do not silently delete a field from a signed GST.

Member ordering and insignificant transport whitespace do not change the nonce.
Array ordering, Unicode code points, hex string case, and every value do.
Do not normalize Unicode, lowercase signed strings, discard unknown signed
payload fields, or re-encode signatures before hashing. `sigs` is excluded
only from the GST signature payload; it MUST NOT be excluded from the nonce.

The verifier MUST recompute this nonce, compare it to the independently
supplied `expected_nonce`, and require it to match the bytes signed by the
witness. Never take the expected nonce from the witness response itself.
The existing [GUS-Roughtime profile](gus-roughtime-profile.md) defines the witness
signed-byte layout; its JSON receipt is not the full UDP Roughtime protocol.
P2-B must supply independent Python ↔ JS binding vectors before enabling anchors.

## 3. JSON and numeric admission

Untrusted serialized input MUST be UTF-8 without BOM and contain one JSON value,
with no duplicate decoded member names (including escape-equivalent names).
Reject isolated UTF-16 surrogates in names and values, non-finite numbers,
unsafe integer-valued Numbers, cyclic/exotic objects, accessors, hidden/symbol
members and non-JSON values. Object inputs are snapshotted before verification
awaits; frozen plain objects and null-prototype JSON objects are supported.
Only strings/bytes can retain evidence of duplicate members or bad UTF-8;
objects already parsed by a permissive caller cannot recover those errors.
Use the serialized-input boundary for adversarial network data. This is not a
sandbox for executing arbitrary Proxy traps or other caller-supplied JavaScript.

The verifier defaults to 65,536 UTF-8 bytes and depth 32 (root depth zero).
`maxBytes` and `maxDepth` may lower or raise these limits, but must be positive
safe integers, at most 1,048,576 bytes and depth 64. Objects are sized by their
bounded JCS serialization; serialized inputs are bounded by original bytes.
These are admission limits, not new signed GST fields. JCS's internal serializer
also has hard default resource bounds (1 MiB / depth 64).

GST `ins`, `seq` and `nanos` are JSON Numbers, never strings, BigInt or booleans.
`ins` and `seq` must be safe integers, `seq >= 0`, and nanos lies in
`0..999999999`. GUS canonical `ts`, instant and offset must agree with the
unchanged core. Fractions live in nanos, not in canonical `ts`.

## 4. Hybrid descriptor and Python parity

Required nonempty string fields include `gst_version`, `ts`, `scale`, `kid`,
`issuer`, `policy_version`, `alg`, `alg_classical`, `alg_pqc`, `kid_classical`,
`kid_pqc`, `pub_classical`, and `pub_pqc`. Version is `2.0`, scale is `TCJ`,
and nonce is exactly 32 lowercase hex characters (16 bytes, no trailing newline).

For each level 44/65/87, the descriptor MUST satisfy:

```text
alg_classical = ED25519
alg_pqc       = ML-DSA-<level>
alg           = HYBRID-ED25519-ML-DSA-<level>
sigs.alg      = alg
sigs.sigs     = {ed25519: <hex>, mldsa: <hex>}
```

Unknown members in `sigs`/`sigs.sigs`, or unknown reserved `alg_*`, `kid_*`,
`pub_*` descriptor members, are rejected. Other JSON payload extensions remain
signed and are preserved. There is no base64 alternative for GST keys/signatures.
Hex must have an even length, valid alphabet and exact FIPS lengths:

| Component | ML-DSA-44 | ML-DSA-65 | ML-DSA-87 |
|---|---:|---:|---:|
| ML-DSA public key (bytes) | 1312 | 1952 | 2592 |
| ML-DSA signature (bytes) | 2420 | 3309 | 4627 |

Ed25519 public keys are 32 bytes and signatures are 64 bytes. Both signatures
cover the same domain-prefixed JCS bytes. Preserve ML-DSA context `GUS2-TS`.
An explicitly authorized issuer/key pair and allowed level are mandatory.
Embedded public keys alone are never a trust root.

The Python sources are read-only references. Tests compare real, re-signed
schema mutations against `gst.v2.verify`, with explicit key authorization and
`allow_unchecked_replay=True` only in the offline parity oracle. This isolates
crypto/schema parity from transactional admission; it is not a replay assertion.
The P2-A resource/transport checks and consistent algorithm tuple are deliberately
stricter at some edges than the current Python validators: Python permits some
additional descriptor members and nonempty classical/algorithm labels, and can
distinguish an integer JSON token from a floating exponent token (`1e21`) that JS
cannot distinguish once parsed. JS rejects any unsafe integer-valued Number;
Python's JCS float path can accept that exponent token. Do not claim universal
acceptance equivalence for these cases. Valid receipts produced by HybridSigner,
including all three levels and ordinary signed extensions, retain their wire bytes.

## 5. Offline assurance and errors

`verifyGstV2Offline(envelope, expectedEventHash, optionsOrMaxBytes)` preserves
its argument contract and root export. `envelope` may also be strict JSON text
or UTF-8 bytes. Results add explicit `anchored: false`,
`overall_trusted: false`, and `clock_state: "UNKNOWN"` on **all** paths.
No P2-A result is anchored, including a successfully sealed receipt.

`sealed` means hybrid signature validity, explicit issuer-key authorization,
exact event hash and internal temporal coherence. It does NOT include the
Python KeyRegistry's historical/revocation policy or transactional anti-replay.
The caller must perform atomic seq/nonce admission separately when required.
No clock synchronization, independent existence window or TCJ ↔ UTC bridge is
implemented by this release. P2-B must verify witness roots, binding, uncertainty,
table policy and temporal coherence before introducing anchored results.

| Code | Meaning |
|---|---|
| `CRYPTO_OK` | Offline sealed only; UNKNOWN clock, no external time guarantee |
| `INVALID_OPTIONS` | Invalid byte/depth limits or issuer-policy shape |
| `INVALID_ENVELOPE` | Non-object receipt, unreadable object or unexpected guarded failure |
| `INVALID_UTF8`, `BOM_FORBIDDEN`, `INVALID_JSON` | Serialized boundary violation |
| `DUPLICATE_JSON_KEY` | Duplicate decoded JSON name |
| `JCS_INVALID` | Non-JSON value, unsafe number, invalid Unicode or object shape |
| `ENVELOPE_TOO_LARGE`, `JSON_DEPTH_EXCEEDED` | Resource limit exceeded |
| `SCHEMA_INVALID`, `VERSION_DOWNGRADE` | Missing/invalid schema or signature descriptor/version |
| `INVALID_ALG`, `INVALID_SCALE`, `INVALID_ENCODING` | Invalid algorithm tuple, scale, key/signature encoding or length |
| `TEMPORAL_FIELD_MISMATCH` | Canonical ts, ins, nanos or offset incoherent/out of range |
| `MISSING_ISSUER_POLICY`, `UNAUTHORIZED_ISSUER`, `KEY_NOT_AUTHORIZED` | Missing or mismatched explicit issuer authorization |
| `EVENT_HASH_MISMATCH`, `MISSING_SIGS`, `SIGNATURE_INVALID` | Artifact binding or hybrid signature failure |
| `ML_DSA_UNAVAILABLE` | Unsupported/unavailable PQC backend; never sealed |

Validation failures return `verdict: "invalid"`; missing/rejected PQC loader
returns `verdict: "unsupported"`. All failure paths have `sealed: false` and
explicit code/reason; backend exceptions must not escape as unhandled rejections.

## 6. Runtime purity gate

`npm run check:pure` scans src/dist imports with a TypeScript AST and bundles
the reachable transitive graphs with both browser/import and node/import
conditions. It rejects `node:*`, bare Node builtins/subpaths, and computed
import/require calls that cannot be audited. Scripts and tests may use Node;
runtime modules may not. Run the same gate against the installed tarball with
`--package-root <installed-package-dir>`. Runtime smokes must additionally verify
real hybrid receipts in Node 24, Deno, and Workers without `nodejs_compat`.
