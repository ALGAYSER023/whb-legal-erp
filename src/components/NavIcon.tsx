import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  BarChart3,
  BookOpen,
  CalendarDays,
  Check,
  FileText,
  FolderOpen,
  LayoutDashboard,
  PenLine,
  ReceiptText,
  Scale,
  ScrollText,
  Settings,
  ShieldCheck,
  Smartphone,
  Trees,
  UserRound,
  Users,
  UsersRound,
  Wallet,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  folder: FolderOpen,
  calendar: CalendarDays,
  users: Users,
  archive: Archive,
  cash: Wallet,
  report: BarChart3,
  scale: Scale,
  tree: Trees,
  book: BookOpen,
  mobile: Smartphone,
  settings: Settings,
  shield: ShieldCheck,
  file: FileText,
  pen: PenLine,
  stamp: ScrollText,
  receipt: ReceiptText,
  check: Check,
  user: UserRound,
  team: UsersRound,
};

export default function NavIcon({ name, size = 18 }: { name: string; size?: number }) {
  const Icon = ICONS[name] || LayoutDashboard;
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" />;
}
