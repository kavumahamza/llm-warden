# 🛡️ llm-warden

**Self-hostable guardrail gateway for LLM APIs. Swap your baseURL, keep your SDK — get auth, rate limiting, and mid-stream PII redaction.**

[![CI](https://github.com/kavumahamza/llm-warden/actions/workflows/ci.yaml/badge.svg)](https://github.com/kavumahamza/llm-warden/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## Why

Most guardrail tools operate at two stages: scan the prompt before it goes out, scan the response after it comes back. That works for batch mode. It breaks for streaming.

LLM providers emit tokens as they generate them. By the time a post-hoc filter sees the full response, every byte has already been flushed to the client. If the model decides to recite a credit card number on token 47, the client has it before your output check ever runs.

warden adds a third stage as a first-class pipeline citizen: **stream**. SSE frames are parsed into a normalized event model, text deltas flow through a boundary-buffered filter, and redacted output is re-serialized back into the client's dialect — all before the bytes leave the process. The input and output stages are still there, covering non-streaming calls and prompt sanitization.

The filter makes one hard guarantee: **chunk-boundary invariance**. Given the same cumulative stream content, any re-chunking of the SSE frames produces byte-identical redacted output, for any entity match that fits within the filter's hold window (see [Honest scope](#honest-scope) for the degenerate-match exception). How fast the provider delivers tokens does not affect what the client receives. This is enforced by a dedicated invariance test suite — including whitespace-free overflow cases and a 192-case deterministic re-chunking fuzz — that runs in CI on every push.

---

## Quickstart

**Requirements:** Docker and Docker Compose. No API key needed — the demo runs against a bundled mock provider.

```bash
git clone https://github.com/kavumahamza/llm-warden.git
cd llm-warden
docker compose up --build
```

In a second terminal:

```bash
bash examples/curl-openai.sh
```

You will see output like:

```
data: {"id":"chatcmpl-demo","model":"mock","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{"content":"Sure — "},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{"content":"contact "},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{"content":"[REDACTED_EMAIL] or card [REDACTED_CREDIT_CARD] for billing. Anything else?"},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":20}}

data: [DONE]
```

The mock provider streams its reply in 9-character chunks — the email arrives split across several SSE frames — yet the client sees one clean placeholder.

The raw email address and credit card number never reach the client.

### Point your real SDK at warden

**Python (Anthropic)**

```python
import anthropic
client = anthropic.Anthropic(base_url="http://localhost:8787", api_key="demo-key")
```

**JavaScript (OpenAI-compatible)**

```javascript
import OpenAI from 'openai'
const client = new OpenAI({ baseURL: 'http://localhost:8787/v1', apiKey: 'demo-key' })
```

That is the entire integration. Your existing API calls, model names, and SDK features stay unchanged.

---

## How it works

```
Client request
      │
      ▼
┌─────────────────┐
│   Auth          │  Virtual key lookup (SHA-256 hash compare, constant-time)
│                 │  Optional HMAC signed requests (replay cache, ±300s window)
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Rate limit     │  Token bucket per virtual key (rpm + burst)
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Input          │  Full prompt text → checks → block / redact / flag
│  guardrails     │  Rewritten body forwarded to provider
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Provider       │  Dialect adapter builds upstream HTTP request
│  adapter        │  (Anthropic or OpenAI-compat)
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Circuit        │  Per-provider closed → open → half-open
│  breaker        │  503 + Retry-After when open
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Normalized     │  Provider SSE → NormalizedEvent stream
│  event model    │  (one parser per dialect)
└────────┬────────┘
         │ streaming path only
         ▼
┌─────────────────┐
│  Stream filter  │  Boundary-buffered redactor
│                 │  TAIL_HOLD=64, MAX_HOLD=256
│                 │  Chunk-boundary invariant output
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Re-serialize   │  NormalizedEvent → client's SSE dialect
└────────┬────────┘
         │
         ▼
    Client response
```

### Normalized event model

Each provider speaks a different SSE dialect. Anthropic uses named event types (`content_block_delta`, `message_delta`, etc.). OpenAI uses `data:` frames with a `[DONE]` sentinel. warden parses both into a shared `NormalizedEvent` union (`text_delta`, `message_end`, `provider_error`, and pass-through metadata). Guardrail checks are written once against this model; both dialects benefit automatically. Re-serialization converts back to whichever dialect the client expects.

### Boundary buffer and invariance

The stream filter holds a raw (un-redacted) tail of the incoming text. On each push it rescans the full unreleased raw buffer, redacts it, then releases everything up to the last whitespace at least `TAIL_HOLD` (64) characters from the redacted end. This prevents a match from being split across two SSE frames.

When the buffer exceeds `MAX_HOLD` (256 chars) with no whitespace — pathological dense text — the filter releases at `MAX_HOLD` with a placeholder-boundary clamp: the release point is walked back to the nearest placeholder edge so no partial `[REDACTED_X]` token is ever emitted. The raw buffer is trimmed to the same logical boundary. This is why the buffer holds raw text, not pre-redacted text: trimming a pre-redacted buffer would orphan raw bytes that belong to an entity whose match started before the cut.

---

## Configuration

Copy `warden.example.yaml` to `warden.yaml` and set `WARDEN_CONFIG=/path/to/warden.yaml`.

```yaml
# warden.example.yaml
# Generate a key hash with:
#   node -e "const c=require('crypto');console.log('sha256:'+c.createHash('sha256').update(process.argv[1]).digest('hex'))" 'your-warden-key'
providers:
  anthropic:
    api_key_env: ANTHROPIC_API_KEY
  openai_compat:
    base_url: https://api.openai.com/v1
    api_key_env: OPENAI_API_KEY

virtual_keys:
  - name: demo-app
    # hash of "demo-key" — replace in production
    key_hash: "sha256:c48a01f49fd0f2cc404bc3cbbc80e91457a3d41bb429a695243de4c61794155c"
    rate_limit: { rpm: 60, burst: 10 }
    hmac: { enabled: false }

guardrails:
  pii:
    stages: [input, stream, output]
    entities: [EMAIL, PHONE, CREDIT_CARD, US_SSN, IBAN, IP_ADDRESS, MAC, URL, CRYPTO]
    action: redact
  secrets:
    stages: [input, stream, output]
    action: block           # secrets in prompt or response → 403, no forwarding
  injection:
    stages: [input]
    action: flag            # suspicious prompts → X-Warden-Flagged: true, still forwarded
  blocklist:
    stages: [input, output]
    terms: []               # add literal strings to block
    action: block
```

Config is zod-validated at startup. warden refuses to start on any schema error and prints the precise dotted-path that failed. Empty blocklist `terms` arrays are accepted (no-op); empty string entries are rejected.

### Guardrail × stage × default action

| Guardrail   | input | stream | output | Default action |
|-------------|-------|--------|--------|----------------|
| pii         | ✓     | ✓      | ✓      | redact         |
| secrets     | ✓     | ✓      | ✓      | block          |
| injection   | ✓     | —      | —      | flag           |
| blocklist   | ✓     | —      | ✓      | block          |

**PII entities:** EMAIL, PHONE, CREDIT_CARD (Luhn), US_SSN, IBAN (mod-97), IP_ADDRESS (IPv4/IPv6), MAC, URL, CRYPTO (wallet addresses).

**Secret patterns:** AWS access keys (`AKIA…`), GitHub tokens (`ghp_…`/`ghs_…`), provider `sk-…` keys, PEM private-key blocks, AWS secret assignment patterns.

**Injection heuristics:** override/jailbreak phrases, zero-width and bidirectional Unicode, base64-smuggled text.

### Response codes

| Situation | Status | Body / Header |
|-----------|--------|---------------|
| Block (input or output) | 403 | `{error:{type:'guardrail_blocked', checks:[{detector, entity_type}]}}` — no offending text |
| Flag | pass-through | `X-Warden-Flagged: true` |
| Mid-stream block | stream ends | structured error event, then connection close |
| Rate limit exceeded | 429 | `Retry-After` header |
| Circuit breaker open | 503 | `Retry-After: 30` |

### HMAC signed requests

HMAC is opt-in per virtual key. The ecosystem standard is Bearer keys; HMAC adds request integrity and replay protection on top.

Enable it:

```yaml
virtual_keys:
  - name: secure-app
    key_hash: "sha256:..."
    rate_limit: { rpm: 30, burst: 5 }
    hmac:
      enabled: true
      secret_env: WARDEN_HMAC_SECRET   # env var holding the raw secret
```

Each request must include two headers:

| Header | Value |
|--------|-------|
| `x-warden-timestamp` | Unix milliseconds (string) |
| `x-warden-signature` | `hex(HMAC-SHA256(secret, timestamp + "." + rawBody))` |

The gateway rejects requests outside a ±300-second window and caches signatures to prevent replay within that window. If `secret_env` is set but the environment variable is absent, the gateway fails closed (500) rather than silently bypassing the check.

---

## Honest scope

**Regex-tier PII only.** The detector suite covers structured PII (email, phone, card, SSN, IBAN, IP, MAC, URL, crypto) and common secret patterns, all with checksum validation where applicable (Luhn for credit cards, mod-97 for IBAN). It does not detect freeform names, addresses, or locations. Those require NER. The `Check` interface is designed to be pluggable; a Presidio-backed tier is the documented upgrade path for NER coverage.

**Pathological dense text.** Unbroken text longer than 256 characters with no whitespace can produce degenerate greedy matches (an email or URL pattern absorbing hundreds of adjacent non-whitespace characters) that exceed the hold window. In that regime, already-released text cannot be retro-matched, so the redaction boundary — and therefore byte-identity across chunkings — depends on when the window overflowed. Realistic entities are bounded and unaffected; this is a documented limitation of the regex-tier approach on adversarially dense input.

**Single-node rate limiting.** Token buckets are in-memory. The `Store` interface is the Redis seam — a Redis-backed implementation is on the roadmap but not included. Horizontal deployments will get independent per-node buckets until then.

**Injection heuristics are bypassable.** The heuristic patterns catch known classes of injection (override phrases, Unicode obfuscation, base64 smuggling). A determined adversary can construct inputs that evade them. This is why the default action is `flag`, not `block` — flagged requests reach the model but are logged and surfaced to the application layer. A classifier tier is on the roadmap.

**Mid-stream block cannot unsend bytes.** If a block-action check fires partway through a stream, warden terminates the connection with a structured error event. Bytes already flushed to the client cannot be recalled. The stream guardrail stage is designed to catch secrets and PII before they are flushed, but a check set to `block` that fires late in a stream cannot undo earlier emissions.

**Raw-latency race.** A Go or Rust gateway will beat this on raw throughput. warden's value is streaming-guardrail correctness and the invariance guarantee, not nanosecond proxy performance.

---

## Design notes

**Why a layered middleware pipeline, not an Envoy-style plugin kernel.**  
The project has four built-in check types. An Envoy-style plugin kernel — dynamic loading, per-plugin isolation, capability negotiation — adds significant complexity before the first useful guardrail runs. A linear middleware chain (auth → rate limit → input → stream → output) is straightforward to reason about, test, and extend. The `Check` interface is the extension point; adding a new detector is adding a file, not configuring a runtime.

**Why not a separate policy service per chunk.**  
Calling out to a separate service on every SSE delta would add a network round-trip per token. At 100 tokens/second that is 100 round-trips/second minimum, plus the serialization cost of sending partial text fragments that have no meaning in isolation. The boundary buffer only makes sense if the buffering logic lives in the same process as the stream. Keeping checks in-process also avoids the distributed coordination problem of "which process holds the buffer state."

**Why the held buffer is raw text, not pre-redacted text.**  
Early drafts redacted as text arrived and held the redacted tail. This produced incorrect output on *prefix-complete* entities: `kavuma@example.co` is already a valid email match (`.co` is a real TLD), so it became `[REDACTED_EMAIL]` — and when the final `m` of `.com` arrived one chunk later, it was appended after the placeholder and orphaned, diverging from what a single-push of the same text produces. The invariance suite caught this class of bug. Holding the raw buffer and re-redacting the full window on every push means a match can grow with late-arriving bytes until the moment its region is released.

---

## Development

```bash
npm install
npm test          # 75 tests (unit + invariance suite + e2e vs mock provider)
npm run lint
npm run typecheck
```

**Test layout:**

- `test/pii.test.ts`, `test/secrets.test.ts`, `test/injection.test.ts`, `test/redact.test.ts` — unit tests for individual detectors and the redaction primitive
- `test/streamFilter.test.ts` — invariance suite: same content in different chunk splits must produce identical output; includes whitespace-free overflow cases
- `test/engine.test.ts`, `test/config.test.ts`, `test/apiKey.test.ts`, `test/hmac.test.ts`, `test/tokenBucket.test.ts`, `test/circuitBreaker.test.ts` — unit tests for core components
- `test/anthropic.test.ts`, `test/openaiCompat.test.ts` — adapter dialect correctness
- `test/integration.test.ts` — end-to-end streaming tests against the mock provider
- `test/server.test.ts` — full HTTP server tests (auth, rate limiting, guardrail integration)
- `test/exampleConfig.test.ts` — validates that `warden.example.yaml` parses without error

To run the compose demo locally without Docker Hub credentials:

```bash
docker compose up --build
bash examples/curl-openai.sh   # OpenAI-dialect streaming demo
bash examples/curl-anthropic.sh  # Anthropic-dialect (requires ANTHROPIC_API_KEY)
```

---

## Roadmap

- **Postgres audit log** with row-level security (key-scoped access to detection records)
- **promptfoo red-team scorecard** in CI (regression guard for injection heuristics)
- **NER detector tier** — opt-in Presidio integration for NAME, ADDRESS, LOCATION
- **Redis Store** — drop-in replacement for in-memory rate-limit state
- **Vault-based reversible anonymization** — replace PII with stable tokens, recover on egress
- **Injection classifier** — ML-based replacement for regex heuristics, flag→block path
- **Cloud Run + Terraform deploy** — production reference deployment

---

## License

MIT — see [LICENSE](LICENSE).
