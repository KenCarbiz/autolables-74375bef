import { render, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import Seo from "./Seo";

const shareTags = () => Array.from(document.head.querySelectorAll("meta[data-rh]"))
  .map((m) => m.getAttribute("property") || m.getAttribute("name"))
  .filter((k): k is string => !!k && /^(og|twitter):/.test(k));

describe("Seo share tags", () => {
  it("adds no Open Graph or Twitter tags on the homepage, which index.html owns", async () => {
    render(<HelmetProvider><Seo title="Home" description="d" path="/" /></HelmetProvider>);
    await waitFor(() => expect(document.title).toBe("Home"));
    expect(shareTags()).toEqual([]);
  });

  it("still adds them on other pages", async () => {
    render(<HelmetProvider><Seo title="Pricing" description="d" path="/pricing" /></HelmetProvider>);
    await waitFor(() => expect(shareTags()).toContain("og:title"));
  });
});
