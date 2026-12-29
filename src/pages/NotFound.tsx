import { Link } from "react-router-dom";
import { SearchX } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import Logo from "@/components/brand/Logo";
import Seo from "@/components/Seo";
import PublicLegalFooter from "@/components/legal/PublicLegalFooter";

const NotFound = () => {
  const { user } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <Seo
        title="Page not found — AutoLabels.io"
        description="This AutoLabels.io page could not be found."
        path="/404"
        noindex
      />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-md text-center">
          <Link to="/" className="inline-flex">
            <Logo variant="full" size={38} />
          </Link>
          <div className="mx-auto mt-8 flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <SearchX className="h-7 w-7" aria-hidden="true" />
          </div>
          <p className="mt-5 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">404</p>
          <h1 className="mt-2 font-display text-2xl font-bold text-foreground">We couldn't find that page</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            The link may be mistyped or out of date. If you scanned a window sticker, the vehicle may have
            sold or the dealer may have taken its page down.
          </p>
          <div className="mt-7 flex flex-col gap-2 sm:flex-row">
            <Link
              to="/"
              className="inline-flex h-11 items-center sm:flex-1 justify-center rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90"
            >
              Go to home page
            </Link>
            <Link
              to={user ? "/dashboard" : "/login"}
              className="inline-flex h-11 items-center sm:flex-1 justify-center rounded-xl border border-border bg-card px-5 text-sm font-semibold text-foreground hover:bg-muted"
            >
              {user ? "Open dashboard" : "Sign in"}
            </Link>
          </div>
        </div>
      </main>
      <PublicLegalFooter />
    </div>
  );
};

export default NotFound;
