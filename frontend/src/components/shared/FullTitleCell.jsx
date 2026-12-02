/**
 * Shared cell component for displaying full Product / Work Title names without truncation or ellipsis.
 * Keeps consistent wrapping, line height, and responsive column bounds (min 260px mobile, 320-480px sm+).
 */
export default function FullTitleCell({ code = '', title = '', subtitle = '' }) {
    return (
        <div className="min-w-[260px] sm:min-w-[320px] max-w-[480px] space-y-0.5">
            {code && (
                <div className="font-mono text-[10.5px] font-bold text-amber-600 dark:text-amber-400 leading-tight">
                    {code}
                </div>
            )}
            <div className="text-xs font-semibold text-text-main whitespace-normal break-words leading-snug">
                {title || '-'}
            </div>
            {subtitle && (
                <div className="text-[10.5px] text-text-muted whitespace-normal break-words leading-snug">
                    {subtitle}
                </div>
            )}
        </div>
    );
}
