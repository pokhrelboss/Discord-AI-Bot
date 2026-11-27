import { Client } from 'discord.js';
import * as readyEvent from '../events/ready.js';
import * as interactionCreateEvent from '../events/interactionCreate.js';
import * as messageCreateEvent from '../events/messageCreate.js';
import * as guildCreateEvent from '../events/guildCreate.js';
import * as guildDeleteEvent from '../events/guildDelete.js';
import { registerSecurityListeners } from '../events/securityListeners.js';

let registeredClient: Client | null = null;

export async function loadEvents(client: Client) {
  if (registeredClient === client) {
    return;
  }
  registeredClient = client;

  const events = [
    readyEvent,
    interactionCreateEvent,
    messageCreateEvent,
    guildCreateEvent,
    guildDeleteEvent,
  ];
  for (const evt of events) {
    client.removeAllListeners(evt.name);
    if ('once' in evt && evt.once) {
      client.once(evt.name, (...args: any[]) => (evt.execute as any)(...args));
    } else {
      client.on(evt.name, (...args: any[]) => (evt.execute as any)(...args));
    }
  }
  registerSecurityListeners(client);
}
