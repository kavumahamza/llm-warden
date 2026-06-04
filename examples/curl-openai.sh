#!/usr/bin/env bash
# Streaming demo: watch [REDACTED_EMAIL] / [REDACTED_CREDIT_CARD] appear mid-stream.
curl -N http://localhost:8787/v1/chat/completions \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer demo-key' \
  -d '{"model":"mock","stream":true,"messages":[{"role":"user","content":"how do I contact billing?"}]}'
