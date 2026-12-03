import type { LucideIcon } from 'lucide-react';
import {
  Archive,
  BookOpen,
  CalendarDays,
  Check,
  FileText,
  FolderOpen,
  LayoutDashboard,
  PenLine,
  ReceiptText,
  Scale,
  Settings,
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
  scale: Scale,
  tree: Trees,
  book: BookOpen,
  mobile: Smartphone,
  settings: Settings,
  file: FileText,
  pen: PenLine,
  receipt: ReceiptText,
  check: Check,
  user: UserRound,
  team: UsersRound,
};

export default function NavIcon({ name, size = 18 }: { name: string; size?: number }) {
  const Icon = ICONS[name] || LayoutDashboard;
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" />;
}
