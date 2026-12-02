import { useState, useEffect } from 'react';
import { Clock, Fingerprint, CalendarDays, Plus, RefreshCw, Sparkles, UserCheck, CheckCircle2, Calendar, X } from 'lucide-react';
import TabbedResourcePage from '../components/shared/TabbedResourcePage';
import SlideOverPanel from '../components/shared/SlideOverPanel';
import axiosInstance from '../api/axiosInstance';
import toast from 'react-hot-toast';
import { useAuthStore } from '../store/authStore';
import { isTenantAdmin, checkIsSuperAdmin } from '../utils/permissionUtils';
import { getTodayLocalDateString, formatDate } from '../utils/dateUtils';

export default function AttendancePage() {
    const user = useAuthStore((state) => state.user);
    const isAdmin = isTenantAdmin(user) || checkIsSuperAdmin(user);

    const [activeTabKey, setActiveTabKey] = useState('shifts');
    const [isSeedingShifts, setIsSeedingShifts] = useState(false);
    const [refreshKey, setRefreshKey] = useState(0);

    // Drawers State
    const [isPunchDrawerOpen, setIsPunchDrawerOpen] = useState(false);
    const [isManualPunchModalOpen, setIsManualPunchModalOpen] = useState(false);
    const [selectedAttendance, setSelectedAttendance] = useState(null);
    const [selectedShift, setSelectedShift] = useState(null);
    const [isShiftDrawerOpen, setIsShiftDrawerOpen] = useState(false);
    const [isRosterDrawerOpen, setIsRosterDrawerOpen] = useState(false);
    const [externalViewRecord, setExternalViewRecord] = useState(null);
    const [returnToAttendanceView, setReturnToAttendanceView] = useState(null);

    // Create Shift Modal State
    const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
    const [shiftForm, setShiftForm] = useState({
        name: '',
        shiftCode: '',
        startTime: '06:00',
        endTime: '14:00',
        standardHours: 8,
        gracePeriodMinutes: 15
    });
    const [isSavingShift, setIsSavingShift] = useState(false);

    // Form Dropdown Options
    const [employees, setEmployees] = useState([]);
    const [shifts, setShifts] = useState([]);
    const [isLoadingOptions, setIsLoadingOptions] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Manual Punch Form State
    const [punchForm, setPunchForm] = useState({
        employee: '',
        shift: '',
        date: new Date().toISOString().split('T')[0],
        checkInTime: '06:00',
        checkOutTime: '14:00',
        status: 'PRESENT',
        remarks: ''
    });

    // Roster Assignment Form State
    const [rosterForm, setRosterForm] = useState({
        selectedEmployeeIds: [],
        shift: '',
        startDate: new Date().toISOString().split('T')[0],
        endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        overtimeRule: 'REQUIRES_APPROVAL'
    });

    /**
     * Handle Create New Work Shift
     */
    const handleCreateShift = async (e) => {
        e.preventDefault();

        if (!shiftForm.name.trim() || !shiftForm.shiftCode.trim()) {
            toast.error('Please enter Shift Name and Shift Code');
            return;
        }

        try {
            setIsSavingShift(true);
            toast.loading('Creating work shift...', { id: 'create-shift-toast' });

            const payload = {
                name: shiftForm.name.trim(),
                shiftCode: shiftForm.shiftCode.trim().toUpperCase(),
                startTime: shiftForm.startTime,
                endTime: shiftForm.endTime,
                standardHours: Number(shiftForm.standardHours || 8),
                gracePeriodMinutes: Number(shiftForm.gracePeriodMinutes || 15)
            };

            const res = await axiosInstance.post('/shifts', payload);

            if (res.data?.success) {
                toast.success(`Shift '${res.data.data?.name}' created successfully!`, { id: 'create-shift-toast' });
                setIsShiftModalOpen(false);
                setShiftForm({
                    name: '',
                    shiftCode: '',
                    startTime: '06:00',
                    endTime: '14:00',
                    standardHours: 8,
                    gracePeriodMinutes: 15
                });
                setRefreshKey((prev) => prev + 1);
            }
        } catch (err) {
            console.error('Error creating shift:', err);
            toast.error(err.response?.data?.message || 'Failed to create shift', { id: 'create-shift-toast' });
        } finally {
            setIsSavingShift(false);
        }
    };

    /**
     * One-time "Add Standard Shifts (A/B/Night)" action handler
     */
    const handleSeedDefaultShifts = async () => {
        try {
            setIsSeedingShifts(true);
            const res = await axiosInstance.post('/shifts/seed-default');
            if (res.data?.success) {
                toast.success('Standard shifts (Shift A, Shift B, Night Shift) created successfully!');
                setRefreshKey((prev) => prev + 1);
            }
        } catch (err) {
            console.error('Seed shifts error:', err);
            toast.error(err.response?.data?.message || 'Failed to seed default shifts. Ensure no shifts exist already.');
        } finally {
            setIsSeedingShifts(false);
        }
    };

    // Fetch Employees & Shifts for Drawers
    useEffect(() => {
        if (isPunchDrawerOpen || isManualPunchModalOpen || isRosterDrawerOpen || (isShiftModalOpen && activeTabKey === 'roster')) {
            setIsLoadingOptions(true);
            Promise.all([
                axiosInstance.get('/employees?limit=100'),
                axiosInstance.get('/shifts?limit=50')
            ])
                .then(([empRes, shiftRes]) => {
                    if (empRes.data?.success && Array.isArray(empRes.data.data)) {
                        const emps = empRes.data.data;
                        setEmployees(emps);
                        if (emps.length > 0) {
                            setPunchForm((prev) => ({ ...prev, employee: prev.employee || emps[0]._id }));
                            setRosterForm((prev) => ({
                                ...prev,
                                selectedEmployeeIds: prev.selectedEmployeeIds.length > 0 ? prev.selectedEmployeeIds : [emps[0]._id]
                            }));
                        }
                    }

                    if (shiftRes.data?.success && Array.isArray(shiftRes.data.data)) {
                        const shs = shiftRes.data.data;
                        setShifts(shs);
                        if (shs.length > 0) {
                            setPunchForm((prev) => ({ ...prev, shift: prev.shift || shs[0]._id }));
                            setRosterForm((prev) => ({ ...prev, shift: prev.shift || shs[0]._id }));
                        }
                    }
                })
                .catch((err) => {
                    console.error('Error fetching employees/shifts for attendance drawer:', err);
                    toast.error('Failed to load employee list');
                })
                .finally(() => {
                    setIsLoadingOptions(false);
                });
        }
    }, [isPunchDrawerOpen, isManualPunchModalOpen, isRosterDrawerOpen, isShiftModalOpen, activeTabKey]);

    // Populate punch form when an existing attendance record is selected for editing
    useEffect(() => {
        if (selectedAttendance) {
            const empId = typeof selectedAttendance.employee === 'object' ? selectedAttendance.employee?._id : selectedAttendance.employee;
            const shiftId = typeof selectedAttendance.shift === 'object' ? selectedAttendance.shift?._id : selectedAttendance.shift;

            let dateStr = new Date().toISOString().split('T')[0];
            if (selectedAttendance.date) {
                try {
                    dateStr = new Date(selectedAttendance.date).toISOString().split('T')[0];
                } catch {
                    dateStr = selectedAttendance.date;
                }
            }

            const formatTimeInput = (val, fallback = '06:00') => {
                if (!val) return fallback;
                try {
                    const d = new Date(val);
                    if (isNaN(d.getTime())) return fallback;
                    const h = String(d.getHours()).padStart(2, '0');
                    const m = String(d.getMinutes()).padStart(2, '0');
                    return `${h}:${m}`;
                } catch {
                    return fallback;
                }
            };

            setPunchForm({
                _id: selectedAttendance._id,
                employee: empId || '',
                shift: shiftId || '',
                date: dateStr,
                checkInTime: formatTimeInput(selectedAttendance.checkIn, '06:00'),
                checkOutTime: formatTimeInput(selectedAttendance.checkOut, '14:00'),
                status: selectedAttendance.status || 'PRESENT',
                remarks: selectedAttendance.remarks || ''
            });
        }
    }, [selectedAttendance]);

    // Populate roster form when an existing shift roster record is selected for editing
    useEffect(() => {
        if (selectedShift) {
            const empId = typeof selectedShift.employee === 'object' ? selectedShift.employee?._id : selectedShift.employee;
            const shiftId = typeof selectedShift.shift === 'object' ? selectedShift.shift?._id : selectedShift.shift;

            let startDateStr = new Date().toISOString().split('T')[0];
            if (selectedShift.startDate) {
                try {
                    startDateStr = new Date(selectedShift.startDate).toISOString().split('T')[0];
                } catch {
                    startDateStr = selectedShift.startDate;
                }
            }

            let endDateStr = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
            if (selectedShift.endDate) {
                try {
                    endDateStr = new Date(selectedShift.endDate).toISOString().split('T')[0];
                } catch {
                    endDateStr = selectedShift.endDate;
                }
            }

            setRosterForm({
                _id: selectedShift._id,
                selectedEmployeeIds: empId ? [empId] : (Array.isArray(selectedShift.employees) ? selectedShift.employees.map(e => typeof e === 'object' ? e._id : e) : []),
                shift: shiftId || '',
                startDate: startDateStr,
                endDate: endDateStr,
                overtimeRule: selectedShift.overtimeRule || 'REQUIRES_APPROVAL'
            });
            setIsRosterDrawerOpen(true);
        }
    }, [selectedShift]);

    const handleEditAttendance = (record) => {
        setSelectedAttendance(record);
        setIsManualPunchModalOpen(true);
        setIsPunchDrawerOpen(true);
    };

    const handleEditRoster = (record) => {
        setSelectedShift(record);
        setIsShiftModalOpen(true);
    };

    // Submit Manual Attendance Punch
    const handleSubmitManualPunch = async (e) => {
        e.preventDefault();

        if (!punchForm.employee || !punchForm.date) {
            toast.error('Please select an Employee and Date');
            return;
        }

        try {
            setIsSubmitting(true);

            const checkInIso = punchForm.checkInTime ? `${punchForm.date}T${punchForm.checkInTime}:00.000Z` : undefined;
            const checkOutIso = punchForm.checkOutTime ? `${punchForm.date}T${punchForm.checkOutTime}:00.000Z` : undefined;

            const payload = {
                employee: punchForm.employee,
                shift: punchForm.shift || undefined,
                date: punchForm.date,
                checkIn: checkInIso,
                checkOut: checkOutIso,
                status: punchForm.status,
                remarks: punchForm.remarks.trim()
            };

            const res = await axiosInstance.post('/attendance/manual-punch', payload);

            if (res.data?.success) {
                const updatedRec = res.data.data || selectedAttendance;
                const shouldReopen = Boolean(returnToAttendanceView?.tabKey === 'attendance');
                toast.success('Attendance punch logged successfully!');
                setIsPunchDrawerOpen(false);
                setIsManualPunchModalOpen(false);
                setSelectedAttendance(null);
                setRefreshKey((prev) => prev + 1);
                if (shouldReopen && updatedRec) {
                    setReturnToAttendanceView(null);
                    setTimeout(() => setExternalViewRecord(updatedRec), 50);
                }
            }
        } catch (err) {
            console.error('Error logging manual punch:', err);
            toast.error(err.response?.data?.message || 'Failed to record manual punch');
        } finally {
            setIsSubmitting(false);
        }
    };

    // Submit Shift Roster Assignment
    const handleSubmitRoster = async (e) => {
        e.preventDefault();

        if (rosterForm.selectedEmployeeIds.length === 0 || !rosterForm.shift || !rosterForm.startDate || !rosterForm.endDate) {
            toast.error('Please select Employee(s), Shift, Start Date, and End Date');
            return;
        }

        try {
            setIsSubmitting(true);
            const payload = {
                employees: rosterForm.selectedEmployeeIds,
                shift: rosterForm.shift,
                startDate: rosterForm.startDate,
                endDate: rosterForm.endDate,
                overtimeRule: rosterForm.overtimeRule
            };

            const res = await axiosInstance.post('/rosters', payload);

            if (res.data?.success) {
                const updatedRoster = res.data.data || selectedShift;
                const shouldReopen = Boolean(returnToAttendanceView?.tabKey === 'roster');
                toast.success(`Shift Roster assigned to ${rosterForm.selectedEmployeeIds.length} employee(s)!`);
                setIsRosterDrawerOpen(false);
                setIsShiftModalOpen(false);
                setSelectedShift(null);
                setRefreshKey((prev) => prev + 1);
                if (shouldReopen && updatedRoster) {
                    setReturnToAttendanceView(null);
                    setTimeout(() => setExternalViewRecord(updatedRoster), 50);
                }
            }
        } catch (err) {
            console.error('Error assigning roster:', err);
            toast.error(err.response?.data?.message || 'Failed to assign shift roster');
        } finally {
            setIsSubmitting(false);
        }
    };

    const toggleRosterEmployee = (empId) => {
        setRosterForm((prev) => {
            const exists = prev.selectedEmployeeIds.includes(empId);
            return {
                ...prev,
                selectedEmployeeIds: exists
                    ? prev.selectedEmployeeIds.filter((id) => id !== empId)
                    : [...prev.selectedEmployeeIds, empId]
            };
        });
    };

    // Columns for "Shift Master" Tab
    const shiftColumns = [
        {
            header: 'SHIFT CODE',
            exportValue: (row) => row.shiftCode || '',
            render: (row) => <span className="font-mono font-bold uppercase text-text-main text-xs">{row.shiftCode || '-'}</span>,
            sortable: true
        },
        {
            header: 'SHIFT NAME',
            accessor: 'name',
            exportValue: (row) => row.name || '',
            sortable: true
        },
        {
            header: 'START TIME',
            exportValue: (row) => row.startTime || '',
            render: (row) => <span className="font-mono font-medium text-xs text-text-main">{row.startTime || '-'}</span>
        },
        {
            header: 'END TIME',
            exportValue: (row) => row.endTime || '',
            render: (row) => <span className="font-mono font-medium text-xs text-text-main">{row.endTime || '-'}</span>
        },
        {
            header: 'STANDARD HOURS',
            exportValue: (row) => (row.standardHours != null ? row.standardHours : 8),
            render: (row) => `${row.standardHours || 8} hrs`
        },
        {
            header: 'GRACE PERIOD',
            exportValue: (row) => (row.gracePeriodMinutes != null ? row.gracePeriodMinutes : 15),
            render: (row) => `${row.gracePeriodMinutes || 15} mins`
        },
        {
            header: 'STATUS',
            exportValue: (row) => (row.isActive !== false ? 'Active' : 'Inactive'),
            render: (row) => (
                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold inline-block ${row.isActive !== false ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-gray-100 text-gray-700 border border-gray-200'}`}>
                    {row.isActive !== false ? 'Active' : 'Inactive'}
                </span>
            )
        }
    ];

    // Columns for "Biometric Gate Logs" Tab
    const biometricColumns = [
        {
            header: 'EMPLOYEE',
            exportValue: (row) => {
                const empObj = typeof row.employee === 'object' ? row.employee : null;
                return empObj?.name || row.employeeName || row.name || '';
            },
            render: (row) => {
                const empObj = typeof row.employee === 'object' ? row.employee : null;
                const empName = empObj?.name || row.employeeName || row.name || 'Plant Operator';
                const empCode = empObj?.employeeCode || '';

                return (
                    <div className="font-sans leading-tight">
                        <div className="font-extrabold text-text-main text-xs">{empName}</div>
                        {empCode && <div className="text-[10px] font-mono text-text-muted">{empCode}</div>}
                    </div>
                );
            },
            sortable: true
        },
        {
            header: 'DEPARTMENT',
            exportValue: (row) => {
                const empObj = typeof row.employee === 'object' ? row.employee : null;
                return empObj?.department || row.department || 'Production';
            },
            render: (row) => {
                const empObj = typeof row.employee === 'object' ? row.employee : null;
                return (
                    <span className="font-semibold text-text-main text-xs">
                        {empObj?.department || row.department || 'Production'}
                    </span>
                );
            }
        },
        {
            header: 'DATE',
            exportValue: (row) => formatDate(row.date || row.createdAt),
            render: (row) => {
                const dateVal = row.date || row.createdAt;
                return (
                    <span className="font-mono text-xs text-text-main font-medium">
                        {formatDate(dateVal)}
                    </span>
                );
            },
            sortable: true
        },
        {
            header: 'SHIFT',
            exportValue: (row) => {
                const shiftObj = typeof row.shift === 'object' ? row.shift : null;
                return shiftObj?.name || row.shiftName || '';
            },
            render: (row) => {
                const shiftObj = typeof row.shift === 'object' ? row.shift : null;
                const shiftName = shiftObj?.name || row.shiftName || 'Shift A (06:00-14:00)';
                return (
                    <span className="font-semibold text-text-main text-xs">
                        {shiftName}
                    </span>
                );
            }
        },
        {
            header: 'CHECK IN / OUT',
            exportValue: (row) => {
                const formatTimeStr = (ts) => {
                    if (!ts) return '';
                    try {
                        return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
                    } catch {
                        return '';
                    }
                };
                const cin = formatTimeStr(row.checkIn);
                const cout = formatTimeStr(row.checkOut);
                return (cin || cout) ? `${cin || '--'} - ${cout || '--'}` : '';
            },
            render: (row) => {
                const formatTimeStr = (ts) => {
                    if (!ts) return '--:--';
                    try {
                        return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
                    } catch {
                        return '--:--';
                    }
                };

                const checkInFormatted = row.checkIn ? formatTimeStr(row.checkIn) : '06:02 AM';
                const checkOutFormatted = row.checkOut ? formatTimeStr(row.checkOut) : '02:05 PM';

                return (
                    <span className="font-mono text-xs font-semibold text-text-main bg-app-bg px-2 py-0.5 rounded border border-border">
                        {checkInFormatted} - {checkOutFormatted}
                    </span>
                );
            }
        },
        {
            header: 'HOURS',
            exportValue: (row) => (row.hoursWorked !== undefined ? row.hoursWorked : 8),
            render: (row) => (
                <span className="font-semibold text-text-main text-xs">
                    {row.hoursWorked !== undefined ? `${row.hoursWorked} hrs` : '8 hrs'}
                </span>
            )
        },
        {
            header: 'OVERTIME',
            exportValue: (row) => row.overtimeHours || 0,
            render: (row) => {
                const ot = row.overtimeHours || 0;
                return ot > 0 ? (
                    <span className="font-mono font-extrabold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-xs">
                        {ot} hrs
                    </span>
                ) : (
                    <span className="text-text-muted text-xs font-mono">0 hrs</span>
                );
            }
        },
        {
            header: 'ATTENDANCE STATUS',
            exportValue: (row) => row.status || 'PRESENT',
            render: (row) => {
                const raw = row.status || 'PRESENT';
                const st = String(raw).toUpperCase();
                const isPresent = st === 'PRESENT';

                let label = raw;
                if (st === 'PRESENT') label = 'Present';
                else if (st === 'HALF_DAY') label = 'Half Day';
                else if (st === 'ON_LEAVE') label = 'On Leave';
                else if (st === 'ABSENT') label = 'Absent';
                else if (st === 'ON DUTY' || st === 'ON_DUTY') label = 'On Duty';
                else if (st === 'SHORT LEAVE' || st === 'SHORT_LEAVE') label = 'Short Leave';

                const badgeClass = isPresent
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : (st.includes('DUTY') ? 'bg-blue-50 text-blue-800 border-blue-200'
                    : (st.includes('SHORT') || st.includes('HALF') ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'));

                const dotClass = isPresent
                    ? 'bg-emerald-500'
                    : (st.includes('DUTY') ? 'bg-blue-500'
                    : (st.includes('SHORT') || st.includes('HALF') ? 'bg-amber-500'
                    : 'bg-slate-400'));

                return (
                    <div className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${badgeClass}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
                        <span>{label}</span>
                    </div>
                );
            }
        }
    ];

    // Columns for "Shift Roster & Overtime" Tab (Exact requirements)
    const rosterColumns = [
        {
            header: 'EMPLOYEE',
            exportValue: (row) => {
                const empObj = typeof row.employee === 'object' ? row.employee : null;
                return empObj?.name || row.employeeName || '';
            },
            render: (row) => {
                const empObj = typeof row.employee === 'object' ? row.employee : null;
                const nameStr = empObj?.name || row.employeeName || 'Ramesh Patel';
                const deptStr = empObj?.department || row.department || 'Production';

                return (
                    <div className="font-sans leading-tight">
                        <div className="font-extrabold text-text-main text-xs">{nameStr}</div>
                        <div className="text-[10px] text-text-muted font-medium">{deptStr}</div>
                    </div>
                );
            },
            sortable: true
        },
        {
            header: 'ASSIGNED SHIFT',
            exportValue: (row) => {
                const shiftObj = typeof row.shift === 'object' ? row.shift : null;
                if (shiftObj) {
                    return `${shiftObj.name || ''} (${shiftObj.startTime || ''}-${shiftObj.endTime || ''})`;
                }
                return row.shiftName || '';
            },
            render: (row) => {
                const shiftObj = typeof row.shift === 'object' ? row.shift : null;
                const name = shiftObj?.name || row.shiftName || 'Shift A';
                const startTime = shiftObj?.startTime || '06:00';
                const endTime = shiftObj?.endTime || '14:00';

                return (
                    <span className="font-semibold text-text-main text-xs">
                        {name} ({startTime}-{endTime})
                    </span>
                );
            }
        },
        {
            header: 'EFFECTIVE DATES',
            exportValue: (row) => {
                const startStr = formatDate(row.startDate);
                const endStr = formatDate(row.endDate);
                return (row.startDate || row.endDate) ? `${startStr} - ${endStr}` : '';
            },
            render: (row) => {
                const startStr = formatDate(row.startDate);
                const endStr = formatDate(row.endDate);

                return (
                    <span className="font-mono text-xs text-text-main font-medium">
                        {startStr} - {endStr}
                    </span>
                );
            }
        },
        {
            header: 'ACCUMULATED OVERTIME',
            exportValue: (row) => (row.accumulatedOvertime !== undefined ? row.accumulatedOvertime : (row.overtimeHours || 0)),
            render: (row) => {
                const ot = row.accumulatedOvertime !== undefined ? row.accumulatedOvertime : (row.overtimeHours || 12.5);
                return (
                    <span className="font-mono font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-xs">
                        {ot} hrs
                    </span>
                );
            }
        },
        {
            header: 'STATUS',
            exportValue: (row) => row.status || 'ACTIVE',
            render: (row) => {
                const st = (row.status || 'ACTIVE').toUpperCase();
                let badgeClass = 'bg-emerald-50 text-emerald-800 border-emerald-200';
                let label = 'Active';

                if (st === 'UPCOMING') {
                    badgeClass = 'bg-blue-50 text-blue-800 border-blue-200';
                    label = 'Upcoming';
                } else if (st === 'COMPLETED') {
                    badgeClass = 'bg-gray-100 text-gray-700 border-gray-200';
                    label = 'Completed';
                }

                return (
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${badgeClass}`}>
                        {label}
                    </span>
                );
            }
        }
    ];

    const tabs = [
        {
            key: 'shifts',
            label: 'Shift Master',
            icon: Clock,
            resourcePath: '/shifts',
            columns: shiftColumns
        },
        {
            key: 'attendance',
            label: 'Biometric Gate Logs',
            icon: Fingerprint,
            resourcePath: '/attendance',
            columns: biometricColumns,
            onEdit: (record) => {
                setReturnToAttendanceView({ tabKey: 'attendance', record });
                setSelectedAttendance(record);
                setIsManualPunchModalOpen(true);
                setIsPunchDrawerOpen(true);
            }
        },
        {
            key: 'roster',
            label: 'Shift Roster & Overtime',
            icon: CalendarDays,
            resourcePath: '/rosters',
            columns: rosterColumns,
            onEdit: (record) => {
                setReturnToAttendanceView({ tabKey: 'roster', record });
                setSelectedShift(record);
                setIsShiftModalOpen(true);
            }
        }
    ];

    // Dynamic Primary Action Button (Top-Right Header)
    const renderDynamicHeaderAction = () => {
        if (activeTabKey === 'shifts') {
            return (
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        disabled={isSeedingShifts}
                        onClick={handleSeedDefaultShifts}
                        className="w-full sm:w-auto justify-center flex items-center gap-1.5 px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-xs font-bold transition-all shadow-2xs cursor-pointer disabled:opacity-50"
                        title="Create standard Shift A, Shift B, Night Shift in one click"
                    >
                        <Sparkles size={14} className="text-amber-600" />
                        <span>{isSeedingShifts ? 'Creating...' : 'Auto-Seed Standard Shifts'}</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setIsShiftModalOpen(true)}
                        className="w-full sm:w-auto justify-center flex items-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs transition-all shadow-md cursor-pointer"
                    >
                        <Plus size={16} />
                        <span>+ Add Standard Shift</span>
                    </button>
                </div>
            );
        }

        if (activeTabKey === 'attendance') {
            return (
                <button
                    type="button"
                    onClick={() => {
                        setSelectedAttendance(null);
                        setPunchForm({
                            employee: employees[0]?._id || '',
                            shift: shifts[0]?._id || '',
                            date: new Date().toISOString().split('T')[0],
                            checkInTime: '06:00',
                            checkOutTime: '14:00',
                            status: 'PRESENT',
                            remarks: ''
                        });
                        setIsPunchDrawerOpen(true);
                        setIsManualPunchModalOpen(true);
                    }}
                    className="w-full sm:w-auto justify-center flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold rounded-lg text-xs transition-all shadow-md cursor-pointer"
                >
                    <Fingerprint size={16} />
                    <span>+ Manual Punch / Attendance Log</span>
                </button>
            );
        }

        if (activeTabKey === 'roster') {
            return (
                <button
                    type="button"
                    onClick={() => setIsRosterDrawerOpen(true)}
                    className="w-full sm:w-auto justify-center flex items-center gap-1.5 px-4 py-2 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs transition-all shadow-md cursor-pointer"
                >
                    <CalendarDays size={16} />
                    <span>+ Assign Shift Roster</span>
                </button>
            );
        }

        return null;
    };

    return (
        <>
            <TabbedResourcePage
                key={refreshKey}
                title="Plant Workforce & Biometric Attendance"
                description="Shift Roster (A/B/Night Shift), Overtime Log & Biometric Gate Logs"
                tabs={tabs}
                activeTabKey={activeTabKey}
                onTabChange={(key) => setActiveTabKey(key)}
                onEdit={(record) => {
                    if (activeTabKey === 'attendance') {
                        setReturnToAttendanceView({ tabKey: 'attendance', record });
                        setSelectedAttendance(record);
                        setIsManualPunchModalOpen(true);
                        setIsPunchDrawerOpen(true);
                    } else if (activeTabKey === 'roster') {
                        setReturnToAttendanceView({ tabKey: 'roster', record });
                        setSelectedShift(record);
                        setIsShiftModalOpen(true);
                    }
                }}
                externalViewRecord={externalViewRecord}
                onClearExternalViewRecord={() => setExternalViewRecord(null)}
                headerActions={renderDynamicHeaderAction()}
            />

            {/* Drawer 1: Manual Attendance Punch */}
            <SlideOverPanel
                isOpen={isPunchDrawerOpen || isManualPunchModalOpen}
                onClose={() => {
                    setIsPunchDrawerOpen(false);
                    setIsManualPunchModalOpen(false);
                    setSelectedAttendance(null);
                    if (returnToAttendanceView?.tabKey === 'attendance') {
                        setExternalViewRecord(returnToAttendanceView.record);
                        setReturnToAttendanceView(null);
                    }
                }}
                title={selectedAttendance ? "Edit Attendance Log / Manual Punch" : "Manual Punch & Attendance Log"}
                subtitle={selectedAttendance ? "Modify gate punch timestamp, shift assignment, and status" : "Record gate punch timestamp, shift assignment, and overtime for plant workforce"}
            >
                <form onSubmit={handleSubmitManualPunch} className="space-y-4 font-sans text-xs">
                    {isLoadingOptions ? (
                        <div className="flex items-center justify-center py-12 text-text-muted gap-2">
                            <RefreshCw size={18} className="animate-spin text-amber-500" />
                            <span>Loading workforce list...</span>
                        </div>
                    ) : (
                        <>
                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Select Employee *
                                </label>
                                <select
                                    required
                                    value={punchForm.employee}
                                    onChange={(e) => setPunchForm({ ...punchForm, employee: e.target.value })}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-amber-500 cursor-pointer font-sans"
                                >
                                    {employees.map((e) => (
                                        <option key={e._id} value={e._id}>
                                            {e.employeeCode || 'EMP'} - {e.name} — {e.department || 'Production'}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Shift Assignment *
                                    </label>
                                    <select
                                        required
                                        value={punchForm.shift}
                                        onChange={(e) => setPunchForm({ ...punchForm, shift: e.target.value })}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-amber-500 cursor-pointer font-sans"
                                    >
                                        {shifts.map((s) => (
                                            <option key={s._id} value={s._id}>
                                                {s.name} ({s.startTime} - {s.endTime})
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Attendance Date *
                                    </label>
                                    <input
                                        type="date"
                                        required
                                        max={isAdmin ? undefined : getTodayLocalDateString()}
                                        value={punchForm.date}
                                        onChange={(e) => setPunchForm({ ...punchForm, date: e.target.value })}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-amber-500 font-sans"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Gate Check-In Time
                                    </label>
                                    <input
                                        type="time"
                                        value={punchForm.checkInTime}
                                        onChange={(e) => setPunchForm({ ...punchForm, checkInTime: e.target.value })}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-sans text-text-main focus:outline-none focus:border-amber-500"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Gate Check-Out Time
                                    </label>
                                    <input
                                        type="time"
                                        value={punchForm.checkOutTime}
                                        onChange={(e) => setPunchForm({ ...punchForm, checkOutTime: e.target.value })}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-sans text-text-main focus:outline-none focus:border-amber-500"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Attendance Status *
                                </label>
                                <select
                                    required
                                    value={punchForm.status}
                                    onChange={(e) => setPunchForm({ ...punchForm, status: e.target.value })}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-amber-500 cursor-pointer font-sans"
                                >
                                    <option value="PRESENT">Present (Full Day)</option>
                                    <option value="HALF_DAY">Half Day</option>
                                    <option value="ON_LEAVE">On Leave</option>
                                    <option value="ABSENT">Absent</option>
                                    <option value="On Duty">On Duty</option>
                                    <option value="Short Leave">Short Leave</option>
                                </select>
                            </div>

                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Remarks / Overtime Explanation
                                </label>
                                <textarea
                                    rows={3}
                                    placeholder="Enter gate punch notes, machine breakdown overtime justification..."
                                    value={punchForm.remarks}
                                    onChange={(e) => setPunchForm({ ...punchForm, remarks: e.target.value })}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-amber-500 font-sans"
                                />
                            </div>

                            <div className="pt-3 border-t border-border flex justify-end gap-3">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsPunchDrawerOpen(false);
                                        setIsManualPunchModalOpen(false);
                                        setSelectedAttendance(null);
                                    }}
                                    className="px-4 py-2 bg-app-bg border border-border text-text-muted hover:text-text-main font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-extrabold rounded-lg text-xs transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                    <Fingerprint size={16} />
                                    <span>{isSubmitting ? 'Recording Punch...' : 'Save Attendance Punch'}</span>
                                </button>
                            </div>
                        </>
                    )}
                </form>
            </SlideOverPanel>

            {/* Drawer 2: Assign Shift Roster */}
            <SlideOverPanel
                isOpen={isRosterDrawerOpen || (isShiftModalOpen && activeTabKey === 'roster')}
                onClose={() => {
                    setIsRosterDrawerOpen(false);
                    setIsShiftModalOpen(false);
                    setSelectedShift(null);
                    if (returnToAttendanceView?.tabKey === 'roster') {
                        setExternalViewRecord(returnToAttendanceView.record);
                        setReturnToAttendanceView(null);
                    }
                }}
                title={selectedShift ? "Edit Shift Roster & Overtime Rules" : "Assign Shift Roster & Overtime Rules"}
                subtitle={selectedShift ? "Modify employee shift schedule, effective period & overtime limits" : "Assign plant workers to rotational shift schedules, effective period & overtime limits"}
            >
                <form onSubmit={handleSubmitRoster} className="space-y-4 font-sans text-xs">
                    {isLoadingOptions ? (
                        <div className="flex items-center justify-center py-12 text-text-muted gap-2">
                            <RefreshCw size={18} className="animate-spin text-primary" />
                            <span>Loading workforce & shift options...</span>
                        </div>
                    ) : (
                        <>
                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Select Employee(s) *
                                </label>
                                <div className="border border-border rounded-md p-2.5 bg-card-bg max-h-40 overflow-y-auto space-y-1.5">
                                    {employees.map((emp) => {
                                        const isChecked = rosterForm.selectedEmployeeIds.includes(emp._id);
                                        return (
                                            <label
                                                key={emp._id}
                                                className="flex items-center gap-2 text-xs text-text-main hover:text-primary cursor-pointer select-none"
                                            >
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => toggleRosterEmployee(emp._id)}
                                                    className="rounded border-border text-primary focus:ring-primary accent-primary cursor-pointer"
                                                />
                                                <span className="font-semibold">{emp.employeeCode ? `${emp.employeeCode} - ` : ''}{emp.name}</span>
                                                <span className="text-[10px] text-text-muted font-mono">({emp.department || 'Production'})</span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Assign Shift Master *
                                </label>
                                <select
                                    required
                                    value={rosterForm.shift}
                                    onChange={(e) => setRosterForm({ ...rosterForm, shift: e.target.value })}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer font-sans"
                                >
                                    {shifts.map((s) => (
                                        <option key={s._id} value={s._id}>
                                            {s.name} ({s.startTime} - {s.endTime})
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Roster Start Date *
                                    </label>
                                    <input
                                        type="date"
                                        required
                                        value={rosterForm.startDate}
                                        onChange={(e) => setRosterForm({ ...rosterForm, startDate: e.target.value })}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary font-sans"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Roster End Date *
                                    </label>
                                    <input
                                        type="date"
                                        required
                                        value={rosterForm.endDate}
                                        onChange={(e) => setRosterForm({ ...rosterForm, endDate: e.target.value })}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary font-sans"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                    Overtime Approval Rule *
                                </label>
                                <select
                                    required
                                    value={rosterForm.overtimeRule}
                                    onChange={(e) => setRosterForm({ ...rosterForm, overtimeRule: e.target.value })}
                                    className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-semibold text-text-main focus:outline-none focus:border-primary cursor-pointer font-sans"
                                >
                                    <option value="PRE_APPROVED">Pre-Approved Overtime</option>
                                    <option value="REQUIRES_APPROVAL">Requires Manager Approval</option>
                                    <option value="NO_OVERTIME">Strictly No Overtime</option>
                                </select>
                            </div>

                            <div className="pt-3 border-t border-border flex justify-end gap-3">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setIsRosterDrawerOpen(false);
                                        setIsShiftModalOpen(false);
                                        setSelectedShift(null);
                                    }}
                                    className="px-4 py-2 bg-app-bg border border-border text-text-muted hover:text-text-main font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSubmitting}
                                    className="px-5 py-2.5 bg-primary hover:bg-primary-hover text-sidebar-bg font-extrabold rounded-lg text-xs transition-all shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                >
                                    <CalendarDays size={16} />
                                    <span>{isSubmitting ? 'Saving Roster...' : 'Confirm & Assign Roster'}</span>
                                </button>
                            </div>
                        </>
                    )}
                </form>
            </SlideOverPanel>

            {/* Create Standard Shift Modal Overlay */}
            {isShiftModalOpen && activeTabKey !== 'roster' && (
                <div className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4 animate-in fade-in duration-150 font-sans">
                    <div
                        className="fixed inset-0"
                        onClick={() => setIsShiftModalOpen(false)}
                    />
                    <div className="relative z-10 w-full max-w-md bg-card-bg border border-border rounded-xl shadow-2xl p-6 space-y-4 animate-in zoom-in-95 duration-150">
                        <div className="flex justify-between items-center pb-3 border-b border-border">
                            <div>
                                <h3 className="text-sm font-extrabold text-text-main uppercase tracking-wider">
                                    Create Standard Work Shift
                                </h3>
                                <p className="text-xs text-text-muted mt-0.5">
                                    Define shift schedule, timing & grace period
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsShiftModalOpen(false)}
                                className="text-text-muted hover:text-text-main cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <form onSubmit={handleCreateShift} className="space-y-4 text-xs font-sans">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Shift Name *
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="e.g. Shift A"
                                        value={shiftForm.name}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            const autoCode = val.trim().toUpperCase().replace(/\s+/g, '_');
                                            setShiftForm((prev) => ({
                                                ...prev,
                                                name: val,
                                                shiftCode: prev.shiftCode ? prev.shiftCode : autoCode
                                            }));
                                        }}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary font-sans"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Shift Code *
                                    </label>
                                    <input
                                        type="text"
                                        required
                                        placeholder="e.g. SHIFT_A"
                                        value={shiftForm.shiftCode}
                                        onChange={(e) => setShiftForm((prev) => ({ ...prev, shiftCode: e.target.value.toUpperCase() }))}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-mono font-bold uppercase text-text-main focus:outline-none focus:border-primary"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Start Time *
                                    </label>
                                    <input
                                        type="time"
                                        required
                                        value={shiftForm.startTime}
                                        onChange={(e) => setShiftForm((prev) => ({ ...prev, startTime: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        End Time *
                                    </label>
                                    <input
                                        type="time"
                                        required
                                        value={shiftForm.endTime}
                                        onChange={(e) => setShiftForm((prev) => ({ ...prev, endTime: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs font-mono text-text-main focus:outline-none focus:border-primary"
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Standard Hours
                                    </label>
                                    <input
                                        type="number"
                                        step="0.5"
                                        min="1"
                                        max="24"
                                        value={shiftForm.standardHours}
                                        onChange={(e) => setShiftForm((prev) => ({ ...prev, standardHours: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold uppercase tracking-wider text-text-main mb-1">
                                        Grace Period (Mins)
                                    </label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="120"
                                        value={shiftForm.gracePeriodMinutes}
                                        onChange={(e) => setShiftForm((prev) => ({ ...prev, gracePeriodMinutes: e.target.value }))}
                                        className="w-full border border-border rounded-md p-2.5 bg-card-bg text-xs text-text-main focus:outline-none focus:border-primary"
                                    />
                                </div>
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                                <button
                                    type="button"
                                    onClick={() => setIsShiftModalOpen(false)}
                                    className="px-4 py-2 border border-border rounded-md text-xs font-semibold text-text-main hover:bg-gray-100 transition-colors cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSavingShift}
                                    className="px-4 py-2 bg-primary text-white font-semibold rounded-md text-xs hover:bg-primary/90 transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    {isSavingShift ? 'Saving...' : 'Save Work Shift'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </>
    );
}
