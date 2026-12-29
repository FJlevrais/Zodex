# Local providers and models

Open the composer's reasoning/model menu, then **Provider**. Saved connections
appear there with their endpoint and a checkmark. Select a provider to use its
saved default model. The existing **Model** submenu still changes models for
the current connection. **Add custom provider…** and **Manage providers & models…**
are available in the same menu; Ctrl+Shift+M still opens the searchable picker.
The sidebar continues to include chats created with other providers; changing a
connection does not make older conversations disappear behind a provider filter.

## Custom endpoints

- Enter the exact API base URL (for example `https://example.test/team/v1`), API
  key and provider name. Keep group/tenant path components in the URL.
- Use **Detect models**, or enter an exact model ID and Apply if `/models` is not
  supported. Detection does not guess a different root or group endpoint.
- Custom catalogs never inherit Xingchi's model aliases. Identical model IDs
  at two providers do not make the providers interchangeable.
- The bundled official CLI requires the **OpenAI Responses API**. A provider
  offering only Chat Completions cannot be used by this CLI. The form and API
  explain this instead of saving a connection that cannot start.
- Leaving the key blank retains a saved key only at that same endpoint. Changing
  the endpoint never sends the previous endpoint's key to the new service.
- Connection saves are staged and rolled back on write failures. Each request
  keeps one endpoint/credential snapshot throughout any retries.

Finish/stop running tasks and pending approvals before switching providers.
All local threads use the same relay. Provider changes apply there immediately
while idle, including when both providers use the same model ID. There is no
queued worker restart. Chat history, approval preferences, Copilot and remote
hosts are not reset. Starting a new local turn is blocked during the change.

## Existing-chat compatibility

The official CLI stores a provider ID in each rollout and forbids changing that
ID on resume. Merely changing `config.toml` or restarting the worker is therefore
insufficient: an old chat can otherwise keep contacting its old provider.

Zodex explicitly configures each local start/resume/fork to use its loopback
relay and the selected connection. On resume it retains the CLI-required stored
ID, but replaces that key's endpoint, protocol and authentication transport for
the request. New chats and forks use the actual selected provider ID. The relay
supplies only the selected provider's credentials. No rollout is rewritten or
bulk-migrated and no credentials are placed in routing markers.

An explicit provider change uses the model selected with that connection on the
next turn of each loaded chat, including its native collaboration-mode settings.
Successful per-chat routing markers prevent later same-provider resumes from
resetting a chat's own model to the global default. A failed runtime lookup stops
the local start/resume/fork/turn instead of falling back to a stale provider.
Apart from the first turn after an explicit connection change, native turn
parameters remain unchanged. Model-setting, tool and approval requests are not
rewritten; remote hosts are outside this local routing policy.

## Regression checks

```powershell
$env:ZODEX_TEST_CLI="$env:LOCALAPPDATA\Programs\Zodex\resources\openai-cli\bin\codex.exe"
node --test tests/provider*.test.cjs
```

Tests use synthetic loopback providers and isolated CLI profiles. They verify
old-chat resume, fork and new-chat routing, distinct credentials, same-ID provider
switches and already-loaded chats without restarting the worker, including
collaboration-mode model selection. They also check native menu actions, manual
models, missing catalogs, idle guards, remote/Copilot isolation and idempotent
packaged hooks. No real provider receives a generated test turn.
