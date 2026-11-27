import {
  LayoutDashboard,
  Users,
  Brain,
  MessagesSquare,
  Mic,
  Hash,
  Inbox,
  Bot,
  BookOpen,
  ShieldCheck,
  ShieldAlert,
  ShoppingBag,
  BarChart3,
  FileText,
  Settings2,
} from 'lucide-react';

export const navigation = [
  {
    label: 'Workspace',
    items: [
      { name: 'Overview', href: '/dashboard', icon: LayoutDashboard },
      { name: 'Conversations', href: '/dashboard/conversations', icon: MessagesSquare },
      { name: 'Support inbox', href: '/dashboard/tickets', icon: Inbox },
      { name: 'Voice assistant', href: '/dashboard/voice', icon: Mic },
    ],
  },
  {
    label: 'Configure',
    items: [
      { name: 'Channels', href: '/dashboard/channels', icon: Hash },
      { name: 'AI models', href: '/dashboard/ai-models', icon: Bot },
      { name: 'Knowledge base', href: '/dashboard/knowledge', icon: BookOpen },
      { name: 'Memory & streaming', href: '/dashboard/memory', icon: Brain },
      { name: 'Security & Anti-Nuke', href: '/dashboard/security', icon: ShieldAlert },
      { name: 'Moderation', href: '/dashboard/moderation', icon: ShieldCheck },
      { name: 'Product catalog', href: '/dashboard/catalog', icon: ShoppingBag },
    ],
  },
  {
    label: 'Monitor',
    items: [
      { name: 'Server statistics', href: '/dashboard/stats', icon: Users },
      { name: 'Analytics', href: '/dashboard/analytics', icon: BarChart3 },
      { name: 'Activity & errors', href: '/dashboard/logs', icon: FileText },
      { name: 'Settings', href: '/dashboard/settings', icon: Settings2 },
    ],
  },
];

export const allNavigation = navigation.flatMap((group) => group.items);
