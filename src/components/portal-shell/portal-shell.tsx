import { useState, type ReactNode } from "react";

export type ShellPage = "account" | "sites" | "dns";

const ITEMS: { id: ShellPage; label: string; testId: string }[] = [
  { id: "account", label: "Account", testId: "data-portal-nav-account" },
  { id: "sites", label: "Manage sites", testId: "data-portal-nav-sites" },
  { id: "dns", label: "Manage DNS", testId: "data-portal-nav-dns" },
];

/**
 * Left navigation for the signed-in portal. On small screens it becomes a
 * top bar with a drawer. Change password and Sign out stay available.
 */
export function PortalShell({
  product,
  logoUrl,
  page,
  onPage,
  onChangePassword,
  onSignOut,
  hideNav,
  children,
}: {
  product: string;
  logoUrl?: string;
  page: ShellPage;
  onPage: (page: ShellPage) => void;
  onChangePassword: () => void;
  onSignOut: () => void;
  hideNav?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);

  function go(next: ShellPage) {
    onPage(next);
    setOpen(false);
  }

  const nav = (
    <nav data-portal-nav className="flex flex-col gap-1">
      {ITEMS.map((item) => (
        <button
          key={item.id}
          type="button"
          {...{ [item.testId]: true }}
          aria-current={page === item.id ? "page" : undefined}
          disabled={hideNav && item.id !== "sites"}
          onClick={() => go(item.id)}
          className={`rounded-md px-3 py-2 text-left text-sm ${page === item.id ? "bg-brand-wash font-semibold text-ink" : "text-fg hover:bg-surface"} disabled:opacity-40`}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );

  const accountActions = (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <button type="button" onClick={onChangePassword} data-portal-change-password className="text-left text-sm text-muted hover:text-fg">
        Change password
      </button>
      <button type="button" onClick={onSignOut} data-portal-signout className="text-left text-sm text-muted hover:text-fg">
        Sign out
      </button>
    </div>
  );

  return (
    <div className="flex min-h-screen min-w-0 flex-col bg-bg text-fg md:flex-row" data-portal-shell data-portal-page={page}>
      <header className="flex items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3 md:hidden">
        <p className="text-base font-semibold tracking-tight">
          {logoUrl ? <img src={logoUrl} alt="" className="mr-2 inline h-7 w-auto align-middle" /> : null}
          {product}
          <span className="block text-xs font-normal text-muted">Site management</span>
        </p>
        <button type="button" data-portal-nav-toggle aria-expanded={open} onClick={() => setOpen((v) => !v)} className="rounded-md border border-border px-3 py-2 text-sm">
          Menu
        </button>
      </header>
      {open ? (
        <div className="border-b border-border bg-surface px-4 py-3 md:hidden" data-portal-nav-drawer>
          {nav}
          <div className="mt-3 border-t border-border pt-3">{accountActions}</div>
        </div>
      ) : null}

      <aside className="hidden w-56 shrink-0 border-r border-border bg-surface px-3 py-5 md:flex md:flex-col" data-portal-nav-aside>
        <p className="mb-5 px-3 text-base font-semibold tracking-tight">
          {logoUrl ? <img src={logoUrl} alt="" className="mb-2 block h-7 w-auto" /> : null}
          {product}
          <span className="block text-xs font-normal text-muted">Site management</span>
        </p>
        {nav}
        <div className="mt-auto border-t border-border px-3 pt-4">{accountActions}</div>
      </aside>

      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
