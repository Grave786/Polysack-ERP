import { useCallback } from 'react';

const INTERACTIVE_SELECTOR = 'button, a, input, select, textarea, label, [role="checkbox"], [data-no-row-click]';

/**
 * Resolve a human-readable reference string for aria-label ("Open <record reference>").
 */
export function getRecordReference(row) {
    if (!row || typeof row !== 'object') return 'record';
    return (
        row.code ||
        row.customerCode ||
        row.supplierCode ||
        row.employeeCode ||
        row.machineCode ||
        row.itemCode ||
        row.shiftCode ||
        row.poNumber ||
        row.grnNumber ||
        row.workOrderNumber ||
        row.soNumber ||
        row.invoiceNumber ||
        row.nslNumber ||
        row.rollNumber ||
        row.rollNo ||
        row.name ||
        row.companyName ||
        row.title ||
        'record'
    );
}

/**
 * Plain helper returning accessible, selection-safe row click props (usable inside loops).
 */
export function getRowClickProps({ row, onOpen, enabled = true, ariaLabel } = {}) {
    if (!enabled || !onOpen) {
        return {};
    }

    const label = ariaLabel || `Open ${getRecordReference(row)}`;

    return {
        tabIndex: 0,
        role: 'button',
        'aria-label': label,
        onClick: (e) => {
            if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;
            const selection = typeof window !== 'undefined' ? window.getSelection?.() : null;
            if (selection && selection.toString().length > 0) return;
            onOpen(row);
        },
        onKeyDown: (e) => {
            if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpen(row);
            }
        }
    };
}

/**
 * Reusable hook for accessible, selection-safe clickable table rows & cards.
 * Ignores clicks inside interactive elements or when text is selected.
 */
export function useRowClick({ row, onOpen, enabled = true, ariaLabel }) {
    const handleClick = useCallback((e) => {
        if (!enabled || !onOpen) return;
        if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;

        const selection = typeof window !== 'undefined' ? window.getSelection?.() : null;
        if (selection && selection.toString().length > 0) return;

        onOpen(row);
    }, [enabled, onOpen, row]);

    const handleKeyDown = useCallback((e) => {
        if (!enabled || !onOpen) return;
        if (e.target?.closest?.(INTERACTIVE_SELECTOR)) return;

        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(row);
        }
    }, [enabled, onOpen, row]);

    if (!enabled || !onOpen) {
        return {};
    }

    const label = ariaLabel || `Open ${getRecordReference(row)}`;

    return {
        tabIndex: 0,
        role: 'button',
        'aria-label': label,
        onClick: handleClick,
        onKeyDown: handleKeyDown
    };
}

/**
 * Reusable clickable table row (<tr>) component.
 */
export default function ClickableRow({
    row,
    onOpen,
    enabled = true,
    ariaLabel,
    className = '',
    children,
    ...rest
}) {
    const rowProps = useRowClick({ row, onOpen, enabled, ariaLabel });
    const interactiveClass = enabled && onOpen
        ? 'cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary'
        : '';

    return (
        <tr
            className={`${className} ${interactiveClass}`.trim()}
            {...rowProps}
            {...rest}
        >
            {children}
        </tr>
    );
}
