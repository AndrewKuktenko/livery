import { useEffect, useMemo, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "@/components/icons";
import { onMenuKeys, POPOVER_PANEL, usePopover } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** One time zone as the list shows it: its city, its region and its offset from GMT now. */
interface Zone {
  id: string;
  city: string;
  region: string;
  offset: string;
  /** What a search matches: its ID, its city with spaces, its offset. */
  words: string;
}

/** Every IANA time zone the browser knows, with UTC, by ID. Made once, the first time it's open. */
let zones: Zone[] | undefined;

function allZones(): Zone[] {
  if (zones) return zones;
  const ids = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
  zones = [...ids].toSorted((a, b) => a.localeCompare(b)).map(zoneOf);
  return zones;
}

function zoneOf(id: string): Zone {
  const parts = id.split("/");
  const city = (parts.at(-1) ?? id).replaceAll("_", " ");
  const region = parts.slice(0, -1).join(" / ").replaceAll("_", " ");
  const offset = offsetOf(id);
  return { id, city, region, offset, words: `${id} ${city} ${region} ${offset}`.toLowerCase() };
}

/** "GMT−5", "GMT+5:30", or "GMT" at this moment, in that zone. */
function offsetOf(id: string): string {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: id, timeZoneName: "shortOffset" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
    return (name ?? "").replace("-", "−");
  } catch {
    return "";
  }
}

/** The zone this computer is in, when the browser says. */
function localZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

/** How many zones a search shows: the list stays quick to draw while typing. */
const SHOWN = 80;

/**
 * A time zone chosen from a list with a search ("new york", "london", "gmt+1"), not typed: the
 * value is always one the date filters take. Shows the zone in effect (`effective`) and saves the
 * one picked (`onChange`). The computer's own zone is offered first.
 */
export function TimeZoneSelect({
  id,
  value,
  effective,
  readOnly,
  describedBy,
  onChange,
}: {
  id: string;
  /** The zone set here; empty when it's the default. */
  value: string;
  /** The zone in effect: the one set here, else the default. */
  effective: string;
  readOnly?: boolean;
  describedBy?: string;
  onChange: (zone: string) => void;
}) {
  const { open, close, triggerProps, panelProps } = usePopover();
  const [filter, setFilter] = useState("");
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) search.current?.focus();
    else setFilter("");
  }, [open]);
  const shown = effective ? zoneOf(effective) : undefined;
  const here = localZone();
  const matches = useMemo(() => {
    if (!open) return [];
    const needle = filter.trim().toLowerCase().replaceAll("-", "−");
    const all = allZones();
    if (!needle) {
      const first = [effective, here].filter((zone): zone is string => Boolean(zone));
      return [
        ...first.map(zoneOf),
        ...all.filter((zone) => !first.includes(zone.id)).slice(0, SHOWN),
      ];
    }
    const words = needle.split(/\s+/);
    return all.filter((zone) => words.every((word) => zone.words.includes(word))).slice(0, SHOWN);
  }, [open, filter, effective, here]);
  const more = !filter.trim() && open;
  const choose = (zone: string) => {
    onChange(zone);
    close();
  };

  return (
    <>
      <button
        type="button"
        id={id}
        aria-haspopup="listbox"
        aria-describedby={describedBy}
        disabled={readOnly}
        {...triggerProps}
        className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-md border border-field bg-background px-3 text-left text-sm shadow-xs outline-none hover:border-foreground/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/15 disabled:cursor-default disabled:bg-muted/60 disabled:text-foreground/80"
      >
        {shown ? (
          <>
            <span className="min-w-0 truncate">
              {shown.city}
              {shown.region && <span className="text-muted-foreground"> · {shown.region}</span>}
            </span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{shown.offset}</span>
          </>
        ) : (
          <span className="text-muted-foreground">Choose a time zone</span>
        )}
        {!value && shown && <span className="sr-only">(the default)</span>}
        <ChevronDownIcon
          aria-hidden
          className={cn("size-4 shrink-0 text-muted-foreground", !shown && "ml-auto")}
        />
      </button>
      <div
        {...panelProps}
        role="dialog"
        aria-label="Time zones"
        className={cn(POPOVER_PANEL, "w-80 p-0")}
      >
        {open && (
          <>
            <div className="relative border-b">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={search}
                role="combobox"
                aria-expanded
                aria-controls={`${id}-zones`}
                aria-label="Search time zones"
                placeholder="Search a city or GMT+1"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    panelProps.ref.current?.querySelector<HTMLElement>('[role="option"]')?.focus();
                  }
                  if (event.key === "Enter" && matches[0]) {
                    event.preventDefault();
                    choose(matches[0].id);
                  }
                }}
                className="h-10 w-full bg-transparent pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <div
              id={`${id}-zones`}
              role="listbox"
              aria-label="Time zones"
              onKeyDown={(event) => onMenuKeys(event, '[role="option"]')}
              className="max-h-[min(20rem,50vh)] overflow-y-auto p-1"
            >
              {matches.map((zone, index) => {
                const chosen = zone.id === effective;
                const yours = zone.id === here && !filter.trim() && index < 2;
                return (
                  <button
                    key={`${zone.id}-${String(index)}`}
                    type="button"
                    role="option"
                    aria-selected={chosen}
                    onClick={() => choose(zone.id)}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-muted focus-visible:bg-muted focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
                      chosen && "bg-primary/10 text-primary",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {zone.city}
                      {zone.region && (
                        <span className="text-muted-foreground"> · {zone.region}</span>
                      )}
                      {yours && !chosen && (
                        <span className="text-muted-foreground"> · your computer's</span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{zone.offset}</span>
                    {chosen && <CheckIcon aria-hidden className="size-3.5 shrink-0" />}
                  </button>
                );
              })}
              {matches.length === 0 && (
                <p className="px-2.5 py-2 text-sm text-muted-foreground">Nothing matches.</p>
              )}
              {more && (
                <p className="px-2.5 py-2 text-xs text-muted-foreground">
                  Search to find the others.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
