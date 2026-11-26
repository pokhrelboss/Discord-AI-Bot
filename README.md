# Discord AI Bot

A Discord assistant with a management dashboard, streaming chat, live voice, support tickets, configurable knowledge retrieval, privacy controls, and owner-authorized moderation.

This repository is a clean source distribution. It contains no deployment credentials, environment files, saved conversations, customer records, product catalog, knowledge articles, personal owner information, or bundled persona/system prompt content. Prompt settings and content libraries start empty.

## Requirements

- Node.js 22.12 or newer and pnpm 12.21.0.
- Your own Discord application and bot credentials.
- Your own AI provider credential for chat or voice.
- PostgreSQL and Redis are optional for the API/bot local-store workflow. The background worker requires Redis.

## Build and run

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm build
pnpm test
```

Supply configuration through your process environment or a private deployment configuration outside version control. No environment file or populated configuration template is included.

| Variable                                                         | Purpose                                                                                                              |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN`                                                  | Your own bot token; required by the bot.                                                                             |
| `DISCORD_CLIENT_ID`                                              | Your own Discord application ID.                                                                                     |
| `DISCORD_OWNER_ID`                                               | Your own Discord account ID, configured at startup. Privileged commands fail closed when unset or invalid.           |
| `DISCORD_GUILD_ID`                                               | Optional initial server selection.                                                                                   |
| `ENCRYPTION_KEY`                                                 | A private, randomly generated 32-byte key encoded as 64 hexadecimal characters. Required before storing credentials. |
| `JWT_SECRET`                                                     | A private random signing secret. Configure a stable value for deployment.                                            |
| `OPENAI_API_KEY`                                                 | Optional OpenAI-compatible provider credential.                                                                      |
| `GEMINI_API_KEY`                                                 | Optional Gemini credential; required for Gemini voice.                                                               |
| `DEFAULT_AI_PROVIDER`, `DEFAULT_AI_MODEL`, `DEFAULT_AI_BASE_URL` | Your provider, model, and endpoint selection.                                                                        |
| `DATABASE_URL`, `REDIS_URL`                                      | Optional database and queue connection settings.                                                                     |
| `LOCAL_STORE_PATH`                                               | Optional location for a new local data store. Never point it at another installation's data.                         |

Start each service in a separate terminal after configuring its environment:

```sh
pnpm --filter @discord-ai/api start
pnpm --filter @discord-ai/dashboard start
pnpm --filter @discord-ai/bot start
```

The dashboard is available at `http://localhost:3001`, the API uses port 3000, and the bot's local control server uses port 3002. The API/control server bind to loopback by default. The dashboard's local administration mode is intended for the server operator's computer. Configure authenticated access before exposing any administration endpoint to a network.

Enable the required Discord gateway intents in your own application. Populate approved server knowledge, products, provider settings, and optional custom prompts through your own dashboard. No creator identity or relationship persona is imposed on generated replies.

## Authorization and privacy

Public slash commands expose member-facing chat, help, tickets, products, and privacy choices. Administrative handlers check the authenticated Discord account against `DISCORD_OWNER_ID`; display names, role names, and AI responses cannot grant owner permission. Restart services after changing this variable.

Voice participation requires opt-in by default. Raw audio remains in memory. Ban/kick voice actions require a short-lived confirmation from the same authenticated owner in the same session. Moderation still respects Discord permissions and role hierarchy.

Runtime data is created only when an operator runs the application. Ignore rules exclude local configuration, credentials, data stores, logs, audio, dependencies, caches, and release bundles. Keep configured installations and backups private.

## Windows portable build

On Windows x64, run `pnpm build:windows`. The packaging script creates a portable launcher with Node.js, API, bot, and dashboard. It starts with an empty `Data` directory and does not copy the builder's credentials or saved data. See [Windows instructions](windows/README.txt).

## Repository checks

```sh
pnpm audit:source
pnpm test
pnpm build
```

`audit:source` checks the tracked distribution for forbidden runtime artifacts and common credential formats. Tests use isolated temporary stores, synthetic identities, and mocked providers. They do not log in to Discord or perform live moderation.
