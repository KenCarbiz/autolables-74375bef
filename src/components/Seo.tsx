import { Helmet } from "react-helmet-async";

interface SeoProps {
  title: string;
  description: string;
  path: string;
  noindex?: boolean;
}

const SITE = "https://www.autolabels.io";

const Seo = ({ title, description, path, noindex }: SeoProps) => {
  const url = `${SITE}${path}`;
  const isHome = path === "/";
  return (
    <Helmet>
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={url} />
      {/* The homepage's share tags live only in index.html (the Link Previews
          set, whose og:image the Platform Console controls). Adding them here
          too would put a second, conflicting set in the rendered page. */}
      {!isHome && <meta property="og:title" content={title} />}
      {!isHome && <meta property="og:description" content={description} />}
      {!isHome && <meta property="og:url" content={url} />}
      {!isHome && <meta name="twitter:title" content={title} />}
      {!isHome && <meta name="twitter:description" content={description} />}
      {noindex ? <meta name="robots" content="noindex" /> : null}
    </Helmet>
  );
};

export default Seo;
