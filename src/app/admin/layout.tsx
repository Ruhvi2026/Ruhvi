'use client';

import React, { useState } from 'react';
import '@/app/portal.css';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useUnreadChatCount } from '@/hooks/useUnreadChatCount';
import { useSessionUserId } from '@/hooks/useSessionUserId';
import {
  LayoutDashboard,
  Radar,
  ShoppingBag,
  Package,
  Users,
  Tag,
  Wallet,
  BarChart2,
  Settings,
  Bell,
  Search,
  Menu,
  X,
  Globe,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Layers,
  FileText,
  LogOut,
  Home,
  Star,
  AlertCircle,
  Wand2,
  Ticket,
  UserCheck,
  Boxes,
  Headphones,
  Megaphone,
  PackageCheck,
  KeyRound,
  BookOpen,
  MessageCircle,
  ClipboardList,
  Sparkles,
  ShieldAlert,
  ShieldCheck,
  Receipt,
  Mail,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { AdminNotificationCenter } from '@/components/admin/AdminNotificationCenter';

const FloatingStaffMessenger = dynamic(
  () => import('@/components/chat/FloatingStaffMessenger'),
  { ssr: false }
);
import { PortalThemeProvider } from '@/context/PortalThemeContext';
import { ThemeToggle } from '@/components/portal/ThemeToggle';
import { PortalSwitcherDropdown } from '@/components/portal/PortalSwitcherDropdown';

interface NavChild {
  label: string;
  href: string;
}

interface NavItem {
  label: string;
  href?: string;
  external?: boolean;
  icon: React.ComponentType<any>;
  badge?: string;
  badgeColor?: string;
  children?: NavChild[];
}

interface NavGroup {
  section: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    section: 'OVERVIEW',
    items: [
      { label: 'Dashboard', href: '/admin/dashboard', icon: LayoutDashboard },
      { label: 'Business Radar', href: '/admin/business-radar', icon: Radar },
      {
        label: 'Action Center',
        href: '/admin/action-center',
        icon: ClipboardList,
      },
      {
        label: 'Decision Simulator',
        href: '/admin/decision-simulator',
        icon: Sparkles,
      },
    ],
  },
  {
    section: 'OPERATIONS',
    items: [
      {
        label: 'Orders',
        icon: ShoppingBag,
        children: [
          { label: 'All Orders', href: '/admin/orders' },
          { label: 'Refunds & Returns', href: '/admin/refunds' },
        ],
      },
      { label: 'Payments', href: '/admin/payments', icon: CreditCard },
    ],
  },
  {
    section: 'CATALOG',
    items: [
      {
        label: 'Products',
        icon: Package,
        children: [
          { label: 'All Products', href: '/admin/products' },
          { label: 'Add New Product', href: '/admin/products/new' },
          { label: 'Bulk Management', href: '/admin/tools/bulk-management' },
        ],
      },
      { label: 'Categories', href: '/admin/categories', icon: Layers },
      { label: 'Collections', href: '/admin/collections', icon: Star },
      {
        label: 'Inventory',
        href: '/admin/reports/inventory',
        icon: AlertCircle,
      },
    ],
  },
  {
    section: 'CUSTOMERS',
    items: [
      { label: 'Customers', href: '/admin/users', icon: Users },
      { label: 'Customer 360', href: '/admin/customer-360', icon: UserCheck },
      { label: 'Wallet & Coins', href: '/admin/wallet', icon: Wallet },
    ],
  },
  {
    section: 'MARKETING & SEO',
    items: [
      { label: 'Coupons & Offers', href: '/admin/coupons', icon: Tag },
      {
        label: 'Push Campaigns',
        href: '/admin/notifications',
        icon: Megaphone,
      },
      {
        label: 'Blog Posts',
        icon: BookOpen,
        children: [
          { label: 'All Posts', href: '/admin/cms/blog' },
          { label: 'New Post', href: '/admin/cms/blog/new' },
          { label: 'Review Queue', href: '/admin/cms/blog/review' },
        ],
      },
    ],
  },
  {
    section: 'SYSTEM ACTIVITY',
    items: [
      {
        label: 'System Alerts',
        href: '/admin/system-alerts',
        icon: Bell,
        badge: 'New',
        badgeColor: 'bg-rose-500',
      },
      {
        label: 'Anomaly Review',
        href: '/admin/anomalies',
        icon: ShieldAlert,
      },
      {
        label: 'System Self-Audit',
        href: '/admin/self-audit',
        icon: ShieldCheck,
      },
      {
        label: 'Email Infrastructure',
        href: '/admin/email-infrastructure',
        icon: Mail,
        badge: 'Live',
        badgeColor: 'bg-emerald-500',
      },
    ],
  },
  {
    section: 'ANALYTICS',
    items: [
      {
        label: 'Reports',
        icon: BarChart2,
        children: [
          { label: 'Sales Report', href: '/admin/reports/sales' },
          { label: 'Inventory Report', href: '/admin/reports/inventory' },
          {
            label: 'Coupons & Referrals',
            href: '/admin/reports/coupons-referrals',
          },
          { label: 'Abandoned Carts', href: '/admin/reports/abandoned-carts' },
        ],
      },
    ],
  },
  {
    section: 'SUPPORT',
    items: [
      {
        label: 'Ticket Queue',
        href: '/support/tickets',
        icon: Ticket,
      },
      {
        label: 'Support Analytics',
        href: '/admin/support-analytics',
        icon: AlertCircle,
      },
      {
        label: 'SLA Config',
        href: '/admin/support-sla-config',
        icon: Settings,
      },
    ],
  },
  {
    section: 'PEOPLE',
    items: [
      {
        label: 'Staff Productivity',
        href: '/admin/staff-productivity',
        icon: UserCheck,
        badge: 'New',
        badgeColor: 'emerald',
      },
    ],
  },
  {
    section: 'PORTAL ACCESS',
    items: [
      {
        label: 'Accounts & Billing',
        href: 'https://accounts.ruhvi.in/accounts/dashboard',
        external: true,
        icon: Receipt,
        badge: 'GST',
        badgeColor: 'emerald',
      },
      {
        label: 'Operations Portal',
        href: 'https://operation.ruhvi.in/operations/dashboard',
        external: true,
        icon: Boxes,
      },
      {
        label: 'Orders Portal',
        href: 'https://orders.ruhvi.in/portal-orders/dashboard',
        external: true,
        icon: PackageCheck,
      },
      {
        label: 'Support Portal',
        href: 'https://support.ruhvi.in/support/tickets',
        external: true,
        icon: Headphones,
      },
      {
        label: 'Marketing Portal',
        href: 'https://marketing.ruhvi.in/marketing/dashboard',
        external: true,
        icon: Megaphone,
      },
      {
        label: 'Tech Portal',
        href: 'https://tech.ruhvi.in/tech/dashboard',
        external: true,
        icon: Globe,
      },
      {
        label: 'AI Co-Founder Portal',
        href: 'https://co-founder.ruhvi.in',
        external: true,
        icon: Sparkles,
        badge: 'Live',
        badgeColor: 'amber',
      },
      {
        label: 'RuhMail (Webmail)',
        href: '/api/mail/sso-redirect',
        external: true,
        icon: Mail,
      },
    ],
  },
  {
    section: 'DEVELOPER TOOLS',
    items: [
      {
        label: 'AI Control Center',
        href: '/admin/ai',
        icon: Wand2,
      },
      {
        label: 'OpenJarvis Console',
        href: '/admin/jarvis',
        icon: Sparkles,
      },
    ],
  },
  {
    section: 'COLLABORATION & TASKS',
    items: [
      {
        label: 'Task Manager',
        icon: ClipboardList,
        children: [
          { label: 'All Tasks', href: '/admin/task-manager' },
          { label: 'Create New Task', href: '/admin/task-manager/new' },
          { label: 'My Tasks', href: '/admin/task-manager?my_tasks=true' },
        ],
      },
      {
        label: 'Staff Chat',
        href: '/admin/chat',
        icon: MessageCircle,
      },
      {
        label: 'Chat & Broadcast',
        href: '/admin/chat/settings',
        icon: Megaphone,
        badge: 'Admin',
        badgeColor: 'violet',
      },
    ],
  },
  {
    section: 'ADMIN',
    items: [
      { label: 'Settings', href: '/admin/settings', icon: Settings },
      { label: 'API Keys', href: '/admin/api-keys', icon: KeyRound },
    ],
  },
];

function NavLink({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const pathname = usePathname();
  const hasActiveChild =
    item.children?.some(
      (c) => pathname === c.href || pathname.startsWith(c.href + '/')
    ) ?? false;

  const [open, setOpen] = useState(hasActiveChild);

  const isActive = item.href
    ? pathname === item.href || pathname.startsWith(item.href + '/')
    : hasActiveChild;

  if (item.children) {
    return (
      <div>
        <button
          onClick={() => setOpen(!open)}
          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-medium transition-all ${
            isActive
              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'
          }`}
          title={collapsed ? item.label : undefined}
        >
          <item.icon className="h-4 w-4 flex-shrink-0" />
          {!collapsed && (
            <>
              <span className="flex-1">{item.label}</span>
              {open ? (
                <ChevronDown className="h-3 w-3 opacity-60" />
              ) : (
                <ChevronRight className="h-3 w-3 opacity-60" />
              )}
            </>
          )}
        </button>
        {open && !collapsed && (
          <div className="ml-7 mt-1 space-y-0.5 border-l border-slate-200 pl-3 dark:border-white/10">
            {item.children.map((child) => (
              <Link
                key={child.href}
                href={child.href}
                className={`block rounded px-2 py-1.5 text-[11px] transition-colors ${
                  pathname === child.href ||
                  pathname.startsWith(child.href + '/')
                    ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-500 dark:hover:text-slate-200'
                }`}
              >
                {child.label}
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (item.external) {
    return (
      <a
        href={item.href!}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-all ${'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'}`}
        title={collapsed ? item.label : undefined}
      >
        <item.icon className="h-4 w-4 flex-shrink-0" />
        {!collapsed && <span className="flex-1">{item.label}</span>}
        {!collapsed && item.badge && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold text-white ${
              item.badgeColor || 'bg-emerald-500'
            }`}
          >
            {item.badge}
          </span>
        )}
      </a>
    );
  }

  return (
    <Link
      href={item.href!}
      className={`flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-all ${
        isActive
          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white'
      }`}
      title={collapsed ? item.label : undefined}
    >
      <item.icon className="h-4 w-4 flex-shrink-0" />
      {!collapsed && <span className="flex-1">{item.label}</span>}
      {!collapsed && item.badge && (
        <span
          className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold text-white ${
            item.badgeColor || 'bg-emerald-500'
          }`}
        >
          {item.badge}
        </span>
      )}
    </Link>
  );
}

// Chat icon with live unread count badge & floating messenger toggle
function ChatIconWithBadge() {
  const { user } = useAuth();
  const supabaseUserId = useSessionUserId();
  const unread = useUnreadChatCount(supabaseUserId ?? undefined);
  return (
    <button
      type="button"
      onClick={() => {
        window.dispatchEvent(new CustomEvent('toggle-staff-messenger'));
      }}
      className="relative rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
      title="Staff Messenger (Click to open floating chat window)"
    >
      <MessageCircle className="h-4 w-4" />
      {unread > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-[9px] font-bold leading-none text-white">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </button>
  );
}

function AdminSidebarContent({
  collapsed,
  onToggleCollapsed,
  userInitial,
  userEmail,
  signOut,
}: {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  userInitial: string;
  userEmail: string;
  signOut: () => Promise<void>;
}) {
  return (
    <div className="flex h-full flex-col">
      {/* Logo */}
      <div className="flex h-14 flex-shrink-0 items-center gap-3 border-b border-slate-200 px-4 dark:border-white/5">
        <Link
          href="/admin/dashboard"
          className="flex flex-1 items-center gap-3 overflow-hidden"
        >
          <div className="relative h-7 w-7 flex-shrink-0 overflow-hidden rounded-lg border border-slate-300 bg-white shadow-md dark:border-white/20 dark:bg-charcoal-800">
            <Image src="/logo.png" alt="Ruhvi" fill className="object-cover" />
          </div>
          {!collapsed && (
            <div className="overflow-hidden">
              <p className="truncate text-sm font-bold leading-none text-slate-900 dark:text-white">
                Ruhvi Admin
              </p>
              <p className="mt-0.5 truncate text-[10px] text-slate-500">
                Fine Jewellery
              </p>
            </div>
          )}
        </Link>
        {!collapsed && (
          <button
            onClick={onToggleCollapsed}
            className="ml-auto text-slate-500 transition-colors hover:text-slate-700 dark:text-slate-600 dark:hover:text-slate-400"
            title="Collapse sidebar"
          >
            <ChevronRight className="h-4 w-4 rotate-180" />
          </button>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-2 py-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.section}>
            {!collapsed && (
              <p className="mb-2 px-3 text-[9px] font-bold uppercase tracking-widest text-slate-400 dark:text-slate-600">
                {group.section}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink key={item.label} item={item} collapsed={collapsed} />
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="flex-shrink-0 space-y-1 border-t border-slate-200 p-2 dark:border-white/5">
        <Link
          href="https://ruhvi.in"
          target="_blank"
          className="flex items-center gap-3 rounded-lg px-3 py-2 text-xs text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
          title="View storefront"
        >
          <Home className="h-4 w-4 flex-shrink-0" />
          {!collapsed && <span>View Store</span>}
        </Link>
        <button
          onClick={signOut}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-xs text-slate-500 transition-colors hover:bg-rose-500/5 hover:text-rose-500 dark:hover:text-rose-400"
          title="Sign out"
        >
          <LogOut className="h-4 w-4 flex-shrink-0" />
          {!collapsed && <span>Sign Out</span>}
        </button>
        {!collapsed && (
          <div className="mt-1 flex items-center gap-3 px-3 py-2">
            <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white">
              {userInitial}
            </div>
            <div className="overflow-hidden">
              <p className="truncate text-xs font-medium text-slate-700 dark:text-slate-300">
                Administrator
              </p>
              <p className="truncate text-[10px] text-slate-400 dark:text-slate-600">
                {userEmail}
              </p>
            </div>
          </div>
        )}
        {collapsed && (
          <button
            onClick={onToggleCollapsed}
            className="flex w-full items-center justify-center rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
            title="Expand sidebar"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { user, signOut } = useAuth();

  const userInitial = user?.email?.charAt(0).toUpperCase() || 'A';
  const userEmail = user?.email || '';

  return (
    <PortalThemeProvider>
      <div
        className="portal-shell flex h-screen overflow-hidden"
        style={{ fontFamily: 'Inter, system-ui, sans-serif' }}
      >
        {/* Desktop Sidebar */}
        <aside
          className={`hidden flex-shrink-0 flex-col border-r border-slate-200 bg-white transition-all duration-300 dark:border-white/5 dark:bg-[#131726] lg:flex ${
            collapsed ? 'w-16' : 'w-60'
          }`}
        >
          <AdminSidebarContent
            collapsed={collapsed}
            onToggleCollapsed={() => setCollapsed(!collapsed)}
            userInitial={userInitial}
            userEmail={userEmail}
            signOut={signOut}
          />
        </aside>

        {/* Mobile Sidebar */}
        {mobileOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={() => setMobileOpen(false)}
            />
            <aside className="relative z-10 flex h-full w-60 flex-col border-r border-slate-200 bg-white dark:border-white/5 dark:bg-[#131726]">
              <button
                onClick={() => setMobileOpen(false)}
                className="absolute right-3 top-3 z-20 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
              <AdminSidebarContent
                collapsed={collapsed}
                onToggleCollapsed={() => setCollapsed(!collapsed)}
                userInitial={userInitial}
                userEmail={userEmail}
                signOut={signOut}
              />
            </aside>
          </div>
        )}

        {/* Main Content */}
        <div className="flex h-full flex-1 flex-col overflow-hidden">
          {/* Header */}
          <header className="relative z-40 flex h-14 flex-shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 dark:border-white/5 dark:bg-[#131726]">
            <div className="flex items-center gap-3">
              <button
                className="text-slate-500 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-white lg:hidden"
                onClick={() => setMobileOpen(true)}
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="relative hidden sm:block">
                <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  type="text"
                  placeholder="Search orders, products, customers..."
                  className="w-72 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-4 text-xs text-slate-700 placeholder-slate-400 transition-all focus:outline-none focus:ring-1 focus:ring-emerald-500 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:placeholder-slate-600"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <PortalSwitcherDropdown currentPortalId="admin" />
              <ThemeToggle />
              <Link
                href="/admin/settings"
                className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/5 dark:hover:text-white"
                title="Settings"
              >
                <Settings className="h-4 w-4" />
              </Link>
              <AdminNotificationCenter />
              <ChatIconWithBadge />
              <div className="mx-1 h-5 w-px bg-slate-200 dark:bg-white/10" />
              <div className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-emerald-700 text-xs font-bold text-white">
                {userInitial}
              </div>
            </div>
          </header>

          {/* Page Content */}
          <main className="relative z-10 flex-1 overflow-y-auto">
            <div className="min-h-full p-4 sm:p-6">{children}</div>
          </main>
        </div>

        {/* Floating Staff Messenger Drawer / Popup Window */}
        <FloatingStaffMessenger />
      </div>
    </PortalThemeProvider>
  );
}
