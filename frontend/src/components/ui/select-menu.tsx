import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectMenuProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  dark?: boolean;
  compact?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  menuClassName?: string;
  "aria-label"?: string;
}

/**
 * A small, theme-aware replacement for the native <select>.
 *
 * Native option popups are painted by the OS and ignore the console's surface
 * colours, which leaves a white list with near-white text on the dark theme.
 * This listbox is plain DOM, so it follows the app theme and keeps full
 * keyboard support (arrows, Home/End, Enter/Space, Escape).
 */
export function SelectMenu({
  value,
  options,
  onChange,
  dark = false,
  compact = false,
  disabled = false,
  placeholder = "Select",
  className,
  menuClassName,
  "aria-label": ariaLabel,
}: SelectMenuProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [align, setAlign] = useState<"left" | "right">("left");
  const [placement, setPlacement] = useState<"top" | "bottom">("bottom");
  const [menuWidth, setMenuWidth] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();

  const selectedIndex = useMemo(
    () => options.findIndex((option) => option.value === value),
    [options, value]
  );
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  // Keep the popup inside the viewport: flip it to the other edge when there
  // is not enough room, and open upwards when the bottom is crowded.
  const measure = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const gutter = 12;
    const maxWidth = Math.max(160, window.innerWidth - gutter * 2);
    let width = Math.min(compact ? Math.max(rect.width, 210) : Math.max(rect.width, 180), maxWidth);
    const fitsLeft = rect.left + width <= window.innerWidth - gutter;
    const fitsRight = rect.right - width >= gutter;
    if (!fitsLeft && !fitsRight) {
      // Neither edge has room for the preferred width: shrink and pick the
      // roomier side instead of spilling off-screen.
      width = Math.max(160, Math.min(width, Math.max(window.innerWidth - rect.left - gutter, rect.right - gutter)));
    }
    setMenuWidth(width);
    setAlign(rect.left + width <= window.innerWidth - gutter ? "left" : "right");
    const estimatedHeight = Math.min(options.length * 38 + 20, 272);
    const roomBelow = window.innerHeight - rect.bottom;
    setPlacement(roomBelow < estimatedHeight + gutter && rect.top > roomBelow ? "top" : "bottom");
  };

  const openMenu = () => {
    measure();
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onResize = () => setOpen(false);
    const onScroll = () => setOpen(false);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
    };
  }, [open]);

  useEffect(() => {
    if (open) setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const list = listRef.current;
    const node = list.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (!node) return;
    const top = node.offsetTop;
    const bottom = top + node.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight;
    }
  }, [open, activeIndex]);

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const move = (delta: number) => {
    if (!options.length) return;
    setActiveIndex((current) => (current + delta + options.length) % options.length);
  };

  const onTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        if (!open) {
          openMenu();
          setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        } else {
          move(event.key === "ArrowDown" ? 1 : -1);
        }
        break;
      case "Home":
        if (open) {
          event.preventDefault();
          setActiveIndex(0);
        }
        break;
      case "End":
        if (open) {
          event.preventDefault();
          setActiveIndex(Math.max(0, options.length - 1));
        }
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) choose(activeIndex);
        else openMenu();
        break;
      case "Escape":
        if (open) {
          event.preventDefault();
          setOpen(false);
        }
        break;
      case "Tab":
        setOpen(false);
        break;
      default:
        break;
    }
  };

  return (
    <div ref={rootRef} className={cn("relative", compact ? "w-auto" : "w-full")}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={open ? `${listboxId}-option-${activeIndex}` : undefined}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={onTriggerKeyDown}
        className={cn(
          "flex items-center justify-between gap-2 border text-left outline-none transition",
          compact
            ? "h-8 max-w-[180px] rounded-full px-3 text-xs font-semibold"
            : "h-10 w-full rounded-[14px] px-3.5 text-sm",
          "focus-visible:ring-2",
          dark ? "focus-visible:ring-sky-400/50" : "focus-visible:ring-[#2a6f9a]/40",
          dark
            ? "border-white/15 bg-[#172129] text-[#e8eef1] hover:border-white/25"
            : "border-[#14202a]/15 bg-white text-[#14202a] hover:border-[#14202a]/30",
          disabled && "cursor-not-allowed opacity-50",
          className
        )}
      >
        <span className="min-w-0 truncate">{selected?.label ?? placeholder}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "h-3.5 w-3.5 shrink-0 opacity-60 transition-transform",
            open && "rotate-180"
          )}
        />
      </button>

      {open && (
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          tabIndex={-1}
          className={cn(
            "absolute z-50 max-h-64 overflow-auto rounded-2xl border p-1.5 shadow-2xl outline-none",
            placement === "top" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
            align === "right" ? "right-0" : "left-0",
            "max-w-[calc(100vw-1.5rem)]",
            dark
              ? "border-white/10 bg-[#172129] text-[#e8eef1] shadow-black/50"
              : "border-black/10 bg-white text-[#14202a] shadow-[#14202a]/20",
            menuClassName
          )}
          style={menuWidth ? { width: menuWidth } : undefined}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === activeIndex;
            return (
              <button
                key={option.value}
                id={`${listboxId}-option-${index}`}
                data-index={index}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition",
                  isActive
                    ? dark
                      ? "bg-white/10"
                      : "bg-[#14202a]/[0.06]"
                    : "bg-transparent",
                  isSelected && (dark ? "text-[#a9d2f1]" : "text-[#1d4ed8]")
                )}
              >
                <span className="truncate">{option.label}</span>
                {isSelected && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default SelectMenu;
