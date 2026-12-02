"use client";

import { useEffect, useState } from "react";

interface Me {
  name: string;
  designation: string;
  role: string;
}

/** Who is signed in, with links to change the password, manage users (admins) and sign out. Only shows behind the TRITORC sign-in. */
export function UserChip() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    fetch("/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setMe(j))
      .catch(() => {});
  }, []);
  if (!me) return null;
  return (
    <div className="mx-3 mt-2 rounded-2xl border border-line bg-surface-2 p-3 text-xs">
      <div className="truncate text-[13px] font-semibold text-ink">{me.name}</div>
      <div className="truncate text-muted">
        {me.designation ? me.designation + " · " : ""}
        {me.role}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        {me.role === "admin" && (
          <a className="font-semibold text-brand hover:underline" href="/auth/admin">
            Users
          </a>
        )}
        <a className="text-brand hover:underline" href="/auth/change-password">
          Password
        </a>
        <form method="post" action="/auth/logout" className="inline">
          <button className="text-brand hover:underline" type="submit">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
