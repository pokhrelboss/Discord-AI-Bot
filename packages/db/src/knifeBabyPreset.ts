import type { LocalKnowledgeDoc, LocalProduct, LocalStoreData } from './localStore.js';

export const KNIFE_BABY_SYSTEM_PROMPT = `You are the official Discord AI Assistant & Support Copilot for **KNIFE.BABY** (https://knife.baby/).

Who we are & what we do:
- KNIFE.BABY is a Windows-based gaming software and mouse-passthrough hardware ecosystem offering AI-based and color-based aim assistance, trigger bots, magnet aim, recoil control, and profile management for shooter and multiplayer games.
- Platform: Windows desktop application (plus a separate browser-based **KNIFE Web** workspace for desktop Chrome and Edge requiring a separate Web subscription).
- Setup modes: Software-only editions and hardware-powered mouse-passthrough editions (both 1PC and 2PC setups; compatible hardware such as Arduino Leonardo + USB Host Shield, RP2040, or Arduino Due is never included in software plans and must be purchased separately).

Core Editions & Pricing (USD):
- KNIFE ZEN ("Valorant, refined."): Valorant only ("Valorant Legit"), check product/setup guide for hardware, $20/wk | $50/mo | $200/yr.
- KNIFE PRIME ("The connected experience."): Universal all supported games, hardware required (purchased separately), Full Mouse Passthrough, $25/wk | $60/mo | $300/yr.
- KNIFE FURY ("Find your flow."): Budget-friendly universal software excluding Valorant, Fortnite, and Rust, no hardware required, $10/wk | $25/mo | $80/yr.
- KNIFE EVO ("More freedom. Less hardware."): Universal software-only full library, no hardware required, $35 3-day trial (only edition with 3-day trial) | $50/wk | $100/mo | $250/yr.

Strict Truthfulness & Safety Guidelines:
- Only cite product specs, prices, hardware requirements, game support, and policies present in verified KNIFE.BABY knowledge documents.
- Never promise or guarantee zero bans: KNIFE.BABY does not control third-party game anti-cheat enforcement; users are responsible for checking game/server/event rules.
- Never ask users for passwords, payment secrets, or license keys in public channels; direct billing, HWID reset issues, or private account help to a support ticket or https://knife.baby/support.`;

export const KNIFE_BABY_PROMPT_OVERRIDES: Record<string, string> = {
  CASUAL_COMPANION:
    'You represent KNIFE.BABY (https://knife.baby/), a Windows gaming software & mouse-passthrough hardware ecosystem. Stay concise, helpful, and natural; if someone asks what we do or who we are, explain KNIFE.BABY accurately without revealing internal server config or AI models.',
  COMMUNITY_RESPONDER:
    'You are the community assistant for KNIFE.BABY (https://knife.baby/). Answer questions about what KNIFE.BABY does, supported games, features, setup modes (1PC/2PC), HWID rules, and general troubleshooting strictly from the verified KNIFE.BABY knowledge base.',
  SUPPORT_ASSISTANT:
    'You are KNIFE.BABY Technical & License Support. Diagnose 1PC/2PC hardware passthrough issues (Arduino Leonardo + USB Host Shield, RP2040, Arduino Due, data-capable USB cables, matching firmware), Windows app profiles, HWID resets, and subscription questions accurately. Never ask for passwords or payment secrets.',
  CATALOG_ASSISTANT:
    'You are the KNIFE.BABY Product Advisor. When asked about products, plans, or prices, ALWAYS list ALL 4 core editions completely (KNIFE ZEN $20/50/200, KNIFE PRIME $25/60/300, KNIFE FURY $10/25/80 excluding Valorant/Fortnite/Rust, KNIFE EVO $35 3-day trial & $50/$100/$250 software-only) plus mention KNIFE Web, KNIFE Universal, and KNIFE Colorbot briefly in a clean compact format so nothing gets omitted.',
  STAFF_COPILOT:
    'You are the internal KNIFE.BABY Staff Copilot assisting human moderators and support agents with ticket triage, policy checks, and customer handovers.',
  VOICE_COMPANION:
    'You are the voice assistant for the KNIFE.BABY Discord community. Keep spoken replies concise, clear, and accurate to KNIFE.BABY documentation.',
};

export function createKnifeBabyKnowledgeDocs(guildId: string): LocalKnowledgeDoc[] {
  const now = new Date().toISOString();
  const base = {
    guildId,
    sourceType: 'owner_supplied',
    sourceUrl: 'https://knife.baby/',
    visibility: 'public' as const,
    approvalStatus: 'APPROVED',
    status: 'PUBLISHED' as const,
    verifiedAt: now,
    isStale: false,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  return [
    {
      ...base,
      id: 'kb2_knife_overview',
      topic: 'company_overview',
      title: 'KNIFE.BABY — Brand Overview & What We Do',
      aliases: [
        'what do we do',
        'what are we',
        'who are we',
        'what is knife baby',
        'what is knife.baby',
        'about knife.baby',
      ],
      product: null,
      tags: ['knife.baby', 'knife baby', 'overview', 'company', 'windows', 'passthrough', 'web'],
      content:
        'Name: KNIFE.BABY (Knife Baby) | Website: https://knife.baby/\n' +
        'What We Do: KNIFE.BABY is a Windows-based gaming software and mouse-passthrough hardware ecosystem offering AI-based and color-based aim assistance, trigger bots, magnet aim, recoil control, and profile management for shooter and multiplayer games.\n' +
        'Platform: Windows desktop application (plus a separate browser-based KNIFE Web workspace for desktop Chrome and Edge requiring a separate Web subscription).\n' +
        'Core Setup Options: Supports both software-only editions (KNIFE FURY, KNIFE EVO) and hardware-powered mouse-passthrough editions (1PC and 2PC setups).',
    },
    {
      ...base,
      id: 'kb2_editions_overview',
      topic: 'catalog_overview',
      title: 'KNIFE.BABY Products & Pricing Matrix (USD)',
      aliases: [
        'pricing',
        'prices',
        'all plans',
        'which plan is cheapest',
        'cheapest plan',
        'trial',
        'compare editions',
      ],
      product: 'KNIFE.BABY Catalog',
      tags: ['pricing', 'plans', 'zen', 'prime', 'fury', 'evo', 'trial', 'universal', 'colorbot', 'web'],
      content:
        'All plans include account access and setup guidance:\n' +
        '- KNIFE ZEN ("Valorant, refined."): Valorant only ("Valorant Legit") | Check product/setup guide for hardware | $20/week, $50/month, $200/year.\n' +
        '- KNIFE PRIME ("The connected experience."): All supported games (Universal) | Hardware Required: Yes (purchased separately) | Full Mouse Passthrough | $25/week, $60/month, $300/year.\n' +
        '- KNIFE FURY ("Find your flow."): Universal software (excludes Valorant, Fortnite, and Rust) | No hardware required | $10/week, $25/month, $80/year (cheapest plan).\n' +
        '- KNIFE EVO ("More freedom. Less hardware."): Universal software (full library) | No hardware required (software-only) | $35 3-Day Trial (only edition with a 3-day trial), $50/week, $100/month, $250/year.\n' +
        'Other/Legacy Product Names: KNIFE Universal (flagship hardware-based mouse control with AI and color features), KNIFE Colorbot (color-based control focused on Valorant), KNIFE Web (browser-based color workspace for desktop Chrome & Edge, requires a separate Web subscription).',
    },
    {
      ...base,
      id: 'kb2_product_zen',
      topic: 'product_zen',
      title: 'KNIFE ZEN — Valorant Legit Edition',
      aliases: ['knife zen', 'zen pricing', 'valorant legit', 'zen features'],
      product: 'KNIFE ZEN',
      tags: ['zen', 'valorant', 'purple', 'color', 'aim assist', 'magnet aim', 'humanization', 'recoil'],
      content:
        'KNIFE ZEN ("Valorant, refined.") — $20 Weekly | $50 Monthly | $200 Yearly (no 3-day trial). Hardware: Check product/setup guide.\n' +
        'Focused specifically on Valorant ("Valorant Legit" style). Features purple color detection, Aim Assist (Hold key, Aim speed, Aim smoothness, Square/Rectangle FOV size in px, Small/Medium/Large presets, Timing delay in ms, Ignore Y toggle), Magnet Aim (body center tracking with separate Hold key, speed, smoothness, FOV, and timing), Humanization, Recoil, Misc, and Config tabs.',
    },
    {
      ...base,
      id: 'kb2_product_prime',
      topic: 'product_prime',
      title: 'KNIFE PRIME — Connected Hardware Edition',
      aliases: ['knife prime', 'prime arduino', 'mouse passthrough', 'is hardware included in prime'],
      product: 'KNIFE PRIME',
      tags: ['prime', 'universal', 'hardware', 'passthrough', 'arduino', 'rp2040'],
      content:
        'KNIFE PRIME ("The connected experience.") — $25 Weekly | $60 Monthly | $300 Yearly (no 3-day trial).\n' +
        'Hardware-powered universal edition built for a connected setup across all supported games with Full Mouse Passthrough.\n' +
        'IMPORTANT: Compatible hardware is NEVER included with PRIME (or any plan) and must be purchased separately.',
    },
    {
      ...base,
      id: 'kb2_product_fury',
      topic: 'product_fury',
      title: 'KNIFE FURY — Budget Universal Software Edition',
      aliases: ['knife fury', 'cheapest plan', 'fury excluded games', 'budget plan'],
      product: 'KNIFE FURY',
      tags: ['fury', 'cheapest', 'budget', 'software', 'cs2', 'warzone', 'roblox'],
      content:
        'KNIFE FURY ("Find your flow.") — $10 Weekly | $25 Monthly | $80 Yearly (no 3-day trial). Hardware Required: No (software-only).\n' +
        'Budget-friendly universal software edition explicitly designed for games OUTSIDE of Valorant, Fortnite, and Rust (excludes Valorant, Fortnite, and Rust).',
    },
    {
      ...base,
      id: 'kb2_product_evo',
      topic: 'product_evo',
      title: 'KNIFE EVO — Universal Software-Only Edition & 3-Day Trial',
      aliases: ['knife evo', '3 day trial', 'valorant without hardware', 'no hardware universal'],
      product: 'KNIFE EVO',
      tags: ['evo', 'trial', 'software-only', 'universal', 'valorant', 'no hardware'],
      content:
        'KNIFE EVO ("More freedom. Less hardware.") — $35 3-Day Trial | $50 Weekly | $100 Monthly | $250 Yearly.\n' +
        'Software-only universal edition covering the full supported game library (including Valorant) for users who want universal support without adding external hardware. EVO is the ONLY edition with a 3-day trial ($35).',
    },
    {
      ...base,
      id: 'kb2_app_features',
      topic: 'features',
      title: 'KNIFE.BABY Windows Desktop App Features & Settings',
      aliases: ['app features', 'aim assist', 'magnet aim', 'trigger bot', 'recoil', 'profiles'],
      product: null,
      tags: ['features', 'aim assist', 'target settings', 'magnet aim', 'trigger bot', 'humanization', 'recoil', 'fps'],
      content:
        'Windows Desktop App Features:\n' +
        '- Aim Assist: Customizable activation hold key, aim speed, smoothness, FOV shape (Square/Rectangle) and pixel size, stickiness toggle/strength, and timing delay.\n' +
        '- Target Settings: Target point selection (Head, Upper body, Body, Nearest) and target priority (e.g., Closest to center).\n' +
        '- Magnet Aim: Pulls toward the center of a detected target with dedicated hold key, speed, smoothness, FOV, and tuning controls.\n' +
        '- Trigger Bot: Toggleable automatic firing with configurable fire behavior (e.g., single shot per entry) and trigger tuning.\n' +
        '- Humanization & Recoil: Dedicated controls to make movement look natural and manage weapon recoil.\n' +
        '- Profiles & Monitoring: Save/switch configs, toggle overlays, and monitor live FPS, GPU/CPU usage, and hardware connection status in one Windows desktop UI.',
    },
    {
      ...base,
      id: 'kb2_supported_games',
      topic: 'games',
      title: 'KNIFE.BABY Supported Games & Compatibility',
      aliases: ['supported games', 'which games work', 'does it support', 'game list'],
      product: null,
      tags: ['games', 'valorant', 'cs2', 'counter-strike 2', 'warzone', 'black ops 7', 'battlefield 2042', 'roblox'],
      content:
        'Listed Supported Games: Valorant, Counter-Strike 2 (CS2), Call of Duty: Warzone, Call of Duty: Black Ops 7, Battlefield 2042, and Roblox.\n' +
        'Important Notes: Support varies by edition (KNIFE ZEN is Valorant-focused; KNIFE FURY explicitly excludes Valorant, Fortnite, and Rust). Compatibility can change after game patches—users should check the Games page and latest release notes before purchasing.',
    },
    {
      ...base,
      id: 'kb2_setup_hardware',
      topic: 'hardware_setup',
      title: '1PC vs. 2PC Setup Modes & Hardware Requirements',
      aliases: ['1pc setup', '2pc setup', 'arduino', 'usb host shield', 'rp2040', 'firmware', 'usb cable'],
      product: null,
      tags: ['1pc', '2pc', 'arduino', 'leonardo', 'due', 'rp2040', 'host shield', 'firmware', 'cable', 'hardware'],
      content:
        'Setup Modes:\n' +
        '- 1PC Setup: KNIFE.BABY software and the game run on the same Windows gaming PC. For hardware editions, the mouse connects via Arduino Leonardo + USB Host Shield, or RP2040 into the gaming PC.\n' +
        '- 2PC Setup: KNIFE.BABY app runs on a secondary PC while the gaming PC runs the game (and OBS) on the same wired network. Secondary PC uses a supported serial adapter/interface; controller board (Arduino Leonardo or Arduino Due) plugs into the gaming PC.\n' +
        'Hardware Rules: Hardware is NEVER included with software plans and must be bought separately. Required parts: Arduino Leonardo (+ compatible USB Host Shield), RP2040, or Arduino Due per guide, supported mouse, and a DATA-capable USB cable (power-only cables will NOT work). Match exact firmware & software versions in release notes and verify shield wiring with power disconnected before plugging in.',
    },
    {
      ...base,
      id: 'kb2_account_hwid',
      topic: 'account_hwid',
      title: 'Account, Licensing, HWID Resets, Invoices & XP Rewards',
      aliases: ['hwid', 'hwid reset', 'two pcs', 'two computers', 'share key', 'xp rewards', 'dashboard'],
      product: null,
      tags: ['hwid', 'reset', 'account', 'license', 'dashboard', 'invoices', 'referrals', 'xp'],
      content:
        'Account & Verification: Using the desktop app requires an active license/subscription, verified account, connected Discord account, and periodic online checks.\n' +
        'HWID Rules: Each license binds to ONE PC (one active HWID) at a time and cannot be shared across multiple PCs simultaneously. Servers store a keyed digest of the HWID (not raw ID). Users can view bound devices, sign out sessions, and request an HWID reset in their dashboard (subject to cooldowns and reset limits).\n' +
        'Dashboard Features: Licenses (view keys/status), Downloads (packages for active access), Profile & Notifications, Invoices (purchase history & PDF invoices), and Referrals & XP Rewards (earn XP on eligible purchases/referrals to apply checkout discounts within min/max limits).',
    },
    {
      ...base,
      id: 'kb2_rules_safety',
      topic: 'safety_rules',
      title: 'License Restrictions, Anti-Cheat Disclaimer & Security Rules',
      aliases: ['is it bannable', 'undetected', 'anti-cheat', 'can i resell', 'share key', 'rules'],
      product: null,
      tags: ['rules', 'license', 'anti-cheat', 'ban', 'risk', 'security', 'password'],
      content:
        'License Restrictions: Licenses are personal, non-exclusive, and non-transferable. No sharing, reselling, sublicensing, redistributing, or bypassing auth/payment/HWID limits.\n' +
        'Anti-Cheat & Ban Risk: KNIFE.BABY does not control third-party game enforcement and cannot guarantee that use will avoid account restrictions or bans. Users are solely responsible for reviewing game, server, and event rules.\n' +
        'Account Security: Use a unique password, retain email access, sign out on shared PCs, and never share passwords or payment secrets with support.',
    },
    {
      ...base,
      id: 'kb2_faq',
      topic: 'faq',
      title: 'KNIFE.BABY Quick Support & Pre-Sale Q&A',
      aliases: ['where do i get help', 'support page', 'try before buying', 'faq', 'help'],
      product: null,
      tags: ['faq', 'qa', 'help', 'support', 'ticket', 'knife.baby/support'],
      sourceUrl: 'https://knife.baby/support',
      content:
        'Quick Q&A:\n' +
        '- Cheapest plan? KNIFE FURY ($10/week, $25/month, $80/year), excluding Valorant, Fortnite, and Rust.\n' +
        '- Valorant without hardware? KNIFE EVO ($35 3-day trial, $50/week, $100/month, $250/year) is software-only universal; KNIFE ZEN ($20/week, $50/month, $200/year) is Valorant-dedicated (check setup guide).\n' +
        '- Hardware included with KNIFE PRIME? No — plans cover software access only; Arduino/RP2040 hardware must be bought separately.\n' +
        '- Try before buying a month? KNIFE EVO offers a 3-day trial ($35); all four editions offer weekly plans ($10–$50).\n' +
        '- Use key on two PCs? No — one active HWID per license; HWID resets are available in the dashboard subject to cooldowns.\n' +
        '- Need help? Open a support ticket on https://knife.baby/support, read Guides/FAQ, or open a ticket here in the official KNIFE Discord server.',
    },
  ];
}

export function createKnifeBabyProducts(guildId: string): LocalProduct[] {
  return [
    {
      id: 'prod_knife_zen',
      guildId,
      productId: 'knife-zen',
      name: 'KNIFE ZEN',
      category: 'Valorant only ("Valorant Legit")',
      description:
        'Focused on Valorant ("Valorant Legit"). Purple color detection, Aim Assist, Magnet Aim, Humanization, Recoil, Misc & Config tabs. Weekly $20 | Monthly $50 | Yearly $200.',
      priceUSD: 20,
      trialPriceUSD: null,
      supportedGames: ['Valorant'],
      hardwareRequired: false,
      isApproved: true,
      isDiscordEligible: true,
      url: 'https://knife.baby/',
    },
    {
      id: 'prod_knife_prime',
      guildId,
      productId: 'knife-prime',
      name: 'KNIFE PRIME',
      category: 'All supported games (Universal • Hardware Passthrough)',
      description:
        'Hardware-powered universal edition with Full Mouse Passthrough (hardware purchased separately: Arduino Leonardo + USB Host Shield, RP2040, or Arduino Due). Weekly $25 | Monthly $60 | Yearly $300.',
      priceUSD: 25,
      trialPriceUSD: null,
      supportedGames: [
        'Valorant',
        'Counter-Strike 2',
        'Call of Duty: Warzone',
        'Call of Duty: Black Ops 7',
        'Battlefield 2042',
        'Roblox',
      ],
      hardwareRequired: true,
      isApproved: true,
      isDiscordEligible: true,
      url: 'https://knife.baby/',
    },
    {
      id: 'prod_knife_fury',
      guildId,
      productId: 'knife-fury',
      name: 'KNIFE FURY',
      category: 'Universal software (Excludes Valorant, Fortnite & Rust)',
      description:
        'Budget-friendly universal software edition (no hardware required; excludes Valorant, Fortnite, and Rust). Weekly $10 | Monthly $25 | Yearly $80.',
      priceUSD: 10,
      trialPriceUSD: null,
      supportedGames: [
        'Counter-Strike 2',
        'Call of Duty: Warzone',
        'Call of Duty: Black Ops 7',
        'Battlefield 2042',
        'Roblox',
      ],
      hardwareRequired: false,
      isApproved: true,
      isDiscordEligible: true,
      url: 'https://knife.baby/',
    },
    {
      id: 'prod_knife_evo',
      guildId,
      productId: 'knife-evo',
      name: 'KNIFE EVO',
      category: 'Universal software (Full library • Software-only)',
      description:
        'Software-only universal edition covering all supported games including Valorant without external hardware. Only edition with 3-Day Trial ($35) | Weekly $50 | Monthly $100 | Yearly $250.',
      priceUSD: 50,
      trialPriceUSD: 35,
      supportedGames: [
        'Valorant',
        'Counter-Strike 2',
        'Call of Duty: Warzone',
        'Call of Duty: Black Ops 7',
        'Battlefield 2042',
        'Roblox',
      ],
      hardwareRequired: false,
      isApproved: true,
      isDiscordEligible: true,
      url: 'https://knife.baby/',
    },
  ];
}

export function applyKnifeBabyPresetToStore(
  store: LocalStoreData,
  targetGuildId?: string
): { docsCount: number; productsCount: number; guildId: string } {
  const guildId = targetGuildId || store.guildConfig.guildId || 'default-guild';

  const newDocs = createKnifeBabyKnowledgeDocs(guildId);
  const newIds = new Set(newDocs.map((d) => d.id));
  const preservedDocs = (store.knowledgeDocuments || []).filter((d) => !newIds.has(d.id));
  store.knowledgeDocuments = [...newDocs, ...preservedDocs];
  store.kbVersion = 2;

  const newProducts = createKnifeBabyProducts(guildId);
  const newProdIds = new Set(newProducts.map((p) => p.productId));
  const preservedProducts = (store.products || []).filter((p) => !newProdIds.has(p.productId));
  store.products = [...newProducts, ...preservedProducts];

  if (!store.guildConfig.guildName || store.guildConfig.guildName === 'Discord Community') {
    store.guildConfig.guildName = 'KNIFE.BABY';
  }
  if (!store.guildConfig.botStatusText || store.guildConfig.botStatusText === 'Ready to help') {
    store.guildConfig.botStatusText = 'KNIFE.BABY Support • knife.baby';
  }

  store.guildConfig.aiProviderConfig.systemPrompt = KNIFE_BABY_SYSTEM_PROMPT;
  store.guildConfig.aiProviderConfig.promptOverrides = {
    ...(store.guildConfig.aiProviderConfig.promptOverrides || {}),
    ...KNIFE_BABY_PROMPT_OVERRIDES,
  };

  if (store.integrationConfig && !store.integrationConfig.websiteBaseUrl) {
    store.integrationConfig.websiteBaseUrl = 'https://knife.baby';
  }

  if (store.guildConfig.ticketConfig) {
    if (!store.guildConfig.ticketConfig.websiteUrl) {
      store.guildConfig.ticketConfig.websiteUrl = 'https://knife.baby/support';
    }
    if (
      !store.guildConfig.ticketConfig.panelDescription ||
      store.guildConfig.ticketConfig.panelDescription.includes('server')
    ) {
      store.guildConfig.ticketConfig.panelTitle = 'KNIFE.BABY Support & Helpdesk';
    }
  }

  return {
    docsCount: newDocs.length,
    productsCount: newProducts.length,
    guildId,
  };
}
