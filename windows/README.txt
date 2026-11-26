Discord AI Bot - Windows x64

Extract the complete portable ZIP to a writable folder. No credentials, environment files,
server data, knowledge base, product catalog, or custom persona prompts are included.
Before starting, supply your own runtime settings in Data/config.env (create it yourself):
DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_OWNER_ID, ENCRYPTION_KEY and JWT_SECRET.
AI chat also requires your own provider credential and model selection.
DISCORD_OWNER_ID must be your own authenticated Discord account ID. Privileged actions
are denied when it is unset. Never distribute the Data folder after configuring it.
Run Discord AI Bot Server.exe. The dashboard runs on http://localhost:3001.
Close hides to tray; choose Exit to stop. Startup registration is optional.
Keep the server awake with internet access. Stop other copies using the same bot account.
The launcher bundles Node.js. Windows 10/11 x64 or Windows Server 2016+ desktop,
.NET Framework 4.8, and the Microsoft Visual C++ x64 runtime are required.
Logs, runtime data and release archives are local-only and must not be committed.
