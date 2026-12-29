# Context compaction

Compaction keeps conversation evidence (messages, tool calls/results and images) and the selected model, but uses low reasoning effort and requests a concise checkpoint. For text compaction it excludes opaque reasoning replay records: legacy rollouts can contain thousands of encrypted records that add tens of MB without providing usable checkpoint evidence. Native opaque `/responses/compact` input is left intact. Normal chat requests and their saved model/effort are not changed.

- Manual, automatic and custom-prompt compaction are recognized using the official CLI request metadata, including compressed requests.
- A complete, non-empty summary is buffered before it reaches the CLI. Partial output is never accepted as a successful checkpoint.
- There are at most two provider attempts, a 45-second first-summary-text threshold, and a 90-second total limit. Once valid summary text is arriving, the first threshold does not discard it and restart; the total limit still applies. Failure returns a terminal error instead of triggering another five CLI stream retries. The original chat remains available.
- If the selected model is explicitly unavailable, compaction checks the **same provider's** model list. When it advertises exactly one supported text model, only the compaction request can use that model. Multiple choices, authentication errors and billing errors require user action; no other provider is contacted.
- For text compaction inputs larger than 1 MB, model availability is checked before uploading the history. An unsupported model-list endpoint is not fatal; the original model is tried normally.
- Provider speed and availability still matter. An explicit error is not a successful compaction. Retry when the provider recovers, or choose an available chat model before continuing.

## Progress, early checkpoints and model warnings

In **Zylo Settings → Connection → Context & checkpoints**:

- **Progress** is always shown for compaction in the current chat. It reports actual send/wait/summary/retry stages, elapsed time and attempts, not a fabricated percentage. Cancel stops only that compaction request; no partial summary is committed. “Summary received” is distinct from a CLI-confirmed saved checkpoint. If compaction alone uses the single available fallback model, the card names it and explicitly states that the chat model is unchanged.
- **Automatic checkpoints** are off by default. When enabled they use 80% context by default (70/80/90% selectable), or 90 completed replies in loaded history since the last checkpoint. They run only between successful turns in the visible owner window, never during another task, approval, active goal or draft. They do not apply to subagents and never send Continue. Each turn boundary is attempted at most once, including after failures/reloads. Native CLI in-turn compaction and the existing 100-turn recovery choice remain separate; provider-specific limits can still be reached within a long tool-running turn.
- **Model availability warnings** are on by default. They check the selected composer's model against the same provider's `/models`, with a one-minute cache and a five-second total lookup deadline. Checks are deduplicated and send no chat or tool requests. A model missing from the list is **not listed**, not definitively unsupported; authentication, rate limits and failed checks have separate wording. Confirmed provider model rejections are shown explicitly. Warnings never change provider, saved model, catalog or normal request bodies and do not block sending.

Progress records expire after a minute and contain only IDs, stages, timing, model names and byte counts—no prompts, summaries or credentials. Preferences and checkpoint-attempt markers are stored locally, separately from chat/provider configuration.

## Regression tests

Run the regular suite with Node 26:

```powershell
node --test tests/*.test.cjs
```

To include end-to-end tests with the installed official CLI:

```powershell
$env:ZODEX_TEST_CLI = "$env:LOCALAPPDATA\Programs\Zodex\resources\openai-cli\bin\codex.exe"
node --test tests/*.test.cjs
```

The CLI tests use isolated temporary profiles, synthetic conversations and a loopback provider. They make no paid model requests. They verify that successful compaction actually reduces the following turn's context, normal effort/model selection remain unchanged, and failed or stalled compactions preserve the original history without CLI retry loops.

For regressions affecting a particular large chat, validate with an isolated copy of its rollout as well as the synthetic suite. Never rewrite the real rollout to make compaction appear successful.
