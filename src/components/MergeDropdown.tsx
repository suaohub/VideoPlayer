import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface MergeDropdownOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export function MergeDropdown({
  label,
  value,
  options,
  onChange,
  disabled = false,
  icon,
  variant = 'default',
  align = 'left',
}: {
  label: string;
  value: string;
  options: MergeDropdownOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  icon?: ReactNode;
  variant?: 'default' | 'compact' | 'field';
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth: number; up: boolean } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((opt) => opt.value === value) ?? options[0];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const spaceBelow = window.innerHeight - rect.bottom;
      const up = spaceBelow < 220 && rect.top > spaceBelow;
      const minWidth = Math.max(rect.width, variant === 'compact' ? 128 : 156);
      const rawLeft = align === 'right' ? rect.right - minWidth : rect.left;
      const left = Math.max(10, Math.min(rawLeft, window.innerWidth - minWidth - 10));
      setPos({
        top: up ? rect.top - 6 : rect.bottom + 6,
        left,
        minWidth,
        up,
      });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, align, variant]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div className={`merge-dropdown is-${variant}${open ? ' is-open' : ''}`}>
      {/* Visually hidden native select for keyboard/test compatibility */}
      <select
        className="merge-dropdown-native"
        aria-label={label}
        tabIndex={-1}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>

      <button
        ref={triggerRef}
        type="button"
        className="merge-dropdown-trigger"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {icon && <span className="merge-dropdown-icon" aria-hidden="true">{icon}</span>}
        <span className="merge-dropdown-value">{selected?.label ?? ''}</span>
        <ChevronDown size={13} className="merge-dropdown-chevron" aria-hidden="true" />
      </button>

      {open && pos && createPortal(
        <div
          ref={menuRef}
          className={`merge-dropdown-menu${pos.up ? ' is-up' : ''}`}
          role="listbox"
          aria-label={label}
          style={{
            position: 'fixed',
            top: pos.top,
            left: pos.left,
            minWidth: pos.minWidth,
          }}
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                className={`merge-dropdown-option${isSelected ? ' is-selected' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span>{opt.label}</span>
                {isSelected && <Check size={13} strokeWidth={2.5} aria-hidden="true" />}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}
