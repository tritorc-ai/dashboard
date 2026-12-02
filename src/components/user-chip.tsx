"use client";

import { useEffect, useState } from "react";

interface Me {
  name: string;
  designation: string;
  role: string;
}

/** Who is signed in, with password / sign-out buttons, and a Manage users button for administrators only. Only shows behind the TRITORC sign-in. */
export function UserChip() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    fetch("/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setMe(j))
      .catch(() => {});
  }, []);
  if (!me) return null;
  const initials =
    me.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase() || "?";
  const btn =
    "flex-1 whitespace-nowrap rounded-full border border-line bg-surface px-3 py-1.5 text-center text-[12.5px] font-semibold text-ink transition-colors hover:border-brand hover:text-brand";
  return (
    <div className="mt-3 rounded-2xl border border-brand bg-surface p-3 shadow-[0_1px_2px_rgba(16,24,40,0.06),0_4px_14px_rgba(37,99,235,0.12)]">
      <div className="flex items-center gap-2.5">
        <div className="grid size-9.5 shrink-0 place-items-center rounded-full bg-brand text-[15px] font-extrabold text-white">{initials}</div>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold leading-tight text-ink">{me.name}</div>
          <div className="truncate text-xs text-muted">
            {me.designation ? me.designation + " · " : ""}
            <span className="font-bold capitalize text-brand">{me.role}</span>
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {me.role === "admin" && (
          <a href="/auth/admin" className="basis-full rounded-full border border-brand bg-brand px-3 py-1.5 text-center text-[12.5px] font-semibold text-white hover:brightness-110">
            Manage users
          </a>
        )}
        <a href="/auth/change-password" className={btn}>
          Password
        </a>
        <form method="post" action="/auth/logout" className="contents">
          <button type="submit" className={btn}>
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
