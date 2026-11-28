<!-- SPDX-License-Identifier: CC-BY-4.0 -->
<!-- SPDX-FileCopyrightText: 2026 verared contributors -->

# GST anchor binding profile: `gst-v2-jcs-sha256/1`

Status: implemented offline binding, witness verification and checked TCJ ↔ UTC
conversion contract for P2-B. Witness acquisition and quorum are not implemented.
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
`test/temporal-reference.py` supplies independent binding/layout and conversion
vectors; the runtime fixture includes a binary nonce containing `0x0a`.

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
No result from this legacy API is anchored, including a successfully sealed receipt.
The new `verifyTemporalReceiptV2` API below is separate; none of its behavior
changes this legacy signature or its existing `TrustedIssuerKeys` contract.

`sealed` means hybrid signature validity, explicit issuer-key authorization,
exact event hash and internal temporal coherence. It does NOT include the
Python KeyRegistry's historical/revocation policy or transactional anti-replay.
The caller must perform atomic seq/nonce admission separately when required.
This legacy API provides no clock synchronization, independent existence window
or TCJ ↔ UTC bridge. The separate P2-B API verifies witness roots, binding,
uncertainty, table policy and temporal coherence before introducing anchored results.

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

## 7. Public P2-B API and input ownership

The unchanged root export `"."` additionally exports:

- `computeGstAnchorNonce(gstReceipt: Uint8Array): Promise<Uint8Array>`.
  This performs strict JSON, GST schema and coherence validation and hashes
  the complete receipt. It does **not** authenticate keys or verify signatures:
  hashing data never creates trust. Malformed input rejects with exported
  `P2Error` (`code: INVALID_GST`); missing SHA-256 support rejects as UNAVAILABLE.
- `verifyTemporalReceiptV2(args: VerifyTemporalArgs): Promise<TemporalResult>`.
  This is the structured, fail-closed policy/crypto/anchor boundary.
- `unixToTcjChecked(input, table, expectedDigest)` and
  `tcjToUnixChecked(input, table, expectedDigest)`, returning `Conversion<T>`.
- The types `IssuerRoot`, `WitnessRoot`, `TcjTable`, `TemporalPolicy`,
  `TcjInstant`, `UnixInstant`, `TemporalResult`, `P2Code`, `WitnessTransport`.

UTC coordinates use `{unixSeconds: bigint, nanos: number}`; TCJ coordinates
use `{seconds: bigint, nanos: number}`. Seconds must fit signed int64 and nanos
must be an integer in `0..999999999`; there is no string/Number coercion for
these typed coordinates. These bigint values are API data, not a change to
the GST JSON wire. Applications must encode bigint explicitly when logging JSON.

All arguments except the native AbortSignal are bounded data snapshots taken
before the first await. A caller cannot mutate a receipt, registry, table or
policy during verification to change its meaning. A supplied signal is checked
before work and after cryptographic awaits. There is no filesystem, socket,
fetch, implicit wall clock or host-specific adapter in offline verification.
Module loading and test/build tooling are separate from verification I/O.

`WitnessTransport.obtain({nonce, signal})` is a type-only consumer port. No
transport implementation, network issuance, UDP client or default service is
provided. `evaluationTimeUtc` is explicit trusted caller context; do not copy
it from an untrusted proof or interpret a verified historical witness as a
verification of the local machine's current clock.

## 8. Digest-pinned TCJ table

There is no default table. The supplied `TcjTable.digest` MUST equal the
independent `expectedDigest` (or `policy.allowedTableDigest` in temporal
verification), and MUST match the following SHA-256 commitment:

```text
digest = "sha256:" + lowercase_hex(SHA-256(UTF8(JCS({
  id: <table.id>,
  smearPolicy: "reject",
  validUntilUnixSeconds: <canonical decimal string>,
  entries: [
    {fromUnixSeconds: <canonical decimal string>, taiMinusUtcSeconds: <safe integer>},
    ...
  ]
}))))
```

`digest` itself is excluded. Typed bigint coordinates become decimal strings
only in this **table commitment preimage**. No leading `+` or redundant zeros
are emitted. No other members are permitted. Omitting typed `smearPolicy`
means reject; its committed value is always `"reject"`. Smear tables/scales
are unsupported, never approximated as TAI/UTC.

The table has 2..1024 strictly ordered epochs, starting with
`(-378691200,10)` and `(63072000,10)`. Subsequent offsets must remain equal
or increase by one; negative leaps/ambiguous inverse tables require a future
profile rather than silently selecting an inverse. The last epoch must not
exceed the horizon. Offsets are safe nonnegative integers at most 1024;
the horizon and its derived TCJ coordinate must fit the supported domain.

The bridge constants are fixed: `TCJ_OFFSET_SECONDS = 8400n` and
`GUS_UNIX_EPOCH_OFFSET = 62318160000n`. A forward conversion is:

```text
TCJ.seconds = Unix.seconds + TAI_minus_UTC(Unix.seconds) + 8400 + 62318160000
```

Nanos are preserved, never merged into a floating-point second count. Before
1958, the offset zero is explicitly `proleptic-pre1958`; 1958–1971 uses the
declared offset ten as `conventional-1958-1971`; subsequent conversions use
`table`. None of these labels upgrades a convention to an observed fact.

The reference data horizon is `1809129600` Unix seconds. This is metadata of
the read-only reference table, not independent evidence of its authority.
The horizon instant with nanos zero is inclusive; +1 ns or a later second
is `TABLE_EXTRAPOLATED`. A revised table requires a separately trusted new
digest. A witness window whose upper bound exceeds the horizon cannot anchor.

The inverse solves each UTC validity segment exactly. A continuous TCJ instant
inside a positive leap gap has no Unix label: return `UTC_GAP`, never TAI
relabelled as UTC. Window arithmetic remains continuous TCJ; a window may
span a gap without inventing intermediate UTC labels.

Checked conversion failures return `{ok:false,code}` with `INVALID_TIME`,
`TABLE_UNTRUSTED`, `TABLE_EXTRAPOLATED` or `UTC_GAP`. They do not throw on
hostile input, expose unchecked fallback values, or promote extrapolation.

## 9. Root registry and witness verification

`trustedRoots.issuers` is an explicit array keyed by the exact `(issuer,kid)`
tuple, with both authorized hybrid public keys and optional allowed levels.
Duplicate tuples fail. Embedded GST keys are only candidates and must match
this registry through the unchanged offline verifier.

`trustedRoots.witnesses` explicitly binds each unique witness ID to one
32-byte Ed25519 key. Duplicate IDs/keys fail. A proof's `pubkey_b64` must match
exactly one external root whose ID is in `policy.allowedWitnessIds`; proof
keys are never a trust root by themselves. Root arrays are limited to 128.

Each root MUST explicitly supply `validFrom`, `validUntil`, `revokedAt`, each
either a typed TCJ coordinate or null (explicitly unbounded/not revoked).
Validity endpoints are inclusive; revocation starts at equality. Issuer
validity is first checked against `(gst.ins,gst.nanos)`. For anchored success,
the witness upper bound must also precede issuer revocation/expiry: a claimed
old `ts` alone cannot justify a post-cutoff historical signature. Witness
validity must cover its **entire** assertion window. A window straddling a
cutoff is `KEY_WINDOW_UNPROVEN`; a point/window starting at or after revocation
is `KEY_REVOKED`.
Additionally, a witness revoked as of the explicit evaluation time is rejected
even if it claims an older window: its own timestamp cannot independently prove
that its signature predates compromise. Historical issuer signatures may be
corroborated by a still-trusted witness bound strictly before the issuer cutoff.

The only accepted witness profile is the strict JSON receipt
`type:"gusroughtime-001"` with exactly `midpoint_rfc3339`, `radius_s`,
`pubkey_b64`, `signed_b64`, `sig_b64`. The midpoint is canonical
`YYYY-MM-DDTHH:mm:ssZ` with a real calendar date; offsets, fractions, `:60`,
normalizing dates and trailing newlines fail. Radius is a safe integer,
nonnegative and at most `policy.maxRadiusSeconds`. All base64 is standard,
canonically padded, alphabet-checked and decode/re-encode identical (including
zero pad bits); signatures are 64 bytes and keys 32 bytes.

Verify Ed25519 against the external key and the exact decoded signed bytes.
Then require the exact domain prefix, exactly 32 nonce bytes and exact suffix
`\n<midpoint>\n<decimal radius>\n`. Read the nonce at its byte position, not
by splitting it on newlines: it may contain `0x0a`. Require equality with the
recomputed GST nonce and independent `expectedNonce`. The legacy embedded
`type:"roughtime"` anchor is not an alias guessed by this API.

Convert midpoint using the pinned table and form `[midpoint-radius,
midpoint+radius]` as SI durations in TCJ. Compare the full tuple
`(gst.ins,gst.nanos) <= upper`: equality and -1 ns pass; +1 ns fails.
Reject a window wholly after `evaluationTimeUtc`. If maxAnchorAgeSeconds is
not null, use conservative age from the window's **lower** bound, including
nanos, with an inclusive maximum. A window overlapping evaluation time may
be admitted under its declared uncertainty; success does not assert that
its upper bound is no later than evaluation time.

## 10. Temporal results, policy and honest limits

| Case | Result |
|---|---|
| GST/issuer invalid or unsupported before sealing | `unverified`, `accepted:false`, explicit failure/code |
| Valid sealed GST, no proof, require sealed | `sealed`, `SEALED_ONLY`, `accepted:true` |
| Valid sealed GST, no proof, require anchored | `sealed`, `ANCHOR_REQUIRED`, `accepted:false` |
| Supplied proof invalid, even require sealed | `sealed`, explicit error, `accepted:false` |
| Valid GST, roots, table, binding, window and policy | `anchored`, `ANCHOR_VERIFIED`, `accepted:true` |

Every non-anchored result has `overall_trusted:false`, `clock_state:"UNKNOWN"`.
Anchored results alone have `overall_trusted:true`, `clock_state:"VERIFIED"`,
`source:"witness-window"`, `witnessId`, `window`, `receiptDigest` (the full GST
SHA-256 commitment), and `tableDigest`. Verification of this historical witness
does not verify the current local wall clock. All branches expose
`replay:"not_checked"`; atomic replay admission remains the caller's job.

P2Code additionally distinguishes `INVALID_GST`, `INVALID_TIME`,
`ISSUER_NOT_TRUSTED`, `WITNESS_NOT_TRUSTED`, `KEY_REVOKED`,
`KEY_WINDOW_UNPROVEN`, `NONCE_MISMATCH`, `UNCERTAINTY_EXCEEDED`,
`INVALID_ANCHOR`, `ANCHOR_WINDOW_MISMATCH` (including stale anchors),
`UNSUPPORTED_PROFILE`, `UNAVAILABLE`, `ABORTED`, the checked conversion codes,
`EVENT_HASH_MISMATCH` and `ML_DSA_UNAVAILABLE`. Malformed typed configuration
fails closed; there is no implicit profile/registry/table fallback. An anchor
requires an independently supplied 32-byte expectedNonce. If an expected nonce
is supplied without a proof, it is still checked rather than silently ignored.

Anchored means the exact sealed artifact existed **no later than upper**, under
the selected witness/clock/table assumptions. It does not certify semantic truth,
human authorship, a minimum creation date, freshest state, non-omission, or honest
witness clocks. Lower is not an artifact creation lower bound. There is no quorum,
independence inference, UDP protocol implementation, automatic root discovery,
network service, resource grant or reputation admission.

## 11. Oracle and runtime evidence boundaries

Tests cross-check unchanged Python JCS/GST, KeyRegistry, checked table metadata,
Roughtime signed-byte layout, verify_anchor and the v2 policy callback. The
callback explicitly compares nanos (the legacy anchor helper compares seconds).
The Python format parser still rejects TCJ±24 although its arithmetic API and
the established JS core support it: offset vectors record that divergence and
cross-check crypto/arithmetic separately, without changing Python.

The reference Roughtime signing helper can emit noncanonical Ed25519 S values
because its final sum is not reduced modulo L. Test proofs use cryptography's
independent RFC 8032 signer with the exact reference message bytes, and are
checked by the reference verifier and WebCrypto. Noncanonical signatures remain
rejected; neither JS nor Python production code is weakened or modified.
This is cross-language/component verification, not an independent cryptographic
audit or a claim that cryptography and Node WebCrypto use unrelated backends.

`test/smoke-tarball.mjs node|deno|workers` packs and installs the real package,
checks its transitive purity, and runs sealed **and anchored** vectors through
the installed runtime. Workers has no nodejs_compat; Deno gets read permission
for installed modules, not network permission. CI invokes each mode in its
corresponding job. A missing local optional runtime must be reported as skipped,
not as a successful parity execution.
