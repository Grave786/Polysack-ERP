import { useState, useEffect, useCallback } from 'react';
import { NavLink } from 'react-router-dom';
import {
    LayoutDashboard,
    Database,
    Factory,
    ShieldCheck,
    Boxes,
    CheckSquare,
    CreditCard,
    Receipt,
    ShoppingBag,
    Contact,
    Truck,
    UserCheck,
    BarChart3,
    Settings,
    Users,
    Building2,
    X
} from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { hasModulePermission, checkIsSuperAdmin, hasApprovalPermission } from '../../utils/permissionUtils';
import axiosInstance from '../../api/axiosInstance';

const SIDEBAR_SECTIONS = [
    {
        title: 'PLATFORM MANAGEMENT',
        superAdminOnly: true,
        items: [
            { name: 'System Dashboard', path: '/dashboard', icon: LayoutDashboard },
            { name: 'Tenant Accounts', path: '/administration/tenants', icon: Building2 }
        ]
    },
    {
        title: 'CORE ERP',
        tenantOnly: true,
        items: [
            { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard, module: 'DASHBOARD' },
            { name: 'Master Data', path: '/master-data', icon: Database, module: 'MASTER_DATA' }
        ]
    },
    {
        title: 'OPERATIONS',
        tenantOnly: true,
        items: [
            { name: 'Production', path: '/production', icon: Factory, module: 'PRODUCTION' },
            { name: 'Quality Control', path: '/quality', icon: ShieldCheck, module: 'QUALITY' },
            { name: 'Inventory & Stock', path: '/inventory', icon: Boxes, module: 'INVENTORY' },
            { name: 'Approvals', path: '/approvals', icon: CheckSquare, module: 'APPROVALS' }
        ]
    },
    {
        title: 'COMMERCIAL',
        tenantOnly: true,
        items: [
            { name: 'POS Billing Terminal', path: '/pos', icon: CreditCard, module: 'POS' },
            { name: 'Sales & Billing', path: '/sales', icon: Receipt, module: 'SALES' },
            { name: 'Purchase & GRN', path: '/procurement', icon: ShoppingBag, module: 'PROCUREMENT' },
            { name: 'Customer CRM', path: '/customer-crm', icon: Contact, module: 'CRM' },
            { name: 'Dispatch & Delivery', path: '/dispatch', icon: Truck, module: 'DISPATCH' }
        ]
    },
    {
        title: 'MANAGEMENT',
        tenantOnly: true,
        items: [
            { name: 'Attendance & HR', path: '/attendance', icon: UserCheck, module: 'HR' },
            { name: 'Analytics & Reports', path: '/analytics', icon: BarChart3, module: 'ANALYTICS' }
        ]
    },
    {
        title: 'ADMINISTRATION',
        tenantOnly: true,
        items: [
            { name: 'Company Settings', path: '/administration', icon: Settings, module: 'COMPANY_SETTINGS' },
            { name: 'Roles & Permissions', path: '/administration/roles', icon: ShieldCheck, module: 'ROLES' },
            { name: 'User Accounts', path: '/administration/users', icon: Users, module: 'USERS' }
        ]
    }
];

export default function Sidebar({ isOpen, onClose }) {
    const user = useAuthStore((state) => state.user);
    const [pendingCount, setPendingCount] = useState(0);

    const isSuperAdmin = checkIsSuperAdmin(user);
    const canApprove = hasApprovalPermission(user);

    const fetchPendingCount = useCallback(() => {
        if (!canApprove || !user) return;
        axiosInstance.get('/approvals/pending-count')
            .then((res) => {
                if (res.data?.success) {
                    setPendingCount(res.data.count || 0);
                }
            })
            .catch(() => {});
    }, [canApprove, user]);

    useEffect(() => {
        if (!canApprove) {
            setPendingCount(0);
            return;
        }
        fetchPendingCount();
        const interval = setInterval(fetchPendingCount, 15000);
        const handleCountChanged = () => fetchPendingCount();
        window.addEventListener('approval-count-changed', handleCountChanged);
        window.addEventListener('notification-read', handleCountChanged);
        return () => {
            clearInterval(interval);
            window.removeEventListener('approval-count-changed', handleCountChanged);
            window.removeEventListener('notification-read', handleCountChanged);
        };
    }, [canApprove, fetchPendingCount]);

    const isItemVisible = (item) => {
        // Super Admin sees ONLY System Dashboard and Tenant Accounts
        if (isSuperAdmin) {
            return ['/dashboard', '/administration/tenants'].includes(item.path);
        }

        if (item.path === '/approvals') {
            return canApprove;
        }

        if (item.path === '/dashboard') {
            return true;
        }

        if (item.module) {
            return hasModulePermission(user, item.module);
        }

        return true;
    };

    return (
        <>
            {/* Mobile / Tablet Backdrop Overlay */}
            {isOpen && (
                <div
                    className="fixed inset-0 bg-black/50 z-40 lg:hidden transition-opacity animate-in fade-in duration-150"
                    onClick={onClose}
                />
            )}

            {/* Sidebar Shell */}
            <aside
                className={`fixed lg:static top-0 left-0 h-full z-50 lg:z-auto w-64 min-w-64 max-w-64 shrink-0 bg-sidebar-bg border-r border-sidebar-hover flex flex-col overflow-y-auto overflow-x-hidden text-sidebar-text font-sans transform transition-transform duration-200 ${isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
                    }`}
            >
                {/* Mobile Close Button in Sidebar Header */}
                <div className="p-3 flex items-center justify-between lg:hidden border-b border-sidebar-hover">
                    <span className="text-xs font-bold text-sidebar-text-active uppercase tracking-wider">
                        Navigation Menu
                    </span>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-1 text-sidebar-text hover:text-sidebar-text-active rounded-md transition-colors"
                    >
                        <X size={18} />
                    </button>
                </div>

                <nav className="p-3 space-y-4 flex-1">
                    {SIDEBAR_SECTIONS.map((section) => {
                        if (isSuperAdmin && section.tenantOnly) return null;
                        if (!isSuperAdmin && section.superAdminOnly) return null;

                        const visibleItems = section.items.filter(isItemVisible);
                        if (visibleItems.length === 0) return null;

                        return (
                            <div key={section.title} className="space-y-1">
                                <div className="px-3 text-[11px] font-extrabold uppercase tracking-wider text-text-muted mb-1 truncate">
                                    {section.title}
                                </div>
                                {visibleItems.map((item) => {
                                    const Icon = item.icon;
                                    return (
                                        <NavLink
                                            key={item.name}
                                            to={item.path}
                                            end={true}
                                            onClick={onClose}
                                            className={({ isActive }) =>
                                                `flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap overflow-hidden transition-all duration-150 ${isActive
                                                    ? 'bg-primary text-sidebar-bg font-bold shadow-xs'
                                                    : 'text-sidebar-text hover:bg-sidebar-hover hover:text-sidebar-text-active'
                                                }`
                                            }
                                        >
                                            <Icon className="shrink-0" size={17} />
                                            <span className="truncate flex-1">{item.name}</span>
                                            {item.path === '/approvals' && pendingCount > 0 && (
                                                <span className="ml-auto px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-600 text-white min-w-[18px] text-center shadow-xs animate-pulse">
                                                    {pendingCount}
                                                </span>
                                            )}
                                        </NavLink>
                                    );
                                })}
                            </div>
                        );
                    })}
                </nav>
            </aside>
        </>
    );
}
