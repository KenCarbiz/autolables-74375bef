import { useLocation } from "react-router-dom";
import { useEffect } from "react";
import PublicLegalFooter from "@/components/legal/PublicLegalFooter";
import { redactPrivateUrl } from "../../supabase/functions/record-engagement/privateUrlRedaction";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", redactPrivateUrl(location.pathname));
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen flex-col bg-muted">
      <div className="flex flex-1 items-center justify-center text-center">
        <div>
          <h1 className="mb-4 text-4xl font-bold">404</h1>
          <p className="mb-4 text-xl text-muted-foreground">Oops! Page not found</p>
          <a href="/" className="text-primary underline hover:text-primary/90">
            Return to Home
          </a>
        </div>
      </div>
      <PublicLegalFooter />
    </div>
  );
};

export default NotFound;
