import { useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { useAuthStore, LOGOUT_BROADCAST_KEY, LOGOUT_BROADCAST_CHANNEL } from './store/authStore';
import { getFirstPermittedRoute, checkIsSuperAdmin } from './utils/permissionUtils';
import ProtectedRoute from './components/ProtectedRoute';
import DashboardLayout from './components/layout/DashboardLayout';
import { FacilityProvider } from './context/FacilityContext';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import MasterDataPage from './pages/MasterDataPage';
import ProductionPage from './pages/ProductionPage';
import InventoryPage from './pages/InventoryPage';
import QualityPage from './pages/QualityPage';
import PosPage from './pages/PosPage';
import SalesPage from './pages/SalesPage';
import ProcurementPage from './pages/ProcurementPage';
import CustomerCrmPage from './pages/CustomerCrmPage';
import DispatchPage from './pages/DispatchPage';
import AttendancePage from './pages/AttendancePage';
import AnalyticsPage from './pages/AnalyticsPage';
import AdministrationPage from './pages/AdministrationPage';
import UserManagementPage from './pages/UserManagementPage';
import RolesManagementPage from './pages/RolesManagementPage';
import ProfilePage from './pages/ProfilePage';
import ApprovalsPage from './pages/ApprovalsPage';
import Forbidden403Page from './pages/Forbidden403Page';
import LandingPage from './pages/LandingPage';
import NotFoundPage from './pages/NotFoundPage';
import VersionUpdateBanner from './components/shared/VersionUpdateBanner';

function NotFoundRoute() {
    const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
    const user = useAuthStore((state) => state.user);

    if (isAuthenticated && user) {
        return (
            <DashboardLayout>
                <NotFoundPage isEmbedded={true} />
            </DashboardLayout>
        );
    }

    return <NotFoundPage isEmbedded={false} />;
}

function RootRoute() {
    const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
    const user = useAuthStore((state) => state.user);

    if (isAuthenticated && user) {
        const targetRoute = getFirstPermittedRoute(user);
        if (targetRoute === '/403') {
            return <Navigate to="/403" state={{ message: 'No modules assigned — contact your administrator.' }} replace />;
        }
        return <Navigate to={targetRoute} replace />;
    }

    return <LandingPage />;
}

function TenantUsersRoute() {
    const user = useAuthStore((state) => state.user);
    if (checkIsSuperAdmin(user)) {
        return <Navigate to="/administration/tenants" replace />;
    }
    return <UserManagementPage />;
}

function TenantRolesRoute() {
    const user = useAuthStore((state) => state.user);
    if (checkIsSuperAdmin(user)) {
        return <Navigate to="/administration/tenants" replace />;
    }
    return <RolesManagementPage />;
}

export default function App() {
    const navigate = useNavigate();
    const checkAuth = useAuthStore((state) => state.checkAuth);
    const isLoading = useAuthStore((state) => state.isLoading);

    useEffect(() => {
        checkAuth();
    }, [checkAuth]);

    useEffect(() => {
        const handleCrossTabLogout = () => {
            useAuthStore.getState().logout({ silent: true, fromBroadcast: true });
            navigate('/login', { replace: true, state: { signedOut: true } });
        };

        const onStorage = (e) => {
            if (e.key === LOGOUT_BROADCAST_KEY && e.newValue) {
                handleCrossTabLogout();
            }
        };
        window.addEventListener('storage', onStorage);

        let bc = null;
        if (typeof BroadcastChannel !== 'undefined') {
            try {
                bc = new BroadcastChannel(LOGOUT_BROADCAST_CHANNEL);
                bc.onmessage = (msg) => {
                    if (msg?.data?.type === 'LOGOUT') {
                        handleCrossTabLogout();
                    }
                };
            } catch {
                // Ignore BroadcastChannel errors
            }
        }

        return () => {
            window.removeEventListener('storage', onStorage);
            if (bc) {
                try {
                    bc.close();
                } catch {
                    // Ignore
                }
            }
        };
    }, [navigate]);

    if (isLoading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-sidebar-bg text-primary font-sans text-sm font-semibold">
                Initializing PolySack ERP Engine...
            </div>
        );
    }

    return (
        <FacilityProvider>
            <VersionUpdateBanner />
            <Routes>
            {/* Public Routes */}
            <Route path="/" element={<RootRoute />} />
            <Route path="/home" element={<LandingPage />} />
            <Route path="/landing" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />

            {/* Protected Group Routes */}
            <Route element={<ProtectedRoute />}>
                <Route path="/403" element={<Forbidden403Page />} />
                <Route element={<DashboardLayout />}>
                    <Route path="/dashboard" element={<DashboardPage />} />
                    <Route path="/profile" element={<ProfilePage />} />

                    {/* Module-specific Protected Routes */}
                    <Route element={<ProtectedRoute requiredModule="PRODUCTION" />}>
                        <Route path="/production" element={<ProductionPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="POS" />}>
                        <Route path="/pos" element={<PosPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="SALES" />}>
                        <Route path="/sales" element={<SalesPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="MASTER_DATA" />}>
                        <Route path="/master-data" element={<MasterDataPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="QUALITY" />}>
                        <Route path="/quality" element={<QualityPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="INVENTORY" />}>
                        <Route path="/inventory" element={<InventoryPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="PROCUREMENT" />}>
                        <Route path="/procurement" element={<ProcurementPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="CRM" />}>
                        <Route path="/customer-crm" element={<CustomerCrmPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="DISPATCH" />}>
                        <Route path="/dispatch" element={<DispatchPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="HR" />}>
                        <Route path="/attendance" element={<AttendancePage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="ANALYTICS" />}>
                        <Route path="/analytics" element={<AnalyticsPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requireApprovalPermission />}>
                        <Route path="/approvals" element={<ApprovalsPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="COMPANY_SETTINGS" />}>
                        <Route path="/administration" element={<AdministrationPage />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="USERS" />}>
                        <Route path="/administration/tenants" element={<AdministrationPage />} />
                        <Route path="/administration/users" element={<TenantUsersRoute />} />
                        <Route path="/users" element={<TenantUsersRoute />} />
                    </Route>

                    <Route element={<ProtectedRoute requiredModule="ROLES" />}>
                        <Route path="/administration/roles" element={<TenantRolesRoute />} />
                        <Route path="/roles" element={<TenantRolesRoute />} />
                    </Route>
                </Route>
            </Route>

            {/* Global 404 Catch-All Route */}
            <Route path="*" element={<NotFoundRoute />} />
        </Routes>
        </FacilityProvider>
    );
}
