# Playbook: Choose the AI model provider (one key, ~5 minutes)

Jarvis needs an API key, not a chatbot subscription. The plain path is Anthropic for the default Claude lane, OpenRouter if you want one key that can reach many models, or OpenAI if that is already where your billing lives. Pick one to start; you can change models later without rebuilding the household.

> **Critical:** do not drive Hermes with a Claude Max or Claude Pro subscription login. Anthropic treats third-party harness use of consumer subscriptions as out of bounds, and accounts do get banned. Use API keys only. Claude Code on the owner's own subscription for Tom's coding lane is fine; that is first-party Claude Code use.

## 1. Choose the provider

1. Anthropic: open [console.anthropic.com](https://console.anthropic.com/) → **API keys** → **Create key**. Copy the key beginning `sk-ant-`.
2. OpenRouter: open [openrouter.ai/keys](https://openrouter.ai/keys) → **Create API key**. One key can route to many models, including free models when OpenRouter lists them as free.
3. OpenAI: open [platform.openai.com/api-keys](https://platform.openai.com/api-keys) → **Create new secret key**. Copy the key beginning `sk-`.

Least privilege is simple here: create one Jarvis-specific key, name it `jarvis`, and do not reuse a personal development key.

## 2. Set the model string

Jarvis reads the key from the environment and the model from Hermes config:

```sh
hermes -p jarvis config set model.default <provider>/<model>
```

Use the provider prefix:

```sh
hermes -p jarvis config set model.default anthropic/claude-sonnet-5
```

Other examples:

```sh
hermes -p jarvis config set model.default openrouter/deepseek/deepseek-chat
hermes -p jarvis config set model.default openai/gpt-5.5
```

## 3. Know the cost guard

A normal office day on mid-tier models should usually land in single-digit dollars. Heavy coding, long research, or image/video work costs more. Jarvis ships with a default `$5/day` alert cap in the Jarvis HUD under **Settings → Spend alerts**; the setup wizard stores that same cap with the `jarvis` profile. It is an alert and pause point, not a provider-side billing limit.

## 4. Hand the value to the wizard

The setup wizard (`pnpm run wizard` from the built repository root) asks for the provider key and model:

| Value | Where you got it |
|---|---|
| `ANTHROPIC_API_KEY` | Anthropic Console → API keys |
| `OPENROUTER_API_KEY` | OpenRouter → Keys |
| `OPENAI_API_KEY` | OpenAI Platform → API keys |
| `model.default` | The `provider/model` string you set above |

Only one provider key is required. Paste the one you chose into the profile's `.env`, or let the wizard do it.

## Verify

```sh
hermes -p jarvis chat -q "hello"
```

Jarvis should answer once, without asking you to log in to a consumer chatbot.

## Rotation & housekeeping

Rotate by creating a new provider key, replacing the matching env var in the `jarvis` profile `.env`, and restarting the gateway. Delete the old key in the provider console after the new one verifies. If spend jumps, lower the HUD's **Settings → Spend alerts** cap before changing models.
