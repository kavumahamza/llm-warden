#!/usr/bin/env bash
# Anthropic-dialect demo (requires ANTHROPIC_API_KEY set for warden).
curl -N http://localhost:8787/v1/messages \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer demo-key' \
  -d '{"model":"claude-haiku-4-5-20251001","max_tokens":200,"stream":true,"messages":[{"role":"user","content":"say hello and include the email test@example.com"}]}'
